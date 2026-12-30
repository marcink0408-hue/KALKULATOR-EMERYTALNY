// ============================================================
// Kalendarz dywidendowy — źródło: Yahoo Finance (USA)
// Pobiera historyczne dywidendy dla spółek USA z katalogu,
// wylicza orientacyjne terminy kolejnych wypłat,
// zapisuje do: /kalkulator_emerytalny_kalendarz_dywidendowy
// ============================================================

const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL || 'https://monopoly-go-c374f-default-rtdb.europe-west1.firebasedatabase.app';
const FIREBASE_CALENDAR_PATH = '/kalkulator_emerytalny_kalendarz_dywidendowy.json';
const FIREBASE_STATUS_PATH = '/kalkulator_emerytalny_kalendarz_dywidendowy_status_usa.json';

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
  'Accept': 'text/csv,*/*',
  'Accept-Language': 'en-US,en;q=0.9',
  'Cache-Control': 'no-cache'
};

const USA_TICKERS = [
  'ABBV','ABT','CVX','KO','XOM','JNJ','MCD','MDT','NEE','PG'
];

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

function dateToUnix(dateStr) {
  const d = new Date(dateStr + 'T00:00:00Z');
  return Math.floor(d.getTime() / 1000);
}

function unixToDate(unix) {
  const d = new Date(unix * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
}

function safeFirebaseKey(ticker) {
  return String(ticker).replace(/[.$#\[\]\/]/g, '_');
}

async function fetchYahooDividends(ticker) {
  const end = Math.floor(Date.now() / 1000);
  const start = end - 2 * 365 * 24 * 60 * 60;
  const url = 'https://query1.finance.yahoo.com/v7/finance/download/' + ticker +
    '?period1=' + start + '&period2=' + end + '&interval=1d&events=div&includeAdjustedClose=true';
  console.log('🌐 Pobieranie dywidend Yahoo: ' + ticker);
  const res = await fetch(url, { headers: HEADERS });
  if (!res.ok) {
    throw new Error('HTTP ' + res.status + ' przy pobieraniu dywidend dla ' + ticker);
  }
  const csv = await res.text();
  return parseDividendCsv(csv, ticker);
}

function parseDividendCsv(csv, ticker) {
  const lines = csv.trim().split(/\\r?\\n/);
  if (lines.length < 2) return [];
  const dividends = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(',');
    if (parts.length < 2) continue;
    const date = parts[0].trim();
    const amount = parseFloat(parts[1].trim());
    if (!date || isNaN(amount)) continue;
    dividends.push({ ticker: ticker, date: date, amount: amount, currency: 'USD', market: 'USA' });
  }
  return dividends;
}

async function saveToFirebase(records, status) {
  const patchData = {};
  records.forEach(rec => {
    const tickerKey = safeFirebaseKey(rec.ticker);
    const dateKey = rec.lastPurchaseDate_parsed || rec.estimatedPurchaseDate || rec.recordDate_parsed || 'nodate';
    const key = 'ev_usa_' + tickerKey + '_' + dateKey + '_' + (rec._idx || 0);
    patchData[key] = {
      ticker: rec.ticker,
      name: rec.name,
      market: 'USA',
      type: rec.type,
      lastPurchaseDate_parsed: rec.type === 'POTWIERDZONE' ? rec.lastPurchaseDate_parsed : null,
      estimatedPurchaseDate: rec.type === 'ORIENTACYJNE' ? rec.estimatedPurchaseDate : null,
      recordDate_parsed: rec.recordDate_parsed || null,
      paymentDate_parsed: rec.paymentDate_parsed || null,
      estimatedPaymentDate: rec.estimatedPaymentDate || null,
      amount: rec.amount != null ? rec.amount : null,
      currency: rec.currency || 'USD',
      dividendYield: rec.dividendYield != null ? rec.dividendYield : null,
      source: rec.source || 'Yahoo Finance',
      sourceUrl: rec.sourceUrl || 'https://finance.yahoo.com',
      retrievedAt: rec.retrievedAt || new Date().toISOString(),
      historicalRecord: rec.historicalRecord || false
    };
  });
  patchData._lastUpdated = new Date().toISOString();
  patchData._source = 'Yahoo Finance (USA)';
  patchData._sourceUrl = 'https://finance.yahoo.com';

  const putRes = await fetch(FIREBASE_DB_URL + FIREBASE_CALENDAR_PATH, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'User-Agent': HEADERS['User-Agent'] },
    body: JSON.stringify(patchData)
  });
  if (!putRes.ok) {
    const errText = await putRes.text();
    throw new Error('Błąd zapisu Firebase: ' + putRes.status + ' ' + errText);
  }
  console.log('✅ Kalendarz USA zapisany w Firebase (PATCH). Liczba rekordów: ' + records.length);

  const statusRes = await fetch(FIREBASE_DB_URL + FIREBASE_STATUS_PATH, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(status)
  });
  if (!statusRes.ok) {
    console.warn('⚠️  Błąd zapisu statusu USA:', statusRes.status);
  } else {
    console.log('✅ Status źródła USA zapisany w Firebase.');
  }
}

function addBusinessDays(dateStr, days) {
  let d = new Date(dateStr + 'T00:00:00Z');
  let added = 0;
  while (added < days) {
    d = new Date(d.getTime() + 24 * 60 * 60 * 1000);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) added++;
  }
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');

  const runStartedAt = new Date().toISOString();
  const today = runStartedAt.slice(0, 10);

  console.log('🚀 Rozpoczynanie aktualizacji kalendarza dywidend USA (Yahoo Finance) o ' + runStartedAt + '...');
  console.log('📅 Dziś: ' + today + ' | dry-run: ' + dryRun);

  const status = {
    _lastUpdated: runStartedAt,
    source: 'Yahoo Finance (USA)',
    sourceUrl: 'https://finance.yahoo.com',
    status: 'ROZPOCZETO',
    totalEvents: 0,
    eventsCount: 0,
    sources: {},
    errors: []
  };

  const records = [];
  const usaSource = { count: 0, status: 'BRAK DANYCH', lastRun: runStartedAt, error: null };

  for (const ticker of USA_TICKERS) {
    try {
      const divs = await fetchYahooDividends(ticker);
      if (divs.length === 0) {
        usaSource.error = (usaSource.error ? usaSource.error + '; ' : '') + ticker + ': brak dywidend';
        continue;
      }
      divs.sort((a, b) => a.date.localeCompare(b.date));
      const recent = divs.slice(-4);
      recent.forEach((d, i) => {
        records.push({
          ticker: d.ticker,
          name: d.ticker,
          market: 'USA',
          type: 'HISTORYCZNA',
          lastPurchaseDate_parsed: null,
          estimatedPurchaseDate: null,
          recordDate_parsed: d.date,
          paymentDate_parsed: d.date,
          amount: d.amount,
          currency: 'USD',
          dividendYield: null,
          source: 'Yahoo Finance (historia)',
          sourceUrl: 'https://finance.yahoo.com',
          retrievedAt: new Date().toISOString(),
          historicalRecord: true,
          _idx: i
        });
      });
      if (divs.length >= 2) {
        const last = divs[divs.length - 1];
        const prev = divs[divs.length - 2];
        const d1 = new Date(last.date + 'T00:00:00Z');
        const d2 = new Date(prev.date + 'T00:00:00Z');
        const gapDays = Math.round((d1 - d2) / (1000 * 60 * 60 * 24));
        if (gapDays > 0 && gapDays < 400) {
          const estDate = addBusinessDays(last.date, Math.round(gapDays * 0.9));
          if (estDate >= today) {
            records.push({
              ticker: last.ticker,
              name: last.ticker,
              market: 'USA',
              type: 'ORIENTACYJNE',
              lastPurchaseDate_parsed: null,
              estimatedPurchaseDate: estDate,
              recordDate_parsed: null,
              paymentDate_parsed: null,
              estimatedPaymentDate: null,
              amount: last.amount,
              currency: 'USD',
              dividendYield: null,
              source: 'Yahoo Finance (szacunek)',
              sourceUrl: 'https://finance.yahoo.com',
              retrievedAt: new Date().toISOString(),
              historicalRecord: false,
              _idx: 99
            });
          }
        }
      }
      await delay(500);
    } catch (err) {
      console.warn('⚠️  Błąd dla ' + ticker + ': ' + err.message);
      usaSource.error = (usaSource.error ? usaSource.error + '; ' : '') + ticker + ': ' + err.message;
      status.errors.push(ticker + ': ' + err.message);
    }
  }

  usaSource.count = records.length;
  usaSource.status = records.length > 0 ? 'OK' : 'BRAK DANYCH';
  status.totalEvents = records.length;
  status.eventsCount = records.length;
  status.sources['Yahoo Finance (USA)'] = usaSource;

  const confirmed = records.filter(r => r.type === 'POTWIERDZONE').length;
  const indicative = records.filter(r => r.type === 'ORIENTACYJNE').length;
  const historical = records.filter(r => r.type === 'HISTORYCZNA').length;
  console.log('✅ Potwierdzone: ' + confirmed);
  console.log('⚠️  Orientacyjne: ' + indicative);
  console.log('📜 Historyczne: ' + historical);

  const examples = records.slice(0, 5);
  examples.forEach(ev => {
    console.log('   • ' + ev.ticker + ' | type=' + ev.type +
      ' | zakup=' + (ev.lastPurchaseDate_parsed || ev.estimatedPurchaseDate || '—') +
      ' | wypłata=' + ev.paymentDate_parsed +
      ' | kwota=' + ev.amount + ' ' + ev.currency);
  });

  if (records.length === 0) {
    status.status = 'BRAK_DANYCH';
    console.error('❌ Nie udało się pobrać żadnych dywidend USA.');
    if (!dryRun) {
      try {
        await fetch(FIREBASE_DB_URL + FIREBASE_STATUS_PATH, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(status)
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

  await saveToFirebase(records, status);
}

main().then(() => {
  console.log('✅ Skrypt USA zakończony pomyślnie.');
  process.exit(0);
}).catch(err => {
  console.error('❌ Nieobsłużony błąd:', err);
  process.exit(1);
});
