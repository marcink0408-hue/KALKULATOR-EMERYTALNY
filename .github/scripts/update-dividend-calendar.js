/**
 * Skrypt automatycznej aktualizacji kalendarza dywidend.
 * Źródła: GPWAlert, Strefa Inwestorów, FMP, EODHD, Yahoo Finance.
 * Zapisuje do Firebase w węźle kalkulator_emerytalny_kalendarz_dywidendowy
 * oraz status w węźle kalkulator_emerytalny_kalendarz_dywidendowy_status.
 */
const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL || 'https://monopoly-go-c374f-default-rtdb.europe-west1.firebasedatabase.app';
const FIREBASE_CALENDAR_PATH = '/kalkulator_emerytalny_kalendarz_dywidendowy.json';
const FIREBASE_STATUS_PATH = '/kalkulator_emerytalny_kalendarz_dywidendowy_status.json';
const GPWALERT_URL = 'https://gpwalert.com/dywidendy/2027';
const STREFA_URL = 'https://strefainwestorow.pl/dane/dywidendy/2026';
const FMP_API_KEY = process.env.FMP_API_KEY || '';
const EODHD_API_KEY = process.env.EODHD_API_KEY || '';
const ALPHAVANTAGE_API_KEY = process.env.ALPHAVANTAGE_API_KEY || '';
const FINNHUB_API_KEY = process.env.FINNHUB_API_KEY || '';
const TWELVEDATA_API_KEY = process.env.TWELVEDATA_API_KEY || '';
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

async function fetchStrefa() {
  console.log('🔄 Pobieranie kalendarza ze Strefy Inwestorów: ' + STREFA_URL);
  const res = await fetch(STREFA_URL, { headers: HEADERS });
  if (!res.ok) throw new Error('HTTP ' + res.status + ' przy pobieraniu Strefy Inwestorów');
  return await res.text();
}

function parseStrefaTable(html) {
  const events = [];
  const theadMatch = html.match(/<thead[^>]*>([\s\S]*?)<\/thead>/i);
  if (!theadMatch) return events;
  const thMatches = theadMatch[1].match(/<th[^>]*>([\s\S]*?)<\/th>/gi);
  if (!thMatches) return events;
  const headers = thMatches.map(th => th.replace(/<[^>]+>/g,'').trim().toLowerCase());
  const bodyMatch = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
  if (!bodyMatch) return events;
  const rowMatches = bodyMatch[1].match(/<tr[^>]*>([\s\S]*?)<\/tr>/gi);
  if (!rowMatches) return events;
  for (const row of rowMatches) {
    const cellMatches = row.match(/<td[^>]*>([\s\S]*?)<\/td>/gi);
    if (!cellMatches || cellMatches.length < 3) continue;
    const cells = cellMatches.map(td => td.replace(/<[^>]+>/g,'').trim().replace(/&nbsp;/g,' '));
    const ev = {};
    for (let i=0; i<headers.length && i<cells.length; i++) {
      const h = headers[i]; let v = cells[i];
      if (h.includes('data') || h.includes('dzień') || h.includes('termin')) { ev[h] = v; ev[h+'_parsed'] = parsePLDate(v); }
      else if (h.includes('dywidend') || h.includes('kwota') || h.includes('zł')) { const p = parseDividendAmount(v); ev.amount = p.amount != null ? p.amount : v; ev.currency = p.currency || 'PLN'; }
      else if (h.includes('stopa') || h.includes('%') || h.includes('yield')) { ev.dividendYield = parseYield(v); }
      else if (h.includes('spółka') || h.includes('nazwa') || h.includes('emitent')) { ev.name = v; }
      else if (h.includes('ticker') || h.includes('skrót') || h.includes('symbol')) { ev.ticker = v; }
      else if (h.includes('rynek') || h.includes('gielda')) { ev.market = v; }
      else if (h.includes('status') || h.includes('potwierdzen')) { ev.status = v; }
      else ev[h] = v;
    }
    if (ev.name || ev.ticker) {
      ev.market = ev.market || 'GPW';
      ev.currency = ev.currency || 'PLN';
      ev.source = 'Strefa Inwestorów';
      ev.sourceUrl = STREFA_URL;
      events.push(ev);
    }
  }
  console.log('✅ Zsparsowano ' + events.length + ' wydarzeń ze Strefy Inwestorów');
  return events;
}

async function fetchFmpCalendar() {
  if (!FMP_API_KEY) { console.warn('⚠️ Brak FMP_API_KEY – pomijam FMP Dividends Calendar'); return []; }
  const from = new Date(); from.setDate(from.getDate()-30);
  const to = new Date(); to.setDate(to.getDate()+90);
  const url = `https://financialmodelingprep.com/stable/dividends-calendar?from=${from.toISOString().slice(0,10)}&to=${to.toISOString().slice(0,10)}&apikey=${FMP_API_KEY}`;
  try {
    const res = await fetch(url);
    if (!res.ok) { console.warn('⚠️ FMP calendar HTTP '+res.status); return []; }
    const data = await res.json();
    const events = [];
    for (const d of data || []) {
      events.push({
        ticker: d.symbol || '', name: d.companyName || d.symbol || '', market: 'USA', currency: 'USD',
        dividendAmount: d.dividend || null, dividendYield: null,
        lastPurchaseDate: d.declarationDate || null, recordDate: d.recordDate || null,
        paymentDate: d.paymentDate || null, status: 'NADCHODZĄCE',
        source: 'Financial Modeling Prep', sourceUrl: url, estimated: false
      });
    }
    console.log('✅ FMP Dividends Calendar: ' + events.length + ' wydarzeń');
    return events;
  } catch (e) { console.warn('⚠️ FMP calendar błąd:', e.message); return []; }
}

async function fetchEodhdEvents() {
  if (!EODHD_API_KEY) { console.warn('⚠️ Brak EODHD_API_KEY – pomijam EODHD kalendarze'); return []; }
  const events = [];
  try {
    const url = `https://eodhd.com/api/calendar-upcoming-ipos?api_token=${EODHD_API_KEY}&fmt=json`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      for (const d of data || []) {
        events.push({ ticker: d.symbol||'', name: d.name||d.symbol||'', market: 'USA', currency: 'USD',
          eventType: 'IPO', dividendAmount: null, recordDate: d.expectedDate || null,
          paymentDate: null, status: 'PLANOWANE', source: 'EODHD', sourceUrl: url, estimated: true });
      }
    }
  } catch (e) { console.warn('⚠️ EODHD IPO błąd:', e.message); }
  try {
    const url = `https://eodhd.com/api/calendar-upcoming-splits?api_token=${EODHD_API_KEY}&fmt=json`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      for (const d of data || []) {
        events.push({ ticker: d.symbol||'', name: d.name||d.symbol||'', market: 'USA', currency: 'USD',
          eventType: 'SPLIT', dividendAmount: null, recordDate: d.recordDate || null,
          paymentDate: d.exDate || null, status: 'NADCHODZĄCE', source: 'EODHD', sourceUrl: url, estimated: false });
      }
    }
  } catch (e) { console.warn('⚠️ EODHD splits błąd:', e.message); }
  console.log('✅ EODHD kalendarze: ' + events.length + ' wydarzeń');
  return events;
}

async function fetchYahooDividends(tickers) {
  const events = [];
  for (const t of tickers) {
    try {
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(t.ticker)}?range=1y&events=div`;
      const res = await fetch(url, { headers: { 'User-Agent': HEADERS['User-Agent'] } });
      if (!res.ok) continue;
      const data = await res.json();
      const result = data.chart?.result?.[0];
      if (!result) continue;
      const meta = result.meta || {};
      const divEvents = result.events?.dividends || {};
      for (const [dateKey, ev] of Object.entries(divEvents)) {
        events.push({
          ticker: t.ticker, name: t.name, market: t.market,
          currency: meta.currency || (t.market==='GPW'?'PLN':'USD'),
          dividendAmount: ev.amount != null ? ev.amount : null,
          paymentDate: new Date(Number(ev.date)*1000).toISOString().slice(0,10),
          status: 'WYPŁACONE', source: 'Yahoo Finance',
          sourceUrl: url, estimated: false
        });
      }
      await new Promise(r => setTimeout(r, 200));
    } catch (e) { console.warn('⚠️ Yahoo dividends błąd dla '+t.ticker+':', e.message); }
  }
  console.log('✅ Yahoo Finance dywidendy: ' + events.length + ' wydarzeń');
  return events;
}

async function main() {
  const runStartedAt = new Date().toISOString();
  if (!FIREBASE_DB_URL) {
    throw new Error('Missing FIREBASE_DB_URL — ustaw zmienną środowiskową FIREBASE_DB_URL w workflow (adres Firebase Realtime Database, np. https://monopoly-go-c374f-default-rtdb.europe-west1.firebasedatabase.app).');
  }
  console.log('🔄 Rozpoczynanie aktualizacji kalendarza dywidend o ' + runStartedAt + '...');

  // 1. Wczytaj istniejące dane z Firebase (nie nadpisz przy błędzie)
  let existingData = {};
  let existingStatus = {};
  try {
    const curRes = await fetch(FIREBASE_DB_URL + FIREBASE_CALENDAR_PATH, { headers: { 'Accept': 'application/json' } });
    if (curRes.ok) existingData = await curRes.json() || {};
  } catch (e) { console.warn('⚠️ Nie można wczytać istniejących danych kalendarza:', e.message); }
  try {
    const stRes = await fetch(FIREBASE_DB_URL + FIREBASE_STATUS_PATH, { headers: { 'Accept': 'application/json' } });
    if (stRes.ok) existingStatus = await stRes.json() || {};
  } catch (e) { console.warn('⚠️ Nie można wczytać istniejącego statusu:', e.message); }

  const status = {
    _lastUpdated: runStartedAt,
    sources: {},
    totalEvents: 0,
    errors: [],
    status: 'ROZPOCZĘTO'
  };

  const allEvents = [];
  const seenKeys = new Set();

  const addEvent = (ev, sourceName) => {
    if (!ev || typeof ev !== 'object') return;
    const ticker = ev.ticker || ev.name || 'noname';
    const tickerKey = firebaseKey(ticker);
    const datePart = ev.paymentDate || ev.recordDate || ev.lastPurchaseDate || ev.date || 'nodate';
    const dateKey = firebaseKey(datePart);
    const dedupeKey = tickerKey + '_' + dateKey + '_' + (ev.source || sourceName);
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    const normalized = normalizeObjectKeys(ev);
    normalized.ticker = ticker;
    normalized.name = ev.name || null;
    normalized._id = 'div_' + tickerKey + '_' + dateKey;
    normalized._ingestedAt = runStartedAt;
    normalized._source = sourceName;
    allEvents.push(normalized);
  };

  // 2. GPWAlert (GPW)
  try {
    const html = await fetchGpwAlert();
    const evts = parseDividendTable(html);
    evts.forEach(ev => addEvent(ev, 'GPWAlert'));
    status.sources.gpwalert = { count: evts.length, status: evts.length > 0 ? 'OK' : 'BRAK_DANYCH', lastRun: runStartedAt };
  } catch (e) {
    console.warn('⚠️ GPWAlert błąd:', e.message);
    status.sources.gpwalert = { count: 0, status: 'BŁĄD', error: e.message, lastRun: runStartedAt };
    status.errors.push('GPWAlert: ' + e.message);
  }

  // 3. Strefa Inwestorów (GPW)
  try {
    const html = await fetchStrefa();
    const evts = parseStrefaTable(html);
    evts.forEach(ev => addEvent(ev, 'Strefa Inwestorów'));
    status.sources.strefa = { count: evts.length, status: evts.length > 0 ? 'OK' : 'BRAK_DANYCH', lastRun: runStartedAt };
  } catch (e) {
    console.warn('⚠️ Strefa Inwestorów błąd:', e.message);
    status.sources.strefa = { count: 0, status: 'BŁĄD', error: e.message, lastRun: runStartedAt };
    status.errors.push('Strefa Inwestorów: ' + e.message);
  }

  // 4. FMP Dividends Calendar (USA)
  try {
    const evts = await fetchFmpCalendar();
    evts.forEach(ev => addEvent(ev, 'FMP'));
    status.sources.fmp = { count: evts.length, status: !FMP_API_KEY ? 'BRAK_KLUCZA_API' : (evts.length > 0 ? 'OK' : 'BRAK_DANYCH'), lastRun: runStartedAt };
  } catch (e) {
    console.warn('⚠️ FMP błąd:', e.message);
    status.sources.fmp = { count: 0, status: 'BŁĄD', error: e.message, lastRun: runStartedAt };
    status.errors.push('FMP: ' + e.message);
  }

  // 5. EODHD kalendarze (IPO, splits – USA)
  try {
    const evts = await fetchEodhdEvents();
    evts.forEach(ev => addEvent(ev, 'EODHD'));
    status.sources.eodhd = { count: evts.length, status: !EODHD_API_KEY ? 'BRAK_KLUCZA_API' : (evts.length > 0 ? 'OK' : 'BRAK_DANYCH'), lastRun: runStartedAt };
  } catch (e) {
    console.warn('⚠️ EODHD błąd:', e.message);
    status.sources.eodhd = { count: 0, status: 'BŁĄD', error: e.message, lastRun: runStartedAt };
    status.errors.push('EODHD: ' + e.message);
  }

  // 6. Yahoo Finance dywidendy (dla tickerów z istniejących wydarzeń)
  try {
    const tickers = Array.from(new Set(allEvents.map(e => ({ ticker: e.ticker, name: e.name, market: e.market || 'GPW' }))));
    const yahooEvts = await fetchYahooDividends(tickers.slice(0, 50));
    yahooEvts.forEach(ev => addEvent(ev, 'Yahoo Finance'));
    status.sources.yahoo = { count: yahooEvts.length, status: yahooEvts.length > 0 ? 'OK' : 'BRAK_DANYCH', lastRun: runStartedAt };
  } catch (e) {
    console.warn('⚠️ Yahoo Finance błąd:', e.message);
    status.sources.yahoo = { count: 0, status: 'BŁĄD', error: e.message, lastRun: runStartedAt };
    status.errors.push('Yahoo Finance: ' + e.message);
  }

  // 3. Buduj dane do zapisu (merge z istniejącymi)
  const firebaseData = { ...existingData };
  allEvents.forEach(ev => {
    firebaseData[ev._id] = ev;
  });
  firebaseData._lastUpdated = runStartedAt;
  firebaseData._source = 'multi-source-calendar';
  firebaseData._eventCount = allEvents.length;

  status.totalEvents = allEvents.length;
  status.status = allEvents.length > 0 ? 'OK' : 'BRAK_DANYCH';

  // 4. Zapisz kalendarz (PUT – zastępuje cały węzeł, ale scala z istniejącymi danymi)
  const putUrl = FIREBASE_DB_URL + FIREBASE_CALENDAR_PATH;
  try {
    const putRes = await fetch(putUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'User-Agent': HEADERS['User-Agent'] },
      body: JSON.stringify(firebaseData)
    });
    if (!putRes.ok) {
      const errText = await putRes.text();
      throw new Error('Błąd zapisu Firebase: ' + putRes.status + ' ' + errText);
    }
    console.log('✅ Kalendarz zapisany w Firebase (' + allEvents.length + ' wydarzeń).');
  } catch (e) {
    console.error('❌ Nie zapisano kalendarza:', e.message);
    status.status = 'BŁĄD_ZAPISU';
    status.errors.push('Zapis Firebase: ' + e.message);
  }

  // 5. Zapisz status (nigdy nie kasuj poprzedniego statusu przy błędzie)
  const statusUrl = FIREBASE_DB_URL + FIREBASE_STATUS_PATH;
  try {
    const statusPayload = { ...existingStatus, ...status, _lastUpdated: runStartedAt };
    const stRes = await fetch(statusUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(statusPayload)
    });
    if (!stRes.ok) {
      console.warn('⚠️ Błąd zapisu statusu:', stRes.status);
    } else {
      console.log('✅ Status źródła zapisany w Firebase.');
    }
  } catch (e) {
    console.warn('⚠️ Nie można zapisać statusu:', e.message);
  }

  // 6. Weryfikacja
  try {
    const verifyRes = await fetch(putUrl, { headers: { 'Accept': 'application/json' } });
    if (verifyRes.ok) {
      const vd = await verifyRes.json();
      const savedKeys = Object.keys(vd || {}).filter(k => k.startsWith('div_'));
      console.log('🔍 Weryfikacja OK: ' + savedKeys.length + ' wydarzeń w Firebase.');
    }
  } catch (e) { console.warn('⚠️ Weryfikacja:', e.message); }
}

main().catch(err => {
  console.error('❌ Nieobsłużony błąd:', err);
  process.exit(1);
});

