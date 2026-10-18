"""История BingX длиннее 96 суток. Последние 96 уже смотрели, их не используем для подбора."""
import json
import time
import urllib.parse
import urllib.request
from pathlib import Path

ХОСТ = "https://open-api.bingx.com"
ПАПКА = Path(__file__).resolve().parents[2] / "данные" / "исследование" / "длинные"
ЗАДАЧИ = [
    ("SOL-USDT", "15m"),
    ("SOL-USDT", "1h"),
    ("SOL-USDT", "4h"),
    ("BTC-USDT", "1h"),
    ("BTC-USDT", "4h"),
    ("ETH-USDT", "1h"),
    ("ETH-USDT", "4h"),
]


def get(параметры: dict):
    q = urllib.parse.urlencode({**параметры, "timestamp": str(int(time.time() * 1000))})
    запрос = urllib.request.Request(
        f"{ХОСТ}/openApi/swap/v3/quote/klines?{q}",
        headers={"User-Agent": "grail-research"},
    )
    with urllib.request.urlopen(запрос, timeout=40) as ответ:
        тело = json.load(ответ)
    if тело.get("code") not in (0, "0", None) and тело.get("code") != 0:
        raise RuntimeError(f"{тело.get('code')} {тело.get('msg')}")
    return тело.get("data")


def свечи(символ: str, тф: str) -> list:
    все: dict[int, list] = {}
    до = None
    for шаг in range(120):
        п = {"symbol": символ, "interval": тф, "limit": "1000"}
        if до:
            п["endTime"] = str(до)
        данные = None
        for попытка in range(5):
            try:
                данные = get(п)
                break
            except Exception as ошибка:
                print(f"  повтор {символ} {тф} {ошибка}", flush=True)
                time.sleep(0.8 * (попытка + 1))
        if not данные:
            break
        for к in данные:
            t = int(к["time"])
            все[t] = [t, float(к["open"]), float(к["high"]), float(к["low"]), float(к["close"]), float(к["volume"])]
        старейшая = min(int(к["time"]) for к in данные)
        if до and старейшая >= до:
            break
        if len(данные) < 2:
            break
        до = старейшая - 1
        if шаг % 10 == 0:
            print(f"  {символ} {тф} шаг {шаг} свечей {len(все)}", flush=True)
        time.sleep(0.06)
    return [все[t] for t in sorted(все)]


def main():
    ПАПКА.mkdir(parents=True, exist_ok=True)
    for символ, тф in ЗАДАЧИ:
        путь = ПАПКА / f"{символ}_{тф}.json"
        print("качаю", символ, тф, flush=True)
        ряд = свечи(символ, тф)
        путь.write_text(json.dumps(ряд, separators=(",", ":")), encoding="utf-8")
        if not ряд:
            print("пусто", символ, тф, flush=True)
            continue
        дни = (ряд[-1][0] - ряд[0][0]) / 86_400_000
        print(f"готово {символ} {тф} {len(ряд)} {дни:.0f}д", flush=True)


if __name__ == "__main__":
    main()
