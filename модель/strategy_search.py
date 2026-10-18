"""
Поиск отдельной стратегии на 3 месяцах BingX (BTC, ETH, SOL).

Протокол, чтобы не подогнать «грааль»:
  * параметры выбираются только по первым 60 дням (два отрезка по 30, оба должны быть в плюсе);
  * последние 30 дней — экзамен, его не используют для отбора;
  * вход на следующем открытии, стоп и тейк без подглядывания;
  * если в одной свече и стоп, и тейк — считаем стоп;
  * комиссия BingX: тейкер 0.05%, мейкер 0.02% (тейк — лимиткой), плюс проскальзывание рыночных.

Ликвидаций за 3 месяца биржа не отдаёт (у BingX такого метода нет, у OKX только последние сутки).
Семейство liq — это математический прокси каскада: длинная тень + объём.
Фандинг — реальные начисления BingX.
"""
from __future__ import annotations

import json
import math
import time
import urllib.request
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

import numpy as np

КОРЕНЬ = Path(__file__).resolve().parents[1]
ДАННЫЕ = КОРЕНЬ / "данные" / "исследование"
ОТЧЁТ = КОРЕНЬ / "модель" / "поиск-отчёт-2.json"

МОНЕТЫ = ("BTC-USDT", "ETH-USDT", "SOL-USDT")
ТФ = (("5m", 5), ("15m", 15), ("1h", 60), ("4h", 240))
ДНЕЙ = 100
ТАКТ_5М = 5 * 60 * 1000
ТЕЙКЕР = 0.0005
МЕЙКЕР = 0.0002
ПРОСКАЛЬЗЫВАНИЕ = {"BTC-USDT": 0.00015, "ETH-USDT": 0.00025, "SOL-USDT": 0.00040}
РИСК = 0.02
ПЛЕЧО = 5.0
СТАРТ = 100.0
МИН_СДЕЛОК_ПОЛОВИНА = {5: 6, 15: 5, 60: 4, 240: 3}


def _запрос(url: str) -> dict:
    последний = None
    for попытка in range(6):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=30) as ответ:
                сырой = ответ.read()
            if сырой[:2] == b"\x1f\x8b":
                import gzip

                сырой = gzip.decompress(сырой)
            данные = json.loads(сырой)
            код = данные.get("code", 0) if isinstance(данные, dict) else 0
            if код in (100410, 109429):
                time.sleep(2 + попытка * 2)
                continue
            return данные
        except Exception as ошибка:
            последний = ошибка
            time.sleep(1 + попытка)
    raise RuntimeError(f"нет ответа {url}: {последний}")


def _собрать(по_времени: dict[int, tuple[float, float, float, float, float]]) -> tuple[np.ndarray, ...]:
    времена = sorted(по_времени)
    n = len(времена)
    t = np.asarray(времена, dtype=np.int64)
    o = np.empty(n)
    h = np.empty(n)
    l = np.empty(n)
    c = np.empty(n)
    v = np.empty(n)
    for i, время in enumerate(времена):
        o[i], h[i], l[i], c[i], v[i] = по_времени[время]
    return t, o, h, l, c, v


def скачать_bingx(символ: str, интервал: str, до_мс: int) -> tuple[np.ndarray, ...]:
    """Родные свечи BingX. 5m биржа хранит ~45 дней, 15m ~100 дней, 1h и 4h — дольше."""
    цель = до_мс - ДНЕЙ * 86_400_000
    по_времени: dict[int, tuple[float, float, float, float, float]] = {}
    конец = None
    пустых = 0
    while True:
        url = f"https://open-api.bingx.com/openApi/swap/v3/quote/klines?symbol={символ}&interval={интервал}&limit=1000"
        if конец is not None:
            url += f"&endTime={конец}"
        данные = _запрос(url)
        ряд = данные.get("data") or []
        if not ряд:
            пустых += 1
            if пустых > 2:
                break
            time.sleep(0.4)
            continue
        пустых = 0
        старейшее = None
        было = len(по_времени)
        for бар in ряд:
            время = int(бар["time"])
            старейшее = время if старейшее is None else min(старейшее, время)
            по_времени[время] = (
                float(бар["open"]),
                float(бар["high"]),
                float(бар["low"]),
                float(бар["close"]),
                float(бар["volume"]),
            )
        if старейшее is None or старейшее <= цель or len(по_времени) == было:
            break
        конец = старейшее - 1
        time.sleep(0.08)
    if not по_времени:
        raise RuntimeError(f"нет свечей {символ} {интервал}")
    return _собрать(по_времени)


def скачать_okx_5m(символ: str, до_мс: int) -> tuple[np.ndarray, ...]:
    """5m за 3 месяца. У BingX такой глубины нет, у OKX swap есть. Объём — в контрактах, для всплеска это не мешает."""
    inst = f"{символ}-SWAP"
    цель = до_мс - ДНЕЙ * 86_400_000
    по_времени: dict[int, tuple[float, float, float, float, float]] = {}
    курсор = до_мс
    пустых = 0
    while курсор > цель:
        url = f"https://www.okx.com/api/v5/market/history-candles?instId={inst}&bar=5m&limit=100&after={курсор}"
        данные = _запрос(url)
        ряд = данные.get("data") or []
        if not ряд:
            пустых += 1
            if пустых > 2:
                break
            time.sleep(0.3)
            continue
        пустых = 0
        старейшее = None
        было = len(по_времени)
        for бар in ряд:
            время = int(бар[0])
            if время > до_мс:
                continue
            старейшее = время if старейшее is None else min(старейшее, время)
            по_времени[время] = (float(бар[1]), float(бар[2]), float(бар[3]), float(бар[4]), float(бар[5]))
        if старейшее is None or старейшее <= цель or len(по_времени) == было:
            break
        курсор = старейшее
        time.sleep(0.04)
    if not по_времени:
        raise RuntimeError(f"нет 5m OKX {символ}")
    return _собрать(по_времени)


def скачать_фандинг(символ: str) -> tuple[np.ndarray, np.ndarray]:
    данные = _запрос(
        f"https://open-api.bingx.com/openApi/swap/v2/quote/fundingRate?symbol={символ}&limit=1000"
    )
    ряд = данные.get("data") or []
    пары = sorted((int(x["fundingTime"]), float(x["fundingRate"])) for x in ряд)
    if not пары:
        return np.zeros(0, np.int64), np.zeros(0)
    return np.asarray([p[0] for p in пары], np.int64), np.asarray([p[1] for p in пары])


def сжать(t, o, h, l, c, v, минут: int):
    шаг = минут * 60 * 1000
    корзина = (t // шаг) * шаг
    if len(t) == 0:
        return t, o, h, l, c, v
    границы = np.flatnonzero(np.diff(корзина)) + 1
    старт = np.r_[0, границы]
    финиш = np.r_[границы, len(t)]
    # Последняя корзина может быть неполной.
    if финиш[-1] - старт[-1] < max(1, (минут // 5) - 0):
        старт = старт[:-1]
        финиш = финиш[:-1]
    m = len(старт)
    tt = np.empty(m, np.int64)
    oo, hh, ll, cc, vv = (np.empty(m) for _ in range(5))
    for i, (a, b) in enumerate(zip(старт, финиш)):
        tt[i] = int(корзина[a])
        oo[i] = o[a]
        hh[i] = h[a:b].max()
        ll[i] = l[a:b].min()
        cc[i] = c[b - 1]
        vv[i] = v[a:b].sum()
    return tt, oo, hh, ll, cc, vv


def среднее(x: np.ndarray, n: int) -> np.ndarray:
    out = np.full(len(x), np.nan)
    if n <= 1 or len(x) < n:
        return out
    cs = np.cumsum(x)
    out[n - 1 :] = (cs[n - 1 :] - np.concatenate(([0.0], cs[:-n]))) / n
    return out


def скользящий_min(x: np.ndarray, n: int) -> np.ndarray:
    out = np.full(len(x), np.nan)
    if len(x) < n or n < 1:
        return out
    вид = np.lib.stride_tricks.sliding_window_view(x, n)
    out[n - 1 :] = вид.min(axis=1)
    return out


def скользящий_max(x: np.ndarray, n: int) -> np.ndarray:
    out = np.full(len(x), np.nan)
    if len(x) < n or n < 1:
        return out
    вид = np.lib.stride_tricks.sliding_window_view(x, n)
    out[n - 1 :] = вид.max(axis=1)
    return out


def atr(h, l, c, n=14) -> np.ndarray:
    пред = np.empty_like(c)
    пред[0] = c[0]
    пред[1:] = c[:-1]
    tr = np.maximum(h - l, np.maximum(np.abs(h - пред), np.abs(l - пред)))
    return среднее(tr, n)


def rsi(c: np.ndarray, n: int) -> np.ndarray:
    d = np.empty_like(c)
    d[0] = 0.0
    d[1:] = c[1:] - c[:-1]
    вверх = np.clip(d, 0, None)
    вниз = np.clip(-d, 0, None)
    au = среднее(вверх, n)
    ad = среднее(вниз, n)
    rs = au / np.maximum(ad, 1e-12)
    return 100 - 100 / (1 + rs)


def zscore(c: np.ndarray, n: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    ma = среднее(c, n)
    m2 = среднее(c * c, n)
    var = np.maximum(m2 - ma * ma, 0)
    sd = np.sqrt(var)
    z = (c - ma) / np.maximum(sd, 1e-12)
    return z, ma, sd


def сдвиг(sig, sl, tp):
    side = np.zeros(len(sig), np.int8)
    sl2 = np.full(len(sig), np.nan)
    tp2 = np.full(len(sig), np.nan)
    side[1:] = sig[:-1]
    sl2[1:] = sl[:-1]
    tp2[1:] = tp[:-1]
    return side, sl2, tp2


def баров(часов: float, тф: int) -> int:
    return max(2, int(round(часов * 60 / тф)))


_КЭШ: dict[tuple[str, str], dict] = {}


def пакет(монета: str, тф: str) -> dict:
    ключ = (монета, тф)
    if ключ in _КЭШ:
        return _КЭШ[ключ]
    d = np.load(ДАННЫЕ / f"{монета}_{тф}.npz")
    ф = np.load(ДАННЫЕ / f"{монета}_funding.npz")
    t = d["t"]
    o, h, l, c, v = d["o"], d["h"], d["l"], d["c"], d["v"]
    ставка = np.full(len(t), np.nan)
    j = 0
    текущая = np.nan
    ft, fr = ф["t"], ф["r"]
    for i in range(len(t)):
        while j < len(ft) and ft[j] <= t[i]:
            текущая = fr[j]
            j += 1
        ставка[i] = текущая
    пак = {
        "t": t,
        "o": o,
        "h": h,
        "l": l,
        "c": c,
        "v": v,
        "atr": atr(h, l, c, 14),
        "fund": ставка,
        "tf": int(тф.replace("m", "").replace("h", "")) if False else {"5m": 5, "15m": 15, "1h": 60, "4h": 240}[тф],
        "slip": ПРОСКАЛЬЗЫВАНИЕ[монета],
    }
    _КЭШ[ключ] = пак
    return пак


def симуляция(пак, side, sl, tp, kind: str, hold: int, t0: int, t1: int, копить=False):
    o, h, l, c, times = пак["o"], пак["h"], пак["l"], пак["c"], пак["t"]
    slip = пак["slip"]
    n = len(c)
    equity = СТАРТ
    peak = СТАРТ
    maxdd = 0.0
    wins = losses = 0
    gross_w = gross_l = 0.0
    pnl_long = pnl_short = 0.0
    сделки = []
    индексы = np.flatnonzero(side)
    ptr = 0
    m = len(индексы)
    while ptr < m:
        i = int(индексы[ptr])
        if times[i] < t0 or times[i] >= t1:
            ptr += 1
            continue
        s = int(side[i])
        сырой = float(o[i])
        if not math.isfinite(сырой) or сырой <= 0 or not math.isfinite(sl[i]) or not math.isfinite(tp[i]):
            ptr += 1
            continue
        вход = сырой * (1 + slip * s)
        if kind == "dist":
            if sl[i] <= 0 or tp[i] <= 0:
                ptr += 1
                continue
            стоп = вход - s * sl[i]
            тейк = вход + s * tp[i]
        elif kind == "rr":
            стоп = float(sl[i])
            риск_цены = abs(вход - стоп)
            тейк = вход + s * float(tp[i]) * риск_цены
        else:
            стоп = float(sl[i])
            тейк = float(tp[i])
        if s == 1 and not (стоп < вход < тейк):
            ptr += 1
            continue
        if s == -1 and not (тейк < вход < стоп):
            ptr += 1
            continue
        риск_доля = abs(вход - стоп) / вход
        награда_доля = abs(тейк - вход) / вход
        if риск_доля < 0.0015 or риск_доля > 0.06 or награда_доля < 0.002:
            ptr += 1
            continue
        ноционал = min(equity * ПЛЕЧО, equity * РИСК / риск_доля)
        if ноционал < 5 or equity < 25:
            break
        выход = None
        причина = None
        предел = min(n - 1, i + hold - 1)
        j = i
        последний = i
        while j <= предел and times[j] < t1:
            последний = j
            # На свече входа путь после открытия неизвестен: тейк на ней не засчитываем, стоп — да.
            if s == 1:
                if l[j] <= стоп:
                    выход = стоп * (1 - slip * 1.5)
                    причина = "sl"
                    break
                if j > i and h[j] >= тейк:
                    выход = тейк
                    причина = "tp"
                    break
            else:
                if h[j] >= стоп:
                    выход = стоп * (1 + slip * 1.5)
                    причина = "sl"
                    break
                if j > i and l[j] <= тейк:
                    выход = тейк
                    причина = "tp"
                    break
            j += 1
        if выход is None:
            выход = float(c[последний]) * (1 - slip * s)
            причина = "time"
            j = последний
        ret = s * (выход - вход) / вход
        комиссия = ТЕЙКЕР + (МЕЙКЕР if причина == "tp" else ТЕЙКЕР)
        pnl = ноционал * (ret - комиссия)
        equity += pnl
        if equity > peak:
            peak = equity
        dd = (peak - equity) / peak if peak > 0 else 0
        if dd > maxdd:
            maxdd = dd
        if pnl > 0:
            wins += 1
            gross_w += pnl
        else:
            losses += 1
            gross_l += -pnl
        if s == 1:
            pnl_long += pnl
        else:
            pnl_short += pnl
        if копить:
            сделки.append(
                {
                    "t": int(times[i]),
                    "выход": int(times[j]),
                    "сторона": "long" if s == 1 else "short",
                    "вход": вход,
                    "итог": причина,
                    "pnl": pnl,
                    "equity": equity,
                }
            )
        граница = j + 1
        ptr += 1
        while ptr < m and индексы[ptr] <= граница:
            ptr += 1
        if equity < 25:
            break
    всего = wins + losses
    pf = gross_w / gross_l if gross_l > 1e-9 else (99.0 if gross_w > 0 else 0.0)
    итог = {
        "equity": equity,
        "dd": maxdd,
        "trades": всего,
        "wins": wins,
        "wr": (wins / всего) if всего else 0.0,
        "pf": pf,
        "long": pnl_long,
        "short": pnl_short,
    }
    if копить:
        итог["сделки"] = сделки
    return итог


def _тихо(пак, множитель=1.35) -> np.ndarray:
    a = пак["atr"] / np.maximum(пак["c"], 1e-12)
    мед = среднее(np.nan_to_num(a, nan=0.0), баров(24 * 7, пак["tf"]))
    return a < мед * множитель


def сигналы(семья: str, пак: dict, p: dict):
    o, h, l, c, v = пак["o"], пак["h"], пак["l"], пак["c"], пак["v"]
    a = пак["atr"]
    n = len(c)
    тф = пак["tf"]
    sig = np.zeros(n, np.int8)
    sl = np.full(n, np.nan)
    tp = np.full(n, np.nan)
    kind = "levels"
    hold = баров(p.get("hold", 12), тф)

    if семья == "z":
        lb = баров(p["lb"], тф)
        z, ma, _sd = zscore(c, lb)
        пред = np.full(n, np.nan)
        пред[1:] = z[:-1]
        k = p["k"]
        лонг = (пред < -k) & (z >= -k) & (z < 0)
        шорт = (пред > k) & (z <= k) & (z > 0)
        окно = max(3, lb // 6)
        низ = скользящий_min(l, окно)
        верх = скользящий_max(h, окно)
        буфер = p["buf"] * a
        sig[лонг] = 1
        sig[шорт] = -1
        sl = np.where(лонг, низ - буфер, np.where(шорт, верх + буфер, np.nan))
        tp = np.where(лонг | шорт, ma, np.nan)
        if p.get("quiet"):
            тихо = _тихо(пак)
            глуши = ~тихо
            sig[глуши] = 0
        kind = "levels"
    elif семья == "rsi":
        период = int(p["period"])
        значение = rsi(c, период)
        пред = np.full(n, np.nan)
        пред[1:] = значение[:-1]
        os_, ob = p["os"], 100 - p["os"]
        лонг = (пред < os_) & (значение >= os_)
        шорт = (пред > ob) & (значение <= ob)
        цель = среднее(c, период * 3)
        окно = max(3, период)
        низ = скользящий_min(l, окно)
        верх = скользящий_max(h, окно)
        буфер = 0.15 * a
        sig[лонг] = 1
        sig[шорт] = -1
        sl = np.where(лонг, низ - буфер, np.where(шорт, верх + буфер, np.nan))
        tp = np.where(лонг | шорт, цель, np.nan)
        kind = "levels"
    elif семья == "range":
        lb = баров(p["lb"], тф)
        верх = np.full(n, np.nan)
        низ = np.full(n, np.nan)
        верх[1:] = скользящий_max(h, lb)[:-1]
        низ[1:] = скользящий_min(l, lb)[:-1]
        ширина = верх - низ
        pos = (c - низ) / np.maximum(ширина, 1e-12)
        край = p["edge"]
        живой = ширина > p["min_atr"] * a
        лонг = живой & (pos < край) & (c > o)
        шорт = живой & (pos > 1 - край) & (c < o)
        середина = (верх + низ) / 2
        буфер = p["buf"] * a
        sig[лонг] = 1
        sig[шорт] = -1
        sl = np.where(лонг, l - буфер, np.where(шорт, h + буфер, np.nan))
        tp = np.where(лонг | шорт, середина, np.nan)
        kind = "levels"
    elif семья in ("liq", "cascade"):
        rng = np.maximum(h - l, 1e-12)
        нижняя = np.minimum(o, c) - l
        верхняя = h - np.maximum(o, c)
        vz_n = баров(6, тф)
        vz = v / np.maximum(среднее(v, vz_n), 1e-12)
        покупка = (нижняя >= p["wick"] * rng) & (нижняя >= p["watr"] * a) & (vz >= p["vol"]) & (c > o)
        продажа = (верхняя >= p["wick"] * rng) & (верхняя >= p["watr"] * a) & (vz >= p["vol"]) & (c < o)
        if семья == "cascade":
            m = max(2, int(p["bars"]))
            покупка_с = среднее(покупка.astype(float), m) * m
            продажа_с = среднее(продажа.astype(float), m) * m
            пред_п = np.full(n, 0.0)
            пред_п[1:] = покупка_с[:-1]
            пред_s = np.full(n, 0.0)
            пред_s[1:] = продажа_с[:-1]
            лонг = (покупка_с >= p["thr"]) & (пред_п < p["thr"]) & (c >= l + 0.55 * rng)
            шорт = (продажа_с >= p["thr"]) & (пред_s < p["thr"]) & (c <= h - 0.55 * rng)
            экстремум_низ = скользящий_min(l, m)
            экстремум_верх = скользящий_max(h, m)
        else:
            лонг = покупка
            шорт = продажа
            экстремум_низ = l
            экстремум_верх = h
        sig[лонг] = 1
        sig[шорт] = -1
        буфер = 0.1 * a
        sl = np.where(лонг, экстремум_низ - буфер, np.where(шорт, экстремум_верх + буфер, np.nan))
        tp = np.full(n, p["rr"])
        kind = "rr"
    elif семья == "funding":
        ставка = пак["fund"]
        пред = np.full(n, np.nan)
        пред[1:] = ставка[:-1]
        событие = np.isfinite(ставка) & (ставка != пред) & np.isfinite(пред)
        lb = баров(72, тф)
        z, _ma, _sd = zscore(c, lb)
        порог = p["thr"]
        лонг = событие & (ставка <= -порог)
        шорт = событие & (ставка >= порог)
        if p.get("z", 0) > 0:
            лонг = лонг & (z <= -p["z"])
            шорт = шорт & (z >= p["z"])
        sig[лонг] = 1
        sig[шорт] = -1
        дистанция_sl = p["sl"] * a
        дистанция_tp = p["tp"] * a
        sl = np.where(лонг | шорт, дистанция_sl, np.nan)
        tp = np.where(лонг | шорт, дистанция_tp, np.nan)
        kind = "dist"
    elif семья == "pullback":
        def ema(x, длина):
            альфа = 2 / (длина + 1)
            out = np.empty_like(x)
            out[0] = x[0]
            for i in range(1, len(x)):
                out[i] = альфа * x[i] + (1 - альфа) * out[i - 1]
            return out

        быстрая = ema(c, баров(p["fast"], тф))
        медленная = ema(c, баров(p["slow"], тф))
        лонг = (быстрая > медленная) & (l <= быстрая) & (c > быстрая) & (c > o)
        шорт = (быстрая < медленная) & (h >= быстрая) & (c < быстрая) & (c < o)
        sig[лонг] = 1
        sig[шорт] = -1
        sl = np.where(лонг | шорт, p["sl"] * a, np.nan)
        tp = np.where(лонг | шорт, p["tp"] * a, np.nan)
        kind = "dist"
    elif семья == "zfix":
        lb = баров(p["lb"], тф)
        z, _ma, _sd = zscore(c, lb)
        пред = np.full(n, np.nan)
        пред[1:] = z[:-1]
        k = p["k"]
        лонг = (пред < -k) & (z >= -k) & (z < 0)
        шорт = (пред > k) & (z <= k) & (z > 0)
        sig[лонг] = 1
        sig[шорт] = -1
        sl = np.where(лонг | шорт, p["sl"] * a, np.nan)
        tp = np.where(лонг | шорт, p["tp"] * a, np.nan)
        kind = "dist"
    elif семья == "day":
        день = (пак["t"] // 86_400_000).astype(np.int64)
        хай: dict[int, float] = {}
        лой: dict[int, float] = {}
        for i in range(n):
            d = int(день[i])
            хай[d] = h[i] if d not in хай else max(хай[d], h[i])
            лой[d] = l[i] if d not in лой else min(лой[d], l[i])
        вчера_хай = np.full(n, np.nan)
        вчера_лой = np.full(n, np.nan)
        for i in range(n):
            d = int(день[i]) - 1
            if d in хай:
                вчера_хай[i] = хай[d]
                вчера_лой[i] = лой[d]
        rng = np.maximum(h - l, 1e-12)
        верхняя = h - np.maximum(o, c)
        нижняя = np.minimum(o, c) - l
        лонг = (l < вчера_лой) & (c > вчера_лой) & (нижняя >= p["wick"] * rng)
        шорт = (h > вчера_хай) & (c < вчера_хай) & (верхняя >= p["wick"] * rng)
        был_лонг: set[int] = set()
        был_шорт: set[int] = set()
        for i in range(n):
            d = int(день[i])
            if лонг[i]:
                if d in был_лонг:
                    лонг[i] = False
                else:
                    был_лонг.add(d)
            if шорт[i]:
                if d in был_шорт:
                    шорт[i] = False
                else:
                    был_шорт.add(d)
        середина = (вчера_хай + вчера_лой) / 2
        буфер = 0.1 * a
        sig[лонг] = 1
        sig[шорт] = -1
        sl = np.where(лонг, l - буфер, np.where(шорт, h + буфер, np.nan))
        tp = np.where(лонг | шорт, середина, np.nan)
        kind = "levels"
    elif семья == "cap":
        рет = np.zeros(n)
        рет[1:] = c[1:] / np.maximum(c[:-1], 1e-12) - 1
        счёт = np.zeros(n)
        экстремум = np.full(n, np.nan)
        начало = np.full(n, np.nan)
        бег = 0
        низ = 0.0
        верх = 0.0
        старт_серии = 0.0
        for i in range(1, n):
            if рет[i] < 0:
                if бег < 0:
                    бег -= 1
                    низ = min(низ, l[i])
                else:
                    бег = -1
                    низ = l[i]
                    верх = h[i]
                    старт_серии = c[i - 1]
            elif рет[i] > 0:
                if бег > 0:
                    бег += 1
                    верх = max(верх, h[i])
                else:
                    бег = 1
                    верх = h[i]
                    низ = l[i]
                    старт_серии = c[i - 1]
            else:
                бег = 0
            счёт[i] = бег
            экстремум[i] = низ if бег < 0 else верх
            начало[i] = старт_серии
        пред = np.zeros(n)
        пред[1:] = счёт[:-1]
        лонг = (пред <= -p["n"]) & (рет > 0)
        шорт = (пред >= p["n"]) & (рет < 0)
        пред_экст = np.full(n, np.nan)
        пред_экст[1:] = экстремум[:-1]
        пред_старт = np.full(n, np.nan)
        пред_старт[1:] = начало[:-1]
        # Лонг: серия падала, амплитуда — от цены старта серии до её минимума.
        амплитуда = np.where(
            лонг,
            (пред_старт - пред_экст) / np.maximum(a, 1e-12),
            np.where(шорт, (пред_экст - пред_старт) / np.maximum(a, 1e-12), 0),
        )
        лонг = лонг & (амплитуда >= p["move"])
        шорт = шорт & (амплитуда >= p["move"])
        sig[лонг] = 1
        sig[шорт] = -1
        буфер = 0.1 * a
        sl = np.where(лонг, пред_экст - буфер, np.where(шорт, пред_экст + буфер, np.nan))
        tp = np.full(n, p["rr"])
        kind = "rr"
    else:
        raise ValueError(семья)

    годные = np.isfinite(a) & (a > 0)
    sig = sig.copy()
    sig[~годные] = 0
    return (*сдвиг(sig, sl, tp), kind, hold)


def сетка() -> list[tuple[str, dict]]:
    задания = []
    for lb in (12, 24, 48, 96):
        for k in (1.6, 2.0, 2.5, 3.0):
            for buf in (0.1, 0.3):
                for hold in (16, 40):
                    for quiet in (False, True):
                        задания.append(("z", {"lb": lb, "k": k, "buf": buf, "hold": hold, "quiet": quiet}))
    for period in (7, 14):
        for os_ in (22, 30):
            for hold in (12, 30):
                задания.append(("rsi", {"period": period, "os": os_, "hold": hold}))
    for lb in (12, 24, 48):
        for edge in (0.08, 0.15):
            for buf in (0.15, 0.4):
                for min_atr in (1.2, 2.0):
                    for hold in (8, 20):
                        задания.append(("range", {"lb": lb, "edge": edge, "buf": buf, "min_atr": min_atr, "hold": hold}))
    for wick in (0.55, 0.7):
        for watr in (0.8, 1.4):
            for vol in (1.6, 2.4):
                for rr in (0.8, 1.3, 1.8):
                    for hold in (4, 12):
                        задания.append(("liq", {"wick": wick, "watr": watr, "vol": vol, "rr": rr, "hold": hold}))
    for bars in (3, 6):
        for thr in (2, 3):
            for rr in (1.0, 1.6):
                for hold in (6, 14):
                    задания.append(
                        ("cascade", {"wick": 0.5, "watr": 0.7, "vol": 1.5, "bars": bars, "thr": thr, "rr": rr, "hold": hold})
                    )
    for thr in (0.00015, 0.0003, 0.0005, 0.0008):
        for z in (0.0, 1.0):
            for sl, tp in ((1.2, 1.0), (1.6, 1.6), (2.0, 1.2)):
                for hold in (8, 24):
                    задания.append(("funding", {"thr": thr, "z": z, "sl": sl, "tp": tp, "hold": hold}))
    for fast, slow in ((4, 24), (8, 48)):
        for sl in (0.8, 1.3):
            for tp in (1.0, 1.8):
                for hold in (8, 18):
                    задания.append(("pullback", {"fast": fast, "slow": slow, "sl": sl, "tp": tp, "hold": hold}))
    for lb in (24, 48, 96):
        for k in (1.8, 2.2, 2.6):
            for sl in (1.0, 1.6):
                for tp in (0.8, 1.2, 1.8):
                    for hold in (12, 36):
                        задания.append(("zfix", {"lb": lb, "k": k, "sl": sl, "tp": tp, "hold": hold}))
    for wick in (0.35, 0.55):
        for hold in (12, 24, 40):
            задания.append(("day", {"wick": wick, "hold": hold}))
    for n_бар in (3, 4, 5):
        for move in (2.0, 3.0, 4.0):
            for rr in (0.7, 1.2, 1.8):
                for hold in (6, 16):
                    задания.append(("cap", {"n": n_бар, "move": move, "rr": rr, "hold": hold}))
    return задания


def минимум(тф_мин: int) -> int:
    return МИН_СДЕЛОК_ПОЛОВИНА[тф_мин]


def проходит(h1: dict, h2: dict, тф_мин: int) -> bool:
    """Второй круг: больше сделок, винрейт всё ещё выше безубытка после комиссии."""
    нужно = {5: 8, 15: 8, 60: 6, 240: 4}[тф_мин]
    if h1["trades"] < нужно or h2["trades"] < нужно:
        return False
    if h1["equity"] <= 100 or h2["equity"] <= 100:
        return False
    if h1["pf"] < 1.05 or h2["pf"] < 1.05:
        return False
    if h1["wr"] < 0.50 or h2["wr"] < 0.50:
        return False
    if h1["dd"] > 0.30 or h2["dd"] > 0.30:
        return False
    всего = h1["trades"] + h2["trades"]
    победы = h1["wins"] + h2["wins"]
    if всего < 16:
        return False
    if победы / всего < 0.56:
        return False
    if (h1["equity"] - 100) + (h2["equity"] - 100) < 5:
        return False
    return True


def оценить(работа: tuple) -> dict:
    семья, монета, тф, параметры, окна = работа
    пак = пакет(монета, тф)
    train0, mid, test0 = окна
    try:
        side, sl, tp, kind, hold = сигналы(семья, пак, параметры)
        h1 = симуляция(пак, side, sl, tp, kind, hold, train0, mid)
        h2 = симуляция(пак, side, sl, tp, kind, hold, mid, test0)
    except Exception as ошибка:
        return {"семья": семья, "монета": монета, "тф": тф, "p": параметры, "ошибка": str(ошибка)}
    ок = проходит(h1, h2, пак["tf"])
    полный = None
    if ок:
        полный = симуляция(пак, side, sl, tp, kind, hold, train0, test0)
    return {
        "семья": семья,
        "монета": монета,
        "тф": тф,
        "p": параметры,
        "h1": {k: h1[k] for k in ("equity", "dd", "trades", "wins", "wr", "pf", "long", "short")},
        "h2": {k: h2[k] for k in ("equity", "dd", "trades", "wins", "wr", "pf", "long", "short")},
        "train": None
        if полный is None
        else {k: полный[k] for k in ("equity", "dd", "trades", "wins", "wr", "pf", "long", "short")},
        "pass": ок,
    }


def куски(ряд, n):
    for i in range(0, len(ряд), n):
        yield ряд[i : i + n]


def выполнить_кусок(работы: list[tuple]) -> list[dict]:
    return [оценить(р) for р in работы]


def купить_держать(монета: str, t0: int, t1: int) -> float:
    пак = пакет(монета, "1h")
    t, c = пак["t"], пак["c"]
    внутри = np.flatnonzero((t >= t0) & (t < t1))
    if len(внутри) < 2:
        return 0.0
    вход = c[внутри[0]]
    выход = c[внутри[-1]]
    ret = выход / вход - 1
    # 1x, комиссия туда-обратно тейкером.
    return СТАРТ * (ret - 2 * ТЕЙКЕР)


def экзамен(запись: dict, test0: int, конец: int) -> dict:
    пак = пакет(запись["монета"], запись["тф"])
    side, sl, tp, kind, hold = сигналы(запись["семья"], пак, запись["p"])
    итог = симуляция(пак, side, sl, tp, kind, hold, test0, конец, копить=True)
    pnl = [с["pnl"] for с in итог["сделки"]]
    if len(pnl) >= 2:
        arr = np.asarray(pnl)
        tstat = float(arr.mean() / (arr.std(ddof=1) / math.sqrt(len(arr)))) if arr.std(ddof=1) > 0 else 0.0
    else:
        tstat = 0.0
    итог["tstat"] = tstat
    return итог


def _хватает(путь: Path, минимум_дней: float) -> bool:
    if not путь.exists():
        return False
    d = np.load(путь)
    if len(d["t"]) < 10:
        return False
    return (int(d["t"][-1]) - int(d["t"][0])) / 86_400_000 >= минимум_дней


def _сохранить(путь: Path, ряд) -> None:
    t, o, h, l, c, v = ряд
    # Свечу, которая ещё не закрылась, не берём.
    if len(t) > 2 and t[-1] > int(time.time() * 1000) - 60_000:
        t, o, h, l, c, v = t[:-1], o[:-1], h[:-1], l[:-1], c[:-1], v[:-1]
    np.savez_compressed(путь, t=t, o=o, h=h, l=l, c=c, v=v)
    print(
        f"  {путь.name}: {len(t)} баров, {time.strftime('%Y-%m-%d', time.gmtime(int(t[0]) / 1000))} - {time.strftime('%Y-%m-%d', time.gmtime(int(t[-1]) / 1000))}",
        flush=True,
    )


def подготовить() -> tuple[int, int, int, int]:
    import sys

    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    ДАННЫЕ.mkdir(parents=True, exist_ok=True)
    сейчас = int(time.time() * 1000)
    for монета in МОНЕТЫ:
        фпуть = ДАННЫЕ / f"{монета}_funding.npz"
        if not _хватает(фпуть, 90):
            print(f"фандинг {монета}", flush=True)
            ft, fr = скачать_фандинг(монета)
            np.savez_compressed(фпуть, t=ft, r=fr)
        путь5 = ДАННЫЕ / f"{монета}_5m.npz"
        if not _хватает(путь5, 80):
            print(f"5m OKX {монета} (у BingX только ~45 дней)", flush=True)
            _сохранить(путь5, скачать_okx_5m(монета, сейчас))
        for имя, _минут in ТФ:
            if имя == "5m":
                continue
            путь = ДАННЫЕ / f"{монета}_{имя}.npz"
            if _хватает(путь, 80):
                continue
            print(f"{имя} BingX {монета}", flush=True)
            _сохранить(путь, скачать_bingx(монета, имя, сейчас))
    концы = []
    старты = []
    for монета in МОНЕТЫ:
        for имя, _ in ТФ:
            d = np.load(ДАННЫЕ / f"{монета}_{имя}.npz")
            старты.append(int(d["t"][0]))
            концы.append(int(d["t"][-1]))
    конец = min(концы)
    начало_данных = max(старты)
    тест = конец - 30 * 86_400_000
    старт = конец - 90 * 86_400_000
    if начало_данных > старт:
        raise RuntimeError(
            f"история короче 90 дней: данные с {time.strftime('%Y-%m-%d', time.gmtime(начало_данных / 1000))}"
        )
    середина = старт + 30 * 86_400_000
    print(
        "окно",
        time.strftime("%Y-%m-%d", time.gmtime(старт / 1000)),
        "->",
        time.strftime("%Y-%m-%d", time.gmtime(конец / 1000)),
        "| экзамен с",
        time.strftime("%Y-%m-%d", time.gmtime(тест / 1000)),
        flush=True,
    )
    return старт, середина, тест, конец


def main():
    старт, середина, тест, конец = подготовить()
    окна = (старт, середина, тест)
    база = сетка()
    работы = []
    for семья, параметры in база:
        for монета in МОНЕТЫ:
            for имя, _мин in ТФ:
                работы.append((семья, монета, имя, параметры, окна))
    print(f"конфигураций {len(работы)}", flush=True)
    части = list(куски(работы, 40))
    результаты = []
    with ProcessPoolExecutor(max_workers=8) as пул:
        футуры = [пул.submit(выполнить_кусок, часть) for часть in части]
        готово = 0
        for футура in as_completed(футуры):
            результаты.extend(футура.result())
            готово += 1
            if готово % 10 == 0 or готово == len(части):
                прошло = sum(1 for r in результаты if r.get("pass"))
                print(f"  кусков {готово}/{len(части)}, прошли отбор {прошло}", flush=True)
    прошедшие = [r for r in результаты if r.get("pass")]
    прошедшие.sort(
        key=lambda r: (r["train"]["equity"] - 100)
        * math.sqrt(r["train"]["trades"])
        / max(r["train"]["dd"], 0.05),
        reverse=True,
    )

    def ключ(r):
        return (r["семья"], r["тф"], json.dumps(r["p"], sort_keys=True))

    группы: dict[tuple, list] = {}
    for r in прошедшие:
        группы.setdefault(ключ(r), []).append(r)
    универсальные = [v for v in группы.values() if len({x["монета"] for x in v}) >= 2]
    универсальные.sort(
        key=lambda v: min(x["train"]["equity"] for x in v) / max(max(x["train"]["dd"] for x in v), 0.05),
        reverse=True,
    )

    коротко = []
    if универсальные:
        for группа in универсальные[:3]:
            коротко.extend(группа)
    коротко.extend(прошедшие[:8])
    # Уникальные по монете+семье+тф+параметрам, не больше 12 экзаменационных прогонов.
    виденные = set()
    финал = []
    for r in коротко:
        k = (r["монета"],) + ключ(r)
        if k in виденные:
            continue
        виденные.add(k)
        финал.append(r)
        if len(финал) >= 12:
            break

    экзамены = []
    for r in финал:
        результат = экзамен(r, тест, конец + ТАКТ_5М)
        сделки = результат.pop("сделки")
        экзамены.append(
            {
                "семья": r["семья"],
                "монета": r["монета"],
                "тф": r["тф"],
                "p": r["p"],
                "train": r["train"],
                "h1": r["h1"],
                "h2": r["h2"],
                "test": {k: результат[k] for k in ("equity", "dd", "trades", "wins", "wr", "pf", "long", "short", "tstat")},
                "сделки": сделки,
            }
        )
    бенч = {
        монета: {
            "train": купить_держать(монета, старт, тест),
            "test": купить_держать(монета, тест, конец + ТАКТ_5М),
        }
        for монета in МОНЕТЫ
    }
    отчёт = {
        "старт": старт,
        "середина": середина,
        "экзамен": тест,
        "конец": конец,
        "источник": "5m — OKX swap (BingX хранит 5m только ~45 дней); 15m/1h/4h и фандинг — BingX",
        "проверено": len(результаты),
        "прошли": len(прошедшие),
        "универсальных_наборов": len(универсальные),
        "бенчмарк_1x": бенч,
        "лидеры_обучения": [
            {
                "семья": r["семья"],
                "монета": r["монета"],
                "тф": r["тф"],
                "p": r["p"],
                "train": r["train"],
            }
            for r in прошедшие[:30]
        ],
        "экзамен_лидеров": экзамены,
    }
    ОТЧЁТ.write_text(json.dumps(отчёт, ensure_ascii=False), encoding="utf-8")
    print(f"прошли {len(прошедшие)} из {len(результаты)}. отчёт {ОТЧЁТ}", flush=True)
    for e in экзамены[:8]:
        т = e["test"]
        print(
            f"TEST {e['семья']:8} {e['монета']:10} {e['тф']:4} "
            f"eq {т['equity']:.1f} wr {т['wr']*100:.0f}% сделки {т['trades']} pf {т['pf']:.2f} t {т['tstat']:.2f} dd {т['dd']*100:.0f}%",
            flush=True,
        )


if __name__ == "__main__":
    import multiprocessing as mp

    mp.freeze_support()
    main()
