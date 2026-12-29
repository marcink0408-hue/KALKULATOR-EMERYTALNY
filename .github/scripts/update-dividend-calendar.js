/**
 * Dividend Hub — Kalendarz dywidendowy (calendar)
 * Źródła: Alpha Vantage + FMP (USA), Yahoo Finance (GPW+USA)
 * Zapisuje do: /kalkulator_emerytalny_dane_rynkowe/dividend_hub/calendar
 * Codziennie z rotacją tickerów.
 */
const fs = require("node:fs");
const path = require("node:path");

const DB = (process.env.FIREBASE_DB_URL || "").replace(/\/+$/, "");
const FIREBASE_TOKEN = process.env.FIREBASE_TOKEN || "";
const KEYS = {
  alphaVantage: process.env.ALPHAVANTAGE_API_KEY || "",
  fmp: process.env.FMP_API_KEY || ""
};

const ACTIVE_USA = ["CVX","MDT","NEE","PG","MCD","KO","JNJ","ABBV","ABT","XOM","ADP","PEP"];
const ACTIVE_GPW = ["NEU.WA","ACP.WA","ABS.WA","BDX.WA","ASE.WA","KTY.WA","DOM.WA","GPW.WA","PKO.WA","PEO.WA","PZU.WA","KGH.WA"];
const ALL_ACTIVE = [...ACTIVE_USA, ...ACTIVE_GPW];

const HTTP_TIMEOUT_MS = 20000;
const MAX_RETRIES = 3;
const RETRY_BASE_MS = 3000;
const GLOBAL_TIMEOUT_MS = 40 * 60 * 1000;
const FIREBASE_PATH = "/kalkulator_emerytalny_dane_rynkowe/dividend_hub/calendar";

const globalStart = Date.now();
function checkGlobalTimeout() {
  if (Date.now() - globalStart > GLOBAL_TIMEOUT_MS) throw new Error("GLOBAL_TIMEOUT: przekroczono limit czasu skryptu");
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
function iso(d){ return d.toISOString().slice(0,10); }
const DAY_MS = 24*60*60*1000;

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
      if ([401,402,403].includes(response.status)) {
        console.error(`   ⛔ ${source}: HTTP ${response.status} – brak uprawnień. Pomijam.`);
        return { ok: false, status: response.status, error: `${source} HTTP ${response.status}`, data };
      }
      if (!response.ok) return { ok: false, status: response.status, error: `${source} HTTP ${response.status}`, data };
      return { ok: true, status: response.status, data };
    } catch (e) {
      lastErr = e;
      if (e.name === "AbortError") return { ok: false, status: 0, error: `${source}: timeout`, data: null };
      if (attempt < MAX_RETRIES) { await sleep(RETRY_BASE_MS * (attempt + 1)); continue; }
      return { ok: false, status: 0, error: `${source}: ${e.message}`, data: null };
    } finally { clearTimeout(timer); }
  }
  return { ok: false, status: 0, error: lastErr ? lastErr.message : `${source}: nieznany błąd`, data: null };
}

function firebaseKey(ticker) {
  return String(ticker).replace(/\./g, "_").replace(/[.#$[\]]/g, "_").replace(/[^A-Za-z0-9_-]/g, "_").replace(/_+/g, "_") || "unknown";
}
function num(v) {
  if (v === null || v === undefined || v === "" || v === "None") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// === Alpha Vantage: USA dywidendy (z rotacją, max 10 dziennie) ===
async function alphaVantageDividends(ticker, log = true) {
  if (!KEYS.alphaVantage) return [];
  const url = `https://www.alphavantage.co/query?function=DIVIDENDS&symbol=${encodeURIComponent(ticker)}&apikey=${KEYS.alphaVantage}`;
  const r = await fetchWithTimeout(url, {}, { source: `Alpha Vantage dividends ${ticker}` });
  if (!r.ok || !Array.isArray(r.data?.data)) {
    if (log) console.log(`   [AlphaV div] ${ticker}: ${r.error || r.data?.Note || "brak danych"}`);
    return [];
  }
  const rows = r.data.data.filter(x => x.ex_dividend_date).sort((a,b) => b.ex_dividend_date.localeCompare(a.ex_dividend_date));
  return rows.map(x => ({
    ticker, name: ticker, market: "USA",
    dividendAmount: num(x.amount), currency: "USD",
    exDividendDate: x.ex_dividend_date, paymentDate: x.payment_date || null,
    recordDate: null, dividendYield: null, status: "nadchodzące",
    source: "Alpha Vantage DIVIDENDS", retrievedAt: new Date().toISOString()
  }));
}

// === FMP: USA dywidendy ===
async function fmpDividends(ticker, log = true) {
  if (!KEYS.fmp) return [];
  const url = `https://financialmodelingprep.com/stable/dividends?symbol=${encodeURIComponent(ticker)}&apikey=${KEYS.fmp}`;
  const r = await fetchWithTimeout(url, {}, { source: `FMP dividends ${ticker}` });
  if (!r.ok || !Array.isArray(r.data) || !r.data.length) {
    if (log) console.log(`   [FMP div] ${ticker}: ${r.error || "brak danych"}`);
    return [];
  }
  const sorted = r.data.filter(x => x.date).sort((a,b) => b.date.localeCompare(a.date));
  return sorted.map(x => ({
    ticker, name: ticker, market: "USA",
    dividendAmount: num(x.dividend ?? x.adjDividend), currency: "USD",
    exDividendDate: x.date, paymentDate: x.paymentDate || null,
    recordDate: null, dividendYield: null, status: "nadchodzące",
    source: "FMP Dividends", retrievedAt: new Date().toISOString()
  }));
}

// === Yahoo Finance: GPW+USA dywidendy ===
async function yahooDividends(ticker, log = true) {
  const yahooTicker = ticker.includes(".WA") ? ticker : ticker;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooTicker)}?range=5y&interval=1d&events=div`;
  const r = await fetchWithTimeout(url, {}, { source: `Yahoo Finance dividends ${ticker}` });
  if (!r.ok) { if (log) console.log(`   [Yahoo div] ${ticker}: ${r.error}`); return []; }
  const root = r.data?.chart?.result?.[0];
  if (!root) { if (log) console.log(`   [Yahoo div] ${ticker}: empty result`); return []; }
  const events = Object.values(root.events?.dividends || {}).sort((a,b) => b.date - a.date);
  return events.map(e => ({
    ticker, name: ticker, market: ticker.includes(".WA") ? "GPW" : "USA",
    dividendAmount: num(e.amount), currency: ticker.includes(".WA") ? "PLN" : "USD",
    exDividendDate: new Date(e.date * 1000).toISOString().slice(0,10),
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
    body: JSON.stringify(payload)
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
  console.log(`   ⏱️  Limit czasu: ${Math.round(GLOBAL_TIMEOUT_MS/60000)} min`);

  if (!DB) throw new Error("Brak FIREBASE_DB_URL");

  const events = [];
  const providerStatus = { alphaVantage: KEYS.alphaVantage ? "OK" : "NO_KEY", fmp: KEYS.fmp ? "OK" : "NO_KEY", yahooFinance: "OK" };
  let avUsed = 0;

  const today = new Date();
  const from = iso(new Date(Date.now() - DAY_MS * 30));
  const to = iso(new Date(Date.now() + DAY_MS * 90));

  // Rotacja Alpha Vantage: maksymalnie 10 zapytań dziennie
  const avTickers = ACTIVE_USA.slice(); // rotacja - w produkcji można użyć daty do rotacji
  const avLimit = 10;

  console.log("🇺🇸 USA: dywidendy z Alpha Vantage + FMP");
  for (const ticker of ACTIVE_USA) {
    checkGlobalTimeout();
    // Alpha Vantage z rotacją
    if (avUsed < avLimit) {
      const ev = await alphaVantageDividends(ticker, false);
      events.push(...ev);
      avUsed += ev.length > 0 ? 1 : 0;
      await sleep(12000); // Alpha Vantage ~25/dzien = co 12s bezpiecznie
    }
    // FMP
    const ev2 = await fmpDividends(ticker, false);
    events.push(...ev2);
    await sleep(1000);
  }
  console.log(`   ✅ USA zakończone: ${events.length} wydarzeń`);

  console.log("🇵🇱 GPW: dywidendy z Yahoo Finance");
  for (const ticker of ACTIVE_GPW) {
    checkGlobalTimeout();
    const ev = await yahooDividends(ticker, false);
    events.push(...ev);
    await sleep(800);
  }
  console.log(`   ✅ GPW zakończone`);

  // Dodaj eventId i deduplikuj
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
    calendarCounts: { total: uniqueEvents.length, alphaVantage: avUsed, fmp: KEYS.fmp ? 1 : 0, yahooFinance: 1 },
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
