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

const DB = (process.env.FIREBASE_DB_URL || "").replace(/\/+$/, "");
const KEYS = {
  finnhub: process.env.FINNHUB_API_KEY || "",
  twelveData: process.env.TWELVEDATA_API_KEY || "",
  fmp: process.env.FMP_API_KEY || "",
  alphaVantage: process.env.ALPHAVANTAGE_API_KEY || ""
};
const CATALOG_PATH = path.join(__dirname, "..", "..", "dividend-ticker-catalog.json");
const CATALOG = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const today = new Date().toISOString().slice(0, 10);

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
  if (!KEYS.finnhub) return;
  const base = "https://finnhub.io/api/v1";
  const q = await getJson(`${base}/quote?symbol=${encodeURIComponent(ticker)}&token=${KEYS.finnhub}`, "Finnhub quote");
  stock.sources.finnhubQuote = q.status;
  if (q.ok && q.data) {
    stock.price = num(q.data.c);
    stock.changePercent = num(q.data.dp);
  } else stock.errors.push(q.error || "Finnhub quote: missing data");

  await sleep(1100); // keep under the documented 60 requests/minute ceiling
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
  const stocks = {};
  const diagnostics = { lastRun: new Date().toISOString(), date: today, counts: { usa: usa.length, gpw: gpw.length, total: usa.length+gpw.length },
    alphaVantageBatch: avBatch, providerStatus: {}, warnings: [
      "Provider free-tier entitlements and symbol coverage must be verified in provider dashboards.",
      "A ticker in this reference catalog is not proof of an announced dividend or current listing."
    ] };

  for (const ticker of usa) {
    const s = blankStock(ticker,"USA","USD");
    await finnhub(ticker,s);
    if (CATALOG.usa_fmp_proposed.includes(ticker)) await fmpDividends(ticker,s);
    else if (avBatch.includes(ticker)) await alphaVantageDividends(ticker,s);
    stocks[firebaseKey(ticker)] = s;
    await sleep(1100);
  }
  for (const ticker of gpw) {
    const s = blankStock(ticker,"GPW","PLN");
    await twelveData(ticker,s);
    await yahooDividends(ticker,s);
    stocks[firebaseKey(ticker)] = s;
  }

  const payload = { meta: diagnostics, stocks };
  const response = await fetch(`${DB}/kalkulator_emerytalny_dane_rynkowe/dividend_hub.json`, {
    method: "PUT", headers: { "Content-Type":"application/json" }, body: JSON.stringify(payload)
  });
  if (!response.ok) throw new Error(`Firebase write failed: HTTP ${response.status} ${await response.text()}`);
  console.log(`Dividend Hub saved: ${Object.keys(stocks).length} symbols; USA ${usa.length}, GPW ${gpw.length}; Alpha Vantage rotation ${avBatch.length}.`);
}
main().catch(e => { console.error(e); process.exit(1); });
