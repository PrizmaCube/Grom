"""Три месяца свечей BingX (публичные klines) для поиска стратегии."""
import json
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ХОСТ = "https://open-api.bingx.com"
ПАПКА = Path(__file__).resolve().parents[2] / "данные" / "исследование"
ДНЕЙ = 96
ТФ = ["5m", "15m", "1h", "4h"]
МОНЕТЫ = [
    "BTC", "ETH", "SOL", "XRP", "DOGE", "BNB", "ADA", "AVAX", "LINK", "LTC",
    "BCH", "SUI", "NEAR", "AAVE", "TAO", "WLD", "ARB", "OP", "INJ", "APT",
    "UNI", "1000PEPE", "WIF", "ENA", "DOT", "FIL", "TRX", "HBAR", "XAUT",
    "ONDO", "SEI", "TIA", "PENDLE", "JUP", "ETC",
]


def get(путь: str, параметры: dict):
    q = urllib.parse.urlencode({**параметры, "timestamp": str(int(time.time() * 1000))})
    запрос = urllib.request.Request(f"{ХОСТ}{путь}?{q}", headers={"User-Agent": "grail-research"})
    with urllib.request.urlopen(запрос, timeout=40) as ответ:
        тело = json.load(ответ)
    if тело.get("code") not in (0, "0", None) and тело.get("code") != 0:
        raise RuntimeError(f"{путь}: {тело.get('code')} {тело.get('msg')}")
    return тело.get("data")


def свечи(символ: str, тф: str) -> list:
    все: dict[int, list] = {}
    порог = int(time.time() * 1000) - ДНЕЙ * 86_400_000
    до = None
    for _ in range(40):
        п = {"symbol": символ, "interval": тф, "limit": "1000"}
        if до:
            п["endTime"] = str(до)
        данные = None
        for попытка in range(5):
            try:
                данные = get("/openApi/swap/v3/quote/klines", п)
                break
            except Exception:
                time.sleep(0.6 * (попытка + 1))
        if not данные:
            break
        for к in данные:
            t = int(к["time"])
            все[t] = [t, float(к["open"]), float(к["high"]), float(к["low"]), float(к["close"]), float(к["volume"])]
        старейшая = min(int(к["time"]) for к in данные)
        if старейшая <= порог or (до and старейшая >= до):
            break
        до = старейшая - 1
        time.sleep(0.05)
    ряд = [все[t] for t in sorted(все) if t >= порог]
    return ряд


def одна(символ: str, тф: str) -> str:
    путь = ПАПКА / f"{символ}_{тф}.json"
    if путь.exists() and путь.stat().st_size > 1000:
        return f"есть {символ} {тф}"
    ряд = свечи(символ, тф)
    путь.write_text(json.dumps(ряд, separators=(",", ":")), encoding="utf-8")
    return f"{символ} {тф} {len(ряд)}"


def main():
    ПАПКА.mkdir(parents=True, exist_ok=True)
    задачи = [(f"{м}-USDT", тф) for м in МОНЕТЫ for тф in ТФ]
    print("задач", len(задачи), flush=True)
    with ThreadPoolExecutor(max_workers=4) as пул:
        будущие = [пул.submit(одна, с, тф) for с, тф in задачи]
        for i, ф in enumerate(as_completed(будущие), 1):
            print(f"{i}/{len(задачи)} {ф.result()}", flush=True)


if __name__ == "__main__":
    main()
