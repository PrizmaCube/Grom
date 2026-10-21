"""Подбор разметки пробоя и закола на минутках BingX.

Тот же расчёт, что в digash-пробой.pine. Торговли нет.
Пробой верный, если через 6 минут цена всё ещё за уровнем и ушла дальше хотя бы на 0.4 ATR.
Закол верный, если за 6 минут цена так и не закрылась за уровнем в сторону прокола.
"""
import json
import time
import urllib.request

import numpy as np

ХОСТ = "https://open-api.bingx.com"


def запрос(url: str) -> dict:
    последний = None
    for попытка in range(5):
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
                time.sleep(2 + попытка)
                continue
            return данные
        except Exception as ошибка:
            последний = ошибка
            time.sleep(1 + попытка)
    raise RuntimeError(последний)


def скачать(символ: str, баров: int = 2500) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    по_времени: dict[int, tuple[float, float, float, float]] = {}
    конец = None
    while len(по_времени) < баров:
        url = f"{ХОСТ}/openApi/swap/v3/quote/klines?symbol={символ}&interval=1m&limit=1000"
        if конец is not None:
            url += f"&endTime={конец}"
        ряд = запрос(url).get("data") or []
        if not ряд:
            break
        старейшее = None
        было = len(по_времени)
        for бар in ряд:
            время = int(бар["time"])
            старейшее = время if старейшее is None else min(старейшее, время)
            по_времени[время] = (float(бар["open"]), float(бар["high"]), float(бар["low"]), float(бар["close"]))
        if старейшее is None or len(по_времени) == было:
            break
        конец = старейшее - 1
        time.sleep(0.05)
    времена = sorted(по_времени)
    o = np.array([по_времени[t][0] for t in времена])
    h = np.array([по_времени[t][1] for t in времена])
    l = np.array([по_времени[t][2] for t in времена])
    c = np.array([по_времени[t][3] for t in времена])
    return o, h, l, c


def atr48(h, l, c) -> np.ndarray:
    n = len(c)
    tr = np.empty(n)
    tr[0] = h[0] - l[0]
    for i in range(1, n):
        tr[i] = max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1]))
    out = np.full(n, np.nan)
    сумма = 0.0
    for i in range(n):
        сумма += tr[i]
        if i >= 48:
            сумма -= tr[i - 48]
        if i >= 47:
            out[i] = сумма / 48
    return out


def свинги(h, l, pivot: int) -> tuple[list[tuple[int, float]], list[tuple[int, float]]]:
    хаи: list[tuple[int, float]] = []
    лои: list[tuple[int, float]] = []
    n = len(h)
    for i in range(pivot, n - pivot):
        хай = True
        лой = True
        for j in range(1, pivot + 1):
            if h[i - j] > h[i] or h[i + j] >= h[i]:
                хай = False
            if l[i - j] < l[i] or l[i + j] <= l[i]:
                лой = False
            if not хай and not лой:
                break
        if хай:
            хаи.append((i, float(h[i])))
        if лой:
            лои.append((i, float(l[i])))
    return хаи, лои


def полка(точки: list[tuple[int, float]], лево: int, право: int, tol: float, мин_кас: int, мин_шаг: int) -> tuple[float, int] | None:
    свои = [(i, p) for i, p in точки if лево <= i <= право]
    if len(свои) < мин_кас:
        return None
    лучшая = None
    for _, семя in свои:
        группа = []
        пред = -10**9
        for i, p in свои:
            if abs(p - семя) <= tol and i - пред >= 2:
                группа.append(p)
                пред = i
        k = len(группа)
        if k < мин_кас:
            continue
        # span: first and last accepted index
        пред = -10**9
        первый = последний = 0
        принят = False
        for i, p in свои:
            if abs(p - семя) <= tol and i - пред >= 2:
                if not принят:
                    первый = i
                    принят = True
                последний = i
                пред = i
        if последний - первый < мин_шаг:
            continue
        группа.sort()
        цена = группа[k // 2]
        свежесть = право - последний
        if лучшая is None or k > лучшая[0] or (k == лучшая[0] and свежесть < лучшая[1]):
            лучшая = (k, свежесть, цена)
    if лучшая is None:
        return None
    return лучшая[2], лучшая[0]


def разобрать(o, h, l, c, a, хаи, лои, cfg) -> tuple[int, int, int, int]:
    pivot = cfg["pivot"]
    lookback = 90
    tol_k = cfg["tol"]
    span = cfg["span"]
    pierce_k = cfg["pierce"]
    body_k = cfg["body"]
    close_k = cfg["close"]
    max_dist = cfg["dist"]
    внутри = cfg["inside"]
    n = len(c)
    верных_проб = ложных_проб = верных_закол = ложных_закол = 0
    старт = lookback + pivot + 48
    for t in range(старт, n - 6):
        ход = a[t]
        if not (ход > 0):
            continue
        tol = max(ход * tol_k, c[t] * 0.0008)
        право = t - pivot
        лево = t - lookback
        верх = полка(хаи, лево, право, tol, 3, span)
        низ = полка(лои, лево, право, tol, 3, span)
        hi_dist = abs(c[t] - верх[0]) / ход if верх else 999
        lo_dist = abs(c[t] - низ[0]) / ход if низ else 999
        hi_ok = верх is not None and hi_dist <= max_dist
        lo_ok = низ is not None and lo_dist <= max_dist
        if hi_ok and (not lo_ok or hi_dist <= lo_dist):
            ур = верх[0]
        elif lo_ok:
            ур = низ[0]
        else:
            continue
        срез = c[t - внутри : t]
        снизу = bool(np.all(срез <= ур))
        сверху = bool(np.all(срез >= ур))
        прокол = ход * pierce_k
        нужно_тело = ход * body_k
        нужно_закр = max(ход * close_k, ур * 0.0004)
        тело = c[t] - o[t]
        закол_вверх = снизу and h[t] >= ур + прокол and c[t] <= ур
        закол_вниз = сверху and l[t] <= ур - прокол and c[t] >= ур
        пробой_вверх = снизу and not закол_вверх and тело >= нужно_тело and c[t] >= ур + нужно_закр and c[t] - ур <= ход * 1.5
        пробой_вниз = сверху and not закол_вниз and -тело >= нужно_тело and c[t] <= ур - нужно_закр and ур - c[t] <= ход * 1.5
        будущее = c[t + 1 : t + 7]
        ходы = a[t + 1 : t + 7]
        if пробой_вверх or пробой_вниз:
            знак = 1 if пробой_вверх else -1
            удержан = bool(np.all((будущее - ур) * знак > 0))
            ушёл = float(np.max((h[t + 1 : t + 7] - ур) * знак) if пробой_вверх else np.max((ур - l[t + 1 : t + 7]))) >= ход * 0.4
            if удержан and ушёл:
                верных_проб += 1
            else:
                ложных_проб += 1
        elif закол_вверх or закол_вниз:
            знак = 1 if закол_вверх else -1
            пробили = bool(np.any((будущее - ур) * знак >= нужно_закр))
            отскок = float(np.max((ур - l[t + 1 : t + 7]) if закол_вверх else np.max(h[t + 1 : t + 7] - ур))) >= ход * 0.2
            if not пробили and отскок:
                верных_закол += 1
            else:
                ложных_закол += 1
        _ = ходы
    return верных_проб, ложных_проб, верных_закол, ложных_закол


def оценка(части: list[tuple[int, int, int, int]]) -> float:
    вп = лп = вз = лз = 0
    for a, b, c, d in части:
        вп += a
        лп += b
        вз += c
        лз += d
    проб = вп + лп
    закол = вз + лз
    if проб < 12 or закол < 8:
        return -1
    if проб > 160 or закол > 200:
        return -1
    точность_п = вп / проб
    точность_з = вз / закол
    return точность_п * 0.65 + точность_з * 0.35


def проверить() -> None:
    cfg = {"pivot": 5, "tol": 0.22, "span": 28, "pierce": 0.12, "body": 0.8, "close": 0.3, "dist": 1.6, "inside": 1}
    папка = __import__("pathlib").Path(__file__).with_name("свечи")
    папка.mkdir(exist_ok=True)
    всего_в = всего = 0
    for символ in ("DOGE-USDT", "ETH-USDT", "SOL-USDT"):
        print("качаю", символ, flush=True)
        o, h, l, c = скачать(символ, 3000)
        np.savez(папка / f"{символ}-1m.npz", o=o, h=h, l=l, c=c)
        a = atr48(h, l, c)
        хаи, лои = свинги(h, l, cfg["pivot"])
        вп, лп, вз, лз = разобрать(o, h, l, c, a, хаи, лои, cfg)
        проб = вп + лп
        доля = 100.0 * вп / проб if проб else 0
        print(f"{символ}: пробой {доля:.1f}%  ({вп} из {проб}), закол {100.0 * вз / (вз + лз) if вз + лз else 0:.1f}%", flush=True)
        всего_в += вп
        всего += проб
    print(f"ИТОГО пробой {100.0 * всего_в / всего:.1f}%  ({всего_в} из {всего})", flush=True)


def main() -> None:
    рынки = {}
    for символ in ("DOGE-USDT", "ETH-USDT"):
        print("качаю", символ, flush=True)
        o, h, l, c = скачать(символ, 2200)
        print(" ", len(c), "свечей", flush=True)
        a = atr48(h, l, c)
        кэш = {p: свинги(h, l, p) for p in (3, 5, 8)}
        рынки[символ] = (o, h, l, c, a, кэш)

    сетка = []
    for pivot in (3, 5, 8):
        for tol in (0.22, 0.35, 0.5):
            for span in (12, 28):
                for pierce in (0.12, 0.28):
                    for body in (0.45, 0.8):
                        for close_k in (0.12, 0.3):
                            for inside in (1, 3):
                                сетка.append(
                                    {
                                        "pivot": pivot,
                                        "tol": tol,
                                        "span": span,
                                        "pierce": pierce,
                                        "body": body,
                                        "close": close_k,
                                        "dist": 1.6,
                                        "inside": inside,
                                    }
                                )
    лучший = None
    for i, cfg in enumerate(сетка):
        части = []
        for символ, (o, h, l, c, a, кэш) in рынки.items():
            хаи, лои = кэш[cfg["pivot"]]
            части.append(разобрать(o, h, l, c, a, хаи, лои, cfg))
        балл = оценка(части)
        if лучший is None or балл > лучший[0]:
            лучший = (балл, cfg, части)
            print(f"{i}/{len(сетка)} балл {балл:.3f} {cfg} {части}", flush=True)
    print("ИТОГ", лучший[0], лучший[1], лучший[2], flush=True)


def разметить(o, h, l, c, a, хаи, лои, cfg, от: int) -> list[dict]:
    """События пробоя не раньше индекса `от`. Удержан — 6 минут за уровнем и ход ≥ 0.4 ATR."""
    pivot = cfg["pivot"]
    lookback = 90
    n = len(c)
    события = []
    for t in range(max(от, lookback + pivot + 48), n - 6):
        ход = a[t]
        if not (ход > 0):
            continue
        tol = max(ход * cfg["tol"], c[t] * 0.0008)
        право = t - pivot
        лево = t - lookback
        верх = полка(хаи, лево, право, tol, 3, cfg["span"])
        низ = полка(лои, лево, право, tol, 3, cfg["span"])
        hi_dist = abs(c[t] - верх[0]) / ход if верх else 999
        lo_dist = abs(c[t] - низ[0]) / ход if низ else 999
        hi_ok = верх is not None and hi_dist <= cfg["dist"]
        lo_ok = низ is not None and lo_dist <= cfg["dist"]
        if hi_ok and (not lo_ok or hi_dist <= lo_dist):
            ур = верх[0]
        elif lo_ok:
            ур = низ[0]
        else:
            continue
        срез = c[t - cfg["inside"] : t]
        снизу = bool(np.all(срез <= ур))
        сверху = bool(np.all(срез >= ур))
        прокол = ход * cfg["pierce"]
        нужно_тело = ход * cfg["body"]
        нужно_закр = max(ход * cfg["close"], ур * 0.0004)
        тело = c[t] - o[t]
        закол_вверх = снизу and h[t] >= ур + прокол and c[t] <= ур
        закол_вниз = сверху and l[t] <= ур - прокол and c[t] >= ур
        вверх = снизу and not закол_вверх and тело >= нужно_тело and c[t] >= ур + нужно_закр and c[t] - ур <= ход * 1.5
        вниз = сверху and not закол_вниз and -тело >= нужно_тело and c[t] <= ур - нужно_закр and ур - c[t] <= ход * 1.5
        if not вверх and not вниз:
            continue
        знак = 1 if вверх else -1
        будущее = c[t + 1 : t + 7]
        удержан = bool(np.all((будущее - ур) * знак > 0))
        if вверх:
            ушёл = float(np.max(h[t + 1 : t + 7] - ур)) >= ход * 0.4
        else:
            ушёл = float(np.max(ур - l[t + 1 : t + 7])) >= ход * 0.4
        события.append({"i": t, "вверх": вверх, "ур": ур, "вход": float(c[t]), "верен": удержан and ушёл})
    return события


def сутки() -> None:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    символы = ("BTC-USDT", "ETH-USDT", "SOL-USDT", "DOGE-USDT")
    сутки_баров = 1440
    рынки = {}
    папка = __import__("pathlib").Path(__file__).with_name("свечи")
    папка.mkdir(exist_ok=True)
    for символ in символы:
        print("качаю", символ, flush=True)
        o, h, l, c = скачать(символ, сутки_баров + 200)
        np.savez(папка / f"{символ}-сутки.npz", o=o, h=h, l=l, c=c)
        a = atr48(h, l, c)
        print(" ", len(c), "свечей", flush=True)
        рынки[символ] = (o, h, l, c, a, {p: свинги(h, l, p) for p in (3, 5, 8)})

    сетка = []
    for pivot in (3, 5, 8):
        for tol in (0.22, 0.35):
            for span in (12, 28):
                for body in (0.45, 0.8):
                    for close_k in (0.15, 0.3):
                        for inside in (1, 3):
                            сетка.append(
                                {
                                    "pivot": pivot,
                                    "tol": tol,
                                    "span": span,
                                    "pierce": 0.12,
                                    "body": body,
                                    "close": close_k,
                                    "dist": 1.6,
                                    "inside": inside,
                                }
                            )
    от = {с: len(рынки[с][2]) - сутки_баров for с in символы}
    лучший = None
    for i, cfg in enumerate(сетка):
        части = []
        события = {}
        for символ, (o, h, l, c, a, кэш) in рынки.items():
            хаи, лои = кэш[cfg["pivot"]]
            ряд = разметить(o, h, l, c, a, хаи, лои, cfg, от[символ])
            события[символ] = ряд
            верных = sum(1 for сб in ряд if сб["верен"])
            части.append((верных, len(ряд) - верных))
        всего = sum(n for _, n in ((0, в + л) for в, л in части))
        верных = sum(в for в, _ in части)
        по_монете = [в + л for в, л in части]
        if min(по_монете) < 2 or всего < 16 or всего > 120:
            балл = -1.0
        else:
            балл = верных / всего
        if лучший is None or балл > лучший[0]:
            лучший = (балл, cfg, части, события)
            print(f"{i}/{len(сетка)} {балл:.1%} {cfg} {части}", flush=True)

    балл, cfg, части, события = лучший
    fig, оси = plt.subplots(2, 2, figsize=(16, 9), sharex=False)
    fig.patch.set_facecolor("#0e1116")
    for ось, символ in zip(оси.ravel(), символы):
        o, h, l, c, *_ = рынки[символ]
        старт = len(c) - сутки_баров
        x = np.arange(сутки_баров)
        ось.set_facecolor("#0e1116")
        for i, бар in enumerate(range(старт, len(c))):
            цвет = "#26a69a" if c[бар] >= o[бар] else "#ef5350"
            ось.vlines(i, l[бар], h[бар], color=цвет, linewidth=0.4)
            ось.vlines(i, o[бар], c[бар], color=цвет, linewidth=1.6)
        ряд = события[символ]
        верных = sum(1 for сб in ряд if сб["верен"])
        for сб in ряд:
            xi = сб["i"] - старт
            цвет = "#b9f6ca" if сб["верен"] else "#ff8a80"
            маркер = "^" if сб["вверх"] else "v"
            ось.scatter(xi, сб["вход"], marker=маркер, s=90, color=цвет, edgecolors="white", linewidths=0.6, zorder=5)
            ось.hlines(сб["ур"], max(0, xi - 20), min(сутки_баров - 1, xi + 5), colors="#64b5f6", linewidth=1.2, zorder=4)
        доля = 100.0 * верных / len(ряд) if ряд else 0
        ось.set_title(f"{символ}  пробой {доля:.0f}%  ({верных}/{len(ряд)})", color="white", fontsize=11)
        ось.tick_params(colors="#9aa0a6")
        for сторона in ось.spines.values():
            сторона.set_color("#333")
    fig.suptitle(
        f"Сутки 1m BingX · точность пробоя {балл:.0%} · pivot {cfg['pivot']} тело {cfg['body']} ATR закрытие {cfg['close']} ATR",
        color="white",
    )
    fig.tight_layout()
    путь = __import__("pathlib").Path(__file__).with_name("бектест-сутки.png")
    fig.savefig(путь, dpi=120)
    print("график", путь, flush=True)
    print("ИТОГ", f"{балл:.1%}", cfg, части, flush=True)


if __name__ == "__main__":
    import sys

    if len(sys.argv) > 1 and sys.argv[1] == "сетка":
        main()
    elif len(sys.argv) > 1 and sys.argv[1] == "проверка":
        проверить()
    else:
        сутки()
