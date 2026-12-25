/**
 * Skrypt automatycznej aktualizacji danych rynkowych dla Portfela Dywidendowego.
 * Pobiera dane z Yahoo Finance i zapisuje je do Firebase Realtime Database
 * w węźle kalkulator_emerytalny_dane_rynkowe.
 */

const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL || 'https://monopoly-go-c374f-default-rtdb.europe-west1.firebasedatabase.app';
const FIREBASE_PATH = '/kalkulator_emerytalny_dane_rynkowe.json';

// Tickery z katalogu Portfela Dywidendowego (GPW + USA)
const TICKERS = [
  // GPW
  'NEU.WA', 'ACP.WA', 'ABS.WA', 'BDX.WA', 'ASE.WA', 'KTY.WA', 'DOM.WA', 'GPW.WA',
  // USA - Dividend Aristocrats
  'CVX', 'MDT', 'NEE', 'PG', 'MCD', 'KO', 'JNJ', 'ABBV', 'ABT', 'XOM'
];

const USER_AGENT = 'Mozilla/5.0 (compatible; KalkulatorEmerytalny/1.0; +https://github.com/marcink0408-hue/KALKULATOR-EMERYTALNY)';

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, 'Accept': 'application/json' }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function fetchTickerData(ticker) {
  const result = {
    ticker: ticker,
    price: null,
    currency: null,
    dividendYield: null,
    lastDividend: null,
    dividendHistory: {},
    annualDividendSum: null,
    dividendGrowth: null,
    lastUpdated: new Date().toISOString(),
    source: 'Yahoo Finance',
    status: 'NIEAKTUALNE DANE'
  };

  try {
    // 1. Aktualna cena i waluta z chart endpoint
    const chartUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=1d&interval=1d`;
    const chart = await fetchJson(chartUrl);
    if (chart.chart && chart.chart.result && chart.chart.result[0]) {
      const meta = chart.chart.result[0].meta;
      if (meta.regularMarketPrice != null) result.price = Number(meta.regularMarketPrice.toFixed(2));
      if (meta.currency) result.currency = meta.currency;
    }

    // 2. Dywidenda z quote endpoint
    const quoteUrl = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(ticker)}`;
    const quote = await fetchJson(quoteUrl);
    if (quote.quoteResponse && quote.quoteResponse.result && quote.quoteResponse.result[0]) {
      const q = quote.quoteResponse.result[0];
      if (q.dividendYield != null) {
        // Yahoo podaje dividendYield w formacie dziesiętnym (np. 0.035)
        result.dividendYield = Number(q.dividendYield);
      }
      if (q.lastDividendValue != null) {
        result.lastDividend = Number(q.lastDividendValue);
      } else if (q.dividendRate != null) {
        result.lastDividend = Number(q.dividendRate);
      }
      // Waluta z quote jeśli nie z chart
      if (!result.currency && q.currency) result.currency = q.currency;
    }

    // Ustaw status na podstawie dostępnych danych
    if (result.price != null) {
      result.status = result.dividendYield != null ? 'ZWERYFIKOWANA' : 'NIEPEŁNE DANE';
    }
  } catch (err) {
    console.warn(`Błąd pobierania dla ${ticker}:`, err.message);
    result.status = 'NIEAKTUALNE DANE';
  }

  return result;
}

async function main() {
  console.log('🔄 Rozpoczynanie aktualizacji danych rynkowych...');
  const marketData = {};
  let successCount = 0;

  for (const ticker of TICKERS) {
    try {
      const data = await fetchTickerData(ticker);
      marketData[ticker] = data;
      if (data.price != null) successCount++;
      console.log(`✓ ${ticker}: cena=${data.price} ${data.currency || ''}, dywidenda=${data.dividendYield != null ? (data.dividendYield*100).toFixed(2)+'%' : 'brak'}`);
    } catch (err) {
      console.error(`✗ ${ticker}: ${err.message}`);
      marketData[ticker] = {
        ticker, price: null, currency: null, dividendYield: null,
        lastDividend: null, dividendHistory: {}, annualDividendSum: null,
        dividendGrowth: null, lastUpdated: new Date().toISOString(),
        source: 'Yahoo Finance', status: 'NIEAKTUALNE DANE'
      };
    }
    // Odstęp między zapytaniami (unikanie rate limitowania Yahoo)
    await new Promise(r => setTimeout(r, 500));
  }

  console.log(`\nPobrano dane dla ${successCount}/${TICKERS.length} spółek.`);

  if (successCount === 0) {
    console.error('❌ Brak poprawnych danych — nie nadpisuję danych w Firebase.');
    process.exit(1);
  }

  // 3. Zapis do Firebase Realtime Database przez REST API
  const putUrl = FIREBASE_DB_URL + FIREBASE_PATH;
  const putRes = await fetch(putUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': USER_AGENT
    },
    body: JSON.stringify(marketData)
  });

  if (!putRes.ok) {
    const errText = await putRes.text();
    console.error('❌ Błąd zapisu do Firebase:', putRes.status, errText);
    process.exit(1);
  }

  console.log('✅ Dane rynkowe zapisane w Firebase (węzeł kalkulator_emerytalny_dane_rynkowe).');
}

main().catch(err => {
  console.error('❌ Krytyczny błąd skryptu:', err);
  process.exit(1);
});
