/**
 * Skrypt aktualizacji katalogu analizy fundamentalnej.
 * Definiuje selektywny zestaw spółek objętych analizą fundamentalną.
 * Nie obejmuje wszystkich spółek z kalendarza dywidendowego.
 *
 * Zapisuje do Firebase w węźle kalkulator_emerytalny_analiza_fundamentalna/_catalog.
 */

const fs = require("node:fs");
const path = require("node:path");

const FIREBASE_DB_URL = process.env.FIREBASE_DB_URL || 'https://monopoly-go-c374f-default-rtdb.europe-west1.firebasedatabase.app';
const FIREBASE_CATALOG_PATH = '/kalkulator_emerytalny_analiza_fundamentalna/_catalog.json';
const FIREBASE_STATUS_PATH = '/kalkulator_emerytalny_analiza_fundamentalna/_catalog_status.json';

const CATALOG_PATH = path.join(__dirname, "..", "..", "dividend-ticker-catalog.json");
const CATALOG = JSON.parse(fs.readFileSync(CATALOG_PATH, "utf8"));

function safeFirebaseKey(ticker) {
  return String(ticker).replace(/[.\/$[\]#]/g, '_');
}

const NAME_MAP_GPW = { 'PKO.WA': 'PKO Bank Polski', 'PEO.WA': 'PEO', 'SPL.WA': 'SPL', 'ING.WA': 'Ing Bank Śląski', 'MBK.WA': 'mBank', 'BHW.WA': 'Budimex', 'ALR.WA': 'Alior Bank', 'PZU.WA': 'PZU', 'GPW.WA': 'Giełda Papierów Wartościowych', 'KRU.WA': 'Kruk', 'XTB.WA': 'XTB', 'PKN.WA': 'PKN Orlen', 'KGH.WA': 'KGHM', 'JSW.WA': 'Jastrzębska Spółka Węglowa', 'PGE.WA': 'PGE', 'TPE.WA': 'Tauron', 'ENA.WA': 'Energa', 'BDX.WA': 'Budimex', 'KTY.WA': 'Grupa Kęty', 'ATG.WA': 'Auto Partner', 'SNT.WA': 'Global Cosmed', 'LWB.WA': 'Lubelski Węgiel', 'APR.WA': 'Apr', 'AMC.WA': 'AMC', 'FOR.WA': 'Forte', 'STX.WA': 'SPL', 'DNP.WA': 'DNP', 'LPP.WA': 'LPP', 'EURO.WA': 'Eurocash', 'ACP.WA': 'Asseco Poland', 'CMR.WA': 'CMR', '11B.WA': '11 Bit Studios', 'PLAYWAY.WA': 'Playway', 'TXT.WA': 'Textil', 'OPL.WA': 'Oponeo', 'CPS.WA': 'CPS', 'WPL.WA': 'WPL', 'NEU.WA': 'Neuca', 'DOM.WA': 'Dom Development', 'ATD.WA': 'Atal', 'DVL.WA': 'Develia', 'ECH.WA': 'ECHO Investment', 'AMB.WA': 'Ambra', 'SNK.WA': 'Sanok', 'WWL.WA': 'WWL', 'MNC.WA': 'mBank', 'PCR.WA': 'Polpharma', 'TOR.WA': 'Torpol', 'RBW.WA': 'Robyg', 'VOT.WA': 'Voteam' };

const SECTOR_MAP_GPW = { 'PKO.WA': 'Bankowość', 'PEO.WA': 'Energia', 'SPL.WA': 'Spółdzielczość', 'ING.WA': 'Bankowość', 'MBK.WA': 'Bankowość', 'BHW.WA': 'Budownictwo', 'ALR.WA': 'Bankowość', 'PZU.WA': 'Ubezpieczenia', 'GPW.WA': 'Finanse / giełda', 'KRU.WA': 'Finanse', 'XTB.WA': 'Finanse', 'PKN.WA': 'Ropa naftowa', 'KGH.WA': 'Górnictwo', 'JSW.WA': 'Węgiel', 'PGE.WA': 'Energetyka', 'TPE.WA': 'Energetyka', 'ENA.WA': 'Energetyka', 'BDX.WA': 'Budownictwo', 'KTY.WA': 'Aluminium / opakowania', 'ATG.WA': 'Handel', 'SNT.WA': 'Farmacja', 'LWB.WA': 'Węgiel', 'APR.WA': 'Handel', 'AMC.WA': 'Rozrywka', 'FOR.WA': 'Meble', 'STX.WA': 'Spółdzielczość', 'DNP.WA': 'Nieruchomości', 'LPP.WA': 'Odzież', 'EURO.WA': 'Handel', 'ACP.WA': 'IT / oprogramowanie', 'CMR.WA': 'Produkcja', '11B.WA': 'Gry wideo', 'PLAYWAY.WA': 'Gry wideo', 'TXT.WA': 'Handel', 'OPL.WA': 'Handel', 'CPS.WA': 'Produkcja', 'WPL.WA': 'Produkcja', 'NEU.WA': 'Farmacja', 'DOM.WA': 'Deweloper', 'ATD.WA': 'Deweloper', 'DVL.WA': 'Deweloper', 'ECH.WA': 'Nieruchomości', 'AMB.WA': 'Nieruchomości', 'SNK.WA': 'Obuwie', 'WWL.WA': 'Produkcja', 'MNC.WA': 'Bankowość', 'PCR.WA': 'Farmacja', 'TOR.WA': 'Budownictwo', 'RBW.WA': 'Nieruchomości', 'VOT.WA': 'Technologia' };

const NAME_MAP_USA = { 'CVX': 'Chevron', 'MDT': 'Medtronic', 'NEE': 'NextEra Energy', 'PG': 'Procter & Gamble', 'MCD': "McDonald's", 'KO': 'Coca-Cola', 'JNJ': 'Johnson & Johnson', 'ABBV': 'AbbVie', 'ABT': 'Abbott Laboratories', 'XOM': 'ExxonMobil', 'AAPL': 'Apple', 'ADM': 'Archer Daniels Midland', 'ADP': 'Automatic Data Processing', 'AFL': 'Aflac', 'AMGN': 'Amgen', 'APD': 'Air Products', 'AVY': 'Avery Dennison', 'BDX': 'Becton Dickinson', 'BEN': 'Franklin Resources', 'BF-B': 'Brown-Forman', 'CAH': 'Cardinal Health', 'CAT': 'Caterpillar', 'CB': 'Chubb', 'CHD': 'Church & Dwight', 'CHRW': 'C.H. Robinson', 'CINF': 'Cincinnati Financial', 'CL': 'Colgate-Palmolive', 'CLX': 'Clorox', 'CSCO': 'Cisco', 'CTAS': 'Cintas', 'DOV': 'Dover', 'ECL': 'Ecolab', 'ED': 'Consolidated Edison', 'EMR': 'Emerson Electric', 'ESS': 'Essex Property Trust', 'EXPD': 'Expeditors International', 'FAST': 'Fastenal', 'FRT': 'Federal Realty', 'GD': 'General Dynamics', 'GPC': 'Genuine Parts', 'GWW': 'W.W. Grainger', 'HRL': 'Hormel Foods', 'IBM': 'IBM', 'ITW': 'Illinois Tool Works', 'KMB': 'Kimberly-Clark', 'LEG': 'Leggett & Platt', 'LIN': 'Linde', 'LOW': "Lowe's", 'MKC': 'McCormick', 'MMM': '3M', 'MO': 'Altria', 'NUE': 'Nucor', 'O': 'Realty Income', 'PEP': 'PepsiCo', 'PNR': 'Pentair', 'PPG': 'PPG Industries', 'ROP': 'Roper Technologies', 'SHW': 'Sherwin-Williams', 'SJM': 'J.M. Smucker', 'SO': 'Southern Company', 'SPGI': 'S&P Global', 'SWK': 'Stanley Black & Decker', 'SYY': 'Sysco', 'TGT': 'Target', 'TROW': 'T. Rowe Price', 'WMT': 'Walmart' };

const SECTOR_MAP_USA = { 'CVX': 'Energia', 'MDT': 'Opieka zdrowotna', 'NEE': 'Energia odnawiana / utilities', 'PG': 'Produkty konsumpcyjne', 'MCD': 'Gastronomia / detal', 'KO': 'Napoje', 'JNJ': 'Opieka zdrowotna', 'ABBV': 'Farmacja', 'ABT': 'Opieka zdrowotna', 'XOM': 'Energia', 'AAPL': 'Technologia', 'ADM': 'Rolnictwo', 'ADP': 'Kadry i płace', 'AFL': 'Ubezpieczenia', 'AMGN': 'Biotech', 'APD': 'Chemia', 'AVY': 'Opakowania', 'BDX': 'Medycyna', 'BEN': 'Finanse', 'BF-B': 'Napoje', 'CAH': 'Farmacja', 'CAT': 'Maszyny', 'CB': 'Ubezpieczenia', 'CHD': 'Produkty konsumpcyjne', 'CHRW': 'Logistyka', 'CINF': 'Ubezpieczenia', 'CL': 'Produkty konsumpcyjne', 'CLX': 'Produkty gospodarcze', 'CSCO': 'Technologia', 'CTAS': 'Usługi biznesowe', 'DOV': 'Przemysł', 'ECL': 'Chemia', 'ED': 'Utilities', 'EMR': 'Automatyzacja', 'ESS': 'Nieruchomości', 'EXPD': 'Logistyka', 'FAST': 'Handel', 'FRT': 'Nieruchomości', 'GD': 'Obronność', 'GPC': 'Handel', 'GWW': 'Handel przemysłowy', 'HRL': 'Żywność', 'IBM': 'Technologia', 'ITW': 'Przemysł', 'KMB': 'Produkty higieniczne', 'LEG': 'Nieruchomości', 'LIN': 'Chemia', 'LOW': 'Handel detaliczny', 'MKC': 'Przyprawy', 'MMM': 'Przemysł', 'MO': 'Tytoń', 'NUE': 'Stal', 'O': 'Nieruchomości', 'PEP': 'Napoje / żywność', 'PNR': 'Inżynieria', 'PPG': 'Farby', 'ROP': 'Technologia', 'SHW': 'Farby', 'SJM': 'Żywność', 'SO': 'Utilities', 'SPGI': 'Finanse', 'SWK': 'Narzędzia', 'SYY': 'Żywność', 'TGT': 'Handel detaliczny', 'TROW': 'Finanse', 'WMT': 'Handel detaliczny' };

const ANALYSIS_CATALOG = [
  // GPW - spółki z dividend-ticker-catalog.json
  ...CATALOG.gpw_proposed.map(t => ({ ticker: t, name: NAME_MAP_GPW[t] || t, market: 'GPW', currency: 'PLN', sector: SECTOR_MAP_GPW[t] || 'Inne', priority: 'wysoki' })),
  // USA - spółki z dividend-ticker-catalog.json
  ...CATALOG.usa_fmp_proposed.map(t => ({ ticker: t, name: NAME_MAP_USA[t] || t, market: 'USA', currency: 'USD', sector: SECTOR_MAP_USA[t] || 'Inne', priority: 'wysoki' })),
  ...CATALOG.usa_other_aristocrats_proposed.map(t => ({ ticker: t, name: NAME_MAP_USA[t] || t, market: 'USA', currency: 'USD', sector: SECTOR_MAP_USA[t] || 'Inne', priority: 'wysoki' })),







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