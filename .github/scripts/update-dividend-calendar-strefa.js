// ============================================================
// Kalendarz dywidendowy — źródło: Strefa Inwestorów (GPW)
// Pobiera https://strefainwestorow.pl/dane/dywidendy/<ROK> (bieżący i poprzedni)
// Zapisuje do: /kalkulator_emerytalny_kalendarz_dywidendowy
// oraz statusu do: /kalkulator_emerytalny_kalendarz_dywidendowy_status
// ============================================================

const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL || 'https://monopoly-go-c374f-default-rtdb.europe-west1.firebasedatabase.app';
const FIREBASE_CALENDAR_PATH = '/kalkulator_emerytalny_kalendarz_dywidendowy.json';
const FIREBASE_STATUS_PATH = '/kalkulator_emerytalny_kalendarz_dywidendowy_status.json';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'pl-PL,pl;q=0.9,en-US;q=0.8,en;q=0.7',
  'Referer': 'https://strefainwestorow.pl/',
  'Cache-Control': 'no-cache'
};

const { sanitizeForFirebase } = require('./firebase-key.js');

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

function cleanText(str) {
  if (!str) return '';
  return String(str).replace(/&nbsp;/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

// DD.MM.RRRR -> RRRR-MM-DD (tylko liczby, bez toISOString)
function parsePLDate(dateStr) {
  if (!dateStr) return null;
  const s = String(dateStr).trim();
  const m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (!m) return null;
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  if (isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return y + '-' + mm + '-' + dd;
}

function parseAmount(str) {
  if (!str) return { amount: null, currency: null };
  const s = String(str).trim();
  const m = s.match(/^([\d\s.,]+)\s*(PLN|USD|EUR|GBP|CHF)?/i);
  if (m) {
    let amountStr = m[1].replace(/\s/g, '').replace(',', '.');
    const amount = parseFloat(amountStr);
    let currency = m[2] ? m[2].toUpperCase() : 'PLN';
    if (!isNaN(amount)) return { amount, currency };
  }
  return { amount: null, currency: null };
}

function parseYield(str) {
  if (!str) return null;
  const s = String(str).trim().replace('%', '').replace(',', '.');
  const val = parseFloat(s);
  return isNaN(val) ? null : val;
}

function safeFirebaseKey(ticker) {
  return String(ticker).replace(/[.$#\[\]\/]/g, '_');
}

async function fetchYear(year) {
  const url = 'https://strefainwestorow.pl/dane/dywidendy/' + year;
  console.log('🌐 Pobieranie: ' + url);
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) {
    throw new Error('HTTP ' + res.status + ' (' + res.statusText + ') przy pobieraniu roku ' + year);
  }
  const html = await res.text();
  console.log('📄 Pobrano rok ' + year + ', długość: ' + html.length + ' znaków');
  return html;
}

// Mapuj nagłówek kolumny na pole wg priorytetów (kolejność krytyczna)
function mapHeaderToField(header) {
  const h = cleanText(header).toLowerCase();
  if (h.includes('ostatni dzień')) return 'lastPurchaseDate';
  if (h.includes('dzień wypłaty')) return 'paymentDate';
  if (h.includes('dzień dywidendy')) return 'recordDate';
  if (h.includes('stopa')) return 'dividendYield';
  if (h.includes('na akcję')) return 'amount';
  if (h.includes('ticker')) return 'ticker';
  if (h.includes('nazwa')) return 'name';
  if (h.includes('spółka')) return 'shortName';
  return null;
}

// Wyciągnij wszystkie wiersze z pasującej tabeli (nagłówek zawiera "Ticker")
function parseTable(tableHtml) {
  const events = [];
  const theadMatch = tableHtml.match(/<thead[^>]*>([\s\S]*?)<\/thead>/i);
  if (!theadMatch) return events;
  const theadHtml = theadMatch[1];
  const thMatches = theadHtml.match(/<th[^>]*>([\s\S]*?)<\/th>/gi);
  if (!thMatches || thMatches.length < 3) return events;
  const headers = thMatches.map(th => cleanText(th));
  const headersLower = headers.map(h => cleanText(h).toLowerCase());
  const hasTicker = headersLower.some(h => h.includes('ticker'));
  if (!hasTicker) return events;

  const tableType = headersLower.some(h => h.includes('ostatni dzień')) ? 'A' : 'B';

  const bodyMatch = tableHtml.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
  if (!bodyMatch) return events;
  const rowMatches = bodyMatch[1].match(/<tr[^>]*>([\s\S]*?)<\/tr>/gi);
  if (!rowMatches) return events;

  for (const row of rowMatches) {
    const cellMatches = row.match(/<td[^>]*>([\s\S]*?)<\/td>/gi);
    if (!cellMatches || cellMatches.length < 3) continue;
    const cells = cellMatches.map(td => cleanText(td));
    const event = {};
    let hasIdentity = false;
    for (let i = 0; i < headers.length && i < cells.length; i++) {
      const field = mapHeaderToField(headers[i]);
      if (!field) continue;
      let val = cells[i];
      switch (field) {
        case 'lastPurchaseDate':
        case 'paymentDate':
        case 'recordDate': {
          const parsed = parsePLDate(val);
          event[field] = val;
          event[field + '_parsed'] = parsed;
          break;
        }
        case 'amount': {
          const parsed = parseAmount(val);
          event.amount = parsed.amount != null ? parsed.amount : null;
          event.currency = parsed.currency || 'PLN';
          break;
        }
        case 'dividendYield':
          event.dividendYield = parseYield(val);
          break;
        case 'ticker':
          event.ticker = val;
          hasIdentity = true;
          break;
        case 'name':
          event.name = val;
          hasIdentity = true;
          break;
        case 'shortName':
          event.shortName = val;
          if (!event.name) { event.name = val; hasIdentity = true; }
          break;
      }
    }
    if (hasIdentity) {
      event.market = 'GPW';
      event.source = 'Strefa Inwestorów';
      event.sourceUrl = 'https://strefainwestorow.pl/dane/dywidendy/';
      event.retrievedAt = new Date().toISOString();
      event._tableType = tableType;
      events.push(event);
    }
  }
  return events;
}

function deduplicateEvents(events) {
  const seen = new Set();
  const unique = [];
  for (const ev of events) {
    const ticker = (ev.ticker || '').toUpperCase();
    const date = ev.lastPurchaseDate_parsed || ev.recordDate_parsed || ev.paymentDate_parsed || 'nodate';
    const amount = ev.amount != null ? String(ev.amount) : 'none';
    const id = ticker + '|' + date + '|' + amount;
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push(ev);
  }
  return unique;
}

// ---------------- sesje GPW (weekendy + święta giełdowe) ----------------
function easterSunday(year) {
  // Computus (algorytm Meeusa/Jonesa/Butcheta)
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function dateKey(d) {
  const y = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return y + '-' + mm + '-' + dd;
}

function gpwHolidays(year) {
  const e = easterSunday(year);
  const easterMon = addDays(e, 1);
  const corpusChristi = addDays(e, 60);
  const fixed = [
    year + '-01-01',   // Nowy Rok
    year + '-01-06',   // Trzech Króli
    dateKey(easterMon),// Poniedziałek Wielkanocny
    year + '-05-01',   // Święto Pracy
    year + '-05-03',   // 3 Maja
    dateKey(corpusChristi), // Boże Ciało
    year + '-08-15',   // Wniebowstąpienie NMP
    year + '-11-01',   // Wszystkich Świętych
    year + '-11-11',   // Święto Niepodległości
    year + '-12-25',   // Boże Narodzenie
    year + '-12-26'    // Drugi dzień Bożego Narodzenia
  ];
  return new Set(fixed);
}

function isGPWHolidayOrWeekend(d) {
  const day = d.getDay();
  if (day === 0 || day === 6) return true;
  const h = gpwHolidays(d.getFullYear());
  return h.has(dateKey(d));
}

function prevSessions(dateStr, count) {
  let d = new Date(dateStr + 'T00:00:00Z');
  let remaining = count;
  while (remaining > 0) {
    d = addDays(d, -1);
    if (!isGPWHolidayOrWeekend(d)) remaining--;
  }
  return dateKey(d);
}

function addOneYear(dateStr) {
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return (Number(m[1]) + 1) + '-' + m[2] + '-' + m[3];
}

async function saveToFirebase(events, status) {
  const firebaseData = {};
  events.forEach((ev, idx) => {
    const tickerKey = ev.ticker ? safeFirebaseKey(ev.ticker) : 'noname';
    const dateKey = ev.lastPurchaseDate_parsed || ev.recordDate_parsed || ev.paymentDate_parsed || 'nodate';
    const key = 'ev_' + tickerKey + '_' + dateKey + '_' + idx;
    const record = {
      ticker: ev.ticker,
      name: ev.name,
      market: 'GPW',
      type: ev.type,
      lastPurchaseDate_parsed: ev.type === 'POTWIERDZONE' ? ev.lastPurchaseDate_parsed : null,
      estimatedPurchaseDate: ev.type === 'ORIENTACYJNE' ? ev.estimatedPurchaseDate : null,
      recordDate_parsed: ev.recordDate_parsed || null,
      paymentDate_parsed: ev.paymentDate_parsed || null,
      amount: ev.amount != null ? ev.amount : null,
      currency: ev.currency || 'PLN',
      dividendYield: ev.dividendYield != null ? ev.dividendYield : null,
      source: ev.source || 'Strefa Inwestorów',
      sourceUrl: ev.sourceUrl || 'https://strefainwestorow.pl/dane/dywidendy/',
      retrievedAt: ev.retrievedAt || new Date().toISOString()
    };
    firebaseData[key] = record;
  });
  firebaseData._lastUpdated = new Date().toISOString();
  firebaseData._source = 'Strefa Inwestorów';
  firebaseData._sourceUrl = 'https://strefainwestorow.pl/dane/dywidendy/';
  firebaseData._eventCount = events.length;

  const putRes = await fetch(FIREBASE_DB_URL + FIREBASE_CALENDAR_PATH, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'User-Agent': HEADERS['User-Agent'] },
    body: JSON.stringify(sanitizeForFirebase(firebaseData))
  });
  if (!putRes.ok) {
    const errText = await putRes.text();
    throw new Error('Błąd zapisu Firebase: ' + putRes.status + ' ' + errText);
  }
  console.log('✅ Kalendarz dywidend (Strefa) zapisany w Firebase PATCH (węzeł kalkulator_emerytalny_kalendarz_dywidendowy).');
  console.log('🔢 Liczba wydarzeń: ' + events.length);

  const statusRes = await fetch(FIREBASE_DB_URL + FIREBASE_STATUS_PATH, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sanitizeForFirebase(status))
  });
  if (!statusRes.ok) {
    console.warn('⚠️  Błąd zapisu statusu:', statusRes.status);
  } else {
    console.log('✅ Status źródła zapisany w Firebase.');
  }

  const verifyRes = await fetch(FIREBASE_DB_URL + FIREBASE_CALENDAR_PATH, { headers: { 'Accept': 'application/json' } });
  if (verifyRes.ok) {
    const vd = await verifyRes.json();
    const savedKeys = Object.keys(vd || {}).filter(k => k.startsWith('ev_'));
    console.log('🔍 Weryfikacja OK: ' + savedKeys.length + ' wydarzeń zapisanych w Firebase.');
  }
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');

  const runStartedAt = new Date().toISOString();
  const today = runStartedAt.slice(0, 10);
  const nowDate = new Date(today + 'T00:00:00Z');
  const yearNow = nowDate.getFullYear();
  const yearPrev = yearNow - 1;
  const twelveMonthsAgo = addDays(nowDate, -365);
  const twelveMonthsAgoKey = dateKey(twelveMonthsAgo);

  console.log('🚀 Rozpoczynanie aktualizacji kalendarza dywidend (Strefa Inwestorów) o ' + runStartedAt + '...');
  console.log('📅 Dziś: ' + today + ' | lata: ' + yearPrev + ', ' + yearNow + ' | dry-run: ' + dryRun);

  const status = {
    _lastUpdated: runStartedAt,
    source: 'Strefa Inwestorów',
    sourceUrl: 'https://strefainwestorow.pl/dane/dywidendy/',
    status: 'ROZPOCZETO',
    totalEvents: 0,
    eventsCount: 0,
    confirmedCount: 0,
    indicativeCount: 0,
    sources: {},
    errors: []
  };

  let allEvents = [];

  for (const year of [yearPrev, yearNow]) {
    try {
      const html = await fetchYear(year);
      const tableMatches = html.match(/<table[\s\S]*?<\/table>/gi);
      if (tableMatches) {
        for (const tableHtml of tableMatches) {
          const evs = parseTable(tableHtml);
          if (evs.length > 0) {
            console.log('   📋 Tabela z roku ' + year + ': ' + evs.length + ' wierszy');
            allEvents = allEvents.concat(evs);
          }
        }
      }
    } catch (err) {
      console.warn('⚠️  Błąd pobrania roku ' + year + ' (niefatalny): ' + err.message);
      status.errors.push('Rok ' + year + ': ' + err.message);
    }
  }

  allEvents = deduplicateEvents(allEvents);
  console.log('🔎 Po deduplikacji: ' + allEvents.length + ' unikalnych wpisów');

  const tableA = allEvents.filter(e => e._tableType === 'A');
  const tableB = allEvents.filter(e => e._tableType === 'B');

  const confirmed = [];
  const confirmedTickers = new Set();
  for (const ev of tableA) {
    const lp = ev.lastPurchaseDate_parsed;
    if (!lp || lp < today) continue;
    const record = {
      ticker: ev.ticker,
      name: ev.name,
      market: 'GPW',
      type: 'POTWIERDZONE',
      lastPurchaseDate_parsed: lp,
      estimatedPurchaseDate: null,
      recordDate_parsed: null,
      paymentDate_parsed: ev.paymentDate_parsed || null,
      amount: ev.amount != null ? ev.amount : null,
      currency: ev.currency || 'PLN',
      dividendYield: ev.dividendYield != null ? ev.dividendYield : null,
      source: ev.source,
      sourceUrl: ev.sourceUrl,
      retrievedAt: ev.retrievedAt
    };
    confirmed.push(record);
    confirmedTickers.add((ev.ticker || '').toUpperCase());
  }
  confirmed.sort((a, b) => String(a.lastPurchaseDate_parsed || '').localeCompare(String(b.lastPurchaseDate_parsed || '')));

  const indicative = [];
  for (const ev of tableB) {
    const tickerKey = (ev.ticker || '').toUpperCase();
    if (confirmedTickers.has(tickerKey)) continue;
    const rd = ev.recordDate_parsed;
    if (!rd || rd < twelveMonthsAgoKey) continue;
    const shifted = addOneYear(rd);
    if (!shifted) continue;
    const sessions = (shifted >= '2027-10-11') ? 1 : 2;
    const estimated = prevSessions(shifted, sessions);
    const record = {
      ticker: ev.ticker,
      name: ev.name,
      market: 'GPW',
      type: 'ORIENTACYJNE',
      lastPurchaseDate_parsed: null,
      estimatedPurchaseDate: estimated,
      recordDate_parsed: rd,
      paymentDate_parsed: null,
      estimatedPaymentDate: ev.paymentDate_parsed ? addOneYear(ev.paymentDate_parsed) : null,
      amount: ev.amount != null ? ev.amount : null,
      currency: ev.currency || 'PLN',
      dividendYield: ev.dividendYield != null ? ev.dividendYield : null,
      source: ev.source + ' (historia)',
      sourceUrl: ev.sourceUrl,
      retrievedAt: ev.retrievedAt,
      historicalRecord: true
    };
    indicative.push(record);
  }
  indicative.sort((a, b) => String(a.estimatedPurchaseDate || '').localeCompare(String(b.estimatedPurchaseDate || '')));

  const events = [...confirmed, ...indicative];
  status.confirmedCount = confirmed.length;
  status.indicativeCount = indicative.length;
  status.totalEvents = events.length;
  status.eventsCount = events.length;
  status.sources['Strefa Inwestorów'] = { count: events.length, status: events.length > 0 ? 'OK' : 'BRAK DANYCH', lastRun: runStartedAt, error: null };

  console.log('✅ Potwierdzone: ' + confirmed.length);
  console.log('⚠️  Orientacyjne: ' + indicative.length);
  const examples = events.slice(0, 5);
  examples.forEach(ev => {
    console.log('   • ' + ev.ticker + ' | ' + ev.name + ' | type=' + ev.type +
      ' | zakup=' + (ev.type === 'POTWIERDZONE' ? ev.lastPurchaseDate_parsed : ev.estimatedPurchaseDate) +
      ' | wypłata=' + ev.paymentDate_parsed +
      ' | kwota=' + ev.amount + ' ' + ev.currency +
      ' | stopa=' + ev.dividendYield);
  });

  if (events.length === 0) {
    status.status = 'BRAK_DANYCH';
    console.error('❌ Nie udało się sparsować żadnych wydarzeń. Nie nadpisuję kalendarza.');
    if (!dryRun) {
      try {
        await fetch(FIREBASE_DB_URL + FIREBASE_STATUS_PATH, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(sanitizeForFirebase(status))
        });
      } catch (e) { console.warn('⚠️  Nie można zapisać statusu BRAK_DANYCH:', e.message); }
    }
    process.exit(1);
  }

  status.status = 'OK';

  if (dryRun) {
    console.log('🧪 DRY-RUN: nic nie zapisywane.');
    return;
  }

  await saveToFirebase(events, status);
}

main().then(() => {
  console.log('✅ Skrypt zakończony pomyślnie.');
  process.exit(0);
}).catch(err => {
  console.error('❌ Nieobsłużony błąd:', err);
  process.exit(1);
});
