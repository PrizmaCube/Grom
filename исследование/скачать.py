"""
Скачать 1m свечи BingX (публичный API) в данные/свечи/<монета>.json — тот же формат, что бот/история.ts.
  python исследование/скачать.py 120 BTC-USDT,ETH-USDT,...
Догружает только недостающее; пишет атомарно.
"""
import json
import os
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

ДНЕЙ = int(sys.argv[1]) if len(sys.argv) > 1 else 120
СИМВОЛЫ = sys.argv[2].split(",")
ПАПКА = os.path.join("данные", "свечи")
МИН = 60_000
os.makedirs(ПАПКА, exist_ok=True)


def пачка(символ, конец):
    url = f"https://open-api.bingx.com/openApi/swap/v3/quote/klines?symbol={символ}&interval=1m&limit=1440&endTime={конец}"
    for попытка in range(8):
        try:
            with urllib.request.urlopen(url, timeout=20) as r:
                d = json.loads(r.read())
            if d.get("code") != 0:
                raise RuntimeError(d.get("msg"))
            return d["data"]
        except Exception:
            time.sleep(min(30, 2 * 2**попытка))
    raise RuntimeError(f"{символ}: не скачалось")


def монета(символ):
    файл = os.path.join(ПАПКА, f"{символ}.json")
    сейчас = int(time.time() * 1000) // МИН * МИН
    от = сейчас - ДНЕЙ * 1440 * МИН
    есть = {}
    if os.path.exists(файл):
        for б in json.load(open(файл, encoding="utf8")):
            есть[б["t"]] = б
    конец = сейчас - 1
    while конец >= от:
        данные = пачка(символ, конец)
        if not данные:
            break
        for с in данные:
            t = int(с["time"])
            if t + МИН > сейчас:
                continue
            есть[t] = dict(t=t, o=float(с["open"]), h=float(с["high"]), l=float(с["low"]), c=float(с["close"]), v=float(с["volume"]))
        старейший = min(int(с["time"]) for с in данные)
        if старейший >= конец:
            break
        конец = старейший - 1
        time.sleep(0.15)
    бары = [есть[t] for t in sorted(есть) if t >= от]
    json.dump(бары, open(файл + ".tmp", "w", encoding="utf8"))
    os.replace(файл + ".tmp", файл)
    print(f"{символ}: {len(бары)} баров", flush=True)


with ThreadPoolExecutor(4) as ex:
    for f in [ex.submit(монета, с) for с in СИМВОЛЫ]:
        try:
            f.result()
        except Exception as e:
            print("ошибка", e, flush=True)
