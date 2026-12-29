/**
 * Dividend Hub — Analiza fundamentalna (fundamental)
 * Źródła: Finnhub (USA), FMP (USA), Yahoo Finance (GPW+USA), SEC EDGAR (USA)
 * Zapisuje do: /kalkulator_emerytalny_dane_rynkowe/dividend_hub/stocks
 * Scoring: 100 pkt fundamentalny + 10 pkt dywidendowy
 */
const fs = require("node:fs");
const path = require("node:path");

const DB = (process.env.FIREBASE_DB_URL || "").replace(/\/+$/, "");
const FIREBASE_TOKEN = process.env.FIREBASE_TOKEN || "";
const KEYS = {
  finnhub: process.env.FINNHUB_API_KEY || "",
  fmp: process.env.FMP_API_KEY || ""
};

// === KONFIGURACJA AKTYWNYCH SPÓŁEK (24) ===
const ACTIVE_USA = ["CVX","MDT","NEE","PG","MCD","KO","JNJ","ABBV","ABT","XOM","ADP","PEP"];
const ACTIVE_GPW = ["NEU.WA","ACP.WA","ABS.WA","BDX.WA","ASE.WA","KTY.WA","DOM.WA","GPW.WA","PKO.WA","PEO.WA","PZU.WA","KGH.WA"];
const ALL_ACTIVE = [...ACTIVE_USA, ...ACTIVE_GPW];

const HTTP_TIMEOUT_MS = 20000;
const MAX_RETRIES = 3;
const RETRY_BASE_MS = 3000;
const GLOBAL_TIMEOUT_MS = 55 * 60 * 1000;
const FIREBASE_PATH = "/kalkulator_emerytalny_dane_rynkowe/dividend_hub/stocks";

const globalStart = Date.now();
function checkGlobalTimeout() {
  if (Date.now() - globalStart > GLOBAL_TIMEOUT_MS) throw new Error("GLOBAL_TIMEOUT: przekroczono limit czasu skryptu");
}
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
function safeDiv(a,b){ if(a==null||b==null||b===0) return null; return a/b; }
function blankStock(ticker, market, currency) {
  return { ticker, market, currency, price: null, changePercent: null, pe: null, pb: null,
    roe: null, roa: null, roic: null, debtToEquity: null, currentRatio: null,
    payoutRatio: null, dividendYield: null, lastDividend: null, exDividendDate: null,
    revenueLatest: null, netIncomeLatest: null, fcfLatest: null, marketCap: null,
    sources: {}, errors: [], dataCompleteness: { market: false, financials: false, valuation: false, dividends: false },
    updatedAt: new Date().toISOString() };
}

// === Finnhub USA ===
async function finnhubUSA(ticker, stock) {
  if (!KEYS.finnhub) { stock.sources.finnhub = "NO_KEY"; return; }
  const base = "https://finnhub.io/api/v1";
  const token = KEYS.finnhub;

  const q = await fetchWithTimeout(`${base}/quote?symbol=${encodeURIComponent(ticker)}&token=${token}`, {}, { source: `Finnhub quote ${ticker}` });
  stock.sources.finnhubQuote = q.status;
  if (q.ok && q.data) { stock.price = num(q.data.c); stock.changePercent = num(q.data.dp); stock.dataCompleteness.market = true; }

  await sleep(1200);
  const m = await fetchWithTimeout(`${base}/stock/metric?symbol=${encodeURIComponent(ticker)}&metric=all&token=${token}`, {}, { source: `Finnhub metric ${ticker}` });
  stock.sources.finnhubMetric = m.status;
  if (m.ok && m.data?.metric) {
    const x = m.data.metric;
    stock.pe = num(x.peBasicExclExtraTTM); stock.pb = num(x.pbAnnual);
    stock.roe = num(x.roeTTM); stock.debtToEquity = num(x["totalDebt/totalEquityAnnual"]);
    stock.payoutRatio = num(x.payoutRatioAnnual); stock.dividendYield = num(x.dividendYieldIndicatedAnnual);
    stock.dataCompleteness.valuation = true;
    stock.dataCompleteness.dividends = stock.dividendYield != null;
  }
  stock.sources.finnhub = "OK";
}

// === FMP USA ===
async function fmpUSA(ticker, stock) {
  if (!KEYS.fmp) { stock.sources.fmp = "NO_KEY"; return; }
  const base = "https://financialmodelingprep.com/stable";
  const key = KEYS.fmp;

  const prof = await fetchWithTimeout(`${base}/profile?symbol=${encodeURIComponent(ticker)}&apikey=${key}`, {}, { source: `FMP profile ${ticker}` });
  stock.sources.fmpProfile = prof.status;
  if (prof.ok && Array.isArray(prof.data) && prof.data[0]) {
    stock.profile = prof.data[0];
    stock.marketCap = num(prof.data[0].mktCap);
    stock.sources.fmp = "OK";
  }
  await sleep(1000);

  const met = await fetchWithTimeout(`${base}/key-metrics-ttm?symbol=${encodeURIComponent(ticker)}&apikey=${key}`, {}, { source: `FMP metrics ${ticker}` });
  stock.sources.fmpMetrics = met.status;
  if (met.ok && Array.isArray(met.data) && met.data[0]) {
    const x = met.data[0];
    stock.pe = num(x.peRatio) ?? stock.pe;
    stock.pb = num(x.priceToBookRatio) ?? stock.pb;
    stock.roe = num(x.returnOnEquity) ?? stock.roe;
    stock.debtToEquity = num(x.debtToEquity) ?? stock.debtToEquity;
    stock.payoutRatio = num(x.payoutRatio) ?? stock.payoutRatio;
    stock.dividendYield = num(x.dividendYield) ?? stock.dividendYield;
    stock.roa = num(x.returnOnAssets);
    stock.dataCompleteness.valuation = true;
  }
  await sleep(1000);

  const dcf = await fetchWithTimeout(`${base}/discounted-cash-flow?symbol=${encodeURIComponent(ticker)}&apikey=${key}`, {}, { source: `FMP DCF ${ticker}` });
  stock.sources.fmpDCF = dcf.status;
  if (dcf.ok && Array.isArray(dcf.data) && dcf.data[0]) stock.dcf = dcf.data[0];
}

// === Yahoo Finance GPW & USA ===
async function yahooGPWUSA(ticker, stock) {
  const yahooTicker = ticker.includes(".WA") ? ticker : ticker;
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooTicker)}?range=5y&interval=1d&events=div`;
  const r = await fetchWithTimeout(url, {}, { source: `Yahoo Finance ${ticker}` });
  stock.sources.yahooFinance = r.status;
  if (!r.ok) { stock.errors.push(r.error || "Yahoo Finance: missing data"); return; }
  const root = r.data?.chart?.result?.[0];
  if (!root) { stock.errors.push("Yahoo Finance: empty result"); return; }
  if (stock.price === null) stock.price = num(root.meta?.regularMarketPrice);
  stock.changePercent = num(root.meta?.regularMarketChangePercent ?? root.meta?.regularMarketChange);
  stock.dataCompleteness.market = true;

  const events = Object.values(root.events?.dividends || {}).sort((a,b) => b.date - a.date);
  if (events.length) {
    stock.lastDividend = num(events[0].amount);
    stock.exDividendDate = new Date(events[0].date * 1000).toISOString().slice(0,10);
    const yearAgo = Date.now() / 1000 - 365*86400;
    const latestYear = events.filter(e => e.date >= yearAgo);
    if (stock.price && latestYear.length) {
      const sum = latestYear.reduce((s,e) => s + num(e.amount), 0);
      stock.dividendYield = Number((sum / stock.price * 100).toFixed(4));
    }
    stock.dataCompleteness.dividends = true;
  }
}

// === Scoring 100 pkt (istniejący silnik) ===
function scoreBusinessQuality(fin) {
  let score = 0, hasData = false;
  if (fin.netMargin != null) { hasData = true; if (fin.netMargin > 0.15) score += 5; else if (fin.netMargin > 0.08) score += 3; else if (fin.netMargin > 0) score += 1; }
  if (fin.roe != null) { hasData = true; if (fin.roe > 0.15) score += 5; else if (fin.roe > 0.10) score += 3; else if (fin.roe > 0) score += 1; }
  if (fin.revenueCAGR5 != null) { hasData = true; if (fin.revenueCAGR5 > 0.05) score += 3; }
  if (fin.debtToEquity != null) { hasData = true; if (fin.debtToEquity < 0.5) score += 2; }
  return hasData ? score : null;
}
function scoreGrowthValuation(fin) {
  let score = 0, hasData = false;
  if (fin.revenueCAGR5 != null) { hasData = true; if (fin.revenueCAGR5 > 0.10) score += 6; else if (fin.revenueCAGR5 > 0.05) score += 4; else if (fin.revenueCAGR5 > 0) score += 2; }
  if (fin.epsCAGR5 != null) { hasData = true; if (fin.epsCAGR5 > 0.10) score += 6; else if (fin.epsCAGR5 > 0.05) score += 4; else if (fin.epsCAGR5 > 0) score += 2; }
  if (fin.roic != null) { hasData = true; if (fin.roic > 0.10) score += 6; }
  if (fin.fcfYield != null) { hasData = true; if (fin.fcfYield > 0.04) score += 6; }
  if (fin.revenueCAGR3 != null) { hasData = true; if (fin.revenueCAGR3 > 0) score += 3; }
  if (fin.revenueCAGR10 != null) { hasData = true; if (fin.revenueCAGR10 > 0) score += 3; }
  return hasData ? score : null;
}
function scoreRiskAnalysis(fin) {
  let score = 0, hasData = false;
  if (fin.debtToEquity != null) { hasData = true; if (fin.debtToEquity < 0.3) score += 4; else if (fin.debtToEquity < 0.7) score += 2; else if (fin.debtToEquity > 1.5) score -= 2; }
  if (fin.currentRatio != null) { hasData = true; if (fin.currentRatio > 2) score += 3; else if (fin.currentRatio > 1.5) score += 2; }
  if (fin.netMargin != null) { hasData = true; if (fin.netMargin > 0) score += 4; }
  if (fin.roe != null) { hasData = true; if (fin.roe > 0.08) score += 4; }
  if (fin.fcfLatest != null) { hasData = true; if (fin.fcfLatest > 0) score += 4; }
  if (fin.revenueCAGR5 != null) { hasData = true; if (fin.revenueCAGR5 > 0) score += 3; }
  return hasData ? score : null;
}
function scoreTimingCatalysts(fin, md) {
  let score = 0, hasData = false;
  if (fin.fcfYield != null) { hasData = true; if (fin.fcfYield > 0.05) score += 3; }
  if (fin.payoutRatio != null) { hasData = true; if (fin.payoutRatio > 0 && fin.payoutRatio < 0.7) score += 3; }
  if (md.dividendYield != null) { hasData = true; if (md.dividendYield > 0.03) score += 2; }
  if (md.dividendGrowth != null) { hasData = true; if (md.dividendGrowth > 0) score += 2; }
  return hasData ? score : null;
}

// === Dividend scoring 0-10 ===
function scoreDividend(dq) {
  let score = 0;
  const dy = dq.dividendYield; // w %, np. 3.5
  if (dy != null) {
    if (dy >= 3.5 && dy <= 7.5) score += 3;
    else if (dy >= 7.5 && dy <= 10) score += 1.5;
    else if (dy >= 2 && dy < 3.5) score += 2;
    else if (dy > 0) score += 1;
  }
  const pr = dq.payoutRatio; // w %, np. 50
  if (pr != null) {
    if (pr <= 60) score += 2.5;
    else if (pr <= 75) score += 1.8;
    else if (pr <= 90) score += 1;
    else score += 0.2;
  }
  if (dq.roe != null) {
    if (dq.roe >= 15) score += 1.5;
    else if (dq.roe >= 8) score += 1;
    else if (dq.roe > 0) score += 0.5;
  }
  if (dq.debtToEquity != null) {
    if (dq.debtToEquity < 1) score += 1;
    else if (dq.debtToEquity < 2) score += 0.5;
  }
  const pe = dq.pe;
  if (pe != null) {
    if (pe <= 15) score += 2;
    else if (pe <= 22) score += 1.4;
    else if (pe <= 30) score += 0.8;
    else score += 0.2;
  }
  return Math.min(score, 10);
}
function dividendClass(score) {
  if (score == null) return null;
  if (score >= 7.5) return "A";
  if (score >= 5.5) return "B";
  return "C";
}
function isOpportunity(divScore, rsi14, pe, dividendYield) {
  if (divScore == null) return false;
  const cond1 = divScore >= 6.5 && rsi14 != null && rsi14 < 42;
  const cond2 = pe != null && pe < 16 && dividendYield != null && dividendYield >= 4;
  return cond1 || cond2;
}

async function analyzeTicker(ticker, market, currency) {
  const stock = blankStock(ticker, market, currency);
  const isUSA = market === "USA";

  if (isUSA) {
    await finnhubUSA(ticker, stock);
    await sleep(1200);
    await fmpUSA(ticker, stock);
    await sleep(1000);
    await yahooGPWUSA(ticker, stock);
  } else {
    await yahooGPWUSA(ticker, stock);
    await sleep(800);
  }

  // Oblicz wskaźniki pochodne
  const price = stock.price;
  const marketCap = stock.marketCap;
  const netIncome = stock.netIncomeLatest;
  const equity = null; // nie mamy z SEC dla GPW, FMP nie daje equity w key-metrics
  const revenue = stock.revenueLatest;
  const fcf = stock.fcfLatest;

  stock.roe = stock.roe != null ? stock.roe : (netIncome != null && equity ? safeDiv(netIncome, equity) : null);
  stock.fcfYield = (fcf != null && marketCap) ? safeDiv(fcf, marketCap) : null;
  stock.pe = stock.pe != null ? stock.pe : (marketCap && netIncome ? marketCap / netIncome : null);
  stock.pb = stock.pb != null ? stock.pb : (marketCap && null ? null : null);

  const dq = {
    dividendYield: stock.dividendYield != null ? stock.dividendYield * 100 : null,
    payoutRatio: stock.payoutRatio != null ? stock.payoutRatio * 100 : null,
    roe: stock.roe != null ? stock.roe * 100 : null,
    debtToEquity: stock.debtToEquity,
    pe: stock.pe
  };
  const divScore = scoreDividend(dq);
  const divClass = dividendClass(divScore);
  const opp = isOpportunity(divScore, stock.rsi14, stock.pe, dq.dividendYield);

  const scoreBQ = scoreBusinessQuality({ netMargin: stock.roe != null ? stock.roe : null, roe: stock.roe, debtToEquity: stock.debtToEquity });
  const scoreGV = scoreGrowthValuation({});
  const scoreRA = scoreRiskAnalysis({ debtToEquity: stock.debtToEquity, roe: stock.roe });
  const scoreTC = scoreTimingCatalysts({ fcfYield: stock.fcfYield, payoutRatio: stock.payoutRatio }, stock);

  const total = [scoreBQ, scoreGV, scoreRA, scoreTC].filter(x => x != null).reduce((a,b) => a+b, 0);
  const hasData = stock.dataCompleteness.market;

  return {
    ticker, name: ticker, market, currency,
    price, changePercent: stock.changePercent,
    pe: stock.pe, pb: stock.pb, roe: stock.roe, roa: stock.roa, roic: stock.roic,
    debtToEquity: stock.debtToEquity, currentRatio: stock.currentRatio,
    payoutRatio: stock.payoutRatio, dividendYield: stock.dividendYield,
    lastDividend: stock.lastDividend, exDividendDate: stock.exDividendDate,
    rsi14: stock.rsi14, ema200: stock.ema200, aboveEma200: stock.aboveEma200,
    marketCap, revenueLatest: stock.revenueLatest, netIncomeLatest: stock.netIncomeLatest,
    fcfLatest: stock.fcfLatest, fcfYield: stock.fcfYield,
    dataCompleteness: stock.dataCompleteness,
    scores: {
      businessQuality: scoreBQ, maxBQ: 35,
      growthValuation: scoreGV, maxGV: 30,
      riskAnalysis: scoreRA, maxRA: 25,
      timingCatalysts: scoreTC, maxTC: 10,
      total: hasData ? total : null, maxPossible: 100,
      grade: hasData && total != null ? (total >= 70 ? "Strong" : total >= 55 ? "Good" : total >= 40 ? "Fair" : "Weak") : null
    },
    dividendQuality: {
      score: divScore, maxScore: 10, class: divClass,
      isOpportunity: opp,
      reasons: [],
      ...dq
    },
    sources: stock.sources,
    errors: stock.errors,
    status: hasData ? (total != null ? "ANALIZA UKOŃCZONA" : "ANALIZA NIEPEŁNA") : "BRAK DANYCH",
    lastAnalyzed: new Date().toISOString()
  };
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
  console.log(`✅ Zapisano analizę fundamentalną do Firebase (${FIREBASE_PATH}), wynik: OK`);
}

async function main() {
  console.log("🚀 Dividend Hub — Fundamental Analysis — rozpoczęcie");
  console.log(`   🔢 Aktywne: USA=${ACTIVE_USA.length} GPW=${ACTIVE_GPW.length} razem=${ALL_ACTIVE.length}`);
  console.log(`   ⏱️  Limit czasu: ${Math.round(GLOBAL_TIMEOUT_MS/60000)} min`);

  if (!DB) throw new Error("Brak FIREBASE_DB_URL");

  const results = {};
  const providerStatus = { finnhub: KEYS.finnhub ? "OK" : "NO_KEY", fmp: KEYS.fmp ? "OK" : "NO_KEY", yahooFinance: "OK" };
  let ok = 0, partial = 0, fail = 0;

  for (const ticker of ALL_ACTIVE) {
    checkGlobalTimeout();
    const market = ticker.includes(".WA") ? "GPW" : "USA";
    const currency = ticker.includes(".WA") ? "PLN" : "USD";
    try {
      const r = await analyzeTicker(ticker, market, currency);
      results[firebaseKey(ticker)] = r;
      if (r.status === "ANALIZA UKOŃCZONA") ok++;
      else if (r.status === "ANALIZA NIEPEŁNA") partial++;
      else fail++;
      console.log(`${r.status === "ANALIZA UKOŃCZONA" ? "✓" : r.status === "ANALIZA NIEPEŁNA" ? "⚠" : "✗"} ${ticker}: ${r.status} (score100=${r.scores.total} divScore=${r.dividendQuality.score})`);
    } catch (e) {
      console.error(`✗ ${ticker}: ${e.message}`);
      results[firebaseKey(ticker)] = { ticker, market, currency, status: "BŁĄD ANALIZY", error: e.message, lastAnalyzed: new Date().toISOString() };
      fail++;
    }
    await sleep(600);
  }

  const payload = {
    stocks: results,
    providerStatus,
    lastRun: new Date().toISOString(),
    activeCount: { usa: ACTIVE_USA.length, gpw: ACTIVE_GPW.length, total: ALL_ACTIVE.length },
    summary: { ok, partial, fail, total: ALL_ACTIVE.length },
    scoring: { fundamentalMax: 100, dividendMax: 10 }
  };

  await saveToFirebase(payload);
  console.log(`🏁 Fundamental Analysis — zakończenie: ${ok} zakończona, ${partial} niepełna, ${fail} błąd (czas: ${Math.round((Date.now()-globalStart)/1000)}s)`);
}

main().catch(e => {
  console.error(`❌ Fundamental Analysis — błąd krytyczny: ${e.message}`);
  process.exit(1);
});
