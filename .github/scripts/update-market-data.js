/**
 * Dividend Hub — Aktualizacja danych rynkowych (market_data)
 * Źródła: Finnhub (USA), Twelve Data (GPW), Yahoo Finance (USD/PLN)
 * Zapisuje do: /kalkulator_emerytalny_dane_rynkowe/dividend_hub/market_data
 * Ograniczenia: Finnhub 60/min, Twelve Data 8/min. Każdy dostawca ma własny limiter.
 */
const fs = require("node:fs");
const path = require("node:path");

const DB = (process.env.FIREBASE_DB_URL || "").replace(/\/+$/, "");
const FIREBASE_TOKEN = process.env.FIREBASE_TOKEN || "";
const KEYS = {
  finnhub: process.env.FINNHUB_API_KEY || "",
  twelveData: process.env.TWELVEDATA_API_KEY || ""
};

// === KONFIGURACJA AKTYWNYCH SPÓŁEK (24: 12 USA + 12 GPW) ===
const ACTIVE_USA = ["CVX","MDT","NEE","PG","MCD","KO","JNJ","ABBV","ABT","XOM","ADP","PEP"];
const ACTIVE_GPW = ["NEU.WA","ACP.WA","ABS.WA","BDX.WA","ASE.WA","KTY.WA","DOM.WA","GPW.WA","PKO.WA","PEO.WA","PZU.WA","KGH.WA"];
const NAME_MAP = {
  "CVX":"Chevron","MDT":"Medtronic","NEE":"NextEra Energy","PG":"Procter & Gamble","MCD":"McDonald's","KO":"Coca-Cola",
  "JNJ":"Johnson & Johnson","ABBV":"AbbVie","ABT":"Abbott Laboratories","XOM":"ExxonMobil","ADP":"Automatic Data Processing","PEP":"PepsiCo",
  "NEU.WA":"Neuca","ACP.WA":"Asseco Poland","ABS.WA":"Asseco Business Solutions","BDX.WA":"Budimex","ASE.WA":"Asseco SEE","KTY.WA":"Grupa Kęty",
  "DOM.WA":"Dom Development","GPW.WA":"Giełda Papierów Wartościowych","PKO.WA":"PKO Bank Polski","PEO.WA":"PEO","PZU.WA":"PZU","KGH.WA":"KGHM"
};

// === LIMITY DOSTAWCÓW ===
const LIMITS = {
  finnhub: { perMinute: 60, perDay: 0, used: 0, resetAt: 0 },
  twelveData: { perMinute: 8, perDay: 800, used: 0, resetAt: 0 }
};
const HTTP_TIMEOUT_MS = 20000;
const MAX_RETRIES = 3;
const RETRY_BASE_MS = 3000;
const GLOBAL_TIMEOUT_MS = 35 * 60 * 1000;
const FIREBASE_PATH = "/kalkulator_emerytalny_dane_rynkowe/dividend_hub/market_data";

const globalStart = Date.now();
function checkGlobalTimeout() {
  if (Date.now() - globalStart > GLOBAL_TIMEOUT_MS) throw new Error("GLOBAL_TIMEOUT: przekroczono limit czasu skryptu");
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

// === HTTP z timeoutem, AbortController, retry, obsługa 429/5xx ===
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
        console.error(`   ⛔ ${source}: HTTP ${response.status} – brak uprawnień / niewłaściwy plan. Pomijam dostawcę.`);
        return { ok: false, status: response.status, error: `${source} HTTP ${response.status}`, data };
      }
      if (!response.ok) return { ok: false, status: response.status, error: `${source} HTTP ${response.status}`, data };
      return { ok: true, status: response.status, data };
    } catch (e) {
      lastErr = e;
      if (e.name === "AbortError") return { ok: false, status: 0, error: `${source}: timeout ${HTTP_TIMEOUT_MS}ms`, data: null };
      if (attempt < MAX_RETRIES) { await sleep(RETRY_BASE_MS * (attempt + 1)); continue; }
      return { ok: false, status: 0, error: `${source}: ${e.message}`, data: null };
    } finally { clearTimeout(timer); }
  }
  return { ok: false, status: 0, error: lastErr ? lastErr.message : `${source}: nieznany błąd`, data: null };
}

// === Rate limiter per dostawca ===
class RateLimiter {
  constructor(name, perMinute) {
    this.name = name;
    this.perMinute = perMinute;
    this.timestamps = [];
  }
  async wait() {
    const now = Date.now();
    this.timestamps = this.timestamps.filter(t => now - t < 60000);
    if (this.timestamps.length >= this.perMinute) {
      const wait = 60000 - (now - this.timestamps[0]) + 500;
      console.warn(`   ⏳ ${this.name}: limit ${this.perMinute}/min, czekam ${wait}ms`);
      await sleep(wait > 0 ? wait : 1000);
      return this.wait();
    }
    this.timestamps.push(now);
  }
}
const limiterFinnhub = new RateLimiter("Finnhub", LIMITS.finnhub.perMinute);
const limiterTwelve = new RateLimiter("Twelve Data", LIMITS.twelveData.perMinute);

function firebaseKey(ticker) {
  return String(ticker).replace(/\./g, "_").replace(/[.#$[\]]/g, "_").replace(/[^A-Za-z0-9_-]/g, "_").replace(/_+/g, "_") || "unknown";
}
function num(v) {
  if (v === null || v === undefined || v === "" || v === "None") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function blankStock(ticker, market, currency) {
  return { ticker, market, currency, price: null, changePercent: null, rsi14: null, ema200: null,
    aboveEma200: null, lastDividend: null, exDividendDate: null, dividendYield: null,
    sources: {}, errors: [], updatedAt: new Date().toISOString() };
}

// === Finnhub: USA quote ===
async function finnhubQuote(ticker, stock) {
  if (!KEYS.finnhub) { stock.sources.finnhub = "NO_KEY"; return; }
  await limiterFinnhub.wait();
  const r = await fetchWithTimeout(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(ticker)}&token=${KEYS.finnhub}`, {}, { source: `Finnhub quote ${ticker}` });
  stock.sources.finnhubQuote = r.status;
  if (r.ok && r.data) {
    stock.price = num(r.data.c);
    stock.changePercent = num(r.data.dp);
    stock.sources.finnhub = "OK";
  } else {
    stock.errors.push(r.error || "Finnhub quote: missing data");
    stock.sources.finnhub = r.status || "ERR";
  }
}

// === Twelve Data: GPW quote, RSI14, EMA200 ===
async function twelveDataGPW(ticker, stock) {
  if (!KEYS.twelveData) { stock.sources.twelveData = "NO_KEY"; return; }
  const symbol = ticker.replace(/\.WA$/i, "") + ":GPW";
  const apikey = KEYS.twelveData;
  const endpoints = [
    ["quote", `https://api.twelvedata.com/quote?symbol=${encodeURIComponent(symbol)}&apikey=${apikey}`],
    ["rsi", `https://api.twelvedata.com/rsi?symbol=${encodeURIComponent(symbol)}&interval=1day&time_period=14&apikey=${apikey}`],
    ["ema", `https://api.twelvedata.com/ema?symbol=${encodeURIComponent(symbol)}&interval=1day&time_period=200&apikey=${apikey}`]
  ];
  for (const [kind, url] of endpoints) {
    await limiterTwelve.wait();
    const r = await fetchWithTimeout(url, {}, { source: `Twelve Data ${kind} ${ticker}` });
    stock.sources[`twelveData_${kind}`] = r.status;
    if (!r.ok) { stock.errors.push(r.error || `Twelve Data ${kind}: missing data`); continue; }
    if (kind === "quote") { stock.price = num(r.data?.close ?? r.data?.price); stock.changePercent = num(r.data?.percent_change); }
    else if (kind === "rsi") stock.rsi14 = num(r.data?.values?.[0]?.rsi);
    else stock.ema200 = num(r.data?.values?.[0]?.ema);
    await sleep(1000);
  }
  if (stock.price !== null && stock.ema200 !== null) stock.aboveEma200 = stock.price > stock.ema200;
  stock.sources.twelveData = "OK";
}

// === Yahoo Finance: USD/PLN ===
async function fetchUsdPln() {
  const url = "https://query1.finance.yahoo.com/v8/finance/chart/USDPLN%3DX?range=1d&interval=1d";
  const r = await fetchWithTimeout(url, {}, { source: "Yahoo Finance USD/PLN" });
  if (!r.ok) return null;
  const root = r.data?.chart?.result?.[0];
  if (!root) return null;
  return num(root.meta?.regularMarketPrice);
}

// === Zapis do Firebase (podwęzeł market_data) ===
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
  console.log(`✅ Zapisano dane rynkowe do Firebase (${FIREBASE_PATH}), wynik: OK`);
}

async function main() {
  console.log("🚀 Dividend Hub — Market Data — rozpoczęcie");
  console.log(`   🔢 Aktywne: USA=${ACTIVE_USA.length} GPW=${ACTIVE_GPW.length} razem=${ACTIVE_USA.length + ACTIVE_GPW.length}`);
  console.log(`   ⏱️  Limit czasu: ${Math.round(GLOBAL_TIMEOUT_MS/60000)} min`);

  if (!DB) throw new Error("Brak FIREBASE_DB_URL");

  const stocks = {};
  const providerStatus = {};

  // --- USA z Finnhub ---
  console.log(`🇺🇸 USA: Finnhub quote — ${ACTIVE_USA.length} spółek`);
  for (const ticker of ACTIVE_USA) {
    checkGlobalTimeout();
    const s = blankStock(ticker, "USA", "USD");
    await finnhubQuote(ticker, s);
    stocks[firebaseKey(ticker)] = s;
    await sleep(1200); // Finnhub ~60/min = co 1s
  }
  providerStatus.finnhub = KEYS.finnhub ? "OK" : "NO_KEY";
  console.log(`   ✅ Finnhub USA zakończone`);

  // --- GPW z Twelve Data ---
  console.log(`🇵🇱 GPW: Twelve Data quote+RSI14+EMA200 — ${ACTIVE_GPW.length} spółek`);
  for (const ticker of ACTIVE_GPW) {
    checkGlobalTimeout();
    const s = blankStock(ticker, "GPW", "PLN");
    await twelveDataGPW(ticker, s);
    stocks[firebaseKey(ticker)] = s;
  }
  providerStatus.twelveData = KEYS.twelveData ? "OK" : "NO_KEY";
  console.log(`   ✅ Twelve Data GPW zakończone`);

  // --- USD/PLN ---
  console.log("💱 USD/PLN: Yahoo Finance");
  const fxRate = await fetchUsdPln();
  providerStatus.yahooFinance = fxRate != null ? "OK" : "ERR";
  console.log(`   💱 Kurs USD/PLN: ${fxRate ?? "brak danych"}`);

  const payload = {
    stocks,
    fxRate,
    fxUpdatedAt: fxRate ? new Date().toISOString() : null,
    providerStatus,
    lastRun: new Date().toISOString(),
    activeCount: { usa: ACTIVE_USA.length, gpw: ACTIVE_GPW.length, total: ACTIVE_USA.length + ACTIVE_GPW.length },
    sources: {
      finnhub: !!KEYS.finnhub,
      twelveData: !!KEYS.twelveData,
      yahooFinance: true
    }
  };

  await saveToFirebase(payload);
  console.log(`🏁 Market Data — zakończenie (czas: ${Math.round((Date.now()-globalStart)/1000)}s)`);
}

main().catch(e => {
  console.error(`❌ Market Data — błąd krytyczny: ${e.message}`);
  process.exit(1);
});
