/**
 * Skrypt automatycznej aktualizacji danych rynkowych dla Portfela Dywidendowego.
 * Pobiera dane z Yahoo Finance i zapisuje je do Firebase Realtime Database
 * w węźle kalkulator_emerytalny_dane_rynkowe.
 */

const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL || 'https://monopoly-go-c374f-default-rtdb.europe-west1.firebasedatabase.app';
const FIREBASE_PATH = '/kalkulator_emerytalny_dane_rynkowe.json';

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

async function tryChartEndpoint(ticker) {
  const errors = [];
  for (const host of YAHOO_HOSTS) {
    const url = `${host}/v8/finance/chart/${encodeURIComponent(ticker)}?range=1d&interval=1d`;
    try {
      const chart = await fetchJsonWithRetry(url, 1);
      if (chart.chart && chart.chart.error) {
        errors.push(`${host}: chart error ${chart.chart.error.code || chart.chart.error.description || 'unknown'}`);
        continue;
      }
      if (chart.chart && chart.chart.result && chart.chart.result[0]) {
        const meta = chart.chart.result[0].meta;
        if (meta.regularMarketPrice != null) {
          return { price: Number(meta.regularMarketPrice.toFixed(2)), currency: meta.currency || null, host };
        }
        errors.push(`${host}: empty result`);
      } else {
        errors.push(`${host}: no result`);
      }
    } catch (err) {
      errors.push(`${host}: ${err.message}`);
    }
    await delay(500);
  }
  return { price: null, currency: null, host: null, errors };
}

async function tryQuoteEndpoint(ticker) {
  const errors = [];
  for (const host of YAHOO_HOSTS) {
    const url = `${host}/v7/finance/quote?symbols=${encodeURIComponent(ticker)}`;
    try {
      const quote = await fetchJsonWithRetry(url, 1);
      if (quote && quote.quoteResponse && quote.quoteResponse.result && quote.quoteResponse.result[0]) {
        return { quote: quote.quoteResponse.result[0], host };
      }
      errors.push(`${host}: empty quote result`);
    } catch (err) {
      errors.push(`${host}: ${err.message}`);
    }
    await delay(500);
  }
  return { quote: null, host: null, errors };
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
    dividendHistory: {},
    annualDividendSum: null,
    dividendGrowth: null,
    lastUpdated: new Date().toISOString(),
    source: 'Yahoo Finance',
    status: 'NIEAKTUALNE DANE',
    fetchError: null,
    diagnostics: {}
  };

  try {
    const chartResult = await tryChartEndpoint(ticker);
    result.diagnostics.chart = chartResult.errors || [];

    if (chartResult.price != null) {
      result.price = chartResult.price;
      if (chartResult.currency) result.currency = chartResult.currency;
    } else {
      throw new Error(`Wszystkie chart endpoints niedostępne: ${(chartResult.errors || []).join('; ') || 'brak szczegółów'}`);
    }

    const quoteResult = await tryQuoteEndpoint(ticker);
    result.diagnostics.quote = quoteResult.errors || [];

    if (quoteResult.quote) {
      const q = quoteResult.quote;
      if (q.dividendYield != null) {
        result.dividendYield = Number(q.dividendYield);
      }
      if (q.lastDividendValue != null) {
        result.lastDividend = Number(q.lastDividendValue);
      } else if (q.dividendRate != null) {
        result.lastDividend = Number(q.dividendRate);
      }
      if (!result.currency && q.currency) {
        result.currency = q.currency;
      }
    }

    if (result.price != null) {
      result.status = result.dividendYield != null ? 'ZWERYFIKOWANA' : 'NIEPEŁNE DANE';
    } else {
      result.status = 'NIEAKTUALNE DANE';
    }
  } catch (err) {
    console.warn(`Błąd pobierania dla ${ticker}:`, err.message);
    result.fetchError = err.message;
    result.status = 'NIEAKTUALNE DANE';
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
  const errors = [];
  const successes = [];

  for (const tickerInfo of TICKER_INFO) {
    try {
      const data = await fetchTickerData(tickerInfo);
      marketData[firebaseKey(tickerInfo.ticker)] = data;
      if (data.price != null) {
        priceCount++;
        successes.push(`${tickerInfo.ticker}=${data.price}${data.currency || ''}`);
        console.log(`✓ ${tickerInfo.ticker}: cena=${data.price} ${data.currency || ''}, dywidenda=${data.dividendYield != null ? (data.dividendYield*100).toFixed(2)+'%' : 'brak'}`);
      } else {
        errorCount++;
        errors.push(`${tickerInfo.ticker}: ${data.fetchError || 'brak ceny'}`);
        console.log(`✗ ${tickerInfo.ticker}: ${data.fetchError || 'brak ceny'}`);
      }
    } catch (err) {
      errorCount++;
      errors.push(`${tickerInfo.ticker}: ${err.message}`);
      console.error(`✗ ${tickerInfo.ticker}: ${err.message}`);
      marketData[firebaseKey(tickerInfo.ticker)] = {
        ticker: tickerInfo.ticker,
        name: tickerInfo.name,
        market: tickerInfo.market,
        price: null,
        currency: null,
        dividendYield: null,
        lastDividend: null,
        dividendHistory: {},
        annualDividendSum: null,
        dividendGrowth: null,
        lastUpdated: new Date().toISOString(),
        source: 'Yahoo Finance',
        status: 'NIEAKTUALNE DANE',
        fetchError: err.message,
        diagnostics: {}
      };
    }
    await delay(800);
  }

  const runFinishedAt = new Date().toISOString();
  console.log(`\n📊 Pobrano ceny dla ${priceCount}/${TICKER_INFO.length} instrumentów.`);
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

  // Weryfikacja odczytu: pobierz zapisane dane i potwierdź zawartość 18 instrumentów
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
  if (savedKeys.length !== TICKER_INFO.length) {
    console.error(`❌ Weryfikacja nieudana: oczekiwano ${TICKER_INFO.length} instrumentów, znaleziono ${savedKeys.length} kluczy.`);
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

  console.log(`📋 Podsumowanie: ${priceCount} z ${TICKER_INFO.length} instrumentów z cenami, ${errorCount} z błędami.`);

  if (priceCount === 0 && TICKER_INFO.length > 0) {
    console.error('❌ WSZYSTKIE instrumenty zakończone błędem – nie udało się pobrać żadnej ceny.');
    process.exit(1);
  }
}

main().catch(err => {
  console.error('❌ Krytyczny błąd skryptu:', err);
  process.exit(1);
});