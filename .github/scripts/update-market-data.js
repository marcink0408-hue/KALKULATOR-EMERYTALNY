/**
 * Skrypt automatycznej aktualizacji danych rynkowych dla Portfela Dywidendowego.
 * Pobiera dane z Yahoo Finance (endpoint chart z wydarzeniami dywidendowymi)
 * i zapisuje je do Firebase Realtime Database
 * w węźle kalkulator_emerytalny_dane_rynkowe.
 */

const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL || 'https://monopoly-go-c374f-default-rtdb.europe-west1.firebasedatabase.app';
const FIREBASE_PATH = '/kalkulator_emerytalny_dane_rynkowe.json';

// Klucz specjalny przechowywany w Firebase pod kursem waluty USD/PLN
const FX_KEY = '_FX_USD_PLN';

// Konwersja tickera na bezpieczny klucz Firebase (kropki → podkreślniki, bo Firebase nie pozwala na . $ # [ ] / w kluczach)
function firebaseKey(ticker) {
  return ticker.replace(/\./g, '_');
}

const TICKER_INFO = [
  { ticker: 'NEU.WA', name: 'Neuca', market: 'GPW' },
  { ticker: 'ACP.WA', name: 'Asseco Poland', market: 'GPW' },
  { ticker: 'ABS.WA', name: 'Asseco Business Solutions', market: 'GPW' },
  { ticker: 'BDX.WA', name: 'Budimex', market: 'GPW' },
  { ticker: 'ASE.WA', name: 'Asseco SEE', market: 'GPW' },
  { ticker: 'KTY.WA', name: 'Grupa Kęty', market: 'GPW' },
  { ticker: 'DOM.WA', name: 'Dom Development', market: 'GPW' },
  { ticker: 'GPW.WA', name: 'Giełda Papierów Wartościowych', market: 'GPW' },
  { ticker: 'CVX', name: 'Chevron', market: 'USA' },
  { ticker: 'MDT', name: 'Medtronic', market: 'USA' },
  { ticker: 'NEE', name: 'NextEra Energy', market: 'USA' },
  { ticker: 'PG', name: 'Procter & Gamble', market: 'USA' },
  { ticker: 'MCD', name: "McDonald's", market: 'USA' },
  { ticker: 'KO', name: 'Coca-Cola', market: 'USA' },
  { ticker: 'JNJ', name: 'Johnson & Johnson', market: 'USA' },
  { ticker: 'ABBV', name: 'AbbVie', market: 'USA' },
  { ticker: 'ABT', name: 'Abbott Laboratories', market: 'USA' },
  { ticker: 'XOM', name: 'ExxonMobil', market: 'USA' }
];

const TICKERS = TICKER_INFO.map(ti => ti.ticker);

const YAHOO_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9,pl;q=0.8',
  'Referer': 'https://finance.yahoo.com/',
  'Origin': 'https://finance.yahoo.com',
  'Cache-Control': 'no-cache',
  'Pragma': 'no-cache'
};

const YAHOO_HOSTS = [
  'https://query1.finance.yahoo.com',
  'https://query2.finance.yahoo.com'
];

function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function fetchJsonWithRetry(url, maxRetries = 2) {
  let lastErr = null;
  for (let i = 0; i <= maxRetries; i++) {
    try {
      const res = await fetch(url, { headers: YAHOO_HEADERS });
      if (!res.ok) {
        lastErr = new Error(`HTTP ${res.status} for ${url}`);
        if (res.status === 429 || res.status === 403) {
          await delay(1500 * (i + 1));
          continue;
        }
        throw lastErr;
      }
      return await res.json();
    } catch (err) {
      lastErr = err;
      if (i < maxRetries) {
        await delay(1000 * (i + 1));
      }
    }
  }
  throw lastErr;
}

async function tryChartEndpointWithDividends(ticker) {
  const errors = [];
  for (const host of YAHOO_HOSTS) {
    const url = `${host}/v8/finance/chart/${encodeURIComponent(ticker)}?range=2y&interval=1d&events=dividends`;
    try {
      const chart = await fetchJsonWithRetry(url, 1);
      if (chart.chart && chart.chart.error) {
        errors.push(`${host}: chart error ${chart.chart.error.code || chart.chart.error.description || 'unknown'}`);
        continue;
      }
      if (chart.chart && chart.chart.result && chart.chart.result[0]) {
        const res = chart.chart.result[0];
        const meta = res.meta || {};
        const events = res.events || {};
        const rawDivs = events.dividends || {};
        const price = meta.regularMarketPrice != null ? Number(meta.regularMarketPrice.toFixed(2)) : null;
        const currency = meta.currency || null;
        const dividendHistory = Object.entries(rawDivs)
          .map(([ts, d]) => ({
            date: new Date(Number(ts) * 1000).toISOString().slice(0, 10),
            amount: Number(d.amount || 0)
          }))
          .sort((a, b) => new Date(b.date) - new Date(a.date));
        return { price, currency, dividendHistory, host };
      }
      errors.push(`${host}: empty result`);
    } catch (err) {
      errors.push(`${host}: ${err.message}`);
    }
    await delay(500);
  }
  return { price: null, currency: null, dividendHistory: [], host: null, errors };
}

async function fetchUsdPlnRate() {
  const errors = [];
  for (const host of YAHOO_HOSTS) {
    const url = `${host}/v8/finance/chart/USDPLN%3DX?range=1d&interval=1d`;
    try {
      const chart = await fetchJsonWithRetry(url, 1);
      if (chart.chart && chart.chart.result && chart.chart.result[0]) {
        const meta = chart.chart.result[0].meta || {};
        const price = meta.regularMarketPrice != null ? Number(meta.regularMarketPrice.toFixed(4)) : null;
        if (price) return { rate: price, errors };
        errors.push(`${host}: empty FX result`);
      } else {
        errors.push(`${host}: no FX result`);
      }
    } catch (err) {
      errors.push(`${host}: ${err.message}`);
    }
    await delay(500);
  }
  return { rate: null, errors };
}

function computeDividendStats(dividendHistory, price) {
  const stats = {
    lastDividend: null,
    dividendHistory,
    annualDividendSum: null,
    dividendYield: null,
    dividendGrowth: null,
    dividendEventsCount: dividendHistory.length
  };
  if (dividendHistory.length === 0) {
    return stats;
  }
  stats.lastDividend = dividendHistory[0].amount;
  const now = new Date();
  const oneYearAgo = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
  const recent = dividendHistory.filter(d => new Date(d.date) >= oneYearAgo);
  stats.annualDividendSum = recent.reduce((s, d) => s + d.amount, 0);
  if (price && price > 0 && stats.annualDividendSum > 0) {
    stats.dividendYield = stats.annualDividendSum / price;
  }
  const byYear = {};
  for (const d of dividendHistory) {
    const y = new Date(d.date).getFullYear();
    byYear[y] = (byYear[y] || 0) + d.amount;
  }
  const years = Object.keys(byYear).map(Number).sort((a, b) => b - a);
  if (years.length >= 2) {
    const latest = byYear[years[0]];
    const previous = byYear[years[1]];
    if (previous > 0) {
      stats.dividendGrowth = (latest - previous) / previous;
    }
  } else if (years.length === 1) {
    stats.dividendGrowth = null;
  }
  return stats;
}

function emptyResult(tickerInfo, reason) {
  return {
    ticker: tickerInfo.ticker,
    name: tickerInfo.name,
    market: tickerInfo.market,
    price: null,
    currency: null,
    dividendYield: null,
    lastDividend: null,
    dividendHistory: [],
    annualDividendSum: null,
    dividendGrowth: null,
    lastUpdated: new Date().toISOString(),
    source: 'Yahoo Finance',
    status: 'NIEAKTUALNE DANE',
    fetchError: reason,
    diagnostics: {},
    dividendEventsCount: 0
  };
}
async function fetchTickerData(tickerInfo) {
  const ticker = tickerInfo.ticker;
  const result = {
    ticker: ticker,
    name: tickerInfo.name,
    market: tickerInfo.market,
    price: null,
    currency: null,
    dividendYield: null,
    lastDividend: null,
    dividendHistory: [],
    annualDividendSum: null,
    dividendGrowth: null,
    lastUpdated: new Date().toISOString(),
    source: 'Yahoo Finance',
    status: 'NIEAKTUALNE DANE',
    fetchError: null,
    diagnostics: {},
    dividendEventsCount: 0
  };

  try {
    const chartResult = await tryChartEndpointWithDividends(ticker);
    result.diagnostics.chart = chartResult.errors || [];

    if (chartResult.price != null) {
      result.price = chartResult.price;
    }
    if (chartResult.currency) {
      result.currency = chartResult.currency;
    }

    // Przetwórz dane dywidendowe – nawet jeśli puste, nie traktuj jako błędu ceny
    const divStats = computeDividendStats(chartResult.dividendHistory || [], chartResult.price);
    result.lastDividend = divStats.lastDividend;
    result.dividendHistory = divStats.dividendHistory;
    result.annualDividendSum = divStats.annualDividendSum;
    result.dividendYield = divStats.dividendYield;
    result.dividendGrowth = divStats.dividendGrowth;
    result.dividendEventsCount = divStats.dividendEventsCount;

    // Ustal status na podstawie tego, co udało się pobrać
    if (result.price != null) {
      if (result.annualDividendSum != null && result.annualDividendSum > 0) {
        result.status = 'ZWERYFIKOWANA';
      } else if (result.dividendEventsCount > 0) {
        // Są wydarzenia dywidendowe, ale suma roczna to 0 (np. brak wypłat w ostatnim roku)
        result.status = 'ZWERYFIKOWANA';
      } else {
        // Cena jest, ale brak jakichkolwiek danych dywidendowych ze źródła
        result.status = 'NIEPEŁNE DANE';
      }
    } else {
      result.status = 'NIEAKTUALNE DANE';
      if (!chartResult.errors || chartResult.errors.length === 0) {
        result.fetchError = 'Brak ceny z Yahoo Finance';
      }
    }
  } catch (err) {
    console.warn(`Błąd pobierania dla ${ticker}:`, err.message);
    result.fetchError = err.message;
    result.status = 'NIEAKTUALNE DANE';
    // Nie kasujemy już pobranej ceny – jeśli była, zostaje
  }

  return result;
}

async function main() {
  const runStartedAt = new Date().toISOString();
  console.log(`🔄 Rozpoczynanie aktualizacji danych rynkowych z Yahoo Finance o ${runStartedAt}...`);
  console.log(`📋 Liczba tickerów do aktualizacji: ${TICKER_INFO.length}`);

  const marketData = {};
  let priceCount = 0;
  let errorCount = 0;
  let dividendCount = 0;
  const errors = [];
  const successes = [];

  // Pobierz kurs USD/PLN (raz dla wszystkich spółek)
  const fxResult = await fetchUsdPlnRate();
  if (fxResult.rate) {
    marketData[FX_KEY] = {
      key: FX_KEY,
      ticker: 'USDPLN=X',
      name: 'USD/PLN',
      market: 'FX',
      price: fxResult.rate,
      currency: 'PLN',
      source: 'Yahoo Finance',
      lastUpdated: new Date().toISOString(),
      diagnostics: { fx: fxResult.errors || [] }
    };
    console.log(`💱 Kurs USD/PLN: ${fxResult.rate}`);
  } else {
    console.warn(`⚠️ Nie udało się pobrać kursu USD/PLN: ${(fxResult.errors || []).join('; ') || 'brak szczegółów'}`);
  }

  for (const tickerInfo of TICKER_INFO) {
    try {
      const data = await fetchTickerData(tickerInfo);
      marketData[firebaseKey(tickerInfo.ticker)] = data;
      if (data.price != null) {
        priceCount++;
        if (data.annualDividendSum != null && data.annualDividendSum > 0) {
          dividendCount++;
        }
        successes.push(`${tickerInfo.ticker}=${data.price} ${data.currency || ''} (dyw. rok: ${data.annualDividendSum != null ? data.annualDividendSum.toFixed(4) : 'brak'}, stopa: ${data.dividendYield != null ? (data.dividendYield * 100).toFixed(2) + '%' : 'brak'})`);
        console.log(`✓ ${tickerInfo.ticker}: cena=${data.price} ${data.currency || ''}, dywidenda rok=${data.annualDividendSum != null ? data.annualDividendSum.toFixed(4) : 'brak'}, stopa=${data.dividendYield != null ? (data.dividendYield * 100).toFixed(2) + '%' : 'brak'}, events=${data.dividendEventsCount}`);
      } else {
        errorCount++;
        errors.push(`${tickerInfo.ticker}: ${data.fetchError || 'brak ceny'}`);
        console.log(`✗ ${tickerInfo.ticker}: ${data.fetchError || 'brak ceny'}`);
      }
    } catch (err) {
      errorCount++;
      errors.push(`${tickerInfo.ticker}: ${err.message}`);
      console.error(`✗ ${tickerInfo.ticker}: ${err.message}`);
      marketData[firebaseKey(tickerInfo.ticker)] = emptyResult(tickerInfo, err.message);
    }
    await delay(800);
  }

  const runFinishedAt = new Date().toISOString();
  console.log(`\n📊 Pobrano ceny dla ${priceCount}/${TICKER_INFO.length} instrumentów, z danymi dywidendowymi dla ${dividendCount}.`);
  console.log(`🕐 Czas wykonania: ${runStartedAt} → ${runFinishedAt}`);
  if (successes.length > 0) {
    console.log(`✅ Sukcesy: ${successes.join(', ')}`);
  }
  if (errorCount > 0) {
    console.log(`⚠️ Błędy dla ${errorCount} instrumentów:`);
    errors.forEach(e => console.log(`   - ${e}`));
  }

  const putUrl = FIREBASE_DB_URL + FIREBASE_PATH;
  const putRes = await fetch(putUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': YAHOO_HEADERS['User-Agent']
    },
    body: JSON.stringify(marketData)
  });

  if (!putRes.ok) {
    const errText = await putRes.text();
    console.error('❌ Błąd zapisu do Firebase:', putRes.status, errText);
    process.exit(1);
  }

  console.log('✅ Dane rynkowe zapisane w Firebase (węzeł kalkulator_emerytalny_dane_rynkowe).');

  // Weryfikacja odczytu: pobierz zapisane dane i potwierdź zawartość instrumentów (+ kurs FX)
  const verifyRes = await fetch(putUrl, {
    headers: { 'Accept': 'application/json' }
  });
  if (!verifyRes.ok) {
    const errText = await verifyRes.text();
    console.error('❌ Błąd weryfikacji odczytu z Firebase:', verifyRes.status, errText);
    process.exit(1);
  }
  const verifyData = await verifyRes.json();
  const savedKeys = Object.keys(verifyData || {});
  const expectedKeys = TICKER_INFO.length + (fxResult.rate ? 1 : 0);
  if (savedKeys.length !== expectedKeys) {
    console.error(`❌ Weryfikacja nieudana: oczekiwano ${expectedKeys} instrumentów, znaleziono ${savedKeys.length} kluczy.`);
    console.error('   Klucze:', savedKeys);
    process.exit(1);
  }
  // Sprawdź czy każdy rekord ma oryginalny ticker
  let missingOriginalTicker = false;
  for (const tickerInfo of TICKER_INFO) {
    const rec = verifyData[firebaseKey(tickerInfo.ticker)];
    if (!rec || rec.ticker !== tickerInfo.ticker) {
      console.error(`❌ Brak lub nieprawidłowy rekord dla tickera ${tickerInfo.ticker} (klucz ${firebaseKey(tickerInfo.ticker)})`);
      missingOriginalTicker = true;
    }
  }
  if (missingOriginalTicker) {
    process.exit(1);
  }
  console.log(`🔍 Weryfikacja OK: ${savedKeys.length} instrumentów zapisanych, wszystkie oryginalne tickery obecne w rekordach.`);

  console.log(`📋 Podsumowanie: ${priceCount} z ${TICKER_INFO.length} instrumentów z cenami, ${dividendCount} z danymi dywidendowymi, ${errorCount} z błędami.`);

  if (priceCount === 0 && TICKER_INFO.length > 0) {
    console.error('❌ WSZYSTKIE instrumenty zakończone błędem – nie udało się pobrać żadnej ceny.');
    process.exit(1);
  }
}

main().catch(err => {
  console.error('❌ Krytyczny błąd skryptu:', err);
  process.exit(1);
});