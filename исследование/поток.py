"""
Поток ордеров и позиционирование для проверки направления пробоя.
  python исследование/поток.py 120 BTC-USDT,ETH-USDT,...
Источники:
  data.binance.vision (архив Binance USDⓈ-M):
    metrics 5m — открытый интерес, long/short топ-трейдеров и всех счетов, taker buy/sell;
    klines 1m — объём агрессивных покупок (taker buy) → дельта / CVD.
  BingX API — история фандинга (8 ч).
Пишет данные/поток/<МОНЕТА>-metrics.csv, -taker.csv, -funding.csv (только числа; zip не распаковываются на диск).
"""
import csv
import io
import json
import os
import sys
import time
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

ДНЕЙ = int(sys.argv[1])
МОНЕТЫ = sys.argv[2].split(",")
ПАПКА = os.path.join("данные", "поток")
os.makedirs(ПАПКА, exist_ok=True)
БАЗА = "https://data.binance.vision/data/futures/um"
сегодня = datetime.now(timezone.utc).date()
дни = [сегодня - timedelta(days=k) for k in range(ДНЕЙ + 1, 0, -1)]


def get(url):
    for п in range(5):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            time.sleep(2 * 2**п)
        except Exception:
            time.sleep(2 * 2**п)
    return None


def строки_zip(данные):
    with zipfile.ZipFile(io.BytesIO(данные)) as z:
        имя = z.namelist()[0]
        текст = z.read(имя).decode("utf8")
    r = list(csv.reader(io.StringIO(текст)))
    return r[1:] if r and not r[0][0].replace(".", "").isdigit() else r


def metrics(бин):
    out = []
    for д in дни:
        b = get(f"{БАЗА}/daily/metrics/{бин}/{бин}-metrics-{д}.zip")
        if not b:
            continue
        for r in строки_zip(b):
            # create_time, symbol, sum_open_interest, sum_open_interest_value, count_toptrader_long_short_ratio,
            # sum_toptrader_long_short_ratio, count_long_short_ratio, sum_taker_long_short_vol_ratio
            t = int(datetime.strptime(r[0], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc).timestamp() * 1000)
            out.append([t] + [x or "" for x in r[2:8]])
    return out


def taker(бин):
    """1m: время открытия, объём, taker buy объём."""
    out = []
    месяцы = sorted({(д.year, д.month) for д in дни})
    for (y, m) in месяцы:
        полный = (y, m) != (сегодня.year, сегодня.month)
        b = get(f"{БАЗА}/monthly/klines/{бин}/1m/{бин}-1m-{y}-{m:02d}.zip") if полный else None
        if b:
            out += [[int(r[0]), r[5], r[9]] for r in строки_zip(b)]
        else:
            for д in дни:
                if (д.year, д.month) == (y, m):
                    b = get(f"{БАЗА}/daily/klines/{бин}/1m/{бин}-1m-{д}.zip")
                    if b:
                        out += [[int(r[0]), r[5], r[9]] for r in строки_zip(b)]
    return out


def funding(монета):
    out = []
    конец = int(time.time() * 1000)
    старт = конец - (ДНЕЙ + 2) * 86_400_000
    while конец > старт:
        b = get(f"https://open-api.bingx.com/openApi/swap/v2/quote/fundingRate?symbol={монета}&startTime={max(старт, конец - 300 * 86_400_000)}&endTime={конец}&limit=1000")
        d = json.loads(b)["data"] if b else []
        if not d:
            break
        out += [[int(x["fundingTime"]), x["fundingRate"]] for x in d]
        конец = min(int(x["fundingTime"]) for x in d) - 1
        time.sleep(0.2)
    return sorted({r[0]: r for r in out}.values())


def писать(имя, шапка, строки):
    with open(os.path.join(ПАПКА, имя), "w", newline="", encoding="utf8") as f:
        w = csv.writer(f)
        w.writerow(шапка)
        w.writerows(sorted(строки, key=lambda r: r[0]))


def монета(м):
    бин = м.replace("-", "")
    t0 = time.time()
    писать(f"{м}-metrics.csv", ["t", "oi", "oiUsd", "топСчётLS", "топПозLS", "всеLS", "takerLS"], metrics(бин))
    писать(f"{м}-taker.csv", ["t", "v", "vBuy"], taker(бин))
    писать(f"{м}-funding.csv", ["t", "funding"], funding(м))
    print(f"{м}: {time.time() - t0:.0f} с", flush=True)


with ThreadPoolExecutor(4) as ex:
    for f in [ex.submit(монета, м) for м in МОНЕТЫ]:
        try:
            f.result()
        except Exception as e:
            print("ошибка", e, flush=True)
