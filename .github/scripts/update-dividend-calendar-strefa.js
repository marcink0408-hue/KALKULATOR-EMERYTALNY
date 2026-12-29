/**
 * Skrypt aktualizacji kalendarza dywidend GPW ze Strefy InwestorĂłw.
 * Pobiera dane z https://strefainwestorow.pl/dane/dywidendy/2026
 * i zapisuje je do Firebase Realtime Database w wÄ™Ĺşle
 * kalkulator_emerytalny_kalendarz_dywidendowy.
 */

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

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

function cleanText(str) {
  if (!str) return '';
  return String(str).replace(/&nbsp;/g,' ').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
}

function parsePLDate(dateStr) {
  if (!dateStr) return null;
  const s = String(dateStr).trim();
  const m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (m) { const d = new Date(Number(m[3]), Number(m[2])-1, Number(m[1])); if(!isNaN(d.getTime())) return d.toISOString().slice(0,10); }
  const m2 = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m2) { const d = new Date(Number(m2[1]), Number(m2[2])-1, Number(m2[3])); if(!isNaN(d.getTime())) return d.toISOString().slice(0,10); }
  return null;
}

function parseAmount(str) {
  if (!str) return { amount: null, currency: null };
  const s = String(str).trim();
  const m = s.match(/^([\d\s.,]+)\s*(PLN|USD|EUR|GBP|CHF)?/i);
  if (m) {
    let amountStr = m[1].replace(/\s/g,'').replace(',','.');
    const amount = parseFloat(amountStr);
    const currency = (m[2]||'PLN').toUpperCase();
    return { amount: isNaN(amount)?null:amount, currency };
  }
  return { amount: null, currency: null };
}

function parseYield(str) {
  if (!str) return null;
  const s = String(str).trim().replace('%','').replace(',','.');
  const val = parseFloat(s);
  return isNaN(val)?null:val;
}

function safeFirebaseKey(ticker) {
  return String(ticker).replace(/[.\/$[\]#]/g,'_');
}

async function fetchStrefa() {
  console.log('đź”„ Pobieranie kalendarza dywidend ze Strefy InwestorĂłw: ' + STREFA_URL);
  const res = await fetch(STREFA_URL, { headers: HEADERS });
  if (!res.ok) {
    throw new Error('HTTP ' + res.status + ' (' + res.statusText + ') przy pobieraniu Strefy InwestorĂłw');
  }
  const html = await res.text();
  console.log('âś… Pobrano HTML Strefy InwestorĂłw, dĹ‚ugoĹ›Ä‡: ' + html.length + ' znakĂłw');
  return html;
}

function parseStrefaTable(html) {
  const events = [];
  const theadMatch = html.match(/<thead[^>]*>([\s\S]*?)<\/thead>/i);
  let tableFound = false;

  if (theadMatch) {
    const theadHtml = theadMatch[1];
    const thMatches = theadHtml.match(/<th[^>]*>([\s\S]*?)<\/th>/gi);
    if (thMatches && thMatches.length >= 4) {
      const headers = thMatches.map(th => cleanText(th).toLowerCase());
      console.log('đź“‹ NagĹ‚Ăłwki kolumn (thead):', headers);

      const isDividendTable = headers.some(h =>
        h.includes('dystrybuc') || h.includes('dywidend') || h.includes('zakup') ||
        h.includes('prawa') || h.includes('wypĹ‚at') || h.includes('spĂłĹ‚ka')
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
              for (let i = 0; i < headers.length && i < cells.length; i++) {
                const key = headers[i];
                let val = cells[i];
                if (key.includes('data') || key.includes('dzieĹ„') || key.includes('termin')) {
                  event[key] = val;
                  event[key + '_parsed'] = parsePLDate(val);
                } else if (key.includes('dywidend') || key.includes('kwota') || key.includes('zĹ‚')) {
                  const parsed = parseAmount(val);
                  event.amount = parsed.amount != null ? parsed.amount : val;
                  event.currency = parsed.currency || 'PLN';
                } else if (key.includes('stopa') || key.includes('%') || key.includes('yield')) {
                  event.dividendYield = parseYield(val);
                } else if (key.includes('spĂłĹ‚ka') || key.includes('nazwa') || key.includes('emitent')) {
                  event.name = val;
                } else if (key.includes('ticker') || key.includes('skrĂłt') || key.includes('symbol')) {
                  event.ticker = val;
                } else if (key.includes('rynek') || key.includes('gielda')) {
                  event.market = val;
                } else if (key.includes('status') || key.includes('potwierdzen')) {
                  event.status = val;
                } else {
                  event[key] = val;
                }
              }
              if (event.name || event.ticker) {
                event.market = event.market || 'GPW';
                event.currency = event.currency || 'PLN';
                event.source = 'Strefa InwestorĂłw';
                event.sourceUrl = STREFA_URL;
                events.push(event);
              }
            }
          }
        }
      }
    }
  }

  if (!tableFound) {
    console.warn('âš ď¸Ź Nie znaleziono czytelnej tabeli dywidend w HTML Strefy InwestorĂłw');
    const allTableMatches = html.match(/<table[^>]*>([\s\S]*?)<\/table>/gi);
    console.log('đź“Š Znaleziono tabel w HTML:', allTableMatches ? allTableMatches.length : 0);
  }

  console.log('âś… Zsparsowano ' + events.length + ' wydarzeĹ„ dywidendowych ze Strefy InwestorĂłw');
  return events;
}

async function main() {
  const runStartedAt = new Date().toISOString();
  console.log('đź”„ Rozpoczynanie aktualizacji kalendarza dywidend (Strefa InwestorĂłw) o ' + runStartedAt + '...');

  const status = {
    _lastUpdated: runStartedAt,
    source: 'Strefa InwestorĂłw',
    sourceUrl: STREFA_URL,
    status: 'ROZPOCZETO',
    totalEvents: 0,
    sources: {
      'Strefa InwestorĂłw': {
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
    const events = parseStrefaTable(html);

    if (events.length === 0) {
      status.status = 'BRAK_DANYCH';
      status.errors.push('Nie udaĹ‚o siÄ™ sparsowaÄ‡ ĹĽadnych wydarzeĹ„ z Strefy InwestorĂłw');
      console.error('âťŚ ' + status.errors[0]);
    } else {
      status.status = 'OK';
      status.totalEvents = events.length;
    status.sources["Strefa InwestorĂłw"].count = events.length;
    status.sources["Strefa InwestorĂłw"].status = events.length > 0 ? "OK" : "BRAK DANYCH";
    }

    const firebaseData = {};
    events.forEach((ev, idx) => {
      const tickerKey = ev.ticker ? safeFirebaseKey(ev.ticker) : 'noname_' + idx;
      const dateKey = ev.lastPurchaseDate_parsed || ev.recordDate_parsed || ev.paymentDate_parsed || 'nodate';
      const key = 'ev_' + tickerKey + '_' + dateKey + '_' + idx;
      firebaseData[key] = { ...ev, _id: key, _ingestedAt: runStartedAt };
    });
    firebaseData._lastUpdated = runStartedAt;
    firebaseData._source = 'Strefa InwestorĂłw';
    firebaseData._sourceUrl = STREFA_URL;
    firebaseData._eventCount = events.length;

    const putRes = await fetch(FIREBASE_DB_URL + FIREBASE_CALENDAR_PATH, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'User-Agent': HEADERS['User-Agent'] },
      body: JSON.stringify(firebaseData)
    });

    if (!putRes.ok) {
      const errText = await putRes.text();
      throw new Error('BĹ‚Ä…d zapisu Firebase: ' + putRes.status + ' ' + errText);
    }

    console.log('âś… Kalendarz dywidend zapisany w Firebase (wÄ™zeĹ‚ kalkulator_emerytalny_kalendarz_dywidendowy).');
    console.log('đź“Š Liczba wydarzeĹ„: ' + events.length);

    status.errors = status.errors.filter(e => !e.includes('Nie udaĹ‚o siÄ™ sparsowaÄ‡'));
    const statusRes = await fetch(FIREBASE_DB_URL + FIREBASE_STATUS_PATH, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(status)
    });
    if (!statusRes.ok) {
      console.warn('âš ď¸Ź BĹ‚Ä…d zapisu statusu:', statusRes.status);
    } else {
      console.log('âś… Status ĹşrĂłdĹ‚a zapisany w Firebase.');
    }

    const verifyRes = await fetch(FIREBASE_DB_URL + FIREBASE_CALENDAR_PATH, { headers: { 'Accept': 'application/json' } });
    if (verifyRes.ok) {
      const vd = await verifyRes.json();
      const savedKeys = Object.keys(vd || {}).filter(k => k.startsWith('ev_'));
      console.log('đź”Ť Weryfikacja OK: ' + savedKeys.length + ' wydarzeĹ„ zapisanych w Firebase.');
    }

    events.forEach(ev => {
      console.log('   â€˘ ' + (ev.ticker || '?') + ' | ' + (ev.name || '?') +
        ' | ostatni zakup: ' + (ev.lastPurchaseDate_parsed || ev.lastPurchaseDate || 'brak') +
        ' | cena: ' + (ev.amount != null ? ev.amount + ' ' + (ev.currency || 'PLN') : 'N/D'));
    });

  } catch (err) {
    status.status = 'BLAD';
    status.errors.push(err.message);
    console.error('âťŚ Krytyczny bĹ‚Ä…d skryptu:', err.message);

    try {
      await fetch(FIREBASE_DB_URL + FIREBASE_STATUS_PATH, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(status)
      });
    } catch (e) { console.warn('âš ď¸Ź Nie moĹĽna zapisaÄ‡ statusu bĹ‚Ä™du:', e.message); }

    process.exit(1);
  }
}

main().catch(err => {
  console.error('âťŚ NieobsĹ‚uĹĽony bĹ‚Ä…d:', err);
  process.exit(1);
});





