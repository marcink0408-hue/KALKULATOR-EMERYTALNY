// ============================================================================
// firebase-key.js — WSPÓLNY mechanizm bezpiecznych kluczy Firebase
// Używany przez wszystkie skrypty zapisujące/odczytujące dane do Firebase.
//
// Firebase Realtime Database NIE dozwala w kluczach:
//   . (kropka)  $ (dolar)  # (hash)  [ ] (nawiasy kwadratowe)  / (ukośnik)
// oraz pustych kluczy. Symbole giełdowe GPW zawierają kropkę (np. NEU.WA).
//
// Zasady:
//   1. Niedozwolone znaki są zamieniane na podkreślnik.
//   2. Oryginalny ticker zachowuje się jako osobne pole rekordu.
//   3. buildKeyMap() wykrywa kolizje i rozróżnia je sufiksem ~N.
//   4. Symbole prezentowane użytkownikowi nie ulegają zmianie.
// ============================================================================

const FORBIDDEN = /[.$#\[\]\/]/g;
const CONTROL_CHARS = /[\x00-\x1f\x7f]/g;

function encodeSegment(value) {
  if (value === null || value === undefined) return '__empty__';
  const s = String(value).trim();
  if (s.length === 0) return '__empty__';
  let key = s.replace(FORBIDDEN, '_');
  key = key.replace(/_+/g, '_').replace(/^_+|_+$/g, '');
  if (key.length === 0) key = '__empty__';
  return key;
}

// Rekurencyjna sanitacja obiektu/tablicy przed zapisem do Firebase.
// - Każdy klucz obiektu przepuszczany przez encodeSegment (zabronione: . $ # [ ] / oraz puste).
// - Znaki sterujące ASCII usuwane z kluczy.
// - Kolizje kluczy po zamianie rozróżniane sufiksem ~1, ~2 ...
// - Wartości undefined pomijane; NaN i Infinity zamieniane na null; tekst bez zmian.
function sanitizeForFirebase(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.map(sanitizeForFirebase).filter(v => v !== undefined);
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [rawKey, val] of Object.entries(value)) {
      if (val === undefined) continue;
      let key = String(rawKey).replace(CONTROL_CHARS, '');
      key = encodeSegment(key);
      let finalKey = key;
      let n = 1;
      while (Object.prototype.hasOwnProperty.call(out, finalKey)) {
        finalKey = key + '~' + n;
        n += 1;
      }
      const sanitized = sanitizeForFirebase(val);
      if (sanitized !== undefined) {
        out[finalKey] = sanitized;
      }
    }
    return out;
  }
  return value;
}

function firebaseKey(ticker) {
  return encodeSegment(ticker);
}

function buildKeyMap(tickers) {
  const byTicker = {};
  const byKey = {};
  const list = Array.isArray(tickers) ? tickers : [];
  for (const t of list) {
    const base = encodeSegment(t);
    let key = base;
    if (Object.prototype.hasOwnProperty.call(byKey, key) && byKey[key] !== t) {
      let n = 1;
      while (Object.prototype.hasOwnProperty.call(byKey, base + '~' + n)) n += 1;
      key = base + '~' + n;
    }
    byTicker[t] = key;
    byKey[key] = t;
  }
  return {
    byTicker,
    byKey,
    firebaseKey: function (ticker) {
      return Object.prototype.hasOwnProperty.call(this.byTicker, ticker)
        ? this.byTicker[ticker]
        : encodeSegment(ticker);
    },
    tickerFor: function (key) {
      return Object.prototype.hasOwnProperty.call(this.byKey, key)
        ? this.byKey[key]
        : key;
    }
  };
}

module.exports = {
  firebaseKey,
  encodeSegment,
  buildKeyMap,
  sanitizeForFirebase
};
