// ============================================================
// Dividend Hub — Kalendarz dywidendowy (calendar)
// Źródła: Alpha Vantage + FMP (USA), Yahoo Finance (GPW+USA)
// Zapisuje do: /kalkulator_emerytalny_dane_rynkowe/dividend_hub/calendar
// Używa wspólnej listy 18 instrumentów kalkulatora.
// ============================================================
const fs = require("node:fs");
const path = require("node:path");
const { buildKeyMap, sanitizeForFirebase } = require("./firebase-key.js");
const { ACTIVE_INSTRUMENTS, tickersByMarket } = require("./instruments.js");

const DB = (process.env.FIREBASE_DB_URL || "").replace(/\/+$/, "");
const FIREBASE_TOKEN = process.env.FIREBASE_TOKEN || "";
const KEYS = {
  alphaVantage: process.env.ALPHAVANTAGE_API_KEY || "",
  fmp: process.env.FMP_API_KEY || ""
};
const FIREBASE_PATH = "/kalkulator_emerytalny_dane_rynkowe/dividend_hub/calendar";

const HTTP_TIMEOUT_MS = 20000;
const MAX_RETRIES = 3;
const RETRY_BASE_MS = 3000;
const GLOBAL_TIMEOUT_MS = 40 * 60 * 1000;

if (!DB) { console.error("❌ Brak FIREBASE_DB_URL"); process.exit(1); }

const globalStart = Date.now();
function checkGlobalTimeout() { if (Date.now() - globalStart > GLOBAL_TIMEOUT_MS) throw new Error("GLOBAL_TIMEOUT: przekroczono limit czasu skryptu"); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
function iso(d) { return d.toISOString().slice(0, 10); }
const DAY_MS = 24 * 60 * 60 * 1000;

async function fetchWithTimeout(url, headers = {}, opts = {}) {
  const source = opts.source || url;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), HTTP_TIMEOUT_MS);
  let lastErr = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    checkGlobalTimeout();
    try {
      const response = await fetch(url, { signal: abort.signal, headers: { "User-Agent": "DividendHub/1.0", ...headers } });
      const text = await response.text();
      let data = null;
      try { data = JSON.parse(text); } catch { data = null; }
      if (response.status === 429 || (response.status >= 500 && response.status < 600)) {
        if (attempt < MAX_RETRIES) {
          const ra = response.headers.get("Retry-After");
          const wait = ra ? parseInt(ra) * 1000 : RETRY_BASE_MS * (attempt + 1);
          console.warn(`   ⏳ ${source}: HTTP ${response.status}, ponowienie za ${wait}ms`);
          await sleep(wait);
          continue;
        }
        return { ok: false, status: response.status, error: `${source} HTTP ${response.status}`, data };
      }
      if (!response.ok) return { ok: false, status: response.status, error: `${source} HTTP ${response.status}`, data };
      return { ok: true, status: response.status, data };
    } catch (e) {
      lastErr = e;
      if (e.name === "AbortError") return { ok: false, status: 0, error: `${source}: timeout po ${HTTP_TIMEOUT_MS}ms`, data: null };
      if (attempt < MAX_RETRIES) { await sleep(RETRY_BASE_MS * (attempt + 1)); continue; }
      return { ok: false, status: 0, error: `${source}: ${e.message}`, data: null };
    } finally { clearTimeout(timer); }
  }
  return { ok: false, status: 0, error: lastErr ? lastErr.message : `${source}: nieznany błąd`, data: null };
}

function firebaseKey(ticker) {
  return String(ticker)
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[.#$\[\]\/]/g, "_").replace(/[^A-Za-z0-9_-]/g, "_").replace(/_+/g, "_")
    .replace(/^[_\s]+|[_\s]+$/g, "") || "unknown";
}
function num(v) {
  if (v === null || v === undefined || v === "" || v === "None") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const ACTIVE_USA = tickersByMarket("USA");
const ACTIVE_GPW = tickersByMarket("GPW");
const ALL_ACTIVE = [...ACTIVE_USA, ...ACTIVE_GPW];
const KEY_MAP = buildKeyMap(ALL_ACTIVE);
// === Alpha Vantage: USA dywidendy (z rotacją, max 10 dziennie) ====
async function alphaVantageDividends(ticker, log = true) {
  if (!KEYS.alphaVantage) return [];
  const url = `https://www.alphavantage.co/query?function=DIVIDENDS&symbol=${encodeURIComponent(ticker)}&apikey=${KEYS.alphaVantage}`;
  const r = await fetchWithTimeout(url, {}, { source: `Alpha Vantage dividends ${ticker}` });
  if (!r.ok || !Array.isArray(r.data?.data)) {
    if (log) console.log(`   [AlphaV div] ${ticker}: ${r.error || r.data?.Note || "brak danych"}`);
    return [];
  }
  const rows = r.data.data.filter(x => x.ex_dividend_date).sort((a, b) => b.ex_dividend_date.localeCompare(a.ex_dividend_date));
  return rows.map(x => ({
    ticker, name: ticker, market: "USA",
    dividendAmount: num(x.amount), currency: "USD",
    exDividendDate: x.ex_dividend_date, paymentDate: x.payment_date || null,
    recordDate: null, dividendYield: null, status: "nadchodzące",
    source: "Alpha Vantage DIVIDENDS", retrievedAt: new Date().toISOString()
  }));
}

// === FMP: USA dywidendy ====
async function fmpDividends(ticker, log = true) {
  if (!KEYS.fmp) return [];
  const url = `https://financialmodelingprep.com/stable/dividends?symbol=${encodeURIComponent(ticker)}&apikey=${KEYS.fmp}`;
  const r = await fetchWithTimeout(url, {}, { source: `FMP dividends ${ticker}` });
  if (!r.ok || !Array.isArray(r.data) || !r.data.length) {
    if (log) console.log(`   [FMP div] ${ticker}: ${r.error || "brak danych"}`);
    return [];
  }
  const sorted = r.data.filter(x => x.date).sort((a, b) => b.date.localeCompare(a.date));
  return sorted.map(x => ({
    ticker, name: ticker, market: "USA",
    dividendAmount: num(x.dividend ?? x.adjDividend), currency: "USD",
    exDividendDate: x.date, paymentDate: x.paymentDate || null,
    recordDate: null, dividendYield: null, status: "nadchodzące",
    source: "FMP Dividends", retrievedAt: new Date().toISOString()
  }));
}
// === Yahoo Finance: GPW+USA dywidendy ====
async function yahooDividends(ticker, log = true) {
  const yahooTicker = ticker.includes(".WA") ? ticker : ticker;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooTicker)}?range=5y&interval=1d&events=div`;
  const r = await fetchWithTimeout(url, {}, { source: `Yahoo Finance dividends ${ticker}` });
  if (!r.ok) { if (log) console.log(`   [Yahoo div] ${ticker}: ${r.error}`); return []; }
  const root = r.data?.chart?.result?.[0];
  if (!root) { if (log) console.log(`   [Yahoo div] ${ticker}: empty result`); return []; }
  const events = Object.values(root.events?.dividends || {}).sort((a, b) => b.date - a.date);
  return events.map(e => ({
    ticker, name: ticker, market: ticker.includes(".WA") ? "GPW" : "USA",
    dividendAmount: num(e.amount), currency: ticker.includes(".WA") ? "PLN" : "USD",
    exDividendDate: new Date(e.date * 1000).toISOString().slice(0, 10),
    paymentDate: null, recordDate: null, dividendYield: null, status: "wypłacona",
    source: "Yahoo Finance", retrievedAt: new Date().toISOString()
  }));
}

function buildEventId(e) {
  const base = `${e.ticker}|${e.exDividendDate}|${e.dividendAmount}`;
  let hash = 0;
  for (let i = 0; i < base.length; i++) {
    hash = ((hash << 5) - hash) + base.charCodeAt(i);
    hash = hash & hash;
  }
  return `evt_${Math.abs(hash).toString(36)}`;
}

async function saveToFirebase(payload) {
  const url = `${DB}${FIREBASE_PATH}.json`;
  const resp = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${FIREBASE_TOKEN}` },
    body: JSON.stringify(sanitizeForFirebase(payload))
  });
  const text = await resp.text();
  if (!resp.ok) {
    console.error(`❌ Firebase zapis nieudany: HTTP ${resp.status}`);
    console.error(`   Endpoint: ${url}`);
    console.error(`   Odpowiedź: ${text}`);
    process.exit(1);
  }
  console.log(`✅ Zapisano kalendarz dywidend do Firebase (${FIREBASE_PATH}), wynik: OK`);
}
async function main() {
  console.log("🚀 Dividend Hub — Dividend Calendar — rozpoczęcie");
  console.log(`   🔢 Aktywne: USA=${ACTIVE_USA.length} GPW=${ACTIVE_GPW.length} razem=${ALL_ACTIVE.length}`);
  console.log(`   ⏱️  Limit czasu: ${Math.round(GLOBAL_TIMEOUT_MS / 60000)} min`);

  if (!DB) throw new Error("Brak FIREBASE_DB_URL");

  const events = [];
  const providerStatus = { alphaVantage: KEYS.alphaVantage ? "AKTYWNE" : "BRAK KLUCZA", fmp: KEYS.fmp ? "AKTYWNE" : "BRAK KLUCZA", yahooFinance: "AKTYWNE" };
  let avUsed = 0;
  let avOk = false, fmpOk = false;

  const today = new Date();
  const from = iso(new Date(Date.now() - DAY_MS * 30));
  const to = iso(new Date(Date.now() + DAY_MS * 90));

  const avLimit = 10;
  console.log("🇺🇸 USA: dywidendy z Alpha Vantage + FMP");
  for (const ticker of ACTIVE_USA) {
    checkGlobalTimeout();
    if (avUsed < avLimit) {
      const ev = await alphaVantageDividends(ticker, false);
      events.push(...ev);
      if (ev.length > 0) { avUsed += 1; avOk = true; }
      await sleep(12000);
    }
    const ev2 = await fmpDividends(ticker, false);
    events.push(...ev2);
    if (ev2.length > 0) fmpOk = true;
    await sleep(1000);
  }
  console.log(`   ✅ USA zakończone: ${events.length} wydarzeń`);
  providerStatus.alphaVantage = KEYS.alphaVantage ? (avOk ? "OK" : "BRAK DANYCH") : "BRAK KLUCZA";
  providerStatus.fmp = KEYS.fmp ? (fmpOk ? "OK" : "BRAK DANYCH") : "BRAK KLUCZA";

  console.log("🇵🇱 GPW: dywidendy z Yahoo Finance");
  for (const ticker of ACTIVE_GPW) {
    checkGlobalTimeout();
    const ev = await yahooDividends(ticker, false);
    events.push(...ev);
    await sleep(800);
  }
  console.log(`   ✅ GPW zakończone`);

  // Deduplikuj
  const seen = new Set();
  const uniqueEvents = [];
  for (const e of events) {
    const id = buildEventId(e);
    if (seen.has(id)) continue;
    seen.add(id);
    e.eventId = id;
    uniqueEvents.push(e);
  }

  const payload = {
    calendar: uniqueEvents,
    calendarCounts: { total: uniqueEvents.length, alphaVantage: avUsed, fmp: fmpOk ? 1 : 0, yahooFinance: 1 },
    providerStatus,
    lastRun: new Date().toISOString(),
    dateRange: { from, to },
    activeCount: { usa: ACTIVE_USA.length, gpw: ACTIVE_GPW.length, total: ALL_ACTIVE.length },
    sources: { alphaVantage: !!KEYS.alphaVantage, fmp: !!KEYS.fmp, yahooFinance: true }
  };

  await saveToFirebase(payload);
  console.log(`🏁 Dividend Calendar — zakończenie: ${uniqueEvents.length} unikalnych wydarzeń (czas: ${Math.round((Date.now()-globalStart)/1000)}s)`);
}

main().catch(e => {
  console.error(`❌ Dividend Calendar — błąd krytyczny: ${e.message}`);
  process.exit(1);
});
