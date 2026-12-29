# Dividend Hub — pliki referencyjne dla Cline

Pliki:
- `dividend-ticker-catalog.json` — tickery z pełnych list widocznych w dostarczonym materiale.
- `.github/scripts/update-dividend-hub.js` — referencyjny collector Node.js 20.
- `.github/workflows/update-dividend-hub.yml` — workflow uruchamiany codziennie i ręcznie.

## Ważne ograniczenia materiału źródłowego
Materiał twierdzi, że baza obejmuje 65 USA + 50 GPW = 115 spółek. Widoczne listy tickerów nie potwierdzają tej liczby: pełne listy w tekście zawierają 66 tickerów USA (44 + 22) i 52 GPW, czyli 118 przed deduplikacją; przykładowy kod zawiera jeszcze krótsze listy. Plik JSON zachowuje listy z części opisowej i podaje rzeczywiste liczby po deduplikacji. Nie dopisuje brakujących symboli na chybił-trafił.

Nie traktuj listy jako potwierdzonej listy aktualnych płatników dywidend ani gwarantowanego zakresu darmowych planów. Cline ma zachować ją jako katalog kandydatów i nie usuwać istniejących 18 spółek analizy fundamentalnej.

## Integracja
Collector zapisuje wyłącznie do:
`/kalkulator_emerytalny_dane_rynkowe/dividend_hub`

Nie wykonuje PUT na całym `/kalkulator_emerytalny_dane_rynkowe`, żeby nie nadpisać istniejących danych cenowych. Cline musi sprawdzić, czy istniejący frontend i workflow korzystają z tej samej gałęzi Firebase, i zintegrować dane z obecnymi ośmioma zakładkami bez wymiany UI.

Collector jest szkieletem integracyjnym. Darmowe plany API, endpointy i pokrycie tickerów zmieniają się. Cline ma sprawdzić aktualną dokumentację dostawców i faktyczne odpowiedzi endpointów, a brak dostępu pokazać w diagnostyce, nie zastępować fikcyjnymi wartościami. Nie wolno uznać samego HTTP 200 za dowód, że odpowiedź zawiera dane finansowe.

## Sekrety GitHub Actions
- `FINNHUB_API_KEY`
- `TWELVEDATA_API_KEY`
- `FMP_API_KEY`
- `ALPHAVANTAGE_API_KEY`

Nie wpisuj kluczy do kodu ani repozytorium. Jeżeli któregoś klucza nie ma, odpowiedni adapter ma zostać pominięty i odnotowany jako niedostępny, bez wywracania pozostałych źródeł.

## Harmonogram
Ten plik zawiera jeden workflow referencyjny. Przed dodaniem Cline ma sprawdzić istniejące `update-market-data.yml`, `update-fundamental-analysis.yml`, `update-dividend-calendar.yml` i `update-analysis-catalog.yml`. Nie może uruchomić dwóch workflowów pobierających te same dane równolegle ani zmienić obecnego deployu GitHub Pages. W razie nakładania się zadań należy włączyć collector do istniejącego workflow lub zachować osobny workflow z rozdzielonymi zakresami.
