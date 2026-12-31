#!/usr/bin/env python3
"""update-dividend-calendar.py — generuje data/dividends.json (GPW + USA, bez Firebase)."""

import json, re, sys, urllib.request, ssl, time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pandas_market_calendars as mcal
import yfinance as yf

BASE_DIR = Path(__file__).resolve().parents[2]
CONFIG_DIR = BASE_DIR / "config"
DATA_DIR = BASE_DIR / "data"
DATA_FILE = DATA_DIR / "dividends.json"
US_TICKERS_FILE = CONFIG_DIR / "us_tickers.json"

TODAY = date.today().isoformat()
TODAY_OBJ = date.today()
UTC_NOW = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

_GPW_CAL = mcal.get_calendar("XWAR")
_US_CAL = None

def get_gpw_calendar():
    return _GPW_CAL

def get_us_calendar():
    global _US_CAL
    if _US_CAL is None:
        _US_CAL = mcal.get_calendar("NYSE")
    return _US_CAL

def prev_trading_session(cal_name, date_str, steps=1):
    d = datetime.strptime(date_str, "%Y-%m-%d").date()
    cal = get_gpw_calendar() if cal_name == "WSE" else get_us_calendar()
    schedule = cal.schedule(start_date=d - timedelta(days=steps * 3 + 10), end_date=d)
    sessions = list(schedule.index)
    target = None
    for i, ts in enumerate(sessions):
        if ts.date() == d:
            target = i; break
    if target is None:
        for i, ts in enumerate(sessions):
            if ts.date() < d:
                target = i; break
        if target is None:
            return None
        idx = target - steps
    else:
        idx = target - steps
    if idx < 0:
        return None
    return sessions[idx].date().isoformat()


# ---------------------------------------------------------------------------
# GPW – Strefa Inwestorów
# ---------------------------------------------------------------------------
def clean_text(s):
    if not s:
        return ""
    s = re.sub(r"&nbsp;", " ", s)
    s = re.sub(r"<[^>]+>", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s

def parse_pl_date(date_str):
    if not date_str:
        return None
    s = str(date_str).strip()
    m = re.match(r"^(\d{1,2})\.(\d{1,2})\.(\d{4})$", s)
    if not m:
        return None
    try:
        d = date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
    except ValueError:
        return None
    return d.isoformat()

def parse_amount(s):
    if not s:
        return None, "PLN"
    s = str(s).strip()
    m = re.match(r"^([\d\s.,]+)\s*(PLN|USD|EUR|GBP|CHF)?", s, re.IGNORECASE)
    if m:
        amount_str = m.group(1).replace(" ", "").replace(",", ".")
        currency = (m.group(2) or "PLN").upper()
        try:
            return float(amount_str), currency
        except ValueError:
            return None, currency
    return None, "PLN"

def parse_yield(s):
    if not s:
        return None
    s = str(s).strip().replace("%", "").replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return None

def fetch_html(url, headers=None):
    req = urllib.request.Request(url, headers=headers or {})
    ctx = ssl._create_unverified_context()
    with urllib.request.urlopen(req, timeout=30, context=ctx) as resp:
        return resp.read().decode("utf-8", errors="replace")

def map_header_to_field(header):
    h = clean_text(header).lower()
    if "ostatni dzień" in h: return "lastPurchaseDate"
    if "dzień wypłaty" in h: return "paymentDate"
    if "dzień dywidendy" in h: return "recordDate"
    if "stopa" in h: return "dividendYield"
    if "na akcję" in h: return "amount"
    if "ticker" in h: return "ticker"
    if "nazwa" in h: return "name"
    if "spółka" in h: return "shortName"
    return None

def next_trading_session(cal_name, date_str):
    d = datetime.strptime(date_str, "%Y-%m-%d").date()
    cal = get_gpw_calendar() if cal_name == "WSE" else get_us_calendar()
    schedule = cal.schedule(start_date=d, end_date=d + timedelta(days=15))
    sessions = list(schedule.index)
    for ts in sessions:
        if ts.date() > d:
            return ts.date().isoformat()
    return None
def parse_table(table_html):
    events = []
    thead_match = re.search(r"<thead[^>]*>([\s\S]*?)</thead>", table_html, re.IGNORECASE)
    if not thead_match:
        return events
    thead_html = thead_match.group(1)
    th_matches = re.findall(r"<th[^>]*>([\s\S]*?)</th>", thead_html, re.IGNORECASE)
    if not th_matches or len(th_matches) < 3:
        return events
    headers = [clean_text(h) for h in th_matches]
    headers_lower = [h.lower() for h in headers]
    if not any("ticker" in h for h in headers_lower):
        return events
    table_type = "A" if any("ostatni dzień" in h for h in headers_lower) else "B"
    body_match = re.search(r"<tbody[^>]*>([\s\S]*?)</tbody>", table_html, re.IGNORECASE)
    if not body_match:
        return events
    row_matches = re.findall(r"<tr[^>]*>([\s\S]*?)</tr>", body_match.group(1), re.IGNORECASE)
    for row in row_matches:
        cell_matches = re.findall(r"<td[^>]*>([\s\S]*?)</td>", row, re.IGNORECASE)
        if not cell_matches or len(cell_matches) < 3:
            continue
        cells = [clean_text(c) for c in cell_matches]
        event = {}
        has_identity = False
        for i in range(min(len(headers), len(cells))):
            field = map_header_to_field(headers[i])
            if not field:
                continue
            val = cells[i]
            if field in ("lastPurchaseDate", "paymentDate", "recordDate"):
                parsed = parse_pl_date(val)
                event[field] = val
                event[field + "_parsed"] = parsed
            elif field == "amount":
                amt, cur = parse_amount(val)
                event["amount"] = amt
                event["currency"] = cur
            elif field == "dividendYield":
                event["dividendYield"] = parse_yield(val)
            elif field == "ticker":
                event["ticker"] = val
                has_identity = True
            elif field == "name":
                event["name"] = val
                has_identity = True
            elif field == "shortName":
                event["shortName"] = val
                if not event.get("name"):
                    event["name"] = val
                    has_identity = True
        if has_identity:
            event["market"] = "GPW"
            event["source"] = "Strefa Inwestorów"
            event["sourceUrl"] = "https://strefainwestorow.pl/dane/dywidendy/"
            event["retrievedAt"] = UTC_NOW
            event["_tableType"] = table_type
            events.append(event)
    return events

def fetch_strefa_events():
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
        "Accept-Language": "pl-PL,pl;q=0.9,en-US;q=0.8,en;q=0.7",
        "Referer": "https://strefainwestorow.pl/",
    }
    today_obj = date.today()
    year_now = today_obj.year
    year_prev = year_now - 1
    all_events = []
    errors = []
    for year in (year_prev, year_now):
        url = f"https://strefainwestorow.pl/dane/dywidendy/{year}"
        try:
            html = fetch_html(url, headers=headers)
            tables = re.findall(r"<table[\s\S]*?</table>", html, re.IGNORECASE)
            for table_html in tables:
                evs = parse_table(table_html)
                if evs:
                    print(f"   📋 Strefa {year}: {len(evs)} wierszy")
                    all_events.extend(evs)
        except Exception as e:
            print(f"   ⚠️  Błąd pobrania {year}: {e}")
            errors.append(f"Rok {year}: {e}")
    seen = set()
    unique = []
    for ev in all_events:
        ticker = (ev.get("ticker") or "").upper()
        date_key = ev.get("lastPurchaseDate_parsed") or ev.get("recordDate_parsed") or ev.get("paymentDate_parsed") or "nodate"
        amount = str(ev.get("amount") or "none")
        ident = f"{ticker}|{date_key}|{amount}"
        if ident in seen:
            continue
        seen.add(ident)
        unique.append(ev)
    print(f"   🔎 Strefa po deduplikacji: {len(unique)} unikalnych wpisów")
    return unique, errors
def build_gpw_items(events):
    items = []
    today = TODAY
    table_a = [e for e in events if e.get("_tableType") == "A"]
    table_b = [e for e in events if e.get("_tableType") == "B"]
    confirmed_tickers = set()
    for ev in table_a:
        lp = ev.get("lastPurchaseDate_parsed")
        if not lp or lp < today:
            continue
        ticker = ev.get("ticker", "")
        name = ev.get("name") or ticker
        confirmed_tickers.add(ticker.upper())
        items.append({
            "ticker": ticker, "name": name, "market": "GPW",
            "exDate": None, "recordDate": ev.get("recordDate_parsed"),
            "lastBuyDate": lp, "payDate": ev.get("paymentDate_parsed"),
            "amount": ev.get("amount"), "currency": ev.get("currency", "PLN"),
            "yield": ev.get("dividendYield"), "status": "potwierdzone",
            "source": "Strefa Inwestorów",
        })
    for ev in table_b:
        ticker = ev.get("ticker", "")
        if ticker.upper() in confirmed_tickers:
            continue
        rd = ev.get("recordDate_parsed")
        if not rd:
            continue
        twelve_months_ago = (date.today() - timedelta(days=365)).isoformat()
        if rd < twelve_months_ago:
            continue
        shifted = add_one_year(rd)
        if not shifted:
            continue
        last_buy = prev_trading_session("WSE", shifted, steps=2)
        if not last_buy:
            continue
        ex_date = next_trading_session("WSE", last_buy)
        pay_date = ev.get("paymentDate_parsed")
        if pay_date:
            pay_date = add_one_year(pay_date)
        items.append({
            "ticker": ticker, "name": ev.get("name") or ticker, "market": "GPW",
            "exDate": ex_date, "recordDate": shifted, "lastBuyDate": last_buy,
            "payDate": pay_date, "amount": ev.get("amount"),
            "currency": ev.get("currency", "PLN"), "yield": ev.get("dividendYield"),
            "status": "orientacyjne", "source": "Strefa Inwestorów (historia)",
        })
    return items

def add_one_year(date_str):
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})$", date_str)
    if not m:
        return None
    return f"{int(m.group(1)) + 1}-{m.group(2)}-{m.group(3)}"


# ---------------------------------------------------------------------------
# USA – Yahoo Finance (yfinance)
# ---------------------------------------------------------------------------
def fetch_usa_events(tickers):
    items = []
    errors = []
    for ticker in tickers:
        try:
            tk = yf.Ticker(ticker)
            dividends = tk.dividends
            if dividends is None or dividends.empty:
                print(f"   ⚠️  Yahoo {ticker}: brak danych dywidendowych")
                errors.append(f"{ticker}: brak danych dywidendowych")
                continue

            divs = dividends.sort_index()
            last_ex_date = divs.index[-1].date().isoformat()
            last_amount = float(divs.iloc[-1])

            if len(divs) >= 2:
                prev_ex_date = divs.index[-2].date().isoformat()
                d1 = datetime.strptime(last_ex_date, "%Y-%m-%d")
                d2 = datetime.strptime(prev_ex_date, "%Y-%m-%d")
                gap_days = (d1 - d2).days

                if 0 < gap_days < 400:
                    est_ex = (d1 + timedelta(days=gap_days)).date().isoformat()

                    if est_ex >= TODAY:
                        last_buy = prev_trading_session("NYSE", est_ex, steps=1)
                        if last_buy:
                            try:
                                info = tk.info
                                name = info.get("shortName") or info.get("longName") or ticker
                            except Exception:
                                name = ticker

                            try:
                                curr_price = info.get("regularMarketPrice") or info.get("previousClose")
                                if curr_price and last_amount > 0:
                                    est_annual = last_amount * 4
                                    yield_val = round((est_annual / curr_price) * 100, 2)
                                else:
                                    yield_val = None
                            except Exception:
                                yield_val = None

                            items.append({
                                "ticker": ticker, "name": name, "market": "USA",
                                "exDate": est_ex, "recordDate": None,
                                "lastBuyDate": last_buy, "payDate": None,
                                "amount": round(last_amount, 4), "currency": "USD",
                                "yield": yield_val, "status": "orientacyjne",
                                "source": "Yahoo Finance (szacunek)",
                            })

            if last_ex_date >= TODAY:
                last_buy = prev_trading_session("NYSE", last_ex_date, steps=1)
                try:
                    info = tk.info
                    name = info.get("shortName") or info.get("longName") or ticker
                except Exception:
                    name = ticker
                items.append({
                    "ticker": ticker, "name": name, "market": "USA",
                    "exDate": last_ex_date, "recordDate": None,
                    "lastBuyDate": last_buy, "payDate": None,
                    "amount": round(last_amount, 4), "currency": "USD",
                    "yield": None, "status": "potwierdzone",
                    "source": "Yahoo Finance",
                })

        except Exception as e:
            print(f"   ⚠️  Błąd Yahoo {ticker}: {e}")
            errors.append(f"{ticker}: {e}")
            continue
        time.sleep(0.5)

    return items, errors


# ---------------------------------------------------------------------------
# Główny workflow
# ---------------------------------------------------------------------------
def load_previous_data():
    if DATA_FILE.exists():
        try:
            with open(DATA_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    return None

def main():
    print("🚀 update-dividend-calendar — rozpoczęcie")
    print(f"   📅 Dziś: {TODAY}")
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    previous = load_previous_data()
    output = {"updatedAt": UTC_NOW, "sources": [], "items": []}
    prev_items_by_source = {}
    if previous and "items" in previous:
        for it in previous["items"]:
            src = it.get("source", "nieznane")
            prev_items_by_source.setdefault(src, []).append(it)

    # -----------------------------------------------------------
    # GPW – Strefa Inwestorów
    # -----------------------------------------------------------
    print("🇵🇱 GPW: pobieranie ze Strefy Inwestorów...")
    gpw_events, gpw_errors = fetch_strefa_events()
    gpw_items = build_gpw_items(gpw_events)
    if gpw_items:
        gpw_source = {
            "name": "Strefa Inwestorów", "market": "GPW", "status": "OK",
            "fetchedAt": UTC_NOW, "count": len(gpw_items), "error": None,
        }
        print(f"   ✅ GPW: {len(gpw_items)} rekordów")
    else:
        prev_gpw = prev_items_by_source.get("Strefa Inwestorów", [])
        prev_gpw += prev_items_by_source.get("Strefa Inwestorów (historia)", [])
        gpw_items = prev_gpw
        gpw_source = {
            "name": "Strefa Inwestorów", "market": "GPW", "status": "BŁĄD",
            "fetchedAt": previous.get("updatedAt") if previous else None,
            "count": len(gpw_items),
            "error": "; ".join(gpw_errors) if gpw_errors else "brak danych",
        }
        print(f"   ⚠️  GPW: brak nowych danych, użyto {len(gpw_items)} rekordów z poprzedniego pliku")
    output["sources"].append(gpw_source)
    output["items"].extend(gpw_items)

    # -----------------------------------------------------------
    # USA – Yahoo Finance
    # -----------------------------------------------------------
    print("🇺🇸 USA: pobieranie z Yahoo Finance (yfinance)...")
    with open(US_TICKERS_FILE, "r", encoding="utf-8") as f:
        ticker_data = json.load(f)
    us_tickers = list(dict.fromkeys(ticker_data["tickers"]))
    print(f"   📋 Tickery USA: {len(us_tickers)}")
    usa_items, usa_errors = fetch_usa_events(us_tickers)
    if usa_items:
        usa_source = {
            "name": "Yahoo Finance (USA)", "market": "USA", "status": "OK",
            "fetchedAt": UTC_NOW, "count": len(usa_items), "error": None,
        }
        print(f"   ✅ USA: {len(usa_items)} rekordów")
    else:
        prev_usa = prev_items_by_source.get("Yahoo Finance (szacunek)", [])
        prev_usa += prev_items_by_source.get("Yahoo Finance", [])
        usa_items = prev_usa
        usa_source = {
            "name": "Yahoo Finance (USA)", "market": "USA", "status": "BŁĄD",
            "fetchedAt": previous.get("updatedAt") if previous else None,
            "count": len(usa_items),
            "error": "; ".join(usa_errors) if usa_errors else "brak danych",
        }
        print(f"   ⚠️  USA: brak nowych danych, użyto {len(usa_items)} rekordów z poprzedniego pliku")
    output["sources"].append(usa_source)
    output["items"].extend(usa_items)

    # -----------------------------------------------------------
    # Zapisz
    # -----------------------------------------------------------
    output["updatedAt"] = UTC_NOW
    with open(DATA_FILE, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)

    total = len(output["items"])
    confirmed = sum(1 for i in output["items"] if i.get("status") == "potwierdzone")
    indicative = sum(1 for i in output["items"] if i.get("status") == "orientacyjne")
    historical = sum(1 for i in output["items"] if i.get("status") == "historyczne")
    print(f"🏁 Zapisano {DATA_FILE}")
    print(f"   📊 Razem: {total} | potwierdzone: {confirmed} | orientacyjne: {indicative} | historyczne: {historical}")
    print(f"   📦 Źródła: {[(s['name'], s['status'], s['count']) for s in output['sources']]}")

if __name__ == "__main__":
    main()