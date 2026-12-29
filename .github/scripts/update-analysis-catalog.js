// ============================================================
// AKTUALIZACJA KATALOGU ANALIZY FUNDAMENTALNEJ
// Pobiera listę spółek i zapisuje do Firebase
// ============================================================

require('dotenv').config();

const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');

// Konfiguracja Firebase
const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL;
const FIREBASE_TOKEN = process.env.FIREBASE_TOKEN;

if (!FIREBASE_DB_URL || !FIREBASE_TOKEN) {
  console.error('❌ Brak wymaganych zmiennych środowiskowych FIREBASE_DB_URL lub FIREBASE_TOKEN');
  process.exit(1);
}

// Ścieżka katalogu tickerów (źródło prawdy)
const CATALOG_PATH = path.join(__dirname, '..', '..', 'dividend-ticker-catalog.json');

// Węzeł Firebase dla katalogu analizy fundamentalnej
const FIREBASE_PATH = '/kalkulator_emerytalny_analiza_fundamentalna';

// ============================================================
// Funkcje pomocnicze
// ============================================================

function normalizeTicker(ticker) {
  return String(ticker || '').trim().toUpperCase();
}

// ============================================================
// Pobranie katalogu tickerów z pliku źródłowego
// ============================================================

async function loadTickerCatalog() {
  console.log(`🔄 Ładowanie katalogu tickerów z: ${CATALOG_PATH}`);

  if (!fs.existsSync(CATALOG_PATH)) {
    console.error(`❌ Plik katalogu nie istnieje: ${CATALOG_PATH}`);
    process.exit(1);
  }

  try {
    const raw = fs.readFileSync(CATALOG_PATH, 'utf-8');
    const catalog = JSON.parse(raw);
    console.log(`✅ Wczytano katalog z pliku źródłowego.`);
    return catalog;
  } catch (err) {
    console.error(`❌ Błąd odczytu katalogu z pliku: ${err.message}`);
    process.exit(1);
  }
}

// Wyciąganie unikalnych tickerów z danej sekcji katalogu
function extractTickers(section) {
  if (!Array.isArray(section)) return [];
  return section
    .map(item => normalizeTicker(item && item.ticker ? item.ticker : item))
    .filter(t => t.length > 0);
}

// ============================================================
// Budowanie danych katalogu analizy dla wszystkich tickerów
// ============================================================

function buildCatalogData(catalog) {
  const gpwTickers = extractTickers(catalog.gpw_proposed);
  const usaTickers = [
    ...extractTickers(catalog.usa_fmp_proposed),
    ...extractTickers(catalog.usa_other_aristocrats_proposed)
  ];

  // Zachowaj wszystkie unikalne tickery, nie usuwaj żadnego symbolu
  const uniqueTickers = [...new Set([...gpwTickers, ...usaTickers])];

  const records = {};
  uniqueTickers.forEach(ticker => {
    records[ticker] = {
      ticker: ticker,
      market: gpwTickers.includes(ticker) ? 'GPW' : 'USA',
      sector: 'N/D',
      updatedAt: new Date().toISOString()
    };
  });

  return {
    source: 'dividend-ticker-catalog.json',
    gpwCount: gpwTickers.length,
    usaCount: usaTickers.length,
    totalCount: uniqueTickers.length,
    tickers: uniqueTickers,
    records: records,
    updatedAt: new Date().toISOString()
  };
}

// ============================================================
// Zapis do Firebase (tylko właściwy węzeł)
// ============================================================

async function saveToFirebase(data) {
  const url = `${FIREBASE_DB_URL}${FIREBASE_PATH}.json`;

  console.log(`🔄 Zapis do Firebase: ${FIREBASE_PATH}`);
  console.log(`📊 GPW: ${data.gpwCount}, USA: ${data.usaCount}, łącznie: ${data.totalCount}, zapisanych rekordów: ${Object.keys(data.records).length}`);

  const response = await fetch(url, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${FIREBASE_TOKEN}`
    },
    body: JSON.stringify(data)
  });

  const responseText = await response.text();

  if (!response.ok) {
    console.error(`❌ Błąd zapisu katalogu do Firebase:`);
    console.error(`   Endpoint: ${url}`);
    console.error(`   Kod HTTP: ${response.status}`);
    console.error(`   Odpowiedź Firebase: ${responseText}`);
    throw new Error(`Firebase zapis nieudany: HTTP ${response.status}`);
  }

  console.log(`✅ Zapisano ${data.totalCount} rekordów do Firebase (${FIREBASE_PATH}), wynik: OK`);
  return true;
}

// ============================================================
// Główna funkcja
// ============================================================

async function main() {
  console.log('🔄 Aktualizacja katalogu analizy fundamentalnej...');

  const catalog = await loadTickerCatalog();

  const gpwTickers = extractTickers(catalog.gpw_proposed);
  const usaTickers = [
    ...extractTickers(catalog.usa_fmp_proposed),
    ...extractTickers(catalog.usa_other_aristocrats_proposed)
  ];
  const uniqueTickers = [...new Set([...gpwTickers, ...usaTickers])];

  console.log(`📋 Źródło katalogu: dividend-ticker-catalog.json`);
  console.log(`📊 Liczba spółek GPW: ${gpwTickers.length}`);
  console.log(`📊 Liczba spółek USA: ${usaTickers.length}`);
  console.log(`📊 Liczba spółek łącznie (unikalnie): ${uniqueTickers.length}`);

  if (uniqueTickers.length === 0) {
    console.error('❌ Brak tickerów w katalogu. Przerywam.');
    process.exit(1);
  }

  const data = buildCatalogData(catalog);
  await saveToFirebase(data);

  console.log(`✅ Katalog analizy fundamentalnej zaktualizowany pomyślnie.`);
}

main().catch(err => {
  console.error(`❌ Krytyczny błąd: ${err.message}`);
  process.exit(1);
});
