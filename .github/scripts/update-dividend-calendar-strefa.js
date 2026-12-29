// ============================================================
// Kalendarz dywidendowy — źródło: Strefa Inwestorów (GPW)
// Pobiera https://strefainwestorow.pl/dane/dywidendy/2026
// Zapisuje do: /kalkulator_emerytalny_kalendarz_dywidendowy
// oraz statusu do: /kalkulator_emerytalny_kalendarz_dywidendowy_status
// ============================================================

const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL || 'https://monopoly-go-c374f-default-rtdb.europe-west1.firebasedatabase.app';
const FIREBASE_CALENDAR_PATH = '/kalkulator_emerytalny_kalendarz_dywidendowy.json';
const FIREBASE_STATUS_PATH = '/kalkulator_emerytalny_kalendarz_dywidendowy_status.json';

const STREFA_URL = 'https://strefainwestorow.pl/dane/dywidendy/2026';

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

function parsePLDate(dateStr) {
  if (!dateStr) return null;
  const s = String(dateStr).trim();
  const m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (m) {
    const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  const m2 = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m2) {
    const d = new Date(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3]));
    if (!isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  }
  return null;
}

function parseAmount(str) {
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

function safeFirebaseKey(ticker) {
  return String(ticker).replace(/[.\/$[\]#]/g, '_');
}
async function fetchStrefa() {
  console.log('🌐 Pobieranie kalendarza dywidend ze Strefy Inwestorów: ' + STREFA_URL);
  const res = await fetch(STREFA_URL, { headers: HEADERS });
  if (!res.ok) {
    throw new Error('HTTP ' + res.status + ' (' + res.statusText + ') przy pobieraniu Strefy Inwestorów');
  }
  const html = await res.text();
  console.log('📄 Pobrano HTML Strefy Inwestorów, długość: ' + html.length + ' znaków');
  return html;
}

function mapHeaderToField(header) {
  const h = cleanText(header).toLowerCase();
  if (h.includes('spółka') || h.includes('nazwa') || h.includes('emitent')) return 'name';
  if (h.includes('ticker') || h.includes('skrót') || h.includes('symbol')) return 'ticker';
  if (h.includes('rynek') || h.includes('gielda')) return 'market';
  if (h.includes('dywidend') || h.includes('kwota') || h.includes('zł')) return 'dividendAmount';
  if (h.includes('stopa') || h.includes('%') || h.includes('yield')) return 'dividendYield';
  if (h.includes('data') || h.includes('dzień') || h.includes('termin')) return 'date';
  if (h.includes('status') || h.includes('potwierdzen')) return 'status';
  return null;
}

function parseStrefaTable(html) {
  const events = [];
  const theadMatch = html.match(/<thead[^>]*>([\s\S]*?)<\/thead>/i);
  let tableFound = false;

  if (theadMatch) {
    const theadHtml = theadMatch[1];
    const thMatches = theadHtml.match(/<th[^>]*>([\s\S]*?)<\/th>/gi);
    if (thMatches && thMatches.length >= 3) {
      const headers = thMatches.map(th => cleanText(th).toLowerCase());
      console.log('📋 Nagłówki kolumn (thead):', headers);

      const isDividendTable = headers.some(h =>
        h.includes('dystrybuc') || h.includes('dywidend') || h.includes('zakup') ||
        h.includes('prawa') || h.includes('wypłat') || h.includes('spółka')
      );

      if (isDividendTable) {
        tableFound = true;
        const bodyMatch = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
        if (bodyMatch) {
          const bodyHtml = bodyMatch[1];
          const rowMatches = bodyHtml.match(/<tr[^>]*>([\s\S]*?)<\/tr>/gi);
          if (rowMatches) {
            for (const row of rowMatches) {
              const cellMatches = row.match(/<td[^>]*>([\s\S]*?)<\/td>/gi);
              if (!cellMatches || cellMatches.length < 3) continue;
              const cells = cellMatches.map(td => cleanText(td));
              const event = {};
              let hasIdentity = false;
              for (let i = 0; i < headers.length && i < cells.length; i++) {
                const field = mapHeaderToField(headers[i]);
                let val = cells[i];
                if (!field) continue;
                if (field === 'date') {
                  const parsed = parsePLDate(val);
                  // kanoniczne pola daty wg zawartości nagłówka (tylko stałe pola, nie surowe nagłówki)
                  const hl = headers[i];
                  if (hl.includes('zakup')) { event.lastPurchaseDate = val; event.lastPurchaseDate_parsed = parsed; hasIdentity = true; }
                  else if (hl.includes('prawa') || hl.includes('dywidend') && hl.includes('dzień')) { event.recordDate = val; event.recordDate_parsed = parsed; }
                  else if (hl.includes('wypłat')) { event.paymentDate = val; event.paymentDate_parsed = parsed; }
                } else if (field === 'dividendAmount') {
                  const parsed = parseAmount(val);
                  event.amount = parsed.amount != null ? parsed.amount : val;
                  event.currency = parsed.currency || 'PLN';
                  hasIdentity = true;
                } else if (field === 'dividendYield') {
                  event.dividendYield = parseYield(val);
                } else if (field === 'name') { event.name = val; hasIdentity = true; }
                else if (field === 'ticker') { event.ticker = val; hasIdentity = true; }
                else if (field === 'market') { event.market = val; }
                else if (field === 'status') { event.status = val; }
                else { event[field] = val; }
              }
              if (event.name || event.ticker) {
                event.market = event.market || 'GPW';
                event.currency = event.currency || 'PLN';
                event.source = 'Strefa Inwestorów';
                event.sourceUrl = STREFA_URL;
                event.retrievedAt = new Date().toISOString();
                // status: jeśli nieznany, oznacz jako planowane
                if (!event.status) event.status = 'Planowane';
                events.push(event);
              }
            }
          }
        }
      }
    }
  }

  if (!tableFound) {
    console.warn('⚠️  Nie znaleziono czytelnej tabeli dywidend w HTML Strefy Inwestorów');
    const allTableMatches = html.match(/<table[^>]*>([\s\S]*?)<\/table>/gi);
    console.log('🔎 Znaleziono tabel w HTML:', allTableMatches ? allTableMatches.length : 0);
  }

  console.log('✅ Zsparsowano ' + events.length + ' wydarzeń dywidendowych ze Strefy Inwestorów');
  return events;
}
function deduplicateEvents(events) {
  const seen = new Set();
  const unique = [];
  for (const ev of events) {
    const ticker = (ev.ticker || '').toUpperCase();
    const date = ev.lastPurchaseDate_parsed || ev.recordDate_parsed || ev.paymentDate_parsed || 'nodate';
    const amount = ev.amount != null ? String(ev.amount) : 'none';
    const id = ticker + '|' + date + '|' + amount + '|' + (ev.paymentDate_parsed || '');
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push(ev);
  }
  return unique;
}

async function main() {
  const runStartedAt = new Date().toISOString();
  console.log('🚀 Rozpoczynanie aktualizacji kalendarza dywidend (Strefa Inwestorów) o ' + runStartedAt + '...');

  const status = {
    _lastUpdated: runStartedAt,
    source: 'Strefa Inwestorów',
    sourceUrl: STREFA_URL,
    status: 'ROZPOCZETO',
    totalEvents: 0,
    eventsCount: 0,
    sources: {
      'Strefa Inwestorów': {
        count: 0,
        status: 'BRAK DANYCH',
        lastRun: runStartedAt,
        error: null
      }
    },
    errors: []
  };

  try {
    const html = await fetchStrefa();
    let events = parseStrefaTable(html);
    events = deduplicateEvents(events);

    if (events.length === 0) {
      status.status = 'BRAK_DANYCH';
      status.eventsCount = 0;
      status.errors.push('Nie udało się sparsować żadnych wydarzeń ze Strefy Inwestorów');
      console.error('❌ ' + status.errors[0]);
      // Nie nadpisuj istniejącego kalendarza w Firebase — zapisz tylko status BRAK_DANYCH.
      try {
        const statusRes = await fetch(FIREBASE_DB_URL + FIREBASE_STATUS_PATH, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(sanitizeForFirebase(status))
        });
        if (!statusRes.ok) {
          console.warn('⚠️  Błąd zapisu statusu BRAK_DANYCH:', statusRes.status);
        } else {
          console.log('✅ Status BRAK_DANYCH zapisany w Firebase (eventsCount: 0).');
        }
      } catch (e) {
        console.warn('⚠️  Nie można zapisać statusu BRAK_DANYCH:', e.message);
      }
      process.exit(1);
    }

    status.status = 'OK';
    status.totalEvents = events.length;
    status.eventsCount = events.length;
    status.sources['Strefa Inwestorów'].count = events.length;
    status.sources['Strefa Inwestorów'].status = 'OK';

    const firebaseData = {};
    events.forEach((ev, idx) => {
      const tickerKey = ev.ticker ? safeFirebaseKey(ev.ticker) : 'noname';
      const dateKey = ev.lastPurchaseDate_parsed || ev.recordDate_parsed || ev.paymentDate_parsed || 'nodate';
      const key = 'ev_' + tickerKey + '_' + dateKey + '_' + idx;
      firebaseData[key] = { ...ev, _id: key, _ingestedAt: runStartedAt };
    });
    firebaseData._lastUpdated = runStartedAt;
    firebaseData._source = 'Strefa Inwestorów';
    firebaseData._sourceUrl = STREFA_URL;
    firebaseData._eventCount = events.length;

    const putRes = await fetch(FIREBASE_DB_URL + FIREBASE_CALENDAR_PATH, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'User-Agent': HEADERS['User-Agent'] },
      body: JSON.stringify(sanitizeForFirebase(firebaseData))
    });
    if (!putRes.ok) {
      const errText = await putRes.text();
      throw new Error('Błąd zapisu Firebase: ' + putRes.status + ' ' + errText);
    }

    console.log('✅ Kalendarz dywidend zapisany w Firebase (węzeł kalkulator_emerytalny_kalendarz_dywidendowy).');
    console.log('🔢 Liczba wydarzeń: ' + events.length);

    status.errors = status.errors.filter(e => !e.includes('Nie udało się sparsować'));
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

    events.forEach(ev => {
      console.log('   • ' + (ev.ticker || '?') + ' | ' + (ev.name || '?') +
        ' | ostatni zakup: ' + (ev.lastPurchaseDate_parsed || ev.lastPurchaseDate || 'brak') +
        ' | dywidenda: ' + (ev.amount != null ? ev.amount + ' ' + (ev.currency || 'PLN') : 'N/D'));
    });

  } catch (err) {
    status.status = 'BŁĄD';
    status.errors.push(err.message);
    console.error('❌ Krytyczny błąd skryptu:', err.message);
    try {
      await fetch(FIREBASE_DB_URL + FIREBASE_STATUS_PATH, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(status)
      });
    } catch (e) { console.warn('⚠️  Nie można zapisać statusu błędu:', e.message); }
    process.exit(1);
  }
}

main().catch(err => {
  console.error('❌ Nieobsłużony błąd:', err);
  process.exit(1);
});
