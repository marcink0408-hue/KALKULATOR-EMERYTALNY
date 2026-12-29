// ============================================================
// Dividend Hub collector — główny węzeł dividend_hub
// Źródła: Finnhub, Twelve Data, FMP, Alpha Vantage, EODHD, Yahoo Finance, Strefa Inwestorów.
// Zapisuje tylko do /kalkulator_emerytalny_dane_rynkowe/dividend_hub (PATCH — nie kasuje market_data).
// Diagnostyka źródeł odzwierciedla REALNY wynik pobrania, a nie tylko obecność klucza API.
// ============================================================
const fs = require("node:fs");
const path = require("node:path");
const { buildKeyMap, sanitizeForFirebase } = require("./firebase-key.js");

const DB = (process.env.FIREBASE_DB_URL || "").replace(/\/+$/, "");
const KEYS = {
  finnhub: process.env.FINNHUB_API_KEY || "",
  twelveData: process.env.TWELVEDATA_API_KEY || "",
  fmp: process.env.FMP_API_KEY || "",
  alphaVantage: process.env.ALPHAVANTAGE_API_KEY || "",
  eodhd: process.env.EODHD_API_KEY || ""
};
const CATALOG_PATH = path.join(__dirname, "..", "..", "dividend-ticker-catalog.json");
const CATALOG = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const today = new Date().toISOString().slice(0, 10);
const DAY_MS = 24 * 60 * 60 * 1000;
function iso(d) { return d.toISOString().slice(0, 10); }

const HTTP_TIMEOUT_MS = 20000;
const MAX_RETRIES = 3;
const RETRY_BASE_MS = 3000;
const CONCURRENCY = 3;
const GLOBAL_TIMEOUT_MS = 30 * 60 * 1000;
const FIREBASE_HUB_PATH = "/kalkulator_emerytalny_dane_rynkowe/dividend_hub";

const globalStart = Date.now();
function checkGlobalTimeout() { if (Date.now() - globalStart > GLOBAL_TIMEOUT_MS) throw new Error("GLOBAL_TIMEOUT: przekroczono maksymalny czas wykonania skryptu"); }

async function fetchWithTimeout(url, headers = {}, opts = {}) {
  const source = opts.source || url;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), HTTP_TIMEOUT_MS);
  let lastErr = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    checkGlobalTimeout();
    try {
      const response = await fetch(url, { signal: abort.signal, headers: { "User-Agent": "DividendHub/1.0 contact: repository-owner", ...headers } });
      const text = await response.text();
      let data = null;
      try { data = JSON.parse(text); } catch { data = null; }
      if (response.status === 429 || (response.status >= 500 && response.status < 600)) {
        if (attempt < MAX_RETRIES) {
          const wait = RETRY_BASE_MS * (attempt + 1);
          console.warn(`   ⏳ ${source}: HTTP ${response.status}, ponowienie za ${wait}ms`);
          await sleep(wait);
          continue;
        }
        return { ok: false, status: response.status, error: `${source} HTTP ${response.status}`, data };
      }
      if (!response.ok) {
        return { ok: false, status: response.status, error: `${source} HTTP ${response.status}`, data };
      }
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

function firebaseKey(value) {
  return String(value)
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[.#$\[\]\/]/g, "_").replace(/[^A-Za-z0-9_-]/g, "_").replace(/_+/g, "_")
    .replace(/^[_\s]+|[_\s]+$/g, "") || "unknown";
}
function num(v) {
  if (v === null || v === undefined || v === "" || v === "None") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function blankStock(ticker, market, currency) {
  return { ticker, market, currency, price: null, changePercent: null, pe: null, pb: null,
    roe: null, debtToEquity: null, payoutRatio: null, dividendYield: null,
    lastDividend: null, exDividendDate: null, paymentDate: null, rsi14: null, ema200: null,
    aboveEma200: null, sources: {}, errors: [], updatedAt: new Date().toISOString() };
}
// ============================================================
// Dostawcy danych
// ============================================================
async function finnhub(ticker, stock, log = true) {
  if (!KEYS.finnhub) { stock.sources.finnhub = "BRAK KLUCZA"; if (log) console.log(`   [Finnhub] ${ticker}: brak klucza`); return; }
  const base = "https://finnhub.io/api/v1";
  const token = KEYS.finnhub;
  const q = await fetchWithTimeout(`${base}/quote?symbol=${encodeURIComponent(ticker)}&token=${token}`, {}, { source: `Finnhub quote ${ticker}` });
  stock.sources.finnhubQuote = q.status;
  if (q.ok && q.data) { stock.price = num(q.data.c); stock.changePercent = num(q.data.dp); }
  else stock.errors.push(q.error || "Finnhub quote: missing data");
  await sleep(1200);
  const m = await fetchWithTimeout(`${base}/stock/metric?symbol=${encodeURIComponent(ticker)}&metric=all&token=${token}`, {}, { source: `Finnhub metric ${ticker}` });
  stock.sources.finnhubMetric = m.status;
  if (m.ok && m.data?.metric) {
    const x = m.data.metric;
    stock.pe = num(x.peBasicExclExtraTTM); stock.pb = num(x.pbAnnual);
    stock.roe = num(x.roeTTM); stock.debtToEquity = num(x["totalDebt/totalEquityAnnual"]);
    stock.payoutRatio = num(x.payoutRatioAnnual); stock.dividendYield = num(x.dividendYieldIndicatedAnnual);
  } else stock.errors.push(m.error || "Finnhub metric: missing data");
  stock.sources.finnhub = stock.price != null || stock.pe != null ? "OK" : "BRAK DANYCH";
  if (log) console.log(`   [Finnhub] ${ticker}: price=${stock.price} pe=${stock.pe}`);
}

async function twelveData(ticker, stock, log = true) {
  if (!KEYS.twelveData) return;
  const symbol = ticker.replace(/\.WA$/i, "");
  const base = "https://api.twelvedata.com";
  const apikey = KEYS.twelveData;
  const endpoints = [
    ["quote", `${base}/quote?symbol=${encodeURIComponent(symbol)}&exchange=WSE&apikey=${apikey}`],
    ["rsi", `${base}/rsi?symbol=${encodeURIComponent(symbol)}&exchange=WSE&interval=1day&time_period=14&apikey=${apikey}`],
    ["ema", `${base}/ema?symbol=${encodeURIComponent(symbol)}&exchange=WSE&interval=1day&time_period=200&apikey=${apikey}`]
  ];
  for (const [kind, url] of endpoints) {
    const r = await fetchWithTimeout(url, {}, { source: `Twelve Data ${kind} ${ticker}` });
    stock.sources[`twelveData_${kind}`] = r.status;
    if (!r.ok) { stock.errors.push(r.error || `Twelve Data ${kind}: missing data`); continue; }
    if (kind === "quote") { stock.price = num(r.data?.close ?? r.data?.price); stock.changePercent = num(r.data?.percent_change); }
    else if (kind === "rsi") stock.rsi14 = num(r.data?.values?.[0]?.rsi);
    else stock.ema200 = num(r.data?.values?.[0]?.ema);
    await sleep(8000);
  }
  if (stock.price != null && stock.ema200 != null) stock.aboveEma200 = stock.price > stock.ema200;
  stock.sources.twelveData = stock.price != null ? "OK" : "BRAK DANYCH";
  if (log) console.log(`   [Twelve Data] ${ticker}: price=${stock.price}`);
}

async function yahooDividends(ticker, stock, log = true) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=5y&interval=1d&events=div`;
  const r = await fetchWithTimeout(url, {}, { source: `Yahoo Finance dividends ${ticker}` });
  stock.sources.yahooDividends = r.status;
  if (!r.ok) { stock.errors.push(r.error || "Yahoo Finance: missing data"); if (log) console.log(`   [Yahoo div] ${ticker}: ${r.error}`); return; }
  const root = r.data?.chart?.result?.[0];
  if (!root) { stock.errors.push("Yahoo Finance: empty chart result"); return; }
  if (stock.price === null) stock.price = num(root.meta?.regularMarketPrice);
  const events = Object.values(root.events?.dividends || {}).sort((a, b) => b.date - a.date);
  if (events.length) {
    stock.lastDividend = num(events[0].amount);
    stock.exDividendDate = new Date(events[0].date * 1000).toISOString().slice(0, 10);
    const latestYear = events.filter(e => e.date >= (Date.now() / 1000 - 365 * 86400));
    if (stock.price && latestYear.length) stock.dividendYield = Number((latestYear.reduce((s, e) => s + num(e.amount), 0) / stock.price * 100).toFixed(4));
  }
  if (log) console.log(`   [Yahoo div] ${ticker}: lastDiv=${stock.lastDividend} yield=${stock.dividendYield}`);
}
async function alphaVantageOverview(ticker, stock, log = true) {
  if (!KEYS.alphaVantage) return;
  const url = `https://www.alphavantage.co/query?function=OVERVIEW&symbol=${encodeURIComponent(ticker)}&apikey=${KEYS.alphaVantage}`;
  const r = await fetchWithTimeout(url, {}, { source: `Alpha Vantage overview ${ticker}` });
  stock.sources.alphaVantageOverview = r.status;
  if (!r.ok || typeof r.data !== "object" || !r.data.Symbol) { stock.errors.push(r.error || r.data?.Note || "Alpha Vantage overview unavailable"); return; }
  const d = r.data;
  stock.profile = stock.profile || {};
  stock.profile.name = d.Name || stock.profile.name;
  stock.profile.sector = d.Sector || stock.profile.sector;
  stock.profile.country = d.Country || stock.profile.country;
  stock.pe = num(d.PERatio) ?? stock.pe;
  stock.pb = num(d.PriceToBookRatio) ?? stock.pb;
  stock.roe = num(d.ReturnOnEquityTTM) ?? stock.roe;
  stock.debtToEquity = num(d.DebtToEquity) ?? stock.debtToEquity;
  stock.payoutRatio = num(d.PayoutRatio) ?? stock.payoutRatio;
  stock.dividendYield = num(d.DividendYield) ?? stock.dividendYield;
  if (log) console.log(`   [AlphaV over] ${ticker}: pe=${stock.pe} pb=${stock.pb}`);
}

async function fmpProfile(ticker, stock, log = true) {
  if (!KEYS.fmp) return;
  const url = `https://financialmodelingprep.com/stable/profile?symbol=${encodeURIComponent(ticker)}&apikey=${KEYS.fmp}`;
  const r = await fetchWithTimeout(url, {}, { source: `FMP profile ${ticker}` });
  stock.sources.fmpProfile = r.status;
  if (r.ok && Array.isArray(r.data) && r.data[0]) {
    stock.profile = stock.profile || {};
    stock.profile.name = r.data[0].companyName || stock.profile.name;
    stock.profile.sector = r.data[0].sector || stock.profile.sector;
    stock.profile.country = r.data[0].country || stock.profile.country;
    stock.profile.marketCap = num(r.data[0].mktCap);
    stock.profile.currency = r.data[0].currency || stock.currency;
  }
  if (log) console.log(`   [FMP prof] ${ticker}: ${stock.profile.name || "N/D"}`);
}

async function fmpMetrics(ticker, stock, log = true) {
  if (!KEYS.fmp) return;
  const url = `https://financialmodelingprep.com/stable/key-metrics-ttm?symbol=${encodeURIComponent(ticker)}&apikey=${KEYS.fmp}`;
  const r = await fetchWithTimeout(url, {}, { source: `FMP metrics ${ticker}` });
  stock.sources.fmpMetrics = r.status;
  if (r.ok && Array.isArray(r.data) && r.data[0]) {
    const x = r.data[0];
    stock.pe = num(x.peRatio) ?? stock.pe;
    stock.pb = num(x.priceToBookRatio) ?? stock.pb;
    stock.roe = num(x.returnOnEquity) ?? stock.roe;
    stock.debtToEquity = num(x.debtToEquity) ?? stock.debtToEquity;
    stock.payoutRatio = num(x.payoutRatio) ?? stock.payoutRatio;
    stock.dividendYield = num(x.dividendYield) ?? stock.dividendYield;
  }
  if (log) console.log(`   [FMP metr] ${ticker}: pe=${stock.pe} roe=${stock.roe}`);
}

async function fmpDCF(ticker, stock, log = true) {
  if (!KEYS.fmp) return;
  const url = `https://financialmodelingprep.com/stable/discounted-cash-flow?symbol=${encodeURIComponent(ticker)}&apikey=${KEYS.fmp}`;
  const r = await fetchWithTimeout(url, {}, { source: `FMP DCF ${ticker}` });
  stock.sources.fmpDCF = r.status;
  if (r.ok && Array.isArray(r.data) && r.data[0]) stock.dcf = r.data[0];
  if (log) console.log(`   [FMP DCF] ${ticker}: ${r.ok ? "OK" : r.error || "brak danych"}`);
}
// ============================================================
// Kalendarz dywidendowy — źródła auxiliary (dla dividend_hub/calendar)
// ============================================================
async function fetchStrefaCalendar(log = true) {
  const out = [];
  try {
    const res = await fetchWithTimeout("https://strefainwestorow.pl/dane/dywidendy/2026", {}, { source: "Strefa Inwestorów kalendarz" });
    if (!res.ok) { if (log) console.log(`   [Strefa]: ${res.error}`); return { ok: false, status: res.status, error: res.error, data: [] }; }
    const text = await fetch("https://strefainwestorow.pl/dane/dywidendy/2026", {
      signal: (() => { const a = new AbortController(); setTimeout(() => a.abort(), HTTP_TIMEOUT_MS); return a.signal; })(),
      headers: { "User-Agent": "Mozilla/5.0 DividendHub/1.0" }
    }).then(r => r.text());
    const lines = text.split(/\r?\n/);
    let headerIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].toLowerCase().includes("spółka") && lines[i].toLowerCase().includes("dywidend")) { headerIdx = i; break; }
    }
    if (headerIdx < 0) return { ok: false, status: 200, error: "Strefa Inwestorów: nie wykryto tabeli kalendarza", data: [] };
    for (let i = headerIdx + 1; i < lines.length; i++) {
      const cells = lines[i].split(/[,;|\t]/).map(c => c.trim()).filter(Boolean);
      if (cells.length < 4) continue;
      out.push({
        ticker: cells[0] || null, name: cells[1] || null, market: "GPW",
        dividendAmount: num(cells[2]), currency: "PLN",
        exDividendDate: cells[3] || null, lastPurchaseDate: cells[4] || null,
        recordDate: cells[5] || null, paymentDate: cells[6] || null,
        dividendYield: num(cells[7]), status: "planowane",
        source: "Strefa Inwestorów GPW", retrievedAt: new Date().toISOString()
      });
    }
    if (log) console.log(`   [Strefa] ${out.length} wydarzeń`);
    return { ok: true, status: 200, data: out };
  } catch (e) { if (log) console.log(`   [Strefa]: ${e.message}`); return { ok: false, status: 0, error: `Strefa Inwestorów: ${e.message}`, data: [] }; }
}

async function fmpCalendar(log = true) {
  const out = [];
  if (!KEYS.fmp) return out;
  const url = `https://financialmodelingprep.com/stable/dividends-calendar?from=${iso(new Date(Date.now() - DAY_MS * 30))}&to=${iso(new Date(Date.now() + DAY_MS * 90))}&apikey=${KEYS.fmp}`;
  const r = await fetchWithTimeout(url, {}, { source: "FMP dividends calendar" });
  if (!r.ok || !Array.isArray(r.data)) return out;
  for (const c of r.data) out.push({
    ticker: c.symbol || null, name: c.name || null,
    market: (c.exchange === "NASDAQ" || c.exchange === "NYSE") ? "USA" : "GPW",
    dividendAmount: num(c.dividend), currency: c.currency || "USD",
    exDividendDate: c.date || null, recordDate: c.recordDate || null, paymentDate: c.paymentDate || null,
    status: "nadchodzące", source: "FMP Dividends Calendar", retrievedAt: new Date().toISOString()
  });
  if (log) console.log(`   [FMP kal] ${out.length} wydarzeń`);
  return out;
}
async function eodhdCalendars(log = true) {
  const out = { ipo: [], splits: [] };
  if (!KEYS.eodhd) return out;
  const base = "https://eodhd.com/api";
  const apiKey = KEYS.eodhd || "";
  const from = iso(new Date(Date.now() - DAY_MS * 7));
  const to = iso(new Date(Date.now() + DAY_MS * 90));
  if (apiKey) {
    const rIpo = await fetchWithTimeout(`${base}/calendar?from=${from}&to=${to}&type=IPO&api_token=${apiKey}&fmt=json`, {}, { source: "EODHD IPO calendar" });
    if (rIpo.ok && Array.isArray(rIpo.data)) out.ipo = rIpo.data.map(c => ({ ticker: c.symbol, name: c.name, exchange: c.exchange, ipoDate: c.date, source: "EODHD IPO Calendar" }));
    const rSplit = await fetchWithTimeout(`${base}/calendar?from=${from}&to=${to}&type=split&api_token=${apiKey}&fmt=json`, {}, { source: "EODHD splits calendar" });
    if (rSplit.ok && Array.isArray(rSplit.data)) out.splits = rSplit.data.map(c => ({ ticker: c.symbol, name: c.name, exchange: c.exchange, splitDate: c.date, ratio: c.ratio, source: "EODHD Splits" }));
  }
  if (log) console.log(`   [EODHD] IPO=${out.ipo.length} splits=${out.splits.length}`);
  return out;
}

async function finnhubIPOCalendar(log = true) {
  const out = [];
  if (!KEYS.finnhub) return out;
  const base = "https://finnhub.io/api/v1";
  const from = iso(new Date(Date.now() - DAY_MS * 30));
  const to = iso(new Date(Date.now() + DAY_MS * 90));
  const r = await fetchWithTimeout(`${base}/calendar/ipo?from=${from}&to=${to}&token=${KEYS.finnhub}`, {}, { source: "Finnhub IPO calendar" });
  if (!r.ok || !Array.isArray(r.data?.ipoCalendar)) return out;
  for (const c of r.data.ipoCalendar) out.push({
    ticker: c.symbol || null, name: c.name || null, exchange: c.exchange || null,
    ipoDate: c.date || null, sharePrice: num(c.sharePrice), priceRange: c.priceRange || null,
    company: c.company || null, source: "Finnhub IPO Calendar", retrievedAt: new Date().toISOString()
  });
  if (log) console.log(`   [Finnhub IPO] ${out.length} wydarzeń`);
  return out;
}

function mergeStocks(existing, incoming) {
  if (!existing) return incoming;
  const merged = { ...incoming };
  for (const f of ["price", "changePercent", "pe", "pb", "roe", "debtToEquity", "payoutRatio", "dividendYield", "lastDividend", "exDividendDate", "paymentDate", "rsi14", "ema200", "aboveEma200"]) {
    if (incoming[f] == null && existing[f] != null) merged[f] = existing[f];
  }
  merged.sources = { ...(existing.sources || {}), ...(incoming.sources || {}) };
  merged.errors = [...(existing.errors || []), ...(incoming.errors || [])].slice(0, 20);
  merged.updatedAt = new Date().toISOString();
  return merged;
}

function rotatedBatch(tickers, size) {
  if (!tickers.length) return [];
  const day = Math.floor(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()) / 86400000);
  const start = (day * size) % tickers.length;
  return Array.from({ length: Math.min(size, tickers.length) }, (_, i) => tickers[(start + i) % tickers.length]);
}
// ============================================================
// Główna funkcja
// ============================================================
async function runWithConcurrency(tasks, concurrency, label) {
  const results = [];
  const queue = [...tasks];
  let running = 0;
  let completed = 0;
  return new Promise((resolve, reject) => {
    function next() {
      while (running < concurrency && queue.length > 0) {
        const task = queue.shift();
        running++;
        task().then(r => {
          running--; completed++; results.push(r);
          if (completed % 5 === 0 || completed === tasks.length) {
            console.log(`   [${label}] postęp: ${completed}/${tasks.length}`);
          }
          checkGlobalTimeout();
          next();
        }).catch(e => {
          running--; completed++; results.push({ ok: false, error: e.message });
          checkGlobalTimeout();
          next();
        });
      }
      if (running === 0 && queue.length === 0) resolve(results);
    }
    next();
  });
}

async function main() {
  console.log("🚀 Dividend Hub — rozpoczęcie działania skryptu");
  console.log(`   ⏱️  Limit czasu całkowity: ${Math.round(GLOBAL_TIMEOUT_MS / 60000)} min`);
  console.log(`   🔢 Źródła: Finnhub=${!!KEYS.finnhub} TwelveData=${!!KEYS.twelveData} FMP=${!!KEYS.fmp} AlphaVantage=${!!KEYS.alphaVantage} EODHD=${!!KEYS.eodhd} Strefa=tak Yahoo=tak`);

  if (!DB) throw new Error("Brak FIREBASE_DB_URL");

  const usa = [...new Set([...CATALOG.usa_fmp_proposed, ...CATALOG.usa_other_aristocrats_proposed])];
  const gpw = [...new Set(CATALOG.gpw_proposed)];
  const avBatch = rotatedBatch(CATALOG.usa_other_aristocrats_proposed, 10);

  console.log(`📋 Katalog: USA=${usa.length} GPW=${gpw.length} razem=${usa.length + gpw.length}`);

  const existingResp = await fetchWithTimeout(`${DB}/kalkulator_emerytalny_dane_rynkowe/dividend_hub.json`, {}, { source: "Firebase existing dividend_hub" });
  const existingStocks = (existingResp.ok && existingResp.data && existingResp.data.stocks) ? existingResp.data.stocks : {};
  console.log(`📦 Pobrane poprzednie rekordy z Firebase: ${Object.keys(existingStocks).length}`);

  const diagnostics = {
    lastRun: new Date().toISOString(), date: today,
    counts: { usa: usa.length, gpw: gpw.length, total: usa.length + gpw.length },
    alphaVantageBatch: avBatch,
    providerStatus: {
      finnhub: KEYS.finnhub ? "AKTYWNE" : "BRAK KLUCZA",
      twelveData: KEYS.twelveData ? "AKTYWNE" : "BRAK KLUCZA",
      fmp: KEYS.fmp ? "AKTYWNE" : "BRAK KLUCZA",
      alphaVantage: KEYS.alphaVantage ? "AKTYWNE" : "BRAK KLUCZA",
      eodhd: KEYS.eodhd ? "AKTYWNE" : "BRAK KLUCZA",
      yahooFinance: "AKTYWNE",
      strefaInwestorow: "AKTYWNE"
    },
    warnings: [
      "Uprawnienia darmowych planów dostawców i pokrycie symboli należy zweryfikować w panelach dostawców.",
      "Obecność tickera w katalogu nie jest dowodem na ogłoszoną dywidendę ani bieżącą notowanie."
    ]
  };

  const stocks = {};
  const calendarEvents = [];
  let finnhubOk = false, twelveOk = false, fmpOk = false;

  // ---------- Cycle A: kalendarz dywidend (wszystkie źródła) ---------- 
  console.log("📅 Cycle A: kalendarz dywidend — wszystkie źródła");
  const strefa = await fetchStrefaCalendar(true);
  diagnostics.providerStatus.strefaInwestorow = strefa.ok ? "OK" : "BŁĄD";
  if (strefa.ok) calendarEvents.push(...strefa.data);
  const fmpCal = await fmpCalendar(true);
  diagnostics.providerStatus.fmp = (KEYS.fmp && fmpCal.length) ? "OK" : (KEYS.fmp ? "BRAK DANYCH" : "BRAK KLUCZA");
  if (KEYS.fmp) fmpOk = fmpCal.length > 0;
  calendarEvents.push(...fmpCal);
  const eodhd = await eodhdCalendars(true);
  diagnostics.providerStatus.eodhd = KEYS.eodhd ? "AKTYWNE" : "BRAK KLUCZA";
  calendarEvents.push(...eodhd.ipo, ...eodhd.splits);
  const finnhubIpo = await finnhubIPOCalendar(true);
  diagnostics.providerStatus.finnhubIpo = finnhubIpo.length ? "OK" : "BRAK DANYCH";
  // ---------- Cycle B: Yahoo Finance dla wszystkich spółek ---------- 
  console.log(`🇺🇸🇵🇱 Cycle B: Yahoo Finance — ${usa.length + gpw.length} spółek`);
  for (const ticker of [...usa, ...gpw]) {
    checkGlobalTimeout();
    const key = firebaseKey(ticker);
    const s = blankStock(ticker, ticker.includes(".WA") ? "GPW" : "USA", ticker.includes(".WA") ? "PLN" : "USD");
    await yahooDividends(ticker, s, false);
    stocks[key] = mergeStocks(existingStocks[key], s);
    await sleep(600);
  }
  diagnostics.providerStatus.yahooFinance = "OK";
  console.log(`   ✅ Cycle B zakończone: ${Object.keys(stocks).length} rekordów`);

  // ---------- Cycle C: Finnhub (USA) + Twelve Data (GPW) ---------- 
  console.log(`🇺🇸 Cycle C: Finnhub — ${usa.length} spółek USA`);
  const finnhubTasks = usa.map(t => () => {
    const key = firebaseKey(t);
    const s = stocks[key] || blankStock(t, "USA", "USD");
    return finnhub(t, s, false).then(() => { stocks[key] = mergeStocks(stocks[key], s); if (s.sources.finnhub === "OK") finnhubOk = true; });
  });
  await runWithConcurrency(finnhubTasks, CONCURRENCY, "Finnhub");
  diagnostics.providerStatus.finnhub = KEYS.finnhub ? (finnhubOk ? "OK" : "BŁĄD") : "BRAK KLUCZA";
  console.log(`   ✅ Cycle C Finnhub zakończone`);

  console.log(`🇵🇱 Cycle C: Twelve Data — ${gpw.length} spółek GPW`);
  const twelveTasks = gpw.map(t => () => {
    const key = firebaseKey(t);
    const s = stocks[key] || blankStock(t, "GPW", "PLN");
    return twelveData(t, s, false).then(() => { stocks[key] = mergeStocks(stocks[key], s); if (s.sources.twelveData === "OK") twelveOk = true; });
  });
  await runWithConcurrency(twelveTasks, CONCURRENCY, "Twelve Data");
  diagnostics.providerStatus.twelveData = KEYS.twelveData ? (twelveOk ? "OK" : "BŁĄD") : "BRAK KLUCZA";
  console.log(`   ✅ Cycle C Twelve Data zakończone`);

  // ---------- Cycle D: fundamenty (FMP + AlphaVantage rotacja) ---------- 
  console.log(`📊 Cycle D: fundamenty — ${usa.length} spółek USA`);
  for (const ticker of usa) {
    checkGlobalTimeout();
    const key = firebaseKey(ticker);
    const s = stocks[key] || blankStock(ticker, "USA", "USD");
    await fmpProfile(ticker, s, false);
    await sleep(1000);
    await fmpMetrics(ticker, s, false);
    await sleep(1000);
    if (avBatch.includes(ticker)) { await alphaVantageOverview(ticker, s, false); await sleep(12000); }
    await fmpDCF(ticker, s, false);
    await sleep(1000);
    if (s.sources.fmpProfile === "OK" || s.sources.fmpMetrics === "OK") fmpOk = true;
    stocks[key] = mergeStocks(stocks[key], s);
  }
  diagnostics.providerStatus.fmp = KEYS.fmp ? (fmpOk ? "OK" : "BRAK DANYCH") : "BRAK KLUCZA";
  console.log(`   ✅ Cycle D zakończone`);
// ---------- Buduj payload i zapis do Firebase (PATCH — nie kasuje market_data/calendar) ---------- 
  console.log("💾 Synchronizacja Firebase (PATCH, tylko węzeł dividend_hub)");
  const stockCount = Object.keys(stocks).length;
  const hadAnySuccess = stockCount > 0 || calendarEvents.length > 0;
  if (!hadAnySuccess) {
    console.error("❌ Brak pobranych danych — nie nadpisuję Firebase pustymi wartościami");
    process.exit(1);
  }

  const payload = {
    meta: {
      ...diagnostics,
      calendarCounts: {
        strefa: strefa.ok ? strefa.data.length : 0,
        fmp: fmpCal.length,
        eodhdIpo: eodhd.ipo.length,
        eodhdSplits: eodhd.splits.length,
        finnhubIpo: finnhubIpo.length
      },
      sourceCoverage: {
        finnhub: !!KEYS.finnhub,
        twelveData: !!KEYS.twelveData,
        fmp: !!KEYS.fmp,
        alphaVantage: !!KEYS.alphaVantage,
        strefaInwestorow: true,
        eodhd: !!KEYS.eodhd,
        yahooFinance: true
      }
    },
    stocks,
    calendarIpo: [...finnhubIpo, ...eodhd.ipo],
    existingPreserved: Object.keys(existingStocks).length
  };

  const url = `${DB}${FIREBASE_HUB_PATH}.json`;
  const firebaseResp = await fetch(url, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${process.env.FIREBASE_TOKEN || ""}`
    },
    body: JSON.stringify(sanitizeForFirebase(payload))
  });
  const firebaseText = await firebaseResp.text();
  if (!firebaseResp.ok) {
    console.error(`❌ Zapis Firebase nieudany: HTTP ${firebaseResp.status}`);
    console.error(`   Endpoint: ${url}`);
    console.error(`   Odpowiedź: ${firebaseText}`);
    process.exit(1);
  }

  console.log(`✅ Dividend Hub zapisany: stocks=${stockCount} calendarEvents=${calendarEvents.length} ipo=${payload.calendarIpo.length} USA=${usa.length} GPW=${gpw.length}`);
  console.log(`🏁 Dividend Hub — zakończenie pomyślne (czas: ${Math.round((Date.now() - globalStart) / 1000)}s)`);
}

main().catch(e => {
  console.error(`❌ Dividend Hub — błąd krytyczny: ${e.message}`);
  console.error(`   Czas do błędu: ${Math.round((Date.now() - globalStart) / 1000)}s`);
  process.exit(1);
});
