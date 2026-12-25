/**
 * Skrypt automatycznej aktualizacji danych rynkowych dla Portfela Dywidendowego.
 * Pobiera dane z Yahoo Finance i zapisuje je do Firebase Realtime Database
 * w węźle kalkulator_emerytalny_dane_rynkowe.
 */

const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL || 'https://monopoly-go-c374f-default-rtdb.europe-west1.firebasedatabase.app';
const FIREBASE_PATH = '/kalkulator_emerytalny_dane_rynkowe.json';

// Tickery z nazwami z katalogu Portfela Dywidendowego (GPW + USA)
// Źródło nazw: index.html (window.dividendCatalog)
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
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'pl-PL,pl;q=0.9,en-US;q=0.8,en;q=0.7',
  'Referer': 'https://finance.yahoo.com/',
  'Origin': 'https://finance.yahoo.com'
};

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: YAHOO_HEADERS
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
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
    fetchError: null
  };

  try {
    // 1. Aktualna cena i waluta z chart endpoint
    const chartUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=1d&interval=1d`;
    let chart;
    try {
      chart = await fetchJson(chartUrl);
    } catch (err) {
      throw new Error(`Chart endpoint: ${err.message}`);
    }

    if (chart.chart && chart.chart.error) {
      throw new Error(`Chart API error: ${chart.chart.error.description || chart.chart.error.code || 'unknown'}`);
    }

    if (chart.chart && chart.chart.result && chart.chart.result[0]) {
      const meta = chart.chart.result[0].meta;
      if (meta.regularMarketPrice != null) {
        result.price = Number(meta.regularMarketPrice.toFixed(2));
      }
      if (meta.currency) {
        result.currency = meta.currency;
      }
    } else {
      throw new Error('Chart endpoint returned empty result');
    }

    // 2. Dywidenda z quote endpoint (opcjonalna)
    const quoteUrl = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(ticker)}`;
    let quote;
    try {
      quote = await fetchJson(quoteUrl);
    } catch (err) {
      console.warn(`Quote endpoint dla ${ticker}: ${err.message}`);
    }

    if (quote && quote.quoteResponse && quote.quoteResponse.result && quote.quoteResponse.result[0]) {
      const q = quote.quoteResponse.result[0];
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

    // Ustaw status na podstawie dostępnych danych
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
  console.log('🔄 Rozpoczynanie aktualizacji danych rynkowych z Yahoo Finance...');
  const marketData = {};
  let priceCount = 0;
  let errorCount = 0;
  const errors = [];

  for (const tickerInfo of TICKER_INFO) {
    try {
      const data = await fetchTickerData(tickerInfo);
      marketData[tickerInfo.ticker] = data;
      if (data.price != null) {
        priceCount++;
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
      marketData[tickerInfo.ticker] = {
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
        fetchError: err.message
      };
    }
    // Odstęp między zapytaniami (unikanie rate limitowania Yahoo)
    await new Promise(r => setTimeout(r, 600));
  }

  console.log(`\n📊 Pobrano ceny dla ${priceCount}/${TICKER_INFO.length} instrumentów.`);
  if (errorCount > 0) {
    console.log(`⚠️ Błędy dla ${errorCount} instrumentów:`);
    errors.forEach(e => console.log(`   - ${e}`));
  }

  // Zapisz dane jeśli chociaż jeden instrument ma cenę
  if (priceCount === 0) {
    console.error('❌ Brak poprawnych cen dla żadnego instrumentu — nie zapisuję do Firebase.');
    console.log('💾 Zapisuję struktury z błędami do Firebase (diagnostyka)...');
  }

  // 3. Zapis do Firebase Realtime Database przez REST API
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
  console.log(`📋 Podsumowanie: ${priceCount} z ${TICKER_INFO.length} instrumentów z cenami, ${errorCount} z błędami.`);
}

main().catch(err => {
  console.error('❌ Krytyczny błąd skryptu:', err);
  process.exit(1);
});
