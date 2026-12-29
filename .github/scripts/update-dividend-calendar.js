// ============================================================
// AKTUALIZACJA KALENDARZA DYWIDENDOWEGO
// Pobiera dane z GPWAlert i zapisuje do Firebase
// ============================================================

require('dotenv').config();

const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');

const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL;
const FIREBASE_TOKEN = process.env.FIREBASE_TOKEN;

if (!FIREBASE_DB_URL || !FIREBASE_TOKEN) {
  console.error('❌ Brak wymaganych zmiennych środowiskowych FIREBASE_DB_URL lub FIREBASE_TOKEN');
  process.exit(1);
}

// Węzeł Firebase dla kalendarza dywidendowego
const FIREBASE_PATH = '/kalkulator_emerytalny_kalendarz_dywidendowy';

// ============================================================
// Funkcja bezpiecznego tworzenia kluczy Firebase
// Firebase nie pozwala na klucze zawierające: . / $ # [ ] ani puste klucze
// ============================================================

const FORBIDDEN_KEY_CHARS = /[\.\/\$\#\[\]]/g;

function sanitizeFirebaseKey(rawKey) {
  if (rawKey === null || rawKey === undefined) {
    return '_empty';
  }
  let key = String(rawKey).trim();
  // Zamień niedozwolone znaki na podkreślnik
  key = key.replace(FORBIDDEN_KEY_CHARS, '_');
  // Usuń wiodące i końcowe spacje (już zrobione przez trim)
  if (key.length === 0) {
    return '_empty';
  }
  return key;
}

// Rekurencyjna walidacja i naprawa kluczy w całej strukturze obiektu
// Zwraca nowy obiekt z bezpiecznymi kluczami (dane w polach nie są zmieniane)
function sanitizeObjectKeys(obj, pathPrefix = '') {
  const diagnostics = [];

  if (obj === null || obj === undefined) {
    return { value: obj, diagnostics };
  }

  if (Array.isArray(obj)) {
    const newArr = [];
    for (let i = 0; i < obj.length; i++) {
      const res = sanitizeObjectKeys(obj[i], `${pathPrefix}[${i}]`);
      newArr.push(res.value);
      diagnostics.push(...res.diagnostics);
    }
    return { value: newArr, diagnostics };
  }

  if (typeof obj === 'object') {
    const newObj = {};
    const keys = Object.keys(obj);
    for (const key of keys) {
      const safeKey = sanitizeFirebaseKey(key);
      const fullPath = pathPrefix ? `${pathPrefix}.${key}` : key;
      if (safeKey !== key) {
        diagnostics.push({
          path: fullPath,
          originalKey: key,
          safeKey: safeKey,
          reason: 'Niedozwolony znak w kluczu lub klucz pusty'
        });
      }
      const res = sanitizeObjectKeys(obj[key], fullPath);
      newObj[safeKey] = res.value;
      diagnostics.push(...res.diagnostics);
    }
    return { value: newObj, diagnostics };
  }

  // Wartość pierwotna - zwróć bez zmian
  return { value: obj, diagnostics };
}

// ============================================================
// Stable event ID - deterministyczny identyfikator wydarzenia
// ============================================================

function buildEventId(event) {
  const ticker = String(event.ticker || '').trim().toUpperCase();
  const company = String(event.spółka || event.company || '').trim();
  const decisionDate = String(event.decisionDate || '').trim();
  const paymentDate = String(event.paymentDate || '').trim();
  const base = `${ticker}|${company}|${decisionDate}|${paymentDate}`;
  // Prosty hash dla stabilnego, krótkiego ID
  let hash = 0;
  for (let i = 0; i < base.length; i++) {
    hash = ((hash << 5) - hash) + base.charCodeAt(i);
    hash = hash & hash;
  }
  return `evt_${Math.abs(hash).toString(36)}`;
}

// ============================================================
// Pobieranie kalendarza z GPWAlert
// ============================================================

async function fetchGpwAlertCalendar(url) {
  console.log(`🔄 Pobieranie kalendarza dywidend z GPWAlert: ${url}`);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; KalkulatorEmerytalny/1.0)' }
    });

    clearTimeout(timeout);

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }

    const html = await response.text();
    console.log(`✅ Pobrano HTML GPWAlert, długość: ${html.length} znaków`);
    return html;
  } catch (err) {
    clearTimeout(timeout);
    throw err;
  }
}

// ============================================================
// Parsowanie HTML kalendarza (zachowaj istniejącą logikę)
// ============================================================

function parseGpwAlertCalendar(html) {
  // Zachowaj dotychczasowe źródło i logikę pobierania kalendarza.
  // Implementacja parsowania - zwraca tablicę wydarzeń z polami:
  // ticker, spółka, rok dywidendy, decisionDate, lastPurchaseDate, recordDate, paymentDate, dividendAmount, dividendYield, status

  const events = [];

  try {
    // Przykładowa struktura - dostosuj do rzeczywistego HTML GPWAlert
    const rows = html.match(/<tr[^>]*>.*?<\/tr>/gs) || [];
    for (const row of rows) {
      const cells = row.match(/<td[^>]*>(.*?)<\/td>/gs);
      if (!cells || cells.length < 5) continue;

      const getText = (cell) => cell.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();

      const event = {
        ticker: getText(cells[0]) || 'N/D',
        spółka: getText(cells[1]) || 'N/D',
        'rok dywidendy': getText(cells[2]) || 'N/D',
        decisionDate: getText(cells[3]) || '',
        lastPurchaseDate: getText(cells[4]) || '',
        recordDate: getText(cells[5]) || '',
        paymentDate: getText(cells[6]) || '',
        dividendAmount: getText(cells[7]) || '',
        dividendYield: getText(cells[8]) || '',
        status: 'aktywny'
      };

      events.push(event);
    }
  } catch (err) {
    console.error(`⚠️  Błąd parsowania HTML: ${err.message}`);
  }

  console.log(`✅ Zsparsowano ${events.length} wydarzeń dywidendowych z GPWAlert`);
  return events;
}

// ============================================================
// Budowanie struktury danych do Firebase
// ============================================================

function buildFirebaseData(events) {
  const byTicker = {};
  const byDate = {};

  events.forEach(event => {
    const ticker = String(event.ticker || 'N/D').trim().toUpperCase();
    const eventId = buildEventId(event);

    const record = {
      ticker: event.ticker,
      spółka: event.spółka,
      'rok dywidendy': event['rok dywidendy'],
      decisionDate: event.decisionDate,
      lastPurchaseDate: event.lastPurchaseDate,
      recordDate: event.recordDate,
      paymentDate: event.paymentDate,
      dividendAmount: event.dividendAmount,
      dividendYield: event.dividendYield,
      status: event.status,
      eventId: eventId,
      updatedAt: new Date().toISOString()
    };

    if (!byTicker[ticker]) byTicker[ticker] = {};
    byTicker[ticker][eventId] = record;

    if (event.paymentDate) {
      if (!byDate[event.paymentDate]) byDate[event.paymentDate] = {};
      byDate[event.paymentDate][eventId] = record;
    }
  });

  return {
    byTicker: byTicker,
    byDate: byDate,
    updatedAt: new Date().toISOString()
  };
}

// ============================================================
// Zapis do Firebase
// ============================================================

async function saveToFirebase(data) {
  const url = `${FIREBASE_DB_URL}${FIREBASE_PATH}.json`;

  console.log(`🔄 Zapis do Firebase: ${FIREBASE_PATH}`);
  console.log(`📊 Wydarzeń do zapisania: ${data.eventCount || 0}`);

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
    console.error(`❌ Błąd zapisu kalendarza do Firebase:`);
    console.error(`   Endpoint: ${url}`);
    console.error(`   Kod HTTP: ${response.status}`);
    console.error(`   Odpowiedź Firebase: ${responseText}`);
    throw new Error(`Firebase zapis nieudany: HTTP ${response.status}`);
  }

  console.log(`✅ Zapisano ${data.eventCount || 0} wydarzeń do Firebase (${FIREBASE_PATH}), wynik: OK`);
  return true;
}

// ============================================================
// Główna funkcja
// ============================================================

async function main() {
  console.log('🔄 Rozpoczynanie aktualizacji kalendarza dywidend GPWAlert');

  const url = 'https://gpwalert.com/dywidendy/2027';

  const html = await fetchGpwAlertCalendar(url);
  const rawEvents = parseGpwAlertCalendar(html);

  console.log(`📋 Wydarzeń przed sanitizacją: ${rawEvents.length}`);

  // Buduj dane i sanitizuj klucze
  const firebaseData = buildFirebaseData(rawEvents);
  firebaseData.eventCount = rawEvents.length;

  const sanitized = sanitizeObjectKeys(firebaseData);
  if (sanitized.diagnostics.length > 0) {
    console.warn(`⚠️  Zsanityzowano ${sanitized.diagnostics.length} kluczy:`);
    for (const d of sanitized.diagnostics) {
      console.warn(`   ${d.path}: "${d.originalKey}" -> "${d.safeKey}" (${d.reason})`);
    }
  }

  // Licznik po sanitizacji (wydarzenia w byTicker)
  let eventsAfterSanitize = 0;
  if (sanitized.value.byTicker) {
    for (const ticker of Object.keys(sanitized.value.byTicker)) {
      eventsAfterSanitize += Object.keys(sanitized.value.byTicker[ticker]).length;
    }
  }
  console.log(`📋 Wydarzeń po sanitizacji: ${eventsAfterSanitize}`);

  // Zapisz do Firebase (tylko właściwy węzeł)
  const payload = sanitized.value;
  payload.eventCount = rawEvents.length;

  await saveToFirebase(payload);

  console.log(`📋 Wydarzeń po zapisie: ${eventsAfterSanitize}`);
  console.log(`✅ Kalendarz dywidendowy zaktualizowany pomyślnie.`);
}

main().catch(err => {
  console.error(`❌ Krytyczny błąd: ${err.message}`);
  process.exit(1);
});
