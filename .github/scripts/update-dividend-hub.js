/**
 * Dividend Hub collector — Node.js 20+
 * Naprawione: timeouty, retry, kontrolowana kolejka, logowanie postępu,
 * globalny limit czasu, bezpieczne klucze Firebase, zachowanie poprzednich danych.
 * Zapisuje tylko do /kalkulator_emerytalny_dane_rynkowe/dividend_hub.
 */
const fs = require("node:fs");
const path = require("node:path");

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

// ============================================================
// Konfiguracja timeoutów i limitów
// ============================================================
const HTTP_TIMEOUT_MS = 20000;      // 20 s na pojedyncze żądanie
const MAX_RETRIES = 3;              // maksymalna liczba ponowień
const RETRY_BASE_MS = 3000;         // baza backoffu
const CONCURRENCY = 3;              // liczba równoległych zapytań do jednego dostawcy
const GLOBAL_TIMEOUT_MS = 30 * 60 * 1000; // 30 min limit całego procesu
const FIREBASE_PATH = "/kalkulator_emerytalny_dane_rynkowe/dividend_hub";

// Globalny timer — wymuszamy zakończenie nawet jeśli któryś dostawca zawiesi sieć
const globalStart = Date.now();
function checkGlobalTimeout() {
  if (Date.now() - globalStart > GLOBAL_TIMEOUT_MS) {
    throw new Error("GLOBAL_TIMEOUT: przekroczono maksymalny czas wykonania skryptu");
  }
}

// ============================================================
// HTTP z timeoutem, AbortController, retry i obsługą 429/5xx
// ============================================================
async function fetchWithTimeout(url, headers = {}, opts = {}) {
  const source = opts.source || url;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), HTTP_TIMEOUT_MS);
  let lastErr = null;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    checkGlobalTimeout();
    try {
      const response = await fetch(url, {
        signal: abort.signal,
        headers: { "User-Agent": "DividendHub/1.0 contact: repository-owner", ...headers }
      });
      const text = await response.text();
      let data = null;
      try { data = JSON.parse(text); } catch { data = null; }

      if (response.status === 429 || (response.status >= 500 && response.status < 600)) {
        if (attempt < MAX_RETRIES) {
          const wait = RETRY_BASE_MS * (attempt + 1);
          console.warn(`   ⏳ ${source}: HTTP ${response.status}, ponowienie za ${wait}ms (${attempt + 1}/${MAX_RETRIES})`);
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
      if (e.name === "AbortError") {
        return { ok: false, status: 0, error: `${source}: timeout po ${HTTP_TIMEOUT_MS}ms`, data: null };
      }
      if (attempt < MAX_RETRIES) {
        const wait = RETRY_BASE_MS * (attempt + 1);
        console.warn(`   ⏳ ${source}: błąd sieci (${e.message}), ponowienie za ${wait}ms`);
        await sleep(wait);
        continue;
      }
      return { ok: false, status: 0, error: `${source}: ${e.message}`, data: null };
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, status: 0, error: lastErr ? lastErr.message : `${source}: nieznany błąd`, data: null };
}

function firebaseKey(value) {
  return String(value)
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[.#$[\]]/g, "_").replace(/[^A-Za-z0-9_-]/g, "_").replace(/_+/g, "_")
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
// Dostawcy danych (zachowani wszyscy: Finnhub, Twelve Data, Yahoo, FMP, Alpha Vantage, EODHD, Strefa)
// ============================================================

async function finnhub(ticker, stock, log = true) {
  if (!KEYS.finnhub) { stock.sources.finnhub = "NO_KEY"; if (log) console.log(`   [Finnhub] ${ticker}: brak klucza`); return; }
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

  await sleep(1200);
  const prof = await fetchWithTimeout(`${base}/stock/profile2?symbol=${encodeURIComponent(ticker)}&token=${token}`, {}, { source: `Finnhub profile ${ticker}` });
  stock.sources.finnhubProfile = prof.status;
  if (prof.ok && prof.data) stock.profile = prof.data;

  await sleep(1200);
  const rec = await fetchWithTimeout(`${base}/stock/recommendation?symbol=${encodeURIComponent(ticker)}&token=${token}`, {}, { source: `Finnhub recommendation ${ticker}` });
  stock.sources.finnhubRecommendation = rec.status;
  if (rec.ok && Array.isArray(rec.data) && rec.data.length) stock.recommendation = rec.data[0];

  await sleep(1200);
  const fin = await fetchWithTimeout(`${base}/stock/financials-reported?symbol=${encodeURIComponent(ticker)}&token=${token}`, {}, { source: `Finnhub financials ${ticker}` });
  stock.sources.finnhubFinancials = fin.status;
  if (fin.ok && fin.data) stock.financialsReported = fin.data;

  await sleep(1200);
  const peers = await fetchWithTimeout(`${base}/stock/peers?symbol=${encodeURIComponent(ticker)}&token=${token}`, {}, { source: `Finnhub peers ${ticker}` });
  stock.sources.finnhubPeers = peers.status;
  if (peers.ok && Array.isArray(peers.data)) stock.peers = peers.data;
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
    await sleep(8000); // pacing Twelve Data
  }
  if (stock.price !== null && stock.ema200 !== null) stock.aboveEma200 = stock.price > stock.ema200;
  if (log) console.log(`   [Twelve Data] ${ticker}: price=${stock.price} rsi14=${stock.rsi14} ema200=${stock.ema200}`);
}

async function eodhdCalendars(log = true) {
  const out = { earnings: [], ipo: [], splits: [] };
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

async function alphaVantageDividends(ticker, stock, log = true) {
  if (!KEYS.alphaVantage) return;
  const url = `https://www.alphavantage.co/query?function=DIVIDENDS&symbol=${encodeURIComponent(ticker)}&apikey=${KEYS.alphaVantage}`;
  const r = await fetchWithTimeout(url, {}, { source: `Alpha Vantage dividends ${ticker}` });
  stock.sources.alphaVantageDividends = r.status;
  if (!r.ok || !Array.isArray(r.data?.data)) { stock.errors.push(r.error || r.data?.Note || r.data?.Information || "Alpha Vantage dividends unavailable"); return; }
  const rows = r.data.data.filter(x => x.ex_dividend_date).sort((a, b) => b.ex_dividend_date.localeCompare(a.ex_dividend_date));
  if (rows.length) {
    stock.exDividendDate = rows[0].ex_dividend_date;
    stock.paymentDate = rows[0].payment_date || null;
    stock.lastDividend = num(rows[0].amount);
  }
  if (log) console.log(`   [AlphaV div] ${ticker}: lastDiv=${stock.lastDividend}`);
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
  stock.profile.industry = d.Industry || stock.profile.industry;
  stock.profile.country = d.Country || stock.profile.country;
  stock.pe = num(d.PERatio) ?? stock.pe;
  stock.pb = num(d.PriceToBookRatio) ?? stock.pb;
  stock.roe = num(d.ReturnOnEquityTTM) ?? stock.roe;
  stock.debtToEquity = num(d.DebtToEquity) ?? stock.debtToEquity;
  stock.payoutRatio = num(d.PayoutRatio) ?? stock.payoutRatio;
  stock.dividendYield = num(d.DividendYield) ?? stock.dividendYield;
  if (log) console.log(`   [AlphaV over] ${ticker}: pe=${stock.pe} pb=${stock.pb}`);
}

async function fmpDividends(ticker, stock, log = true) {
  if (!KEYS.fmp) return;
  const url = `https://financialmodelingprep.com/stable/dividends?symbol=${encodeURIComponent(ticker)}&apikey=${KEYS.fmp}`;
  const r = await fetchWithTimeout(url, {}, { source: `FMP dividends ${ticker}` });
  stock.sources.fmpDividends = r.status;
  const rows = Array.isArray(r.data) ? r.data : [];
  if (!r.ok || !rows.length) { stock.errors.push(r.error || "FMP dividends unavailable for this symbol/plan"); return; }
  const sorted = rows.filter(x => x.date).sort((a, b) => b.date.localeCompare(a.date));
  if (sorted.length) {
    stock.exDividendDate = sorted[0].date;
    stock.paymentDate = sorted[0].paymentDate || null;
    stock.lastDividend = num(sorted[0].dividend ?? sorted[0].adjDividend);
  }
  if (log) console.log(`   [FMP div] ${ticker}: lastDiv=${stock.lastDividend}`);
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
    stock.profile.industry = r.data[0].industry || stock.profile.industry;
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

async function yahooPriceHistory(ticker, stock, log = true) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=1y&interval=1d`;
  const r = await fetchWithTimeout(url, {}, { source: `Yahoo Finance price ${ticker}` });
  stock.sources.yahooPrice = r.status;
  if (!r.ok) { if (log) console.log(`   [Yahoo price] ${ticker}: ${r.error}`); return; }
  const root = r.data?.chart?.result?.[0];
  if (!root) return;
  if (stock.price === null) stock.price = num(root.meta?.regularMarketPrice);
  stock.changePercent = num(root.meta?.regularMarketChangePercent ?? root.meta?.regularMarketChange);
  if (log) console.log(`   [Yahoo price] ${ticker}: price=${stock.price} change=${stock.changePercent}`);
}

async function fetchStrefaCalendar(log = true) {
  const out = [];
  try {
    const res = await fetchWithTimeout("https://strefainwestorow.pl/dane/dywidendy/2026", {}, { source: "Strefa Inwestorów kalendarz" });
    if (!res.ok) { if (log) console.log(`   [Strefa]: ${res.error}`); return { ok: false, status: res.status, error: res.error, data: [] }; }
    // fetchWithTimeout zwraca już sparsowane dane, ale Strefa zwraca HTML -> pobierz tekst ręcznie
    const textRes = await fetch("https://strefainwestorow.pl/dane/dywidendy/2026", {
      signal: (() => { const a = new AbortController(); setTimeout(() => a.abort(), HTTP_TIMEOUT_MS); return a.signal; })(),
      headers: { "User-Agent": "Mozilla/5.0 DividendHub/1.0" }
    });
    const text = await textRes.text();
    const lines = text.split(/\r?\n/);
    let headerIdx = -1;
    for (let i = 0; i < lines.length; i++) { if (lines[i].toLowerCase().includes("spółka") && lines[i].toLowerCase().includes("dywidend")) { headerIdx = i; break; } }
    if (headerIdx < 0) return { ok: false, status: 200, error: "Strefa Inwestorów: nie wykryto tabeli kalendarza", data: [] };
    for (let i = headerIdx + 1; i < lines.length; i++) {
      const cells = lines[i].split(/[,;|\t]/).map(c => c.trim()).filter(Boolean);
      if (cells.length < 4) continue;
      out.push({ ticker: cells[0] || null, name: cells[1] || null, market: "GPW", dividendAmount: num(cells[2]), currency: "PLN", exDividendDate: cells[3] || null, lastPurchaseDate: cells[4] || null, recordDate: cells[5] || null, paymentDate: cells[6] || null, dividendYield: num(cells[7]), status: "planowane", source: "Strefa Inwestorów GPW", retrievedAt: new Date().toISOString() });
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
  for (const c of r.data) out.push({ ticker: c.symbol || null, name: c.name || null, market: (c.exchange === "NASDAQ" || c.exchange === "NYSE") ? "USA" : "GPW", dividendAmount: num(c.dividend), currency: c.currency || "USD", exDividendDate: c.date || null, recordDate: c.recordDate || null, paymentDate: c.paymentDate || null, status: "nadchodzące", source: "FMP Dividends Calendar", retrievedAt: new Date().toISOString() });
  if (log) console.log(`   [FMP kal] ${out.length} wydarzeń`);
  return out;
}

function mergeStocks(existing, incoming) {
  if (!existing) return incoming;
  const merged = { ...incoming };
  for (const f of ["price", "changePercent", "pe", "pb", "roe", "debtToEquity", "payoutRatio", "dividendYield", "lastDividend", "exDividendDate", "paymentDate", "rsi14", "ema200", "aboveEma200"]) { if (incoming[f] == null && existing[f] != null) merged[f] = existing[f]; }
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

  // Pobierz poprzednie dane z Firebase (zachowanie przy błędzie)
  const existingResp = await fetchWithTimeout(`${DB}/kalkulator_emerytalny_dane_rynkowe/dividend_hub.json`, {}, { source: "Firebase existing dividend_hub" });
  const existingStocks = (existingResp.ok && existingResp.data && existingResp.data.stocks) ? existingResp.data.stocks : {};
  console.log(`📦 Pobrane poprzednie rekordy z Firebase: ${Object.keys(existingStocks).length}`);

  const diagnostics = {
    lastRun: new Date().toISOString(), date: today,
    counts: { usa: usa.length, gpw: gpw.length, total: usa.length + gpw.length },
    alphaVantageBatch: avBatch, providerStatus: { finnhub: KEYS.finnhub ? "OK" : "NO_KEY", twelveData: KEYS.twelveData ? "OK" : "NO_KEY", fmp: KEYS.fmp ? "OK" : "NO_KEY", alphaVantage: KEYS.alphaVantage ? "OK" : "NO_KEY", eodhd: KEYS.eodhd ? "OK" : "NO_KEY" },
    warnings: [
      "Provider free-tier entitlements and symbol coverage must be verified in provider dashboards.",
      "A ticker in this reference catalog is not proof of an announced dividend or current listing."
    ]
  };

  const stocks = {};
  const calendarEvents = [];

  // ---------- Cycle A: kalendarz dywidend (wszystkie źródła) ----------
  console.log("📅 Cycle A: kalendarz dywidend — wszystkie źródła");
  const strefa = await fetchStrefaCalendar(true);
  diagnostics.providerStatus.strefaInwestorow = strefa.ok ? "OK" : (strefa.error || "ERROR");
  if (strefa.ok) calendarEvents.push(...strefa.data);
  const fmpCal = await fmpCalendar(true);
  diagnostics.providerStatus.fmpCalendar = fmpCal.length ? "OK" : "NO_DATA_OR_NO_KEY";
  calendarEvents.push(...fmpCal);
  const eodhd = await eodhdCalendars(true);
  diagnostics.providerStatus.eodhd = (eodhd.ipo.length || eodhd.splits.length) ? "OK" : "NO_DATA_OR_NO_KEY";
  calendarEvents.push(...eodhd.ipo, ...eodhd.splits);

  // ---------- Cycle B: Yahoo Finance dla wszystkich spółek (sekwencyjnie, tempo) ----------
  console.log(`🇺🇸🇵🇱 Cycle B: Yahoo Finance — ${usa.length + gpw.length} spółek`);
  for (const ticker of [...usa, ...gpw]) {
    checkGlobalTimeout();
    const key = firebaseKey(ticker);
    const s = blankStock(ticker, ticker.includes(".WA") ? "GPW" : "USA", ticker.includes(".WA") ? "PLN" : "USD");
    await yahooPriceHistory(ticker, s, false);
    await yahooDividends(ticker, s, false);
    stocks[key] = mergeStocks(existingStocks[key], s);
    await sleep(600);
  }
  console.log(`   ✅ Cycle B zakończone: ${Object.keys(stocks).length} rekordów`);

  // ---------- Cycle C: Finnhub (USA) + Twelve Data (GPW) z konkurencją ----------
  console.log(`🇺🇸 Cycle C: Finnhub — ${usa.length} spółek USA`);
  const finnhubTasks = usa.map(t => () => {
    const key = firebaseKey(t);
    const s = stocks[key] || blankStock(t, "USA", "USD");
    return finnhub(t, s, false).then(() => { stocks[key] = mergeStocks(stocks[key], s); });
  });
  await runWithConcurrency(finnhubTasks, CONCURRENCY, "Finnhub");
  console.log(`   ✅ Cycle C Finnhub zakończone`);

  console.log(`🇵🇱 Cycle C: Twelve Data — ${gpw.length} spółek GPW`);
  const twelveTasks = gpw.map(t => () => {
    const key = firebaseKey(t);
    const s = stocks[key] || blankStock(t, "GPW", "PLN");
    return twelveData(t, s, false).then(() => { stocks[key] = mergeStocks(stocks[key], s); });
  });
  await runWithConcurrency(twelveTasks, CONCURRENCY, "Twelve Data");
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
    stocks[key] = mergeStocks(stocks[key], s);
  }
  console.log(`   ✅ Cycle D zakończone`);

  // ---------- IPO kalendarz ----------
  console.log("📈 IPO kalendarz (Finnhub + EODHD)");
  const finnhubIpo = await finnhubIPOCalendar(true);
  diagnostics.providerStatus.finnhubIpo = finnhubIpo.length ? "OK" : "NO_DATA_OR_NO_KEY";

  // ---------- Buduj payload i zapis do Firebase ----------
  console.log("💾 Rozpoczynanie synchronizacji Firebase");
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
    calendar: calendarEvents,
    calendarIpo: [...finnhubIpo, ...eodhd.ipo],
    existingPreserved: Object.keys(existingStocks).length
  };

  // Sprawdź czy mamy jakiekolwiek dane do zapisu (nawet częściowe)
  const stockCount = Object.keys(stocks).length;
  const hadAnySuccess = stockCount > 0 || calendarEvents.length > 0;
  if (!hadAnySuccess) {
    console.error("❌ Brak pobranych danych — nie nadpisuję Firebase pustymi wartościami");
    process.exit(1);
  }

  const url = `${DB}/kalkulator_emerytalny_dane_rynkowe/dividend_hub.json`;
  const firebaseResp = await fetch(url, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${process.env.FIREBASE_TOKEN || ""}`
    },
    body: JSON.stringify(payload)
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

