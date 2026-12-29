/**
 * Dividend Hub collector — Node.js 20+
 *
 * IMPORTANT:
 * - This is a conservative integration template, not a guarantee that every provider
 *   endpoint/ticker is enabled by a given free plan.
 * - Keep the existing app workflows and Firebase nodes intact.
 * - Writes only to /kalkulator_emerytalny_dane_rynkowe/dividend_hub.
 * - Missing/failed provider data is represented as null plus diagnostics; never fabricate values.
 */
const fs = require("node:fs");
const path = require("node:path");

const DB = (process.env.FIREBASE_DB_URL || "https://monopoly-go-c374f-default-rtdb.europe-west1.firebasedatabase.app").replace(/\/+$/, "");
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

function firebaseKey(value) {
  return String(value).normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[.#$/[\]]/g, "_").replace(/[^A-Za-z0-9_-]/g, "_").replace(/_+/g, "_")
    .replace(/^[_\s]+|[_\s]+$/g, "") || "unknown";
}
function num(v) {
  if (v === null || v === undefined || v === "" || v === "None") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
async function getJson(url, source) {
  try {
    const response = await fetch(url, { headers: { "User-Agent": "DividendHub/1.0 contact: repository-owner" } });
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { data = null; }
    if (!response.ok) return { ok: false, status: response.status, error: `${source} HTTP ${response.status}`, data };
    return { ok: true, status: response.status, data };
  } catch (e) {
    return { ok: false, status: 0, error: `${source}: ${e.message}`, data: null };
  }
}
function blankStock(ticker, market, currency) {
  return { ticker, market, currency, price: null, changePercent: null, pe: null, pb: null,
    roe: null, debtToEquity: null, payoutRatio: null, dividendYield: null,
    lastDividend: null, exDividendDate: null, paymentDate: null, rsi14: null, ema200: null,
    aboveEma200: null, sources: {}, errors: [], updatedAt: new Date().toISOString() };
}
async function finnhub(ticker, stock) {
  if (!KEYS.finnhub) { stock.sources.finnhub = "NO_KEY"; return; }
  const base = "https://finnhub.io/api/v1";
  const q = await getJson(`${base}/quote?symbol=${encodeURIComponent(ticker)}&token=${KEYS.finnhub}`, "Finnhub quote");
  stock.sources.finnhubQuote = q.status;
  if (q.ok && q.data) {
    stock.price = num(q.data.c);
    stock.changePercent = num(q.data.dp);
  } else stock.errors.push(q.error || "Finnhub quote: missing data");

  await sleep(1200);
  const m = await getJson(`${base}/stock/metric?symbol=${encodeURIComponent(ticker)}&metric=all&token=${KEYS.finnhub}`, "Finnhub metric");
  stock.sources.finnhubMetric = m.status;
  if (m.ok && m.data?.metric) {
    const x = m.data.metric;
    stock.pe = num(x.peBasicExclExtraTTM);
    stock.pb = num(x.pbAnnual);
    stock.roe = num(x.roeTTM);
    stock.debtToEquity = num(x["totalDebt/totalEquityAnnual"]);
    stock.payoutRatio = num(x.payoutRatioAnnual);
    stock.dividendYield = num(x.dividendYieldIndicatedAnnual);
  } else stock.errors.push(m.error || "Finnhub metric: missing data");

  await sleep(1200);
  const prof = await getJson(`${base}/stock/profile2?symbol=${encodeURIComponent(ticker)}&token=${KEYS.finnhub}`, "Finnhub profile");
  stock.sources.finnhubProfile = prof.status;
  if (prof.ok && prof.data) stock.profile = prof.data;

  await sleep(1200);
  const rec = await getJson(`${base}/stock/recommendation?symbol=${encodeURIComponent(ticker)}&token=${KEYS.finnhub}`, "Finnhub recommendation");
  stock.sources.finnhubRecommendation = rec.status;
  if (rec.ok && Array.isArray(rec.data) && rec.data.length) stock.recommendation = rec.data[0];

  await sleep(1200);
  const fin = await getJson(`${base}/stock/financials-reported?symbol=${encodeURIComponent(ticker)}&token=${KEYS.finnhub}`, "Finnhub financials");
  stock.sources.finnhubFinancials = fin.status;
  if (fin.ok && fin.data) stock.financialsReported = fin.data;

  await sleep(1200);
  const peers = await getJson(`${base}/stock/peers?symbol=${encodeURIComponent(ticker)}&token=${KEYS.finnhub}`, "Finnhub peers");
  stock.sources.finnhubPeers = peers.status;
  if (peers.ok && Array.isArray(peers.data)) stock.peers = peers.data;
}
async function finnhubIPOCalendar() {
  const out = [];
  if (!KEYS.finnhub) return out;
  const base = "https://finnhub.io/api/v1";
  const from = iso(new Date(Date.now() - DAY_MS * 30));
  const to = iso(new Date(Date.now() + DAY_MS * 90));
  const r = await getJson(`${base}/calendar/ipo?from=${from}&to=${to}&token=${KEYS.finnhub}`, "Finnhub IPO calendar");
  if (!r.ok || !Array.isArray(r.data?.ipoCalendar)) return out;
  for (const c of r.data.ipoCalendar) out.push({
    ticker: c.symbol || null, name: c.name || null, exchange: c.exchange || null,
    ipoDate: c.date || null, sharePrice: num(c.sharePrice), priceRange: c.priceRange || null,
    company: c.company || null, source: "Finnhub IPO Calendar", retrievedAt: new Date().toISOString()
  });
  return out;
}
async function twelveData(ticker, stock) {
  if (!KEYS.twelveData) return;
  // Twelve Data's symbol/exchange syntax and entitlement must be confirmed for each GPW symbol.
  const symbol = ticker.replace(/\.WA$/i, "");
  const base = "https://api.twelvedata.com";
  const endpoints = [
    ["quote", `${base}/quote?symbol=${encodeURIComponent(symbol)}&exchange=WSE&apikey=${KEYS.twelveData}`],
    ["rsi", `${base}/rsi?symbol=${encodeURIComponent(symbol)}&exchange=WSE&interval=1day&time_period=14&apikey=${KEYS.twelveData}`],
    ["ema", `${base}/ema?symbol=${encodeURIComponent(symbol)}&exchange=WSE&interval=1day&time_period=200&apikey=${KEYS.twelveData}`]
  ];
  for (const [kind, url] of endpoints) {
    const r = await getJson(url, `Twelve Data ${kind}`);
    stock.sources[`twelveData_${kind}`] = r.status;
    if (!r.ok) { stock.errors.push(r.error || `Twelve Data ${kind}: missing data`); continue; }
    if (kind === "quote") {
      stock.price = num(r.data?.close ?? r.data?.price);
      stock.changePercent = num(r.data?.percent_change);
    } else if (kind === "rsi") stock.rsi14 = num(r.data?.values?.[0]?.rsi);
    else stock.ema200 = num(r.data?.values?.[0]?.ema);
    await sleep(8000); // conservative pacing; workflow must still respect aggregate daily quota
  }
  if (stock.price !== null && stock.ema200 !== null) stock.aboveEma200 = stock.price > stock.ema200;
}
async function eodhdCalendars() {
  const out = { earnings: [], ipo: [], splits: [] };
  if (!KEYS.eodhd) return out;
  const base = "https://eodhd.com/api";
  const apiKey = KEYS.eodhd || "";
  const from = iso(new Date(Date.now() - DAY_MS * 7));
  const to = iso(new Date(Date.now() + DAY_MS * 90));
  if (apiKey) {
    const rIpo = await getJson(`${base}/calendar?from=${from}&to=${to}&type=IPO&api_token=${apiKey}&fmt=json`, "EODHD IPO calendar");
    if (rIpo.ok && Array.isArray(rIpo.data)) out.ipo = rIpo.data.map(c => ({ ticker: c.symbol, name: c.name, exchange: c.exchange, ipoDate: c.date, source: "EODHD IPO Calendar" }));
    const rSplit = await getJson(`${base}/calendar?from=${from}&to=${to}&type=split&api_token=${apiKey}&fmt=json`, "EODHD splits calendar");
    if (rSplit.ok && Array.isArray(rSplit.data)) out.splits = rSplit.data.map(c => ({ ticker: c.symbol, name: c.name, exchange: c.exchange, splitDate: c.date, ratio: c.ratio, source: "EODHD Splits" }));
  }
  return out;
}
async function yahooDividends(ticker, stock) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=5y&interval=1d&events=div`;
  const r = await getJson(url, "Yahoo Finance chart");
  stock.sources.yahooDividends = r.status;
  if (!r.ok) { stock.errors.push(r.error || "Yahoo Finance: missing data"); return; }
  const root = r.data?.chart?.result?.[0];
  if (!root) { stock.errors.push("Yahoo Finance: empty chart result"); return; }
  if (stock.price === null) stock.price = num(root.meta?.regularMarketPrice);
  const events = Object.values(root.events?.dividends || {}).sort((a,b) => b.date-a.date);
  if (events.length) {
    stock.lastDividend = num(events[0].amount);
    stock.exDividendDate = new Date(events[0].date * 1000).toISOString().slice(0,10);
    const latestYear = events.filter(e => e.date >= (Date.now()/1000 - 365*86400));
    if (stock.price && latestYear.length) stock.dividendYield = Number((latestYear.reduce((s,e)=>s+num(e.amount),0)/stock.price*100).toFixed(4));
  }
}
async function alphaVantageDividends(ticker, stock) {
  if (!KEYS.alphaVantage) return;
  const url = `https://www.alphavantage.co/query?function=DIVIDENDS&symbol=${encodeURIComponent(ticker)}&apikey=${KEYS.alphaVantage}`;
  const r = await getJson(url, "Alpha Vantage dividends");
  stock.sources.alphaVantageDividends = r.status;
  if (!r.ok || !Array.isArray(r.data?.data)) { stock.errors.push(r.error || r.data?.Note || r.data?.Information || "Alpha Vantage dividends unavailable"); return; }
  const rows = r.data.data.filter(x => x.ex_dividend_date).sort((a,b)=>b.ex_dividend_date.localeCompare(a.ex_dividend_date));
  if (rows.length) {
    stock.exDividendDate = rows[0].ex_dividend_date;
    stock.paymentDate = rows[0].payment_date || null;
    stock.lastDividend = num(rows[0].amount);
  }
}
async function alphaVantageOverview(ticker, stock) {
  if (!KEYS.alphaVantage) return;
  const url = `https://www.alphavantage.co/query?function=OVERVIEW&symbol=${encodeURIComponent(ticker)}&apikey=${KEYS.alphaVantage}`;
  const r = await getJson(url, "Alpha Vantage overview");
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
}
async function fmpDividends(ticker, stock) {
  if (!KEYS.fmp) return;
  // FMP endpoint versions/entitlements change. Keep failures visible; do not infer coverage.
  const url = `https://financialmodelingprep.com/stable/dividends?symbol=${encodeURIComponent(ticker)}&apikey=${KEYS.fmp}`;
  const r = await getJson(url, "FMP dividends");
  stock.sources.fmpDividends = r.status;
  const rows = Array.isArray(r.data) ? r.data : [];
  if (!r.ok || !rows.length) { stock.errors.push(r.error || "FMP dividends unavailable for this symbol/plan"); return; }
  const sorted = rows.filter(x=>x.date).sort((a,b)=>b.date.localeCompare(a.date));
  if (sorted.length) {
    stock.exDividendDate = sorted[0].date;
    stock.paymentDate = sorted[0].paymentDate || null;
    stock.lastDividend = num(sorted[0].dividend ?? sorted[0].adjDividend);
  }
}
async function fmpProfile(ticker, stock) {
  if (!KEYS.fmp) return;
  const url = `https://financialmodelingprep.com/stable/profile?symbol=${encodeURIComponent(ticker)}&apikey=${KEYS.fmp}`;
  const r = await getJson(url, "FMP profile");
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
}
async function fmpMetrics(ticker, stock) {
  if (!KEYS.fmp) return;
  const url = `https://financialmodelingprep.com/stable/key-metrics-ttm?symbol=${encodeURIComponent(ticker)}&apikey=${KEYS.fmp}`;
  const r = await getJson(url, "FMP metrics");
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
}
async function fmpDCF(ticker, stock) {
  if (!KEYS.fmp) return;
  const url = `https://financialmodelingprep.com/stable/discounted-cash-flow?symbol=${encodeURIComponent(ticker)}&apikey=${KEYS.fmp}`;
  const r = await getJson(url, "FMP DCF");
  stock.sources.fmpDCF = r.status;
  if (r.ok && Array.isArray(r.data) && r.data[0]) stock.dcf = r.data[0];
}
async function yahooPriceHistory(ticker, stock) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=1y&interval=1d`;
  const r = await getJson(url, "Yahoo Finance chart");
  stock.sources.yahooPrice = r.status;
  if (!r.ok) return;
  const root = r.data?.chart?.result?.[0];
  if (!root) return;
  if (stock.price === null) stock.price = num(root.meta?.regularMarketPrice);
  stock.changePercent = num(root.meta?.regularMarketChangePercent ?? root.meta?.regularMarketChange);
}
async function fetchStrefaCalendar() {
  const out = [];
  try {
    const res = await fetch("https://strefainwestorow.pl/dane/dywidendy/2026", { headers: { "User-Agent": "Mozilla/5.0 DividendHub/1.0" } });
    if (!res.ok) return { ok: false, status: res.status, error: `Strefa Inwestorów HTTP ${res.status}`, data: [] };
    const text = await res.text();
    const lines = text.split(/\r?\n/);
    let headerIdx = -1;
    for (let i = 0; i < lines.length; i++) { if (lines[i].toLowerCase().includes("spółka") && lines[i].toLowerCase().includes("dywidend")) { headerIdx = i; break; } }
    if (headerIdx < 0) return { ok: false, status: 200, error: "Strefa Inwestorów: nie wykryto tabeli kalendarza", data: [] };
    for (let i = headerIdx + 1; i < lines.length; i++) {
      const cells = lines[i].split(/[,;|	]/).map(c => c.trim()).filter(Boolean);
      if (cells.length < 4) continue;
      out.push({ ticker: cells[0] || null, name: cells[1] || null, market: "GPW", dividendAmount: num(cells[2]), currency: "PLN", exDividendDate: cells[3] || null, lastPurchaseDate: cells[4] || null, recordDate: cells[5] || null, paymentDate: cells[6] || null, dividendYield: num(cells[7]), status: "planowane", source: "Strefa Inwestorów GPW", retrievedAt: new Date().toISOString() });
    }
    return { ok: true, status: 200, data: out };
  } catch (e) { return { ok: false, status: 0, error: `Strefa Inwestorów: ${e.message}`, data: [] }; }
}
async function fmpCalendar() {
  const out = [];
  if (!KEYS.fmp) return out;
  const url = `https://financialmodelingprep.com/stable/dividends-calendar?from=${iso(new Date(Date.now() - DAY_MS*30))}&to=${iso(new Date(Date.now()+DAY_MS*90))}&apikey=${KEYS.fmp}`;
  const r = await getJson(url, "FMP dividends calendar");
  if (!r.ok || !Array.isArray(r.data)) return out;
  for (const c of r.data) out.push({ ticker: c.symbol || null, name: c.name || null, market: (c.exchange==="NASDAQ"||c.exchange==="NYSE")?"USA":"GPW", dividendAmount: num(c.dividend), currency: c.currency||"USD", exDividendDate: c.date||null, recordDate: c.recordDate||null, paymentDate: c.paymentDate||null, status: "nadchodzące", source: "FMP Dividends Calendar", retrievedAt: new Date().toISOString() });
  return out;
}
function mergeStocks(existing, incoming) {
  if (!existing) return incoming;
  const merged = { ...incoming };
  for (const f of ["price","changePercent","pe","pb","roe","debtToEquity","payoutRatio","dividendYield","lastDividend","exDividendDate","paymentDate","rsi14","ema200","aboveEma200"]) { if (incoming[f]==null && existing[f]!=null) merged[f]=existing[f]; }
  merged.sources = { ...(existing.sources||{}), ...(incoming.sources||{}) };
  merged.errors = [...(existing.errors||[]), ...(incoming.errors||[])].slice(0,20);
  merged.updatedAt = new Date().toISOString();
  return merged;
}
function rotatedBatch(tickers, size) {
  if (!tickers.length) return [];
  const day = Math.floor(Date.UTC(new Date().getUTCFullYear(),new Date().getUTCMonth(),new Date().getUTCDate())/86400000);
  const start = (day * size) % tickers.length;
  return Array.from({length:Math.min(size,tickers.length)},(_,i)=>tickers[(start+i)%tickers.length]);
}
async function main() {
  if (!DB) throw new Error("Missing FIREBASE_DB_URL");
  const usa = [...new Set([...CATALOG.usa_fmp_proposed, ...CATALOG.usa_other_aristocrats_proposed])];
  const gpw = [...new Set(CATALOG.gpw_proposed)];
  const avBatch = rotatedBatch(CATALOG.usa_other_aristocrats_proposed, 10);

  const existingResp = await getJson(`${DB}/kalkulator_emerytalny_dane_rynkowe/dividend_hub.json`, "Firebase existing");
  const existingStocks = (existingResp.ok && existingResp.data && existingResp.data.stocks) ? existingResp.data.stocks : {};

  const diagnostics = { lastRun: new Date().toISOString(), date: today, counts: { usa: usa.length, gpw: gpw.length, total: usa.length + gpw.length },
    alphaVantageBatch: avBatch, providerStatus: {},
    warnings: ["Provider free-tier entitlements and symbol coverage must be verified in provider dashboards.",
      "A ticker in this reference catalog is not proof of an announced dividend or current listing."] };

  const stocks = {};
  const calendarEvents = [];

  // Cycle A: Daily dividend calendar — all sources, all stocks
  const strefa = await fetchStrefaCalendar();
  diagnostics.providerStatus.strefaInwestorow = strefa.ok ? "OK" : (strefa.error || "ERROR");
  if (strefa.ok) calendarEvents.push(...strefa.data);
  const fmpCal = await fmpCalendar();
  diagnostics.providerStatus.fmpCalendar = fmpCal.length ? "OK" : "NO_DATA_OR_NO_KEY";
  calendarEvents.push(...fmpCal);
  const eodhd = await eodhdCalendars();
  diagnostics.providerStatus.eodhd = (eodhd.ipo.length || eodhd.splits.length) ? "OK" : "NO_DATA_OR_NO_KEY";
  calendarEvents.push(...eodhd.ipo, ...eodhd.splits);

  // Cycle B: Daily dividend data — Yahoo Finance for all catalog stocks
  for (const ticker of [...usa, ...gpw]) {
    const key = firebaseKey(ticker);
    const s = blankStock(ticker, ticker.includes(".WA") ? "GPW" : "USA", ticker.includes(".WA") ? "PLN" : "USD");
    await yahooPriceHistory(ticker, s);
    await yahooDividends(ticker, s);
    stocks[key] = mergeStocks(existingStocks[key], s);
    await sleep(600);
  }

  // Cycle C: Daily market data after session — Finnhub (USA), Twelve Data (GPW)
  for (const ticker of usa) {
    const key = firebaseKey(ticker);
    const s = stocks[key] || blankStock(ticker, "USA", "USD");
    await finnhub(ticker, s);
    await sleep(1200);
    stocks[key] = mergeStocks(stocks[key], s);
  }
  for (const ticker of gpw) {
    const key = firebaseKey(ticker);
    const s = stocks[key] || blankStock(ticker, "GPW", "PLN");
    await twelveData(ticker, s);
    await sleep(8000);
    stocks[key] = mergeStocks(stocks[key], s);
  }

  // Cycle D: Weekly fundamentals — Finnhub + AlphaVantage (USA rotation), FMP (USA)
  for (const ticker of usa) {
    const key = firebaseKey(ticker);
    const s = stocks[key] || blankStock(ticker, "USA", "USD");
    await fmpProfile(ticker, s);
    await sleep(1000);
    await fmpMetrics(ticker, s);
    await sleep(1000);
    if (avBatch.includes(ticker)) { await alphaVantageOverview(ticker, s); await sleep(12000); }
    await fmpDCF(ticker, s);
    await sleep(1000);
    stocks[key] = mergeStocks(stocks[key], s);
  }

  // Build IPO calendar (Finnhub + EODHD) as separate section, not dividend events
  const finnhubIpo = await finnhubIPOCalendar();
  diagnostics.providerStatus.finnhubIpo = finnhubIpo.length ? "OK" : "NO_DATA_OR_NO_KEY";

  const payload = {
    meta: { ...diagnostics, calendarCounts: { strefa: strefa.ok ? strefa.data.length : 0, fmp: fmpCal.length, eodhdIpo: eodhd.ipo.length, eodhdSplits: eodhd.splits.length, finnhubIpo: finnhubIpo.length },
      sourceCoverage: { finnhub: !!KEYS.finnhub, twelveData: !!KEYS.twelveData, fmp: !!KEYS.fmp, alphaVantage: !!KEYS.alphaVantage, strefaInwestorow: true, eodhd: !!KEYS.fmp, yahooFinance: true } },
    stocks, calendar: calendarEvents, calendarIpo: [...finnhubIpo, ...eodhd.ipo], existingPreserved: Object.keys(existingStocks).length
  };

  const response = await fetch(`${DB}/kalkulator_emerytalny_dane_rynkowe/dividend_hub.json`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
  });
  if (!response.ok) throw new Error(`Firebase write failed: HTTP ${response.status} ${await response.text()}`);
  console.log(`Dividend Hub saved: stocks=${Object.keys(stocks).length} calendarEvents=${calendarEvents.length} ipo=${payload.calendarIpo.length} USA=${usa.length} GPW=${gpw.length}`);
}
main().catch(e => { console.error(e); process.exit(1); });
