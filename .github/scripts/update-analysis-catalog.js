/**
 * Skrypt aktualizacji katalogu analizy fundamentalnej.
 * Definiuje selektywny zestaw spółek objętych analizą fundamentalną.
 * Nie obejmuje wszystkich spółek z kalendarza dywidendowego.
 *
 * Zapisuje do Firebase w węźle kalkulator_emerytalny_analiza_fundamentalna/_catalog.
 */

const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL || 'https://monopoly-go-c374f-default-rtdb.europe-west1.firebasedatabase.app';
const FIREBASE_CATALOG_PATH = '/kalkulator_emerytalny_analiza_fundamentalna/_catalog.json';
const FIREBASE_STATUS_PATH = '/kalkulator_emerytalny_analiza_fundamentalna/_catalog_status.json';

function safeFirebaseKey(ticker) {
  return String(ticker).replace(/[.\/$[\]#]/g, '_');
}

// Katalog analizy fundamentalnej - selektywny, największe i najważniejsze spółki dywidendowe
// GPW i USA. Nie obejmuje wszystkich spółek z kalendarza dywidendowego.
const ANALYSIS_CATALOG = [
  // GPW - spółki dywidendowe (8 istniejących)
  { ticker: 'NEU.WA', name: 'Neuca', market: 'GPW', currency: 'PLN', sector: 'Farmacja', priority: 'wysoki' },
  { ticker: 'ACP.WA', name: 'Asseco Poland', market: 'GPW', currency: 'PLN', sector: 'IT / oprogramowanie', priority: 'wysoki' },
  { ticker: 'ABS.WA', name: 'Asseco Business Solutions', market: 'GPW', currency: 'PLN', sector: 'IT / oprogramowanie', priority: 'wysoki' },
  { ticker: 'BDX.WA', name: 'Budimex', market: 'GPW', currency: 'PLN', sector: 'Budownictwo', priority: 'wysoki' },
  { ticker: 'ASE.WA', name: 'Asseco SEE', market: 'GPW', currency: 'PLN', sector: 'IT / oprogramowanie', priority: 'sredni' },
  { ticker: 'KTY.WA', name: 'Grupa Kęty', market: 'GPW', currency: 'PLN', sector: 'Aluminium / opakowania', priority: 'wysoki' },
  { ticker: 'DOM.WA', name: 'Dom Development', market: 'GPW', currency: 'PLN', sector: 'Deweloper', priority: 'sredni' },
  { ticker: 'GPW.WA', name: 'Giełda Papierów Wartościowych', market: 'GPW', currency: 'PLN', sector: 'Finanse / giełda', priority: 'wysoki' },
  // USA - spółki dywidendowe (10 istniejących)
  { ticker: 'CVX', name: 'Chevron', market: 'USA', currency: 'USD', sector: 'Energia', priority: 'wysoki' },
  { ticker: 'MDT', name: 'Medtronic', market: 'USA', currency: 'USD', sector: 'Opieka zdrowotna', priority: 'wysoki' },
  { ticker: 'NEE', name: 'NextEra Energy', market: 'USA', currency: 'USD', sector: 'Energia odnawiana / utilities', priority: 'wysoki' },
  { ticker: 'PG', name: 'Procter & Gamble', market: 'USA', currency: 'USD', sector: 'Produkty konsumpcyjne', priority: 'wysoki' },
  { ticker: 'MCD', name: "McDonald's", market: 'USA', currency: 'USD', sector: 'Gastronomia / detal', priority: 'wysoki' },
  { ticker: 'KO', name: 'Coca-Cola', market: 'USA', currency: 'USD', sector: 'Napoje', priority: 'wysoki' },
  { ticker: 'JNJ', name: 'Johnson & Johnson', market: 'USA', currency: 'USD', sector: 'Opieka zdrowotna', priority: 'wysoki' },
  { ticker: 'ABBV', name: 'AbbVie', market: 'USA', currency: 'USD', sector: 'Farmacja', priority: 'wysoki' },
  { ticker: 'ABT', name: 'Abbott Laboratories', market: 'USA', currency: 'USD', sector: 'Opieka zdrowotna', priority: 'wysoki' },
  { ticker: 'XOM', name: 'ExxonMobil', market: 'USA', currency: 'USD', sector: 'Energia', priority: 'wysoki' }
];

async function main() {
  const runStartedAt = new Date().toISOString();
  if (!FIREBASE_DB_URL) {
    throw new Error('Missing FIREBASE_DB_URL — ustaw zmienną środowiskową FIREBASE_DB_URL w workflow (adres Firebase Realtime Database, np. https://monopoly-go-c374f-default-rtdb.europe-west1.firebasedatabase.app).');
  }
  console.log('🔄 Aktualizacja katalogu analizy fundamentalnej o ' + runStartedAt + '...');
  console.log('📋 Liczba spółek w katalogu: ' + ANALYSIS_CATALOG.length);

  const catalogData = {};
  ANALYSIS_CATALOG.forEach((item, idx) => {
    const key = safeFirebaseKey(item.ticker);
    catalogData[key] = {
      ...item,
      _id: key,
      _ingestedAt: runStartedAt,
      analysisStatus: 'OCZEKUJE', // OCZEKUJE, DOSTĘPNA, CZĘŚCIOWA, BRAK DANYCH
      lastAnalyzed: null
    };
  });
  catalogData._lastUpdated = runStartedAt;
  catalogData._tickerCount = ANALYSIS_CATALOG.length;
  catalogData._source = 'manual-catalog';

  try {
    const putRes = await fetch(FIREBASE_DB_URL + FIREBASE_CATALOG_PATH, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(catalogData)
    });
    if (!putRes.ok) {
      const errText = await putRes.text();
      throw new Error('Błąd zapisu katalogu: ' + putRes.status + ' ' + errText);
    }
    console.log('✅ Katalog analizy zapisany w Firebase (węzeł kalkulator_emerytalny_analiza_fundamentalna/_catalog).');

    const status = {
      _lastUpdated: runStartedAt,
      tickerCount: ANALYSIS_CATALOG.length,
      source: 'manual-catalog',
      status: 'OK',
      markets: { GPW: ANALYSIS_CATALOG.filter(c => c.market === 'GPW').length, USA: ANALYSIS_CATALOG.filter(c => c.market === 'USA').length }
    };

    const statusRes = await fetch(FIREBASE_DB_URL + FIREBASE_STATUS_PATH, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(status)
    });
    if (!statusRes.ok) {
      console.warn('⚠️ Błąd zapisu statusu katalogu:', statusRes.status);
    } else {
      console.log('✅ Status katalogu zapisany w Firebase.');
    }

    ANALYSIS_CATALOG.forEach(c => {
      console.log('   • ' + c.ticker + ' | ' + c.name + ' | ' + c.market + ' | ' + c.sector);
    });

  } catch (err) {
    console.error('❌ Krytyczny błąd:', err.message);
    process.exit(1);
  }
}

main().catch(err => {
  console.error('❌ Nieobsłużony błąd:', err);
  process.exit(1);
});