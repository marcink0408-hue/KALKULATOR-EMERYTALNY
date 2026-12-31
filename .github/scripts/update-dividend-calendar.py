#!/usr/bin/env python3
"""
update-dividend-calendar.py — buduje jednotne zrodlo spolek i odswieza data/dividends.json.

Dziala bez kluczy API (tylko Yahoo Finance / yfinance). Dla KAZDEJ spolek z
zjednoczonego katalogu (bieżący katalog z index.html + wszystkie spółki z
pliku danych kalendarza, scalone po tickrze, GPW z sufiksem .WA) zapisuje:
cena, waluta, sektor, stopa dywidendy (suma dywidend z ostatnich 12 miesięcy /
aktualna cena), liczba kolejnych lat wypłat, historia dywidend, wzrost dywidendy.
Pobiera też kursy USDPLN i EURPLN. Blad jednej spółki nie przerywa całości.
Brak wartosci zapisuje jako null, niczego nie zmyśla.
"""

import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import yfinance as yf
import pandas_market_calendars as mcal

BASE_DIR = Path(__file__).resolve().parents[2]
DATA_DIR = BASE_DIR / "data"
DATA_FILE = DATA_DIR / "dividends.json"
INDEX_HTML = BASE_DIR / "index.html"

TODAY = date.today().isoformat()
UTC_NOW = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

_GPW_CAL = mcal.get_calendar("XWAR")
_US_CAL = None


def get_us_calendar():
    global _US_CAL
    if _US_CAL is None:
        _US_CAL = mcal.get_calendar("NYSE")
    return _US_CAL


def prev_trading_session(cal_name, date_str, steps=1):
    d = datetime.strptime(date_str, "%Y-%m-%d").date()
    cal = _GPW_CAL if cal_name == "WSE" else get_us_calendar()
    schedule = cal.schedule(start_date=d - timedelta(days=steps * 3 + 10), end_date=d)
    sessions = list(schedule.index)
    target = None
    for i, ts in enumerate(sessions):
        if ts.date() == d:
            target = i
            break
    if target is None:
        for i, ts in enumerate(sessions):
            if ts.date() < d:
                target = i
                break
        if target is None:
            return None
        idx = target - steps
    else:
        idx = target - steps
    if idx < 0:
        return None
# ---------------------------------------------------------------------------
# 1. Jednolity katalog spolek: bieżący katalog (index.html) + kalendarz (dividends.json)
# ---------------------------------------------------------------------------

CATALOG_TICKERS_FROM_INDEX = [
    # window.dividendCatalog z index.html (bieżący katalog aplikacji)
    ("NEU.WA", "Neuca", "GPW", "Farmacja", "PLN"),
    ("ACP.WA", "Asseco Poland", "GPW", "IT / oprogramowanie", "PLN"),
    ("ABS.WA", "Asseco Business Solutions", "GPW", "IT / oprogramowanie", "PLN"),
    ("BDX.WA", "Budimex", "GPW", "Budownictwo", "PLN"),
    ("KTY.WA", "Grupa Kęty", "GPW", "Aluminium / opakowania", "PLN"),
    ("DOM.WA", "Dom Development", "GPW", "Deweloper", "PLN"),
    ("GPW.WA", "Giełda Papierów Wartościowych", "GPW", "Finanse / giełda", "PLN"),
    ("CVX", "Chevron", "USA", "Energia", "USD"),
    ("MDT", "Medtronic", "USA", "Opieka zdrowotna", "USD"),
    ("NEE", "NextEra Energy", "USA", "Energia odnawialna / utilities", "USD"),
    ("PG", "Procter & Gamble", "USA", "Produkty konsumpcyjne", "USD"),
    ("MCD", "McDonald's", "USA", "Gastronomia / detal", "USD"),
    ("KO", "Coca-Cola", "USA", "Napoje", "USD"),
    ("JNJ", "Johnson & Johnson", "USA", "Opieka zdrowotna", "USD"),
    ("ABBV", "AbbVie", "USA", "Farmacja", "USD"),
    ("ABT", "Abbott Laboratories", "USA", "Opieka zdrowotna", "USD"),
    ("XOM", "ExxonMobil", "USA", "Energia", "USD"),
]


def normalize_ticker(ticker, market):
    """GPW z sufiksem .WA, USA bez zmian. Duplikaty eliminowane po tickrze."""
    t = str(ticker or "").strip().upper()
    if not t:
        return None
    if market == "GPW" and not t.endswith(".WA"):
        t = t + ".WA"
    return t


def load_calendar_tickers(path):
    """Unikalne spółki z pliku danych kalendarza (ticker, nazwa, rynek, waluta)."""
    if not path.exists():
        return {}
    try:
        data = json.load(open(path, "r", encoding="utf-8"))
    except Exception:
        return {}
    out = {}
    for it in data.get("items", []) or []:
        t = normalize_ticker(it.get("ticker"), it.get("market", "GPW"))
        if not t:
            continue
        if t not in out:
            out[t] = {
                "ticker": t,
                "name": it.get("name") or t,
                "market": it.get("market", "GPW"),
                "currency": it.get("currency", "PLN"),
                "sector": "",
                "source": "kalendarz",
            }
    return out


def load_index_catalog(path):
    """Bieżący katalog z index.html (wycinek window.dividendCatalog)."""
    out = {}
    for ticker, name, market, sector, currency in CATALOG_TICKERS_FROM_INDEX:
        out[ticker] = {
            "ticker": ticker,
            "name": name,
            "market": market,
            "currency": currency,
            "sector": sector,
            "source": "katalog",
        }
    return out


def build_universe():
    calendar = load_calendar_tickers(DATA_FILE)
    catalog = load_index_catalog(INDEX_HTML)
    universe = {}
    for t, info in calendar.items():
        universe[t] = dict(info)
    for t, info in catalog.items():
        if t in universe:
            u = universe[t]
            for k in ("name", "sector", "currency", "market"):
                if not u.get(k) and info.get(k):
                    u[k] = info[k]
            u["source"] = "katalog + kalendarz"
        else:
            universe[t] = dict(info)
    return universe

# ---------------------------------------------------------------------------
# 2. yfinance: dane rynkowe i dywidendowe dla kazdej spółki
# ---------------------------------------------------------------------------

def safe_float(v):
    try:
        if v is None:
            return None
        f = float(v)
        if f != f:
            return None
        return f
    except (TypeError, ValueError):
        return None


def consecutive_years(dividends):
    """Liczba kolejnych lat (od najnowszego wstecz) z conajmniej jedna dywidenda."""
    if not dividends:
        return 0
    years = sorted({d["date"][:4] for d in dividends}, reverse=True)
    if not years:
        return 0
    count = 0
    expected = int(years[0])
    for y in years:
        if int(y) == expected:
            count += 1
            expected -= 1
        else:
            break
    return count


def annual_totals(dividends):
    totals = {}
    for d in dividends:
        y = d["date"][:4]
        totals[y] = totals.get(y, 0) + d["amount"]
    return totals


def dividend_growth(totals):
    """Wzrost dywidendy: (ostatni rok / poprzedni rok - 1), ułamek, null gdy brak danych."""
    if len(totals) < 2:
        return None
    sorted_years = sorted(totals.keys())
    prev = totals[sorted_years[-2]]
    last = totals[sorted_years[-1]]
    if not prev or prev <= 0:
        return None
    return (last - prev) / prev


def fetch_company(ticker, market, currency):
    """Pobiera dane dla jednej spółki. Blad zwraca slownik z nullami (nie przerywa całości)."""
    empty = {
        "ticker": ticker,
        "market": market,
        "currency": currency,
        "price": None,
        "sector": None,
        "dividendYield": None,
        "consecutiveYears": 0,
        "dividendHistory": [],
        "dividendGrowth": None,
        "lastDividend": None,
        "error": None,
    }
    try:
        tk = yf.Ticker(ticker)
        info = {}
        try:
            info = tk.info or {}
        except Exception:
            info = {}

        name = info.get("shortName") or info.get("longName") or ticker
        sector = info.get("sector") or None
        cur = info.get("currency") or currency
        price = safe_float(info.get("regularMarketPrice") or info.get("previousClose"))

        divs = []
        try:
            div_series = tk.dividends
            if div_series is not None and not div_series.empty:
                div_series = div_series.sort_index()
                for ts, amt in div_series.items():
                    try:
                        d = ts.date().isoformat() if hasattr(ts, "date") else str(ts)[:10]
                        a = safe_float(amt)
                        if a is not None and a > 0:
                            divs.append({"date": d, "amount": round(a, 6)})
                    except Exception:
                        continue
        except Exception:
            divs = []

        totals = annual_totals(divs)
        last_div = divs[-1]["amount"] if divs else None

        sum12m = None
        if divs and price and price > 0:
            last_date = datetime.strptime(divs[-1]["date"], "%Y-%m-%d").date()
            start = last_date - timedelta(days=365)
            sum12m = sum(d["amount"] for d in divs if datetime.strptime(d["date"], "%Y-%m-%d").date() >= start)
            if not sum12m and totals:
                sum12m = totals[sorted(totals.keys())[-1]]

        yield_pct = None
        if sum12m is not None and price and price > 0:
            yield_pct = round((sum12m / price) * 100, 4)

        growth = dividend_growth(totals)
        cy = consecutive_years(divs)

        return {
            "ticker": ticker,
            "name": name,
            "market": market,
            "currency": cur,
            "sector": sector,
            "price": round(price, 4) if price is not None else None,
            "dividendYield": yield_pct,
            "consecutiveYears": cy,
            "dividendHistory": divs,
            "dividendGrowth": round(growth, 4) if growth is not None else None,
            "lastDividend": last_div,
            "error": None,
        }
    except Exception as e:
        empty["error"] = str(e)
        return empty


def fetch_fx():
    """Kursy USDPLN i EURPLN. Blad einzelnen kursu nie przerywa całości."""
    out = {"USDPLN": None, "EURPLN": None, "updatedAt": UTC_NOW}
    for pair in ("USDPLN=X", "EURPLN=X"):
        try:
            tk = yf.Ticker(pair)
            info = tk.info or {}
            price = safe_float(info.get("regularMarketPrice") or info.get("previousClose"))
            key = pair.replace("=X", "")
            out[key] = round(price, 4) if price is not None else None
        except Exception as e:
            key = pair.replace("=X", "")
            out[key] = None
            out[key + "_error"] = str(e)
    return out

# ---------------------------------------------------------------------------
# Główny workflow
# ---------------------------------------------------------------------------

def load_previous():
    if DATA_FILE.exists():
        try:
            return json.load(open(DATA_FILE, "r", encoding="utf-8"))
        except Exception:
            pass
    return None


def main():
    print("🚀 update-dividend-calendar — rozpoczęcie")
    print(f"   📅 Dziś: {TODAY}")
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    previous = load_previous()
    old_items = (previous or {}).get("items", []) or []

    universe = build_universe()
    tickers = sorted(universe.keys())
    print(f"   📋 Spolek w zjednoczonym katalogu: {len(tickers)}")

    companies = []
    errors = 0
    for i, ticker in enumerate(tickers, 1):
        info = universe[ticker]
        market = info.get("market", "GPW")
        currency = info.get("currency", "PLN")
        res = fetch_company(ticker, market, currency)
        if not res.get("name"):
            res["name"] = info.get("name") or ticker
        if not res.get("sector"):
            res["sector"] = info.get("sector") or None
        res["source"] = info.get("source", "yfinance")
        companies.append(res)
        if res.get("error"):
            errors += 1
            print(f"   ⚠️  {ticker}: {res['error']}")
        if i % 25 == 0:
            print(f"   …przetworzono {i}/{len(tickers)}")

    fx = fetch_fx()
    print(f"   💱 FX: USDPLN={fx['USDPLN']} EURPLN={fx['EURPLN']}")

    calendar_items = []
    for it in old_items:
        t = normalize_ticker(it.get("ticker"), it.get("market", "GPW"))
        if not t:
            continue
        item = dict(it)
        item["ticker"] = t
        if item.get("market") == "GPW":
            item["market"] = "GPW"
        calendar_items.append(item)

    gpw_count = sum(1 for c in companies if c["market"] == "GPW")
    usa_count = sum(1 for c in companies if c["market"] == "USA")

    output = {
        "updatedAt": UTC_NOW,
        "counts": {
            "companies": len(companies),
            "gpw": gpw_count,
            "usa": usa_count,
            "calendarEvents": len(calendar_items),
        },
        "fx": fx,
        "sources": [
            {
                "name": "Yahoo Finance (spółki)",
                "market": "GPW+USA",
                "status": "OK" if errors < len(companies) else "BŁĄD",
                "fetchedAt": UTC_NOW,
                "count": len(companies),
                "errors": errors,
                "error": None if errors == 0 else f"{errors} spółek z błędem",
            },
            {
                "name": "Yahoo Finance (kursy)",
                "market": "FX",
                "status": "OK",
                "fetchedAt": UTC_NOW,
                "count": 2,
                "error": None,
            },
        ],
        "companies": companies,
        "items": calendar_items,
    }

    with open(DATA_FILE, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)

    print(f"🏁 Zapisano {DATA_FILE}")
    print(f"   📊 Spółki: {len(companies)} (GPW {gpw_count} | USA {usa_count}) | błędy: {errors}")
    print(f"   📅 Wydarzenia kalendarza: {len(calendar_items)}")


if __name__ == "__main__":
    main()
