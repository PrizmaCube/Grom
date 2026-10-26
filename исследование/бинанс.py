"""
Архив Binance USDⓈ-M (data.binance.vision): дневные свечи и фандинг всех перпетуалов, включая делистнутые.
  python исследование/бинанс.py klines 1d
  python исследование/бинанс.py funding
Пишет данные/бинанс/<вид>/<SYMBOL>.csv. Уже скачанные месяцы не качает повторно.
"""
import io
import os
import re
import sys
import zipfile
import urllib.request
from concurrent.futures import ThreadPoolExecutor

БАЗА = "https://data.binance.vision"
S3 = "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision"
вид = sys.argv[1]
тф = sys.argv[2] if len(sys.argv) > 2 else "1d"
ПАПКА = os.path.join("данные", "бинанс", f"{вид}-{тф}" if вид == "klines" else вид)
os.makedirs(ПАПКА, exist_ok=True)


def get(url, попыток=4):
    for п in range(попыток):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                return r.read()
        except Exception:
            if п == попыток - 1:
                raise


def список(префикс):
    """Все подпапки/ключи под префиксом (S3 листинг постранично)."""
    out, маркер = [], ""
    while True:
        xml = get(f"{S3}?prefix={префикс}&delimiter=/&marker={маркер}").decode()
        out += re.findall(r"<Prefix>([^<]+)</Prefix>", xml)[1:] if "<CommonPrefixes>" in xml else []
        out += re.findall(r"<Key>([^<]+)</Key>", xml)
        if "<IsTruncated>true</IsTruncated>" not in xml:
            return out
        маркер = re.findall(r"<NextMarker>([^<]+)</NextMarker>", xml)[0]


def символ_целиком(символ):
    файл = os.path.join(ПАПКА, f"{символ}.csv")
    if os.path.exists(файл):
        return символ, "есть"
    pref = f"data/futures/um/monthly/klines/{символ}/{тф}/" if вид == "klines" else f"data/futures/um/monthly/fundingRate/{символ}/"
    ключи = [k for k in список(pref) if k.endswith(".zip")]
    строки = []
    for k in sorted(ключи):
        z = zipfile.ZipFile(io.BytesIO(get(f"{БАЗА}/{k}")))
        for имя in z.namelist():
            for line in z.read(имя).decode().splitlines():
                if line and line[0].isdigit():
                    строки.append(line)
    if строки:
        with open(файл, "w") as f:
            f.write("\n".join(строки))
    return символ, len(строки)


префикс = "data/futures/um/monthly/klines/" if вид == "klines" else "data/futures/um/monthly/fundingRate/"
символы = [p.rstrip("/").split("/")[-1] for p in список(префикс)]
символы = [с for с in символы if с.endswith("USDT") and not re.search(r"_\d+$", с)]
if os.environ.get("ONLY"):
    разрешены = set(open(os.environ["ONLY"]).read().split())
    символы = [с for с in символы if с in разрешены]
print(f"символов {len(символы)}", flush=True)
with ThreadPoolExecutor(12) as ex:
    for i, (с, n) in enumerate(ex.map(символ_целиком, символы)):
        if i % 25 == 0:
            print(i, с, n, flush=True)
print("готово")
