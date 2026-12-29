// ============================================================================
// instruments.js — Wspólna lista 18 instrumentów wykorzystywanych przez
// kalkulator emerytalny (Portfel Dywidendowy): 8 spółek GPW + 10 spółek USA.
//
// To ŹRÓDŁO PRAWDY dla:
//   - silnika analizy fundamentalnej (18 analiz),
//   - synchronizacji danych rynkowych (18 instrumentów),
//   - kalendarza dywidendowego (USA).
//
// Symbole giełdowe są oryginalne (np. NEU.WA) i nie ulegają zmianie przy
// prezentacji użytkownikowi. Do Firebase zapisywane są bezpieczne klucze
// (patrz firebase-key.js), a oryginalny ticker trafia do pola rekordu `ticker`.
// ============================================================================

const ACTIVE_INSTRUMENTS = [
  { ticker: 'NEU.WA', market: 'GPW', currency: 'PLN', name: 'Neuca' },
  { ticker: 'ACP.WA', market: 'GPW', currency: 'PLN', name: 'Asseco Poland' },
  { ticker: 'ABS.WA', market: 'GPW', currency: 'PLN', name: 'Asseco Business Solutions' },
  { ticker: 'BDX.WA', market: 'GPW', currency: 'PLN', name: 'Budimex' },
  { ticker: 'ASE.WA', market: 'GPW', currency: 'PLN', name: 'Asseco SEE' },
  { ticker: 'KTY.WA', market: 'GPW', currency: 'PLN', name: 'Grupa Kęty' },
  { ticker: 'DOM.WA', market: 'GPW', currency: 'PLN', name: 'Dom Development' },
  { ticker: 'GPW.WA', market: 'GPW', currency: 'PLN', name: 'Giełda Papierów Wartościowych' },
  { ticker: 'CVX', market: 'USA', currency: 'USD', name: 'Chevron' },
  { ticker: 'MDT', market: 'USA', currency: 'USD', name: 'Medtronic' },
  { ticker: 'NEE', market: 'USA', currency: 'USD', name: 'NextEra Energy' },
  { ticker: 'PG', market: 'USA', currency: 'USD', name: 'Procter & Gamble' },
  { ticker: 'MCD', market: 'USA', currency: 'USD', name: "McDonald's" },
  { ticker: 'KO', market: 'USA', currency: 'USD', name: 'Coca-Cola' },
  { ticker: 'JNJ', market: 'USA', currency: 'USD', name: 'Johnson & Johnson' },
  { ticker: 'ABBV', market: 'USA', currency: 'USD', name: 'AbbVie' },
  { ticker: 'ABT', market: 'USA', currency: 'USD', name: 'Abbott Laboratories' },
  { ticker: 'XOM', market: 'USA', currency: 'USD', name: 'ExxonMobil' }
];

function instrumentByTicker(ticker) {
  return ACTIVE_INSTRUMENTS.find(i => i.ticker === ticker) || null;
}

function tickersByMarket(market) {
  return ACTIVE_INSTRUMENTS.filter(i => i.market === market).map(i => i.ticker);
}

module.exports = {
  ACTIVE_INSTRUMENTS,
  instrumentByTicker,
  tickersByMarket,
  ACTIVE_GPW: tickersByMarket('GPW'),
  ACTIVE_USA: tickersByMarket('USA'),
  ACTIVE_ALL: ACTIVE_INSTRUMENTS.map(i => i.ticker)
};
