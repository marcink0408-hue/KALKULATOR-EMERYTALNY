/**
 * Skrypt automatycznej analizy fundamentalnej spółek GPW i USA.
 * Pobiera dane finansowe (SEC EDGAR dla USA), oblicza wskaźniki,
 * scoring 100 pkt, wycenę, scenariusze i zapisuje do Firebase
 * w węźle kalkulator_emerytalny_analiza_fundamentalna.
 */

const fs = require("node:fs");
const path = require("node:path");

const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL || 'https://monopoly-go-c374f-default-rtdb.europe-west1.firebasedatabase.app';
const FIREBASE_PATH = '/kalkulator_emerytalny_analiza_fundamentalna.json';
const FIREBASE_HISTORY_PATH = '/kalkulator_emerytalny_analiza_historia.json';
const MARKET_DATA_PATH = '/kalkulator_emerytalny_dane_rynkowe.json';

const FX_KEY = '_FX_USD_PLN';

const FINNHUB_API_KEY = process.env.FINNHUB_API_KEY || '';
const TWELVEDATA_API_KEY = process.env.TWELVEDATA_API_KEY || '';
const FMP_API_KEY = process.env.FMP_API_KEY || '';
const ALPHAVANTAGE_API_KEY = process.env.ALPHAVANTAGE_API_KEY || '';

function firebaseKey(ticker) {
  return ticker.replace(/\./g, '_');
}

const CATALOG_PATH = path.join(__dirname, "..", "..", "dividend-ticker-catalog.json");
const CATALOG = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));

const NAME_MAP = { 'PKO.WA': 'PKO Bank Polski', 'PEO.WA': 'PEO', 'SPL.WA': 'SPL', 'ING.WA': 'Ing Bank Śląski', 'MBK.WA': 'mBank', 'BHW.WA': 'Budimex', 'ALR.WA': 'Alior Bank', 'PZU.WA': 'PZU', 'GPW.WA': 'Giełda Papierów Wartościowych', 'KRU.WA': 'Kruk', 'XTB.WA': 'XTB', 'PKN.WA': 'PKN Orlen', 'KGH.WA': 'KGHM', 'JSW.WA': 'Jastrzębska Spółka Węglowa', 'PGE.WA': 'PGE', 'TPE.WA': 'Tauron', 'ENA.WA': 'Energa', 'BDX.WA': 'Budimex', 'KTY.WA': 'Grupa Kęty', 'ATG.WA': 'Auto Partner', 'SNT.WA': 'Global Cosmed', 'LWB.WA': 'Lubelski Węgiel', 'APR.WA': 'Apr', 'AMC.WA': 'AMC', 'FOR.WA': 'Forte', 'STX.WA': 'SPL', 'DNP.WA': 'DNP', 'LPP.WA': 'LPP', 'EURO.WA': 'Eurocash', 'ACP.WA': 'Asseco Poland', 'CMR.WA': 'CMR', '11B.WA': '11 Bit Studios', 'PLAYWAY.WA': 'Playway', 'TXT.WA': 'Textil', 'OPL.WA': 'Oponeo', 'CPS.WA': 'CPS', 'WPL.WA': 'WPL', 'NEU.WA': 'Neuca', 'DOM.WA': 'Dom Development', 'ATD.WA': 'Atal', 'DVL.WA': 'Develia', 'ECH.WA': 'ECHO Investment', 'AMB.WA': 'Ambra', 'SNK.WA': 'Sanok', 'WWL.WA': 'WWL', 'MNC.WA': 'mBank', 'PCR.WA': 'Polpharma', 'TOR.WA': 'Torpol', 'RBW.WA': 'Robyg', 'VOT.WA': 'Voteam', 'CVX': 'Chevron', 'MDT': 'Medtronic', 'NEE': 'NextEra Energy', 'PG': 'Procter & Gamble', 'MCD': "McDonald's", 'KO': 'Coca-Cola', 'JNJ': 'Johnson & Johnson', 'ABBV': 'AbbVie', 'ABT': 'Abbott Laboratories', 'XOM': 'ExxonMobil', 'AAPL': 'Apple', 'ADM': 'Archer Daniels Midland', 'ADP': 'Automatic Data Processing', 'AFL': 'Aflac', 'AMGN': 'Amgen', 'APD': 'Air Products', 'AVY': 'Avery Dennison', 'BDX': 'Becton Dickinson', 'BEN': 'Franklin Resources', 'BF-B': 'Brown-Forman', 'CAH': 'Cardinal Health', 'CAT': 'Caterpillar', 'CB': 'Chubb', 'CHD': 'Church & Dwight', 'CHRW': 'C.H. Robinson', 'CINF': 'Cincinnati Financial', 'CL': 'Colgate-Palmolive', 'CLX': 'Clorox', 'CSCO': 'Cisco', 'CTAS': 'Cintas', 'DOV': 'Dover', 'ECL': 'Ecolab', 'ED': 'Consolidated Edison', 'EMR': 'Emerson Electric', 'ESS': 'Essex Property Trust', 'EXPD': 'Expeditors International', 'FAST': 'Fastenal', 'FRT': 'Federal Realty', 'GD': 'General Dynamics', 'GPC': 'Genuine Parts', 'GWW': 'W.W. Grainger', 'HRL': 'Hormel Foods', 'IBM': 'IBM', 'ITW': 'Illinois Tool Works', 'KMB': 'Kimberly-Clark', 'LEG': 'Leggett & Platt', 'LIN': 'Linde', 'LOW': "Lowe's", 'MKC': 'McCormick', 'MMM': '3M', 'MO': 'Altria', 'NUE': 'Nucor', 'O': 'Realty Income', 'PEP': 'PepsiCo', 'PNR': 'Pentair', 'PPG': 'PPG Industries', 'ROP': 'Roper Technologies', 'SHW': 'Sherwin-Williams', 'SJM': 'J.M. Smucker', 'SO': 'Southern Company', 'SPGI': 'S&P Global', 'SWK': 'Stanley Black & Decker', 'SYY': 'Sysco', 'TGT': 'Target', 'TROW': 'T. Rowe Price', 'WMT': 'Walmart' };
const SECTOR_MAP = { 'PKO.WA': 'Bankowość', 'PEO.WA': 'Energia', 'SPL.WA': 'Spółdzielczość', 'ING.WA': 'Bankowość', 'MBK.WA': 'Bankowość', 'BHW.WA': 'Budownictwo', 'ALR.WA': 'Bankowość', 'PZU.WA': 'Ubezpieczenia', 'GPW.WA': 'Finanse / giełda', 'KRU.WA': 'Finanse', 'XTB.WA': 'Finanse', 'PKN.WA': 'Ropa naftowa', 'KGH.WA': 'Górnictwo', 'JSW.WA': 'Węgiel', 'PGE.WA': 'Energetyka', 'TPE.WA': 'Energetyka', 'ENA.WA': 'Energetyka', 'BDX.WA': 'Budownictwo', 'KTY.WA': 'Aluminium / opakowania', 'ATG.WA': 'Handel', 'SNT.WA': 'Farmacja', 'LWB.WA': 'Węgiel', 'APR.WA': 'Handel', 'AMC.WA': 'Rozrywka', 'FOR.WA': 'Meble', 'STX.WA': 'Spółdzielczość', 'DNP.WA': 'Nieruchomości', 'LPP.WA': 'Odzież', 'EURO.WA': 'Handel', 'ACP.WA': 'IT / oprogramowanie', 'CMR.WA': 'Produkcja', '11B.WA': 'Gry wideo', 'PLAYWAY.WA': 'Gry wideo', 'TXT.WA': 'Handel', 'OPL.WA': 'Handel', 'CPS.WA': 'Produkcja', 'WPL.WA': 'Produkcja', 'NEU.WA': 'Farmacja', 'DOM.WA': 'Deweloper', 'ATD.WA': 'Deweloper', 'DVL.WA': 'Deweloper', 'ECH.WA': 'Nieruchomości', 'AMB.WA': 'Nieruchomości', 'SNK.WA': 'Obuwie', 'WWL.WA': 'Produkcja', 'MNC.WA': 'Bankowość', 'PCR.WA': 'Farmacja', 'TOR.WA': 'Budownictwo', 'RBW.WA': 'Nieruchomości', 'VOT.WA': 'Technologia', 'CVX': 'Energia', 'MDT': 'Opieka zdrowotna', 'NEE': 'Energia odnawiana / utilities', 'PG': 'Produkty konsumpcyjne', 'MCD': 'Gastronomia / detal', 'KO': 'Napoje', 'JNJ': 'Opieka zdrowotna', 'ABBV': 'Farmacja', 'ABT': 'Opieka zdrowotna', 'XOM': 'Energia', 'AAPL': 'Technologia', 'ADM': 'Rolnictwo', 'ADP': 'Kadry i płace', 'AFL': 'Ubezpieczenia', 'AMGN': 'Biotech', 'APD': 'Chemia', 'AVY': 'Opakowania', 'BDX': 'Medycyna', 'BEN': 'Finanse', 'BF-B': 'Napoje', 'CAH': 'Farmacja', 'CAT': 'Maszyny', 'CB': 'Ubezpieczenia', 'CHD': 'Produkty konsumpcyjne', 'CHRW': 'Logistyka', 'CINF': 'Ubezpieczenia', 'CL': 'Produkty konsumpcyjne', 'CLX': 'Produkty gospodarcze', 'CSCO': 'Technologia', 'CTAS': 'Usługi biznesowe', 'DOV': 'Przemysł', 'ECL': 'Chemia', 'ED': 'Utilities', 'EMR': 'Automatyzacja', 'ESS': 'Nieruchomości', 'EXPD': 'Logistyka', 'FAST': 'Handel', 'FRT': 'Nieruchomości', 'GD': 'Obronność', 'GPC': 'Handel', 'GWW': 'Handel przemysłowy', 'HRL': 'Żywność', 'IBM': 'Technologia', 'ITW': 'Przemysł', 'KMB': 'Produkty higieniczne', 'LEG': 'Nieruchomości', 'LIN': 'Chemia', 'LOW': 'Handel detaliczny', 'MKC': 'Przyprawy', 'MMM': 'Przemysł', 'MO': 'Tytoń', 'NUE': 'Stal', 'O': 'Nieruchomości', 'PEP': 'Napoje / żywność', 'PNR': 'Inżynieria', 'PPG': 'Farby', 'ROP': 'Technologia', 'SHW': 'Farby', 'SJM': 'Żywność', 'SO': 'Utilities', 'SPGI': 'Finanse', 'SWK': 'Narzędzia', 'SYY': 'Żywność', 'TGT': 'Handel detaliczny', 'TROW': 'Finanse', 'WMT': 'Handel detaliczny' };

const TICKER_INFO = (() => {
  const catalog = [];
  for (const t of CATALOG.gpw_proposed || []) {
    catalog.push({ ticker: t, name: NAME_MAP[t] || t, market: 'GPW', currency: 'PLN', sector: SECTOR_MAP[t] || 'Inne' });
  }
  for (const t of [...(CATALOG.usa_fmp_proposed || []), ...(CATALOG.usa_other_aristocrats_proposed || [])]) {
    catalog.push({ ticker: t, name: NAME_MAP[t] || t, market: 'USA', currency: 'USD', sector: SECTOR_MAP[t] || 'Inne' });
  }
  return catalog;
})();


















const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Accept': 'application/json',
  'Accept-Language': 'en-US,en;q=0.9',
  'Referer': 'https://www.sec.gov/'
};

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

/** Finnhub: quote, profile, metrics, financials, recommendations */
async function finnhubQuote(ticker) {
  if (!FINNHUB_API_KEY) return null;
  try {
    const res = await fetch(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(ticker)}&token=${FINNHUB_API_KEY}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}
async function finnhubProfile(ticker) {
  if (!FINNHUB_API_KEY) return null;
  try {
    const res = await fetch(`https://finnhub.io/api/v1/stock/profile2?symbol=${encodeURIComponent(ticker)}&token=${FINNHUB_API_KEY}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}
async function finnhubMetrics(ticker) {
  if (!FINNHUB_API_KEY) return null;
  try {
    const res = await fetch(`https://finnhub.io/api/v1/stock/metric?symbol=${encodeURIComponent(ticker)}&metric=all&token=${FINNHUB_API_KEY}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}
async function finnhubFinancials(ticker) {
  if (!FINNHUB_API_KEY) return null;
  try {
    const res = await fetch(`https://finnhub.io/api/v1/stock/financials-reported?symbol=${encodeURIComponent(ticker)}&token=${FINNHUB_API_KEY}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}
async function finnhubRecommendations(ticker) {
  if (!FINNHUB_API_KEY) return null;
  try {
    const res = await fetch(`https://finnhub.io/api/v1/stock/recommendation?symbol=${encodeURIComponent(ticker)}&token=${FINNHUB_API_KEY}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}

/** Twelve Data: quote, RSI(14), EMA(200), time series */
async function twelveQuote(ticker) {
  if (!TWELVEDATA_API_KEY) return null;
  try {
    const res = await fetch(`https://api.twelvedata.com/quote?symbol=${encodeURIComponent(ticker)}&apikey=${TWELVEDATA_API_KEY}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}
async function twelveRSI(ticker) {
  if (!TWELVEDATA_API_KEY) return null;
  try {
    const res = await fetch(`https://api.twelvedata.com/rsi?symbol=${encodeURIComponent(ticker)}&interval=1day&time_period=14&apikey=${TWELVEDATA_API_KEY}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}
async function twelveEMA(ticker) {
  if (!TWELVEDATA_API_KEY) return null;
  try {
    const res = await fetch(`https://api.twelvedata.com/ema?symbol=${encodeURIComponent(ticker)}&interval=1day&time_period=200&apikey=${TWELVEDATA_API_KEY}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}

/** FMP: profile, metrics, DCF, dividends */
async function fmpProfile(ticker) {
  if (!FMP_API_KEY) return null;
  try {
    const res = await fetch(`https://financialmodelingprep.com/stable/profile?symbol=${encodeURIComponent(ticker)}&apikey=${FMP_API_KEY}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}
async function fmpMetrics(ticker) {
  if (!FMP_API_KEY) return null;
  try {
    const res = await fetch(`https://financialmodelingprep.com/stable/key-metrics-ttm?symbol=${encodeURIComponent(ticker)}&apikey=${FMP_API_KEY}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}
async function fmpDCF(ticker) {
  if (!FMP_API_KEY) return null;
  try {
    const res = await fetch(`https://financialmodelingprep.com/stable/discounted-cash-flow?symbol=${encodeURIComponent(ticker)}&apikey=${FMP_API_KEY}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}

/** Alpha Vantage: OVERVIEW, DIVIDENDS */
async function alphaOverview(ticker) {
  if (!ALPHAVANTAGE_API_KEY) return null;
  try {
    const res = await fetch(`https://www.alphavantage.co/query?function=OVERVIEW&symbol=${encodeURIComponent(ticker)}&apikey=${ALPHAVANTAGE_API_KEY}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}
async function alphaDividends(ticker) {
  if (!ALPHAVANTAGE_API_KEY) return null;
  try {
    const res = await fetch(`https://www.alphavantage.co/query?function=DIVIDENDS&symbol=${encodeURIComponent(ticker)}&apikey=${ALPHAVANTAGE_API_KEY}`);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}

/** Yahoo Finance: chart with dividends */
async function yahooChartDividends(ticker, market) {
  try {
    const yahooTicker = market === 'GPW' ? ticker + '.WA' : ticker;
    const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooTicker)}?range=2y&events=div`, {
      headers: { 'User-Agent': HEADERS['User-Agent'] }
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (e) { return null; }
}

async function fetchJson(url, maxRetries = 2) {
  let lastErr = null;
  for (let i = 0; i <= maxRetries; i++) {
    try {
      const res = await fetch(url, { headers: HEADERS });
      if (!res.ok) {
        lastErr = new Error(`HTTP ${res.status} for ${url}`);
        if (res.status === 429 || res.status === 403) { await delay(1000 * (i + 1)); continue; }
        throw lastErr;
      }
      return await res.json();
    } catch (err) {
      lastErr = err;
      if (i < maxRetries) await delay(800 * (i + 1));
    }
  }
  throw lastErr;
}

/**
 * SEC EDGAR: szukaj CIK spółki po tickerze
 */
async function secCompanyTickerLookup(ticker) {
  try {
    const url = `https://www.sec.gov/files/company_tickers.json`;
    const data = await fetchJson(url);
    for (const key of Object.keys(data)) {
      const rec = data[key];
      if (rec.ticker === ticker) return { cik: String(rec.cik_str).padStart(10, '0'), name: rec.title };
    }
  } catch (e) { console.warn(`SEC lookup fail for ${ticker}:`, e.message); }
  return null;
}

/**
 * SEC EDGAR: pobierz Company Facts dla CIK
 */
async function secCompanyFacts(cik) {
  try {
    const url = `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`;
    return await fetchJson(url);
  } catch (e) { console.warn(`SEC companyfacts fail for CIK ${cik}:`, e.message); return null; }
}

/**
 * Wyciągnij wartość ze wskazanego tagu XBRL z ostatnich N okresów
 */
function extractFacts(facts, tagNames, units = 'USD', maxPeriods = 20) {
  if (!facts) return [];
  const usFacts = facts[units] || {};
  for (const tag of tagNames) {
    if (usFacts[tag]) {
      const arr = usFacts[tag]
        .filter(f => f.form && ['10-K','10-Q','8-K'].includes(f.form))
        .sort((a,b) => new Date(b.end || a.end) - new Date(a.end || b.end))
        .slice(0, maxPeriods);
      if (arr.length > 0) return arr;
    }
  }
  return [];
}

function valOrNull(f) { return f && f.val != null ? f.val : null; }

function cagr(values, years) {
  if (!values || values.length < 2) return null;
  const first = values[values.length - 1];
  const last = values[0];
  if (!first || !last || first <= 0) return null;
  const n = years || (values.length - 1);
  return Math.pow(last / first, 1 / n) - 1;
}

function safeDiv(a, b) {
  if (a == null || b == null || b === 0) return null;
  return a / b;
}

function percentileRank(sorted, val) {
  if (val == null) return null;
  let below = 0;
  for (const v of sorted) if (v < val) below++;
  return below / sorted.length;
}

/**
 * Określa czy dostarczone dane finansowe są wystarczające do obliczenia wiarygodnej punktacji.
 * Wymagane: przychody, zysk netto, kapitał własny lub dług, cena rynkowa.
 */
function hasEnoughFinancialData(fin, price, marketCap) {
  return !!(fin.revenueLatest && fin.netIncomeLatest != null && (fin.equityLatest || fin.debtLatest) && price);
}

/**
 * Określa czy dostarczone dane wyceny są wystarczające.
 * Wymagane: co najmniej jeden wskaźnik wyceny (P/E, P/B, EV/EBITDA, DDM).
 */
function hasEnoughValuationData(val) {
  return !!(val.peEstimate || val.pbEstimate || val.evEbitdaEstimate || val.ddmEstimate);
}

/**
 * Oblicza punkty Business Quality tylko gdy są dostępne dane. Zwraca null jeśli nie można ocenić.
 */
function scoreBusinessQuality(fin) {
  let score = 0;
  let hasData = false;
  if (fin.netMargin != null) { hasData = true; if (fin.netMargin > 0.15) score += 5; else if (fin.netMargin > 0.08) score += 3; else if (fin.netMargin > 0) score += 1; }
  if (fin.roe != null) { hasData = true; if (fin.roe > 0.15) score += 5; else if (fin.roe > 0.10) score += 3; else if (fin.roe > 0) score += 1; }
  if (fin.revenueCAGR5 != null) { hasData = true; if (fin.revenueCAGR5 > 0.05) score += 3; }
  if (fin.debtToEquity != null) { hasData = true; if (fin.debtToEquity < 0.5) score += 2; }
  return hasData ? score : null;
}

function scoreGrowthValuation(fin) {
  let score = 0;
  let hasData = false;
  if (fin.revenueCAGR5 != null) { hasData = true; if (fin.revenueCAGR5 > 0.10) score += 6; else if (fin.revenueCAGR5 > 0.05) score += 4; else if (fin.revenueCAGR5 > 0) score += 2; }
  if (fin.epsCAGR5 != null) { hasData = true; if (fin.epsCAGR5 > 0.10) score += 6; else if (fin.epsCAGR5 > 0.05) score += 4; else if (fin.epsCAGR5 > 0) score += 2; }
  if (fin.roic != null) { hasData = true; if (fin.roic > 0.10) score += 6; }
  if (fin.fcfYield != null) { hasData = true; if (fin.fcfYield > 0.04) score += 6; }
  if (fin.revenueCAGR3 != null) { hasData = true; if (fin.revenueCAGR3 > 0) score += 3; }
  if (fin.revenueCAGR10 != null) { hasData = true; if (fin.revenueCAGR10 > 0) score += 3; }
  return hasData ? score : null;
}

function scoreRiskAnalysis(fin) {
  let score = 0;
  let hasData = false;
  if (fin.debtToEquity != null) { hasData = true; if (fin.debtToEquity < 0.3) score += 4; else if (fin.debtToEquity < 0.7) score += 2; else if (fin.debtToEquity > 1.5) score -= 2; }
  if (fin.currentRatio != null) { hasData = true; if (fin.currentRatio > 2) score += 3; else if (fin.currentRatio > 1.5) score += 2; }
  if (fin.netMargin != null) { hasData = true; if (fin.netMargin > 0) score += 4; }
  if (fin.roe != null) { hasData = true; if (fin.roe > 0.08) score += 4; }
  if (fin.fcfLatest != null) { hasData = true; if (fin.fcfLatest > 0) score += 4; }
  if (fin.revenueCAGR5 != null) { hasData = true; if (fin.revenueCAGR5 > 0) score += 3; }
  return hasData ? score : null;
}

function scoreTimingCatalysts(fin, md) {
  let score = 0;
  let hasData = false;
  if (fin.fcfYield != null) { hasData = true; if (fin.fcfYield > 0.05) score += 3; }
  if (fin.payoutRatio != null) { hasData = true; if (fin.payoutRatio > 0 && fin.payoutRatio < 0.7) score += 3; }
  if (md.dividendYield != null) { hasData = true; if (md.dividendYield > 0.03) score += 2; }
  if (md.dividendGrowth != null) { hasData = true; if (md.dividendGrowth > 0) score += 2; }
  return hasData ? score : null;
}

async function analyzeTicker(tickerInfo, marketData) {
  const { ticker, name, market, currency, sector } = tickerInfo;
  const md = marketData[firebaseKey(ticker)] || {};
  const result = {
    ticker, name, market, currency, sector,
    price: md.price || null,
    priceDate: md.lastUpdated || null,
    sector,
    dataCompleteness: { market: !!md.price, financials: false, valuation: false, dividends: false },
    scores: { businessQuality: null, maxBQ: 35, growthValuation: null, maxGV: 30, riskAnalysis: null, maxRA: 25, timingCatalysts: null, maxTC: 10, total: null, maxPossible: 100, grade: null },
    fundamentals: {},
    valuation: {},
    dividendQuality: {},
    scenarios: {},
    status: 'BRAK DANYCH',
    lastAnalyzed: new Date().toISOString(),
    sources: [],
    errors: [],
    warning: null
  };

  if (!md.price) {
    result.errors.push('Brak ceny rynkowej – nie można przeprowadzić analizy');
    result.warning = 'Brak ceny rynkowej z Yahoo Finance';
    return result;
  }
  result.sources.push('Yahoo Finance (cena, dywidendy)');
  result.dataCompleteness.market = true;

  let facts = null;
  if (market === 'USA') {
    const lookup = await secCompanyTickerLookup(ticker);
    if (lookup) {
      result.sources.push('SEC EDGAR (10-K/10-Q/8-K)');
      facts = await secCompanyFacts(lookup.cik);
      if (facts) result.dataCompleteness.financials = true;
    } else {
      result.errors.push('Brak CIK w SEC EDGAR');
      result.warning = 'Brak identyfikatora CIK w SEC EDGAR';
    }
  } else {
    // GPW – użyj dostępnych źródeł: Finnhub, Twelve Data, FMP, Alpha Vantage, Yahoo Finance
    const gpwTicker = ticker.endsWith('.WA') ? ticker : ticker + '.WA';

    // Finnhub
    const fhProfile = await finnhubProfile(gpwTicker);
    if (fhProfile) {
      result.sources.push('Finnhub (profil spółki)');
      result.finnhubProfile = fhProfile;
      if (fhProfile.marketCapitalization) result.marketCap = fhProfile.marketCapitalization;
    }
    const fhMetrics = await finnhubMetrics(gpwTicker);
    if (fhMetrics && fhMetrics.metric) {
      result.sources.push('Finnhub (wskaźniki fundamentalne)');
      result.finnhubMetrics = fhMetrics.metric;
    }
    const fhFinancials = await finnhubFinancials(gpwTicker);
    if (fhFinancials && fhFinancials.data) {
      result.sources.push('Finnhub (sprawozdania finansowe)');
      result.finnhubFinancials = fhFinancials.data;
    }
    const fhRec = await finnhubRecommendations(gpwTicker);
    if (fhRec) {
      result.sources.push('Finnhub (rekomendacje analityków)');
      result.finnhubRecommendations = fhRec;
    }

    // Twelve Data
    const tdQuote = await twelveQuote(gpwTicker);
    if (tdQuote) {
      result.sources.push('Twelve Data (cena, dane techniczne)');
      result.twelveQuote = tdQuote;
    }
    const tdRSI = await twelveRSI(gpwTicker);
    if (tdRSI && tdRSI.values) {
      result.sources.push('Twelve Data (RSI(14))');
      result.twelveRSI = tdRSI.values[0] || null;
    }
    const tdEMA = await twelveEMA(gpwTicker);
    if (tdEMA && tdEMA.values) {
      result.sources.push('Twelve Data (EMA(200))');
      result.twelveEMA = tdEMA.values[0] || null;
    }

    // FMP
    const fmpProf = await fmpProfile(gpwTicker);
    if (fmpProf && Array.isArray(fmpProf) && fmpProf[0]) {
      result.sources.push('FMP (profil, wycena)');
      result.fmpProfile = fmpProf[0];
    }
    const fmpMet = await fmpMetrics(gpwTicker);
    if (fmpMet && Array.isArray(fmpMet) && fmpMet[0]) {
      result.sources.push('FMP (metryki TTM)');
      result.fmpMetrics = fmpMet[0];
    }
    const fmpDcf = await fmpDCF(gpwTicker);
    if (fmpDcf && Array.isArray(fmpDcf) && fmpDcf[0]) {
      result.sources.push('FMP (DCF)');
      result.fmpDCF = fmpDcf[0];
    }

    // Alpha Vantage
    const avOverview = await alphaOverview(gpwTicker);
    if (avOverview && avOverview.Symbol) {
      result.sources.push('Alpha Vantage (OVERVIEW)');
      result.alphaOverview = avOverview;
    }
    const avDiv = await alphaDividends(gpwTicker);
    if (avDiv) {
      result.sources.push('Alpha Vantage (DIVIDENDS)');
      result.alphaDividends = avDiv;
    }

    // Yahoo Finance – historia dywidend
    const yahooChart = await yahooChartDividends(ticker, market);
    if (yahooChart && yahooChart.chart?.result?.[0]) {
      result.sources.push('Yahoo Finance (historia cen i dywidend)');
      result.yahooChart = yahooChart.chart.result[0];
    }

    if (result.sources.length === 0) {
      result.errors.push('Dane finansowe GPW: żadne źródło nie zwróciło danych');
      result.warning = 'Brak danych finansowych dla GPW z dostępnych źródeł';
    } else {
      result.dataCompleteness.financials = true;
    }
  }

  const fin = {};
  if (facts) {
    const f = facts.facts || {};
    const us = f.USD || {};
    const rev = extractFacts(us, ['Revenues', 'RevenueFromContractWithCustomerExcludingAssessedTax', 'SalesRevenueNet']);
    const revVals = rev.map(v => valOrNull(v)).filter(v => v != null);
    fin.revenue = revVals;
    fin.revenueCAGR3 = cagr(revVals.slice(0, 4), 3);
    fin.revenueCAGR5 = cagr(revVals.slice(0, 6), 5);
    fin.revenueCAGR10 = cagr(revVals.slice(0, 11), 10);
    const ni = extractFacts(us, ['NetIncomeLoss', 'NetIncome']);
    const niVals = ni.map(v => valOrNull(v)).filter(v => v != null);
    fin.netIncome = niVals;
    fin.epsCAGR3 = cagr(niVals.slice(0, 4), 3);
    fin.epsCAGR5 = cagr(niVals.slice(0, 6), 5);
    fin.epsCAGR10 = cagr(niVals.slice(0, 11), 10);
    const ebitda = extractFacts(us, ['EarningsBeforeInterestTaxesDepreciationAndAmortization', 'OperatingIncomeLoss']);
    const ebitdaVals = ebitda.map(v => valOrNull(v)).filter(v => v != null);
    fin.ebitda = ebitdaVals;
    fin.ebitdaCAGR3 = cagr(ebitdaVals.slice(0, 4), 3);
    fin.ebitdaCAGR5 = cagr(ebitdaVals.slice(0, 6), 5);
    const fcf = extractFacts(us, ['FreeCashFlow', 'NetCashProvidedByUsedInOperatingActivities']);
    const fcfVals = fcf.map(v => valOrNull(v)).filter(v => v != null);
    fin.fcf = fcfVals;
    fin.fcfCAGR3 = cagr(fcfVals.slice(0, 4), 3);
    fin.fcfCAGR5 = cagr(fcfVals.slice(0, 6), 5);
    const assets = extractFacts(us, ['Assets']);
    const debt = extractFacts(us, ['LongTermDebtNoncurrent', 'DebtCurrent', 'LongTermDebt']);
    const equity = extractFacts(us, ['StockholdersEquity', 'CommonStockholdersEquity']);
    fin.totalAssets = assets.map(v => valOrNull(v)).filter(v => v != null);
    fin.totalDebt = debt.map(v => valOrNull(v)).filter(v => v != null);
    fin.totalEquity = equity.map(v => valOrNull(v)).filter(v => v != null);
    fin.revenueLatest = revVals[0] || null;
    fin.netIncomeLatest = niVals[0] || null;
    fin.fcfLatest = fcfVals[0] || null;
    fin.assetsLatest = fin.totalAssets[0] || null;
    fin.debtLatest = fin.totalDebt[0] || null;
    fin.equityLatest = fin.totalEquity[0] || null;
    fin.ebitdaLatest = ebitdaVals[0] || null;
  }
  result.fundamentals = fin;

  const price = md.price;
  const revenueLatest = fin.revenueLatest;
  const netIncomeLatest = fin.netIncomeLatest;
  const fcfLatest = fin.fcfLatest;
  const assetsLatest = fin.assetsLatest;
  const debtLatest = fin.debtLatest;
  const equityLatest = fin.equityLatest;
  result.marketCap = md.marketCap || null;

  fin.grossMargin = null;
  fin.operatingMargin = (revenueLatest && fin.ebitdaLatest != null) ? safeDiv(fin.ebitdaLatest, revenueLatest) : null;
  fin.netMargin = (revenueLatest && netIncomeLatest != null) ? safeDiv(netIncomeLatest, revenueLatest) : null;
  fin.roe = (netIncomeLatest != null && equityLatest) ? safeDiv(netIncomeLatest, equityLatest) : null;
  fin.roa = (netIncomeLatest != null && assetsLatest) ? safeDiv(netIncomeLatest, assetsLatest) : null;
  fin.roic = null;
  fin.netDebtToEbitda = null;
  fin.debtToEquity = (debtLatest && equityLatest) ? safeDiv(debtLatest, equityLatest) : null;
  fin.interestCoverage = null;
  fin.fcfYield = (fcfLatest && result.marketCap) ? safeDiv(fcfLatest, result.marketCap) : null;
  fin.payoutRatio = null;

  // Wycena – wylicz tylko jeśli są dane
  const val = {};
  if (netIncomeLatest && result.marketCap) val.peEstimate = result.marketCap / netIncomeLatest;
  if (equityLatest && result.marketCap) val.pbEstimate = result.marketCap / equityLatest;
  if (fin.ebitdaLatest && result.marketCap && debtLatest) val.evEbitdaEstimate = (result.marketCap + debtLatest) / fin.ebitdaLatest;
  if (md.annualDividendSum && md.dividendGrowth != null) {
    const reqReturn = 0.08;
    if (md.dividendGrowth < reqReturn) val.ddmEstimate = md.annualDividendSum / (reqReturn - md.dividendGrowth);
  }
  result.valuation = val;
  result.dataCompleteness.valuation = hasEnoughValuationData(val);

  const dq = {};
  dq.dividendYield = md.dividendYield || null;
  dq.dividendGrowth = md.dividendGrowth || null;
  dq.consecutiveYears = md.consecutiveYears || 0;
  dq.payoutRatio = fin.payoutRatio;
  dq.fcfCoverage = (fcfLatest && md.annualDividendSum) ? safeDiv(fcfLatest, md.annualDividendSum) : null;
  dq.dividendHistory = md.dividendHistory || [];
  dq.annualDividendSum = md.annualDividendSum || null;
  result.dividendQuality = dq;
  result.dataCompleteness.dividends = !!md.dividendYield;

  // Scenariusze – tylko jeśli jest cena i jakiekolwiek dane wzrostu
  const scen = {};
  const baseGrowth = fin.revenueCAGR5 != null ? fin.revenueCAGR5 : 0.03;
  const priceGrowthBase = Math.min(Math.max(baseGrowth, -0.05), 0.15);
  for (const [key, mult] of [['BEAR', 0.5], ['BASE', 1.0], ['BULL', 1.5]]) {
    const g = priceGrowthBase * mult;
    const futurePrice = price * Math.pow(1 + g, 3);
    const totalReturn = (futurePrice - price) / price;
    const divReturn = (dq.dividendYield || 0) * 3;
    scen[key] = {
      priceChange3Y: g * 3,
      futurePrice,
      totalReturn: totalReturn + divReturn,
      priceReturn: totalReturn,
      dividendReturn: divReturn,
      assumptions: `Wzrost przychodów: ${(baseGrowth * 100).toFixed(1)}%/rok, mnożnik scenariusza: ${mult}`
    };
  }
  result.scenarios = scen;

  // === PUNKTACJA – tylko jeśli są dane ===
  const scoreBQ = scoreBusinessQuality(fin);
  const scoreGV = scoreGrowthValuation(fin);
  const scoreRA = scoreRiskAnalysis(fin);
  const scoreTC = scoreTimingCatalysts(fin, md);

  const hasFinancials = hasEnoughFinancialData(fin, price, result.marketCap);
  const hasValuation = result.dataCompleteness.valuation;

  // Określ status analizy
  if (hasFinancials && hasValuation) {
    result.status = 'ANALIZA UKOŃCZONA';
  } else if (md.price || facts || dq.dividendYield) {
    result.status = 'ANALIZA NIEPEŁNA';
  } else {
    result.status = 'BRAK DANYCH';
  }

  // Przypisz punkty tylko jeśli można obliczyć wiarygodny wynik
  if (result.status === 'ANALIZA UKOŃCZONA') {
    const total = scoreBQ + scoreGV + scoreRA + scoreTC;
    result.scores = {
      businessQuality: scoreBQ, maxBQ: 35,
      growthValuation: scoreGV, maxGV: 30,
      riskAnalysis: scoreRA, maxRA: 25,
      timingCatalysts: scoreTC, maxTC: 10,
      total, maxPossible: 100,
      grade: total >= 85 ? 'Exceptional (6)' : total >= 70 ? 'Strong (5)' : total >= 55 ? 'Good (4)' : total >= 40 ? 'Fair (3)' : 'Weak (1-2)'
    };

    // Rekomendacja tylko przy ukończonej analizie
    if (total >= 70 && fin.fcfYield && fin.fcfYield > 0.04) result.recommendation = 'KUPUJ';
    else if (total >= 55) result.recommendation = 'OBSERWUJ';
    else if (total >= 40) result.recommendation = 'WSTRZYMAJ SIĘ';
    else result.recommendation = 'UNIKAJ';
  } else {
    // Nie przyznawaj punktów za brak danych
    result.scores = {
      businessQuality: null, maxBQ: 35,
      growthValuation: null, maxGV: 30,
      riskAnalysis: null, maxRA: 25,
      timingCatalysts: null, maxTC: 10,
      total: null, maxPossible: 100,
      grade: null
    };
    if (result.status === 'BRAK DANYCH') {
      result.recommendation = 'BRAK DANYCH DO OCENY';
      result.recommendationReason = 'Brak wystarczających danych do przeprowadzenia analizy fundamentalnej';
    } else {
      result.recommendation = 'WSTRZYMAJ SIĘ';
      result.recommendationReason = 'Brak kluczowych danych finansowych lub wyceny – analiza niepełna';
    }
  }

  return result;
}

async function main() {
  const runStartedAt = new Date().toISOString();
  console.log(`🔄 Rozpoczynanie analizy fundamentalnej o ${runStartedAt}...`);
  console.log(`📋 Liczba spółek: ${TICKER_INFO.length}`);

  let marketData = {};
  try {
    const res = await fetch(FIREBASE_DB_URL + MARKET_DATA_PATH, { headers: { 'Accept': 'application/json' } });
    if (res.ok) marketData = await res.json() || {};
  } catch (e) { console.warn('Nie udało się pobrać danych rynkowych:', e.message); }

  const fxRate = marketData[FX_KEY]?.price || 4.00;
  console.log(`💱 Kurs USD/PLN: ${fxRate}`);

  const results = {};
  let ok = 0, partial = 0, fail = 0;

  for (const ti of TICKER_INFO) {
    try {
      const r = await analyzeTicker(ti, marketData);
      results[firebaseKey(ti.ticker)] = r;
      if (r.status === 'ANALIZA UKOŃCZONA') ok++;
      else if (r.status === 'ANALIZA NIEPEŁNA') partial++;
      else fail++;
      console.log(`${r.status === 'ANALIZA UKOŃCZONA' ? '✓' : r.status === 'ANALIZA NIEPEŁNA' ? '⚠' : '✗'} ${ti.ticker}: ${r.status} (score: ${r.scores.total})`);
    } catch (e) {
      console.error(`✗ ${ti.ticker}: ${e.message}`);
      results[firebaseKey(ti.ticker)] = {
        ticker: ti.ticker, name: ti.name, market: ti.market, currency: ti.currency, sector: ti.sector,
        status: 'BŁĄD ANALIZY', error: e.message, lastAnalyzed: new Date().toISOString(), scores: { total: null }
      };
      fail++;
    }
    await delay(400);
  }

  const payload = {
    _lastUpdated: runStartedAt,
    _source: 'automatic-fundamental-analysis',
    _tickerCount: TICKER_INFO.length,
    _summary: { ok, partial, fail, fxRate },
    ...results
  };

  // Zapisz bieżące wyniki do Firebase
  const putRes = await fetch(FIREBASE_DB_URL + FIREBASE_PATH, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!putRes.ok) { const t = await putRes.text(); console.error('❌ Błąd zapisu Firebase:', putRes.status, t); process.exit(1); }

  console.log(`✅ Zapisano analizę do Firebase: ${ok} zakończona, ${partial} niepełna, ${fail} błąd.`);

  // Zapisz historię analiz (nie nadpisuj poprzednich)
  try {
    const histRes = await fetch(FIREBASE_DB_URL + FIREBASE_HISTORY_PATH, { headers: { 'Accept': 'application/json' } });
    let history = {};
    if (histRes.ok) history = await histRes.json() || {};

    const historyEntry = {
      [runStartedAt]: {
        timestamp: runStartedAt,
        summary: { ok, partial, fail, fxRate },
        results: results
      }
    };

    const updatedHistory = { ...history, ...historyEntry };

    const putHistRes = await fetch(FIREBASE_DB_URL + FIREBASE_HISTORY_PATH, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updatedHistory)
    });
    if (!putHistRes.ok) { const t = await putHistRes.text(); console.error('❌ Błąd zapisu historii Firebase:', putHistRes.status, t); }
    else { console.log('✅ Zapisano historię analiz do Firebase.'); }
  } catch (e) { console.warn('Błąd zapisu historii:', e.message); }

  const verify = await fetch(FIREBASE_DB_URL + FIREBASE_PATH, { headers: { 'Accept': 'application/json' } });
  if (verify.ok) { const vd = await verify.json(); console.log(`🔍 Weryfikacja: ${Object.keys(vd).length} kluczy w Firebase.`); }
}

main().catch(err => { console.error('❌ Krytyczny błąd:', err); process.exit(1); });