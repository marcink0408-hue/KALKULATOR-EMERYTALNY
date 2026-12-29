// ============================================================
// AKTUALIZACJA KATALOGU ANALIZY FUNDAMENTALNEJ
// Pobiera listę spółek z dividend-ticker-catalog.json i zapisuje do Firebase.
//
// Zasady:
//   - Zapis WYŁĄCZNIE do pod-ścieżki /kalkulator_emerytalny_analiza_fundamentalna/_catalog
//     (PUT na pod-ścieżce), nigdy na cały węzeł nadrzędny — nie nadpisuje
//     wyników analiz fundamentalnych ani innych gałęzi.
//   - Klucze Firebase są bezpieczne (patrz firebase-key.js): kropki z tickrów
//     GPW (np. NEU.WA → NEU_WA) są zamieniane, oryginalny ticker pozostaje
//     w polu rekordu `ticker`.
// ============================================================

const fs = require('fs');
const path = require('path');
const { buildKeyMap } = require('./firebase-key.js');

const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL;

if (!FIREBASE_DB_URL) {
  console.error('❌ Brak wymaganej zmiennej środowiskowej FIREBASE_DB_URL');
  process.exit(1);
}

const CATALOG_PATH = path.join(__dirname, '..', '..', 'dividend-ticker-catalog.json');
const FIREBASE_NODE = '/kalkulator_emerytalny_analiza_fundamentalna';
const FIREBASE_CATALOG_PATH = FIREBASE_NODE + '/_catalog';

function normalizeTicker(ticker) {
  return String(ticker || '').trim().toUpperCase();
}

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

function extractTickers(section) {
  if (!Array.isArray(section)) return [];
  return section
    .map(item => normalizeTicker(item && item.ticker ? item.ticker : item))
    .filter(t => t.length > 0);
}
function buildCatalogData(catalog) {
  const gpwTickers = extractTickers(catalog.gpw_proposed);
  const usaTickers = [
    ...extractTickers(catalog.usa_fmp_proposed),
    ...extractTickers(catalog.usa_other_aristocrats_proposed)
  ];
  const uniqueTickers = [...new Set([...gpwTickers, ...usaTickers])];
  const keyMap = buildKeyMap(uniqueTickers);
  const records = {};
  uniqueTickers.forEach(ticker => {
    const key = keyMap.firebaseKey(ticker);
    records[key] = {
      ticker: ticker,
      firebaseKey: key,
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
    keyMap: { byTicker: keyMap.byTicker, byKey: keyMap.byKey },
    updatedAt: new Date().toISOString()
  };
}

async function saveCatalogToFirebase(data) {
  const url = `${FIREBASE_DB_URL}${FIREBASE_CATALOG_PATH}.json`;
  console.log(`🔄 Zapis katalogu do Firebase (pod-ścieżka): ${FIREBASE_CATALOG_PATH}`);
  console.log(`📊 GPW: ${data.gpwCount}, USA: ${data.usaCount}, łącznie: ${data.totalCount}, zapisanych rekordów: ${Object.keys(data.records).length}`);
  const response = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  const responseText = await response.text();
  if (!response.ok) {
    console.error(`❌ Błąd zapisu katalogu do Firebase:`);
    console.error(`   Endpoint: ${url}`);
    console.error(`   Kod HTTP: ${response.status}`);
    console.error(`   Odpowiedź Firebase: ${responseText}`);
    throw new Error(`Firebase zapis katalogu nieudany: HTTP ${response.status}`);
  }
  console.log(`✅ Zapisano ${data.totalCount} rekordów katalogu do Firebase (${FIREBASE_CATALOG_PATH}), wynik: OK`);
  return true;
}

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
  await saveCatalogToFirebase(data);
  console.log(`✅ Katalog analizy fundamentalnej zaktualizowany pomyślnie.`);
}

main().catch(err => {
  console.error(`❌ Krytyczny błąd: ${err.message}`);
  process.exit(1);
});
