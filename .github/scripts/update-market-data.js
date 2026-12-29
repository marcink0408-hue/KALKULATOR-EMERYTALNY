// ============================================================
// Dividend Hub — Aktualizacja danych rynkowych (market_data)
// Źródła: Yahoo Finance (wszystkie, baza cenowa — brak klucza),
// Finnhub (USA, opcjonalne), Twelve Data (GPW, opcjonalne).
// Zapisuje do: /kalkulator_emerytalny_dane_rynkowe/dividend_hub/market_data
// Nie nadpisuje innych podwęzłów dividend_hub (calendar, stocks).
// ============================================================
const fs = require("node:fs");
const path = require("node:path");
const { buildKeyMap, sanitizeForFirebase } = require("./firebase-key.js");
const { ACTIVE_INSTRUMENTS, tickersByMarket } = require("./instruments.js");

const DB = (process.env.FIREBASE_DB_URL || "").replace(/\/+$/, "");
const FIREBASE_NODE = "/kalkulator_emerytalny_dane_rynkowe/dividend_hub/market_data";

const KEYS = {
  finnhub: process.env.FINNHUB_API_KEY || "",
  twelveData: process.env.TWELVEDATA_API_KEY || ""
};

const HTTP_TIMEOUT_MS = 25000;
const MAX_RETRIES = 3;
const RETRY_BASE_MS = 3000;
const GLOBAL_TIMEOUT_MS = 40 * 60 * 1000;
const FX_KEY = "_FX_USD_PLN"; // zgodnie z oczekiwaniem frontendu (getFxRate)

if (!DB) { console.error("❌ Brak wymaganej zmiennej środowiskowej FIREBASE_DB_URL"); process.exit(1); }

const globalStart = Date.now();
function checkGlobalTimeout() { if (Date.now() - globalStart > GLOBAL_TIMEOUT_MS) throw new Error("GLOBAL_TIMEOUT: przekroczono limit czasu skryptu"); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

// === HTTP ===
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
      if ([401, 402, 403].includes(response.status)) {
        console.error(`   ⛔ ${source}: HTTP ${response.status} – brak uprawnień. Pomijam.`);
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

function num(v) {
  if (v === null || v === undefined || v === "" || v === "None") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function blankStock(ticker, market, currency) {
  return {
    ticker, market, currency,
    price: null, changePercent: null, rsi14: null, ema200: null, aboveEma200: null,
    lastDividend: null, exDividendDate: null, dividendYield: null,
    sources: { yahooFinance: null, finnhub: null, twelveData: null },
    errors: [],
    updatedAt: new Date().toISOString()
  };
}

const KEY_MAP = buildKeyMap(ACTIVE_INSTRUMENTS.map(i => i.ticker));
// ============================ Yahoo Finance (bazowa cena + dywidendy) ============================
async function yahooFinance(ticker, stock) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=5y&interval=1d&events=div`;
  const r = await fetchWithTimeout(url, {}, { source: `Yahoo Finance ${ticker}` });
  stock.sources.yahooFinance = r.status || null;
  if (!r.ok) { stock.errors.push(`Yahoo Finance ${ticker}: ${r.error || "brak danych"}`); return; }
  const root = r.data?.chart?.result?.[0];
  if (!root) { stock.errors.push(`Yahoo Finance ${ticker}: pusty wynik`); return; }
  const meta = root.meta || {};
  stock.price = num(meta.regularMarketPrice);
  stock.changePercent = num(meta.regularMarketChangePercent ?? meta.regularMarketChange);
  const events = Object.values(root.events?.dividends || {}).sort((a, b) => b.date - a.date);
  if (events.length) {
    stock.lastDividend = num(events[0].amount);
    stock.exDividendDate = new Date(events[0].date * 1000).toISOString().slice(0, 10);
    const yearAgo = Date.now() / 1000 - 365 * 86400;
    const latestYear = events.filter(e => e.date >= yearAgo);
    if (stock.price && latestYear.length) {
      const sum = latestYear.reduce((s, e) => s + num(e.amount), 0);
      stock.dividendYield = Number((sum / stock.price * 100).toFixed(4));
    }
  }
  stock.sources.yahooFinance = stock.price != null ? "OK" : "BRAK DANYCH";
}

// ============================ Finnhub (USA — opcjonalne) ============================
async function finnhubQuote(ticker, stock) {
  if (!KEYS.finnhub) { stock.sources.finnhub = "BRAK KLUCZA"; return; }
  const r = await fetchWithTimeout(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(ticker)}&token=${KEYS.finnhub}`, {}, { source: `Finnhub quote ${ticker}` });
  stock.sources.finnhub = r.ok ? "OK" : (r.status || "BŁĄD");
  if (r.ok && r.data) {
    stock.price = num(r.data.c);
    stock.changePercent = num(r.data.dp);
  } else {
    stock.errors.push(`Finnhub ${ticker}: ${r.error || "brak danych"}`);
  }
}

// ============================ Twelve Data (GPW — opcjonalne) ============================
const LIMITS = { twelveData: { perMinute: 8, used: 0, timestamps: [] } };
async function waitTwelve() {
  const lim = LIMITS.twelveData;
  const now = Date.now();
  lim.timestamps = lim.timestamps.filter(t => now - t < 60000);
  if (lim.timestamps.length >= lim.perMinute) {
    const wait = 60000 - (now - lim.timestamps[0]) + 500;
    await sleep(wait > 0 ? wait : 1000);
    return waitTwelve();
  }
  lim.timestamps.push(now);
}

async function twelveDataGPW(ticker, stock) {
  if (!KEYS.twelveData) { stock.sources.twelveData = "BRAK KLUCZA"; return; }
  const symbol = ticker.replace(/\.WA$/i, "") + ":GPW";
  const apikey = KEYS.twelveData;
  const endpoints = [
    ["quote", `https://api.twelvedata.com/quote?symbol=${encodeURIComponent(symbol)}&apikey=${apikey}`],
    ["rsi", `https://api.twelvedata.com/rsi?symbol=${encodeURIComponent(symbol)}&interval=1day&time_period=14&apikey=${apikey}`],
    ["ema", `https://api.twelvedata.com/ema?symbol=${encodeURIComponent(symbol)}&interval=1day&time_period=200&apikey=${apikey}`]
  ];
  for (const [kind, url] of endpoints) {
    await waitTwelve();
    const r = await fetchWithTimeout(url, {}, { source: `Twelve Data ${kind} ${ticker}` });
    stock.sources[`twelveData_${kind}`] = r.status;
    if (!r.ok) { stock.errors.push(`Twelve Data ${kind} ${ticker}: ${r.error || "brak danych"}`); continue; }
    if (kind === "quote") {
      stock.price = num(r.data?.close ?? r.data?.price);
      stock.changePercent = num(r.data?.percent_change);
    } else if (kind === "rsi") stock.rsi14 = num(r.data?.values?.[0]?.rsi);
    else stock.ema200 = num(r.data?.values?.[0]?.ema);
    await sleep(1000);
  }
  if (stock.price != null && stock.ema200 != null) stock.aboveEma200 = stock.price > stock.ema200;
  stock.sources.twelveData = stock.price != null ? "OK" : "BRAK DANYCH";
}

async function fetchUsdPln() {
  const r = await fetchWithTimeout("https://query1.finance.yahoo.com/v8/finance/chart/USDPLN%3DX?range=1d&interval=1d", {}, { source: "Yahoo Finance USD/PLN" });
  if (!r.ok) return null;
  const root = r.data?.chart?.result?.[0];
  if (!root) return null;
  return num(root.meta?.regularMarketPrice);
}
// ============================ Zapis + main ============================
async function saveToFirebase(payload) {
  const url = `${DB}${FIREBASE_NODE}.json`;
  const resp = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sanitizeForFirebase(payload))
  });
  const text = await resp.text();
  if (!resp.ok) {
    console.error(`❌ Firebase zapis danych rynkowych nieudany: HTTP ${resp.status}`);
    console.error(`   Endpoint: ${url}`);
    console.error(`   Odpowiedź: ${text}`);
    process.exit(1);
  }
  console.log(`✅ Zapisano dane rynkowe do Firebase (${FIREBASE_NODE}), wynik: OK`);
}

async function main() {
  console.log("🚀 Dividend Hub — Market Data — rozpoczęcie");
  console.log(`   🔢 Instrumenty: ${ACTIVE_INSTRUMENTS.length} (GPW=${tickersByMarket('GPW').length}, USA=${tickersByMarket('USA').length})`);
  console.log(`   ⏱️  Limit czasu: ${Math.round(GLOBAL_TIMEOUT_MS / 60000)} min`);

  if (!DB) throw new Error("Brak FIREBASE_DB_URL");

  const stocks = {};
  const providerStatus = {};

  for (const instr of ACTIVE_INSTRUMENTS) {
    checkGlobalTimeout();
    const s = blankStock(instr.ticker, instr.market, instr.currency);
    await yahooFinance(instr.ticker, s);
    await sleep(700);
    if (instr.market === "USA") {
      await finnhubQuote(instr.ticker, s);
      await sleep(700);
    } else {
      await twelveDataGPW(instr.ticker, s);
    }
    const key = KEY_MAP.firebaseKey(instr.ticker);
    stocks[key] = s;
    await sleep(500);
  }

  providerStatus.yahooFinance = "OK";
  providerStatus.finnhub = KEYS.finnhub ? "AKTYWNE" : "BRAK KLUCZA";
  providerStatus.twelveData = KEYS.twelveData ? "AKTYWNE" : "BRAK KLUCZA";

  const fxRate = await fetchUsdPln();
  const fxOk = fxRate != null;
  stocks[FX_KEY] = {
    ticker: "USD/PLN", market: "FX", currency: "PLN", price: fxRate,
    sources: { yahooFinance: fxOk ? "OK" : "BŁĄD" },
    errors: fxOk ? [] : ["Brak kursu USD/PLN"],
    updatedAt: new Date().toISOString()
  };

  const payload = {
    stocks,
    fxRate,
    fxUpdatedAt: fxOk ? new Date().toISOString() : null,
    providerStatus,
    lastRun: new Date().toISOString(),
    activeCount: { usa: tickersByMarket('USA').length, gpw: tickersByMarket('GPW').length, total: ACTIVE_INSTRUMENTS.length },
    sources: { finnhub: !!KEYS.finnhub, twelveData: !!KEYS.twelveData, yahooFinance: true }
  };
  payload[FX_KEY] = stocks[FX_KEY]; // getFxRate() w frontencie czyta marketData['_FX_USD_PLN'].price

  await saveToFirebase(payload);
  const withPrice = Object.values(stocks).filter(s => s.price != null).length;
  console.log(`🏁 Market Data — zakończenie: ${withPrice}/${ACTIVE_INSTRUMENTS.length} instrumentów z ceną (czas: ${Math.round((Date.now() - globalStart) / 1000)}s)`);
}

main().catch(e => {
  console.error(`❌ Market Data — błąd krytyczny: ${e.message}`);
  process.exit(1);
});
