/**
 * Skrypt automatycznej aktualizacji kalendarza dywidend z GPWAlert.
 * Pobiera dane z https://gpwalert.com/dywidendy/2027
 * i zapisuje je do Firebase Realtime Database
 * w węźle kalkulator_emerytalny_kalendarz_dywidendowy.
 */
const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL || 'https://monopoly-go-c374f-default-rtdb.europe-west1.firebasedatabase.app';
const FIREBASE_PATH = '/kalkulator_emerytalny_kalendarz_dywidendowy.json';
const GPWALERT_URL = 'https://gpwalert.com/dywidendy/2027';
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'pl-PL,pl;q=0.9,en-US;q=0.8,en;q=0.7',
  'Referer': 'https://gpwalert.com/',
  'Cache-Control': 'no-cache'
};
function delay(ms) { return new Promise(r => setTimeout(r, ms)); }
function mapColumn(header) {
  const h = String(header).trim().toLowerCase();
  const mapping = {
    'spółka': 'name',
    'ticker': 'ticker',
    'dywidenda za rok': 'dividendYear',
    'data decyzji': 'decisionDate',
    'ostatni dzień zakupu': 'lastPurchaseDate',
    'dzień prawa': 'recordDate',
    'dzień wypłaty': 'paymentDate',
    'dywidenda na akcję': 'dividendAmount',
    'stopa dywidendy*': 'dividendYield',
    'stopa dywidendy': 'dividendYield',
    'ile czasu zostało do zakupu': 'daysRemainingText',
    'status': 'status'
  };
  return mapping[h] || h;
}
function parsePLDate(str) {
  if (!str) return null;
  const m = String(str).trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (m) {
    const day = Number(m[1]);
    const month = Number(m[2]) - 1;
    const year = Number(m[3]);
    const date = new Date(year, month, day);
    if (isNaN(date.getTime())) return null;
    return date.toISOString().slice(0, 10);
  }
  return null;
}
function parseDividendAmount(str) {
  if (!str) return { amount: null, currency: null };
  const s = String(str).trim();
  const m = s.match(/^([\d\s.,]+)\s*(PLN|USD|EUR|GBP|CHF)?/i);
  if (m) {
    let amountStr = m[1].replace(/\s/g, '').replace(',', '.');
    const amount = parseFloat(amountStr);
    const currency = (m[2] || 'PLN').toUpperCase();
    return { amount: isNaN(amount) ? null : amount, currency };
  }
  return { amount: null, currency: null };
}
function parseYield(str) {
  if (!str) return null;
  const s = String(str).trim().replace('%', '').replace(',', '.');
  const val = parseFloat(s);
  return isNaN(val) ? null : val;
}
function firebaseKey(value) {
  if (value == null) return '_empty';
  let k = String(value).trim();
  k = k.replace(/[.#$\/\[\]]/g, '_');
  k = k.replace(/_+/g, '_');
  k = k.replace(/^_+|_+$/g, '');
  if (k === '') return '_empty';
  return k;
}
function normalizeObjectKeys(obj) {
  if (obj === null || obj === undefined) return obj;
  if (Array.isArray(obj)) { return obj.map(item => normalizeObjectKeys(item)); }
  if (typeof obj === 'object') {
    const result = {};
    for (const [key, value] of Object.entries(obj)) {
      const safeKey = firebaseKey(key);
      result[safeKey] = normalizeObjectKeys(value);
    }
    return result;
  }
  return obj;
}

async function fetchGpwAlert() {
  console.log('🔄 Pobieranie kalendarza dywidend z GPWAlert: ' + GPWALERT_URL);
  const res = await fetch(GPWALERT_URL, { headers: HEADERS });
  if (!res.ok) {
    throw new Error('HTTP ' + res.status + ' (' + res.statusText + ') przy pobieraniu GPWAlert');
  }
  const html = await res.text();
  console.log('✅ Pobrano HTML GPWAlert, długość: ' + html.length + ' znaków');
  return html;
}

function parseDividendTable(html) {
  const events = [];
  const headerMatch = html.match(/<thead[^>]*>([\s\S]*?)<\/thead>/i);
  let headers = [];
  if (headerMatch) {
    const headerHtml = headerMatch[1];
    const thMatches = headerHtml.match(/<th[^>]*>([\s\S]*?)<\/th>/gi);
    if (thMatches) {
      headers = thMatches.map(th => {
        const inner = th.replace(/<[^>]+>/g, '').trim();
        return mapColumn(inner);
      });
    }
  }
  console.log('📋 Nagłówki kolumn:', headers);

  const bodyMatch = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
  if (!bodyMatch) {
    console.warn('⚠️ Nie znaleziono <tbody> w HTML GPWAlert');
    return events;
  }

  const bodyHtml = bodyMatch[1];
  const rowMatches = bodyHtml.match(/<tr[^>]*>([\s\S]*?)<\/tr>/gi);
  if (!rowMatches) {
    console.warn('⚠️ Nie znaleziono wierszy <tr> w tabeli GPWAlert');
    return events;
  }

  for (const row of rowMatches) {
    const cellMatches = row.match(/<td[^>]*>([\s\S]*?)<\/td>/gi);
    if (!cellMatches || cellMatches.length < 3) continue;
    const cells = cellMatches.map(td => {
      let inner = td.replace(/<[^>]+>/g, '').trim();
      inner = inner.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      return inner;
    });
    const event = {};
    for (let i = 0; i < headers.length && i < cells.length; i++) {
      const key = headers[i];
      let val = cells[i];
      if (key === 'lastPurchaseDate' || key === 'recordDate' || key === 'paymentDate' || key === 'decisionDate') {
        event[key] = val;
        event[key + '_parsed'] = parsePLDate(val);
      } else if (key === 'dividendAmount') {
        const parsed = parseDividendAmount(val);
        event.dividendAmount = parsed.amount != null ? parsed.amount : val;
        event.currency = parsed.currency;
      } else if (key === 'dividendYield') {
        event.dividendYield = parseYield(val);
      } else {
        event[key] = val;
      }
    }
    if (!event.ticker && !event.name) continue;
    events.push(event);
  }
  console.log('✅ Zsparsowano ' + events.length + ' wydarzeń dywidendowych z GPWAlert');
  return events;
}

async function main() {
  const runStartedAt = new Date().toISOString();
  if (!FIREBASE_DB_URL) {
    throw new Error('Missing FIREBASE_DB_URL — ustaw zmienną środowiskową FIREBASE_DB_URL w workflow (adres Firebase Realtime Database, np. https://monopoly-go-c374f-default-rtdb.europe-west1.firebasedatabase.app).');
  }
  console.log('🔄 Rozpoczynanie aktualizacji kalendarza dywidend GPWAlert o ' + runStartedAt + '...');

  try {
    const html = await fetchGpwAlert();
    const events = parseDividendTable(html);

    if (events.length === 0) {
      console.error('❌ Nie udało się sparsować żadnych wydarzeń z GPWAlert');
      process.exit(1);
    }

    const firebaseData = {};
    const keyUsage = {};
    let processed = 0;
    let skipped = 0;

    events.forEach((ev) => {
      const ticker = ev.ticker || 'noname';
      const tickerKey = firebaseKey(ticker);
      // Stabilny identyfikator: ticker + data (recordDate / lastPurchaseDate / paymentDate)
      const datePart = ev.recordDate || ev.lastPurchaseDate || ev.paymentDate || 'nodate';
      const dateKey = firebaseKey(datePart);
      let baseKey = 'div_' + tickerKey + '_' + dateKey;
      let finalKey = baseKey;
      let collisionSuffix = 1;
      while (keyUsage[finalKey]) {
        finalKey = baseKey + '_' + collisionSuffix;
        collisionSuffix++;
      }
      keyUsage[finalKey] = true;
      const normalizedEv = normalizeObjectKeys(ev);
      // Zachowaj oryginalne wartości biznesowe w polach rekordu (nie w kluczu)
      normalizedEv.ticker = ticker;
      normalizedEv.name = ev.name || null;
      normalizedEv._id = finalKey;
      normalizedEv._ingestedAt = runStartedAt;
      firebaseData[finalKey] = normalizedEv;
      processed++;
    });

    console.log('📊 Przetworzono ' + processed + ' wydarzeń, pominięto ' + skipped + '.');

    firebaseData._lastUpdated = runStartedAt;
    firebaseData._source = 'GPWAlert';
    firebaseData._sourceUrl = GPWALERT_URL;

    const putUrl = FIREBASE_DB_URL + FIREBASE_PATH;
    const putRes = await fetch(putUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': HEADERS['User-Agent']
      },
      body: JSON.stringify(firebaseData)
    });

    if (!putRes.ok) {
      const errText = await putRes.text();
      console.error('❌ Błąd zapisu do Firebase:', putRes.status, errText);
      process.exit(1);
    }

    console.log('✅ Kalendarz dywidend zapisany w Firebase (węzeł kalkulator_emerytalny_kalendarz_dywidendowy).');
    console.log('📊 Liczba wydarzeń: ' + events.length);

    const verifyRes = await fetch(putUrl, { headers: { 'Accept': 'application/json' } });
    if (!verifyRes.ok) {
      console.error('❌ Błąd weryfikacji odczytu z Firebase:', verifyRes.status);
      process.exit(1);
    }
    const verifyData = await verifyRes.json();
    const savedKeys = Object.keys(verifyData || {}).filter(k => k.startsWith('ev_'));
    console.log('🔍 Weryfikacja OK: ' + savedKeys.length + ' wydarzeń zapisanych w Firebase.');

    events.forEach(ev => {
      console.log('   • ' + (ev.ticker || '?') + ' | ' + (ev.name || '?') +
        ' | ostatni zakup: ' + (ev['Ostatni dzień zakupu'] || 'brak') +
        ' | status: ' + (ev.status || 'brak'));
    });

  } catch (err) {
    console.error('❌ Krytyczny błąd skryptu:', err.message);
    process.exit(1);
  }
}

main().catch(err => {
  console.error('❌ Nieobsłużony błąd:', err);
  process.exit(1);
});

