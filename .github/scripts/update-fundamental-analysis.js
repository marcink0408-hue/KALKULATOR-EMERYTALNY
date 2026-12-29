/**
 * Silnik analizy fundamentalnej — 18 instrumentów kalkulatora emerytalnego
 * (8 GPW + 10 USA, lista wspólna z instrumenty.js).
 *
 * Źródła:
 *   - Yahoo Finance (rynek + historia dywidend) — wymagane, dla wszystkich.
 *   - SEC EDGAR (sprawozdania finansowe) — dla spółek USA.
 *   - Finnhub / FMP — opcjonalne uzupełnienie, jeśli dostępne klucze.
 *
 * Zasady:
 *   - Brak opcjonalnego źródła nie blokuje analizy.
 *   - Brak dokumentów SEC dla GPW nie blokuje analizy GPW.
 *   - Nie podstawia się zer w miejsce brakujących danych finansowych.
 *   - Nie generuje się fikcyjnych wskaźników, wyników ani rekomendacji.
 *   - Zapis per-ticker do węzła analizy fundamentalnej (nie nadpisuje katalogu
 *     ani innych gałęzi Firebase). Oryginalny ticker pozostaje w polu `ticker`.
 */

const fs = require("node:fs");
const path = require("node:path");
const { buildKeyMap, sanitizeForFirebase } = require("./firebase-key.js");
const { ACTIVE_INSTRUMENTS } = require("./instruments.js");

const DB = (process.env.FIREBASE_DB_URL || "").replace(/\/+$/, "");
const FIREBASE_NODE = "/kalkulator_emerytalny_analiza_fundamentalna";

const HTTP_TIMEOUT_MS = 25000;
const MAX_RETRIES = 3;
const RETRY_BASE_MS = 3000;
const GLOBAL_TIMEOUT_MS = 55 * 60 * 1000;

if (!DB) { console.error("❌ Brak wymaganej zmiennej środowiskowej FIREBASE_DB_URL"); process.exit(1); }

const globalStart = Date.now();
function checkGlobalTimeout() { if (Date.now() - globalStart > GLOBAL_TIMEOUT_MS) throw new Error("GLOBAL_TIMEOUT: przekroczono limit czasu skryptu"); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

// === HTTP z timeoutem, AbortController, retry i szczegółowymi błędami ===
async function fetchWithTimeout(url, headers = {}, opts = {}) {
  const source = opts.source || url;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), HTTP_TIMEOUT_MS);
  let lastErr = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    checkGlobalTimeout();
    try {
      const response = await fetch(url, { signal: abort.signal, headers: { "User-Agent": "KalkulatorEmerytalny/1.0", ...headers } });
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
function safeDiv(a, b) { if (a == null || b == null || b === 0) return null; return a / b; }

function blankAnalysis(ticker, market, currency) {
  return {
    ticker, name: ticker, market, currency,
    price: null, changePercent: null,
    pe: null, pb: null, roe: null, roa: null, roic: null,
    debtToEquity: null, currentRatio: null,
    payoutRatio: null, dividendYield: null, lastDividend: null, exDividendDate: null,
    revenueLatest: null, netIncomeLatest: null, fcfLatest: null, marketCap: null, equityLatest: null, fcfYield: null,
    dataCompleteness: { market: false, financials: false, valuation: false, dividends: false },
    sources: { yahooFinance: null, secEdgar: null, finnhub: null, fmp: null },
    errors: [],
    warning: null,
    scores: { businessQuality: null, maxBQ: 35, growthValuation: null, maxGV: 30, riskAnalysis: null, maxRA: 25, timingCatalysts: null, maxTC: 10, total: null, maxPossible: 100, grade: null },
    dividendQuality: { score: null, maxScore: 10, class: null, isOpportunity: false, reasons: [] },
    status: "BRAK DANYCH",
    lastAnalyzed: new Date().toISOString(), _retrievedAt: new Date().toISOString()
  };
}

const KEY_MAP = buildKeyMap(ACTIVE_INSTRUMENTS.map(i => i.ticker));
// ============================ Yahoo Finance (rynek + dywidendy) ============================
async function yahooFinance(ticker, stock) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=5y&interval=1d&events=div`;
  const r = await fetchWithTimeout(url, {}, { source: `Yahoo Finance ${ticker}` });
  stock.sources = stock.sources || {};
  if (!r.ok) {
    stock.sources.yahooFinance = r.status || null;
    stock.errors.push(`Yahoo Finance ${ticker}: ${r.error || "brak danych"}`);
    return;
  }
  const root = r.data?.chart?.result?.[0];
  if (!root) {
    stock.sources.yahooFinance = r.status || "BŁĄD";
    stock.errors.push(`Yahoo Finance ${ticker}: pusty wynik`);
    return;
  }
  const meta = root.meta || {};
  if (stock.price === null) stock.price = num(meta.regularMarketPrice);
  stock.changePercent = num(meta.regularMarketChangePercent ?? meta.regularMarketChange);
  stock.marketCap = num(meta.marketCap);
  stock.dataCompleteness.market = stock.price != null;
  stock.sources.yahooFinance = stock.price != null ? "OK" : (r.status || "BŁĄD");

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
    stock.dataCompleteness.dividends = true;
    stock.sources.yahooFinance = "OK";
  }
}

// ============================ SEC EDGAR (USA — sprawozdania finansowe) ============================
const SEC_CIK_CACHE = {};
const SEC_UA = "KalkulatorEmerytalny/1.0 contact: github.com/marcink0408-hue/KALKULATOR-EMERYTALNY";

async function secCikByTicker(ticker) {
  if (Object.prototype.hasOwnProperty.call(SEC_CIK_CACHE, ticker)) return SEC_CIK_CACHE[ticker];
  const r = await fetchWithTimeout("https://www.sec.gov/files/company_tickers.json", { "User-Agent": SEC_UA }, { source: "SEC EDGAR tickers" });
  if (!r.ok || !r.data) { SEC_CIK_CACHE[ticker] = null; return null; }
  let found = null;
  for (const entry of Object.values(r.data)) {
    if (entry.ticker && String(entry.ticker).toUpperCase() === ticker) { found = String(entry.cik_str).padStart(10, "0"); break; }
  }
  SEC_CIK_CACHE[ticker] = found;
  return found;
}

function pickLatestAnnual(facts, concept) {
  try {
    const units = (facts[concept] && facts[concept].units && facts[concept].units.USD) || [];
    const annual = units.filter(x => x.form === "10-K" && x.end && x.val != null);
    annual.sort((a, b) => new Date(b.end) - new Date(a.end));
    if (annual.length) return { value: annual[0].val, end: annual[0].end, form: annual[0].form };
  } catch { /* ignore */ }
  return null;
}

async function secEdgar(ticker, stock) {
  const cik = await secCikByTicker(ticker);
  if (!cik) { stock.sources.secEdgar = "BRAK DANYCH"; stock.errors.push(`SEC EDGAR ${ticker}: nie znaleziono CIK`); return; }
  const r = await fetchWithTimeout(`https://data.sec.gov/api/xbrl/companyfacts/CI${cik}.json`, { "User-Agent": SEC_UA }, { source: `SEC EDGAR companyfacts ${ticker}` });
  if (!r.ok || !r.data) {
    stock.sources.secEdgar = r.status || "BŁĄD";
    stock.errors.push(`SEC EDGAR ${ticker}: ${r.error || "brak danych"}`);
    return;
  }
  const facts = (r.data.facts && r.data.facts["us-gaap"]) || {};
  const rev = pickLatestAnnual(facts, "Revenues");
  const ni = pickLatestAnnual(facts, "NetIncomeLoss");
  const eq = pickLatestAnnual(facts, "StockholdersEquity");
  const assets = pickLatestAnnual(facts, "Assets");
  const liab = pickLatestAnnual(facts, "Liabilities");

  stock.revenueLatest = rev ? rev.value : null;
  stock.netIncomeLatest = ni ? ni.value : null;
  stock.equityLatest = eq ? eq.value : null;
  if (stock.revenueLatest != null || stock.netIncomeLatest != null || stock.equityLatest != null) stock.dataCompleteness.financials = true;

  if (stock.price != null && stock.marketCap != null && stock.netIncomeLatest != null) stock.pe = stock.marketCap / stock.netIncomeLatest;
  if (stock.netIncomeLatest != null && stock.equityLatest != null) stock.roe = safeDiv(stock.netIncomeLatest, stock.equityLatest);
  if (stock.netIncomeLatest != null && assets) stock.roa = safeDiv(stock.netIncomeLatest, assets.value);
  if (liab && stock.equityLatest != null) stock.debtToEquity = safeDiv(liab.value, stock.equityLatest);

  stock.sources.secEdgar = stock.dataCompleteness.financials ? "OK" : "BRAK DANYCH";
}
// ============================ Finnhub / FMP (opcjonalne uzupełnienie) ============================
const KEYS = { finnhub: process.env.FINNHUB_API_KEY || "", fmp: process.env.FMP_API_KEY || "" };

async function finnhubOptional(ticker, stock) {
  if (!KEYS.finnhub) { stock.sources.finnhub = "BRAK KLUCZA"; return; }
  const base = "https://finnhub.io/api/v1";
  const token = KEYS.finnhub;
  const m = await fetchWithTimeout(`${base}/stock/metric?symbol=${encodeURIComponent(ticker)}&metric=all&token=${token}`, {}, { source: `Finnhub metric ${ticker}` });
  stock.sources.finnhub = m.ok ? "OK" : (m.status || "BŁĄD");
  if (m.ok && m.data?.metric) {
    const x = m.data.metric;
    if (stock.pe == null) stock.pe = num(x.peBasicExclExtraTTM);
    if (stock.pb == null) stock.pb = num(x.pbAnnual);
    if (stock.roe == null) stock.roe = num(x.roeTTM);
    if (stock.debtToEquity == null) stock.debtToEquity = num(x["totalDebt/totalEquityAnnual"]);
    if (stock.payoutRatio == null) stock.payoutRatio = num(x.payoutRatioAnnual);
    if (stock.dividendYield == null) stock.dividendYield = num(x.dividendYieldIndicatedAnnual);
    if (stock.pe != null || stock.pb != null || stock.roe != null) stock.dataCompleteness.valuation = true;
  }
}

async function fmpOptional(ticker, stock) {
  if (!KEYS.fmp) { stock.sources.fmp = "BRAK KLUCZA"; return; }
  const base = "https://financialmodelingprep.com/stable";
  const key = KEYS.fmp;
  const met = await fetchWithTimeout(`${base}/key-metrics-ttm?symbol=${encodeURIComponent(ticker)}&apikey=${key}`, {}, { source: `FMP metrics ${ticker}` });
  stock.sources.fmp = met.ok ? "OK" : (met.status || "BŁĄD");
  if (met.ok && Array.isArray(met.data) && met.data[0]) {
    const x = met.data[0];
    if (stock.pe == null) stock.pe = num(x.peRatio);
    if (stock.pb == null) stock.pb = num(x.priceToBookRatio);
    if (stock.roe == null) stock.roe = num(x.returnOnEquity);
    if (stock.roa == null) stock.roa = num(x.returnOnAssets);
    if (stock.debtToEquity == null) stock.debtToEquity = num(x.debtToEquity);
    if (stock.payoutRatio == null) stock.payoutRatio = num(x.payoutRatio);
    if (stock.dividendYield == null) stock.dividendYield = num(x.dividendYield);
    stock.dataCompleteness.valuation = true;
  }
}

// ============================ Scoring (wyłącznie z prawdziwych danych) ============================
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
function scoreDividend(dq) {
  let score = 0;
  const dy = dq.dividendYield;
  if (dy != null) {
    if (dy >= 3.5 && dy <= 7.5) score += 3;
    else if (dy >= 7.5 && dy <= 10) score += 1.5;
    else if (dy >= 2 && dy < 3.5) score += 2;
    else if (dy > 0) score += 1;
  }
  const pr = dq.payoutRatio;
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
  const stock = blankAnalysis(ticker, market, currency);
  const isUSA = market === "USA";

  // 1. Yahoo Finance — rynek i dywidendy (wymagane, dla wszystkich rynków)
  await yahooFinance(ticker, stock);
  await sleep(600);

  // 2. SEC EDGAR — sprawozdania finansowe dla USA (nie blokuje analizy)
  if (isUSA) {
    await secEdgar(ticker, stock);
    await sleep(600);
  }

  // 3. Opcjonalne uzupełnienie z Finnhub / FMP (brak klucza nie blokuje)
  await finnhubOptional(ticker, stock);
  await sleep(600);
  await fmpOptional(ticker, stock);
  await sleep(600);

  const instr = ACTIVE_INSTRUMENTS.find(i => i.ticker === ticker) || {};
  stock.name = instr.name || ticker;

  // Pochodne wyliczane wyłącznie z prawdziwych danych
  const marketCap = stock.marketCap;
  const netIncome = stock.netIncomeLatest;
  const equity = stock.equityLatest;
  const revenue = stock.revenueLatest;
  const fcf = stock.fcfLatest;
  const netMargin = (netIncome != null && revenue) ? safeDiv(netIncome, revenue) : null;

  stock.roe = stock.roe != null ? stock.roe : (netIncome != null && equity ? safeDiv(netIncome, equity) : null);
  stock.fcfYield = (fcf != null && marketCap) ? safeDiv(fcf, marketCap) : null;
  stock.pe = stock.pe != null ? stock.pe : (marketCap != null && netIncome != null ? marketCap / netIncome : null);
  stock.dataCompleteness.valuation = stock.dataCompleteness.valuation || stock.pe != null || stock.pb != null || stock.roe != null;

  const dq = {
    dividendYield: stock.dividendYield,
    payoutRatio: stock.payoutRatio != null ? stock.payoutRatio * 100 : null,
    roe: stock.roe != null ? stock.roe * 100 : null,
    debtToEquity: stock.debtToEquity,
    pe: stock.pe
  };
  const divScore = scoreDividend(dq);
  const divClass = dividendClass(divScore);
  const opp = isOpportunity(divScore, null, stock.pe, dq.dividendYield);

  const scoreBQ = scoreBusinessQuality({ netMargin, roe: stock.roe, revenueCAGR5: null, debtToEquity: stock.debtToEquity });
  const scoreGV = scoreGrowthValuation({ revenueCAGR5: null, epsCAGR5: null, roic: null, fcfYield: stock.fcfYield, revenueCAGR3: null, revenueCAGR10: null });
  const scoreRA = scoreRiskAnalysis({ debtToEquity: stock.debtToEquity, currentRatio: stock.currentRatio, netMargin, roe: stock.roe, fcfLatest: stock.fcfLatest, revenueCAGR5: null });
  const scoreTC = scoreTimingCatalysts({ fcfYield: stock.fcfYield, payoutRatio: stock.payoutRatio }, { dividendYield: stock.dividendYield, dividendGrowth: null });

  const scored = [scoreBQ, scoreGV, scoreRA, scoreTC].filter(x => x != null);
  const total = scored.length ? scored.reduce((a, b) => a + b, 0) : null;
  const hasData = stock.dataCompleteness.market;

  let status = "BRAK DANYCH";
  if (hasData) {
    const hasValuation = stock.dataCompleteness.valuation;
    const hasFinancials = stock.dataCompleteness.financials;
    const hasDividends = stock.dataCompleteness.dividends;
    status = (hasValuation || hasFinancials || hasDividends) ? "ANALIZA UKOŃCZONA" : "ANALIZA NIEPEŁNA";
  }

  return {
    ticker, name: stock.name, market, currency, sector: "N/D",
    price: stock.price, changePercent: stock.changePercent,
    pe: stock.pe, pb: stock.pb, roe: stock.roe, roa: stock.roa, roic: stock.roic,
    debtToEquity: stock.debtToEquity, currentRatio: stock.currentRatio,
    payoutRatio: stock.payoutRatio, dividendYield: stock.dividendYield,
    lastDividend: stock.lastDividend, exDividendDate: stock.exDividendDate,
    marketCap, revenueLatest: stock.revenueLatest, netIncomeLatest: stock.netIncomeLatest,
    fcfLatest: stock.fcfLatest, fcfYield: stock.fcfYield, netMargin,
    dataCompleteness: stock.dataCompleteness,
    scores: {
      businessQuality: scoreBQ, maxBQ: 35,
      growthValuation: scoreGV, maxGV: 30,
      riskAnalysis: scoreRA, maxRA: 25,
      timingCatalysts: scoreTC, maxTC: 10,
      total: total != null ? total : null, maxPossible: 100,
      grade: total != null ? (total >= 70 ? "Strong" : total >= 55 ? "Good" : total >= 40 ? "Fair" : "Weak") : null
    },
    dividendQuality: {
      score: divScore, maxScore: 10, class: divClass, isOpportunity: opp, reasons: [],
      dividendYield: dq.dividendYield, payoutRatio: dq.payoutRatio, roe: dq.roe,
      debtToEquity: dq.debtToEquity, pe: dq.pe
    },
    sources: stock.sources,
    errors: stock.errors,
    warning: stock.warning,
    status,
    lastAnalyzed: new Date().toISOString()
  };
}
// ============================ Zapis do Firebase (per-ticker, bez nadpisywania) ============================
async function saveAnalysisToFirebase(record) {
  const key = KEY_MAP.firebaseKey(record.ticker);
  const url = `${DB}${FIREBASE_NODE}/${key}.json`;
  const resp = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sanitizeForFirebase(record))
  });
  const text = await resp.text();
  if (!resp.ok) {
    console.error(`❌ Firebase zapis nieudany dla ${record.ticker} (klucz ${key}): HTTP ${resp.status}`);
    console.error(`   Endpoint: ${url}`);
    console.error(`   Odpowiedź: ${text}`);
    throw new Error(`Firebase zapis ${record.ticker} nieudany: HTTP ${resp.status}`);
  }
  return key;
}

async function saveLastUpdated() {
  const url = `${DB}${FIREBASE_NODE}/_lastUpdated.json`;
  const resp = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sanitizeForFirebase(new Date().toISOString()))
  });
  if (!resp.ok) {
    const text = await resp.text();
    console.warn(`⚠️  Nie udało się zapisać _lastUpdated: HTTP ${resp.status} ${text}`);
  }
}

// ============================ Główna funkcja ============================
async function main() {
  console.log("🚀 Silnik analizy fundamentalnej — rozpoczęcie");
  console.log(`   🔢 Instrumenty: ${ACTIVE_INSTRUMENTS.length} (GPW=${tickersByMarket('GPW').length}, USA=${tickersByMarket('USA').length})`);
  console.log(`   ⏱️  Limit czasu: ${Math.round(GLOBAL_TIMEOUT_MS / 60000)} min`);

  const results = {};
  let ok = 0, partial = 0, fail = 0;

  for (const instr of ACTIVE_INSTRUMENTS) {
    checkGlobalTimeout();
    try {
      const r = await analyzeTicker(instr.ticker, instr.market, instr.currency);
      const key = KEY_MAP.firebaseKey(instr.ticker);
      results[key] = r;
      await saveAnalysisToFirebase(r);
      if (r.status === "ANALIZA UKOŃCZONA") { ok += 1; }
      else if (r.status === "ANALIZA NIEPEŁNA") { partial += 1; }
      else { fail += 1; }
      const errNote = r.errors.length ? ` | błędy: ${r.errors.join("; ")}` : "";
      console.log(`${r.status === "ANALIZA UKOŃCZONA" ? "✓" : r.status === "ANALIZA NIEPEŁNA" ? "⚠" : "✗"} ${instr.ticker} (${instr.market}): ${r.status} | score100=${r.scores.total} divScore=${r.dividendQuality.score}${errNote}`);
    } catch (e) {
      fail += 1;
      console.error(`✗ ${instr.ticker}: ${e.message}`);
    }
    await sleep(700);
  }

  await saveLastUpdated();

  console.log(`🏁 Analiza fundamentalna — zakończenie: ${ok} ukończona, ${partial} niepełna, ${fail} błąd (czas: ${Math.round((Date.now() - globalStart) / 1000)}s)`);
  console.log(`   Wyniki zapisane per-ticker w węźle ${FIREBASE_NODE} (klucze bezpieczne, oryginalne tickery w polu 'ticker').`);
}

main().catch(e => {
  console.error(`❌ Analiza fundamentalna — błąd krytyczny: ${e.message}`);
  process.exit(1);
});
