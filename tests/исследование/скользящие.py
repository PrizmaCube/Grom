"""
Пересечение скользящих на SOL и скальп. Правила записаны до просмотра цифр.

Живым считается только то, что в плюсе на каждой из трёх равных третей
и на всём сроке сразу. Счёт в каждой трети стартует заново со 100 USDT.
Сосед — та же схема, но быстрая скользящая отличается не больше чем на 2
или медленная не больше чем на 8. Последнюю треть не используем, чтобы
выбрать победителя из сетки: плато считаем только если сосед тоже
прошёл все три трети.

Комиссии как в демо-кошельке: мейкер 0.02%, тейкер 0.05%.
Риск 1.5% капитала, плечо не выше 5. Вход по пересечению — следующая свеча.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np

ПАПКА = Path(__file__).resolve().parents[2] / "данные" / "исследование"
ИТОГ = ПАПКА / "скользящие.json"
СТАРТ = 100.0
РИСК = 0.015
ПЛЕЧО = 5.0
МЕЙКЕР = 0.0002
ТЕЙКЕР = 0.0005
МАЖОРЫ = {"BTC-USDT", "ETH-USDT", "SOL-USDT", "BNB-USDT", "XRP-USDT"}
МИН_N = {"5m": 25, "15m": 12, "1h": 8, "4h": 4}
ДЕРЖАТЬ_КРЕСТ = {"5m": 48, "15m": 32, "1h": 24, "4h": 10}
ПАРЫ = [
    (8, 21),
    (9, 21),
    (10, 21),
    (8, 26),
    (9, 26),
    (12, 26),
    (12, 34),
    (20, 50),
    (21, 50),
    (21, 55),
    (12, 50),
    (20, 55),
]
ТФЫ = ["5m", "15m", "1h", "4h"]


def скользящая_сумма(x: np.ndarray, n: int) -> np.ndarray:
    cs = np.cumsum(x, dtype=np.float64)
    out = np.full(len(x), np.nan)
    if len(x) < n:
        return out
    хвост = np.concatenate(([0.0], cs[:-n]))
    out[n - 1 :] = cs[n - 1 :] - хвост
    return out


def sma(x: np.ndarray, n: int) -> np.ndarray:
    s = скользящая_сумма(x, n)
    out = np.full(len(x), np.nan)
    m = np.isfinite(s)
    out[m] = s[m] / n
    return out


def ema(x: np.ndarray, n: int) -> np.ndarray:
    a = 2.0 / (n + 1.0)
    out = np.empty(len(x), dtype=np.float64)
    out[0] = x[0]
    for i in range(1, len(x)):
        out[i] = a * x[i] + (1.0 - a) * out[i - 1]
    return out


def atr(h: np.ndarray, l: np.ndarray, c: np.ndarray, n: int = 14) -> np.ndarray:
    prev = np.empty_like(c)
    prev[0] = c[0]
    prev[1:] = c[:-1]
    tr = np.maximum(h - l, np.maximum(np.abs(h - prev), np.abs(l - prev)))
    out = np.full(len(c), np.nan)
    if len(c) <= n:
        return out
    out[n - 1] = float(tr[:n].mean())
    for i in range(n, len(c)):
        out[i] = (out[i - 1] * (n - 1) + tr[i]) / n
    return out


def загрузить(символ: str, тф: str):
    путь = ПАПКА / f"{символ}_{тф}.json"
    if not путь.exists():
        return None
    сырой = json.loads(путь.read_text(encoding="utf-8"))
    arr = np.asarray(сырой, dtype=np.float64)
    if len(arr) < 200:
        return None
    return arr[:, 0], arr[:, 1], arr[:, 2], arr[:, 3], arr[:, 4], arr[:, 5]


def слип(символ: str) -> float:
    return 0.00012 if символ in МАЖОРЫ else 0.00025


def статистика(сделки, множитель=1.0):
    eq = СТАРТ
    пик = СТАРТ
    просадка = 0.0
    побед = 0
    плюс = 0.0
    минус = 0.0
    n = 0
    сумма = 0.0
    for _t, gross, квх, квых, риск in сделки:
        чистый = gross - множитель * (квх + квых)
        доля = max(риск + множитель * (квх + ТЕЙКЕР), 0.002)
        номинал = min(eq * ПЛЕЧО, eq * РИСК / доля)
        if номинал < 5 or eq < 25:
            break
        pnl = номинал * чистый
        eq += pnl
        n += 1
        сумма += чистый
        if pnl > 0:
            побед += 1
            плюс += pnl
        elif pnl < 0:
            минус -= pnl
        пик = max(пик, eq)
        просадка = max(просадка, (пик - eq) / пик if пик else 0.0)
    pf = (плюс / минус) if минус > 1e-9 else (99.0 if плюс > 0 else 0.0)
    return {
        "n": n,
        "wr": round((побед / n) if n else 0.0, 3),
        "pnl": round(eq - СТАРТ, 2),
        "pf": round(pf, 2),
        "dd": round(просадка, 3),
        "средний_ход": round((сумма / n) if n else 0.0, 5),
    }


def границы(t: np.ndarray):
    span = float(t[-1] - t[0])
    return [(float(t[0] + span * i / 3), float(t[0] + span * (i + 1) / 3)) for i in range(3)]


def по_третям(сделки, t):
    куски = []
    for a, b in границы(t):
        кусок = [s for s in сделки if a <= s[0] < b]
        куски.append(статистика(кусок))
    весь = статистика(сделки)
    живой = (
        весь["pnl"] > 0
        and all(к["pnl"] > 0 and к["n"] >= 1 for к in куски)
    )
    return куски, весь, живой


def ок_геометрия(сторона, вход, стоп, тейк):
    if сторона == 1 and not (стоп < вход < тейк):
        return False
    if сторона == -1 and not (тейк < вход < стоп):
        return False
    риск = abs(вход - стоп) / вход
    награда = abs(тейк - вход) / вход
    if риск < 0.0012 or риск > 0.04 or награда < 0.002:
        return False
    return True


def исход_бара(сторона, оп, хай, лоу, вход, стоп, тейк, slip, первая, лимит):
    """Возвращает (цена, причина) или None. Обе цели в одной свече — стоп."""
    if сторона == 1:
        if первая and not лимит:
            оп = вход
        г_стоп = лоу <= стоп
        г_тейк = хай >= тейк
        if оп <= стоп:
            return оп * (1 - slip), "стоп"
        if г_стоп and г_тейк:
            return стоп * (1 - slip), "стоп"
        if г_стоп:
            return стоп * (1 - slip), "стоп"
        if г_тейк:
            return тейк, "тейк"
        return None
    if первая and not лимит:
        оп = вход
    г_стоп = хай >= стоп
    г_тейк = лоу <= тейк
    if оп >= стоп:
        return оп * (1 + slip), "стоп"
    if г_стоп and г_тейк:
        return стоп * (1 + slip), "стоп"
    if г_стоп:
        return стоп * (1 + slip), "стоп"
    if г_тейк:
        return тейк, "тейк"
    return None


def провести(o, h, l, c, t, сигнал, стоп_ур, тейк_ур, тренд, держать, slip, режим, лимит=False, уровень_лимита=None):
    """сигнал известен на закрытии i. Рыночный вход — открытие i+1.
    Для лимита стоп_ур и тейк_ур — доли от цены входа, уровень лимита задан отдельно."""
    n = len(c)
    сделки = []
    i = 0
    while i < n - 2:
        сторона = int(сигнал[i])
        if сторона == 0 or not math.isfinite(стоп_ур[i]):
            i += 1
            continue
        if режим == "скобка" and not math.isfinite(тейк_ур[i]):
            i += 1
            continue
        if лимит:
            if уровень_лимита is None or not math.isfinite(уровень_лимита[i]):
                i += 1
                continue
            лимит_цена = float(уровень_лимита[i])
            нашли = False
            вход_i = i + 1
            край = min(n, i + 4)
            for j in range(i + 1, край):
                if сторона == 1 and l[j] <= лимит_цена:
                    вход_i = j
                    нашли = True
                    break
                if сторона == -1 and h[j] >= лимит_цена:
                    вход_i = j
                    нашли = True
                    break
            if not нашли:
                i += 1
                continue
            оп = float(o[вход_i])
            if сторона == 1:
                вход = оп if оп <= лимит_цена else лимит_цена
            else:
                вход = оп if оп >= лимит_цена else лимит_цена
            комиссия_входа = МЕЙКЕР
        else:
            вход_i = i + 1
            вход = float(o[вход_i] * (1 + slip * сторона))
            комиссия_входа = ТЕЙКЕР
        if режим == "крест":
            ширина = abs(float(стоп_ур[i]))
            стоп = вход - сторона * ширина
            тейк = вход + сторона * abs(вход - стоп) * 3
        elif лимит:
            стоп = вход * (1 - сторона * abs(float(стоп_ур[i])))
            тейк = вход * (1 + сторона * abs(float(тейк_ур[i])))
        else:
            стоп = float(стоп_ур[i])
            тейк = float(тейк_ур[i])
        if not ок_геометрия(сторона, вход, стоп, тейк):
            i += 1
            continue
        риск = abs(вход - стоп) / вход
        конец = min(вход_i + держать, n)
        выход = None
        выход_i = конец - 1
        причина = "время"
        for k in range(вход_i, конец):
            if режим == "крест" and k > вход_i and int(тренд[k - 1]) == -сторона:
                выход = float(o[k] * (1 - slip * сторона))
                выход_i = k
                причина = "крест"
                break
            удар = исход_бара(
                сторона,
                float(o[k]),
                float(h[k]),
                float(l[k]),
                вход,
                стоп,
                тейк if режим == "скобка" else (вход + сторона * 1e9),
                slip,
                k == вход_i,
                лимит,
            )
            if удар is not None and (режим == "скобка" or удар[1] == "стоп"):
                # Лимит исполняется внутри свечи. Тейк в той же свече брать нельзя:
                # максимум мог быть раньше касания лимита.
                if лимит and k == вход_i and удар[1] == "тейк":
                    continue
                выход, причина = удар
                выход_i = k
                break
        if выход is None:
            выход = float(c[выход_i] * (1 - slip * сторона))
            причина = "время"
        gross = сторона * (выход - вход) / вход
        комиссия_выхода = МЕЙКЕР if причина == "тейк" else ТЕЙКЕР
        сделки.append((int(t[вход_i]), gross, комиссия_входа, комиссия_выхода, риск))
        i = выход_i + 1 if выход_i > i else i + 1
    return сделки


def линия(c, вид, n):
    return ema(c, n) if вид == "ema" else sma(c, n)


def сигналы_креста(c, вид, быстрая, медленная, фильтр):
    f = линия(c, вид, быстрая)
    s = линия(c, вид, медленная)
    n = len(c)
    сигнал = np.zeros(n, dtype=np.int8)
    тренд = np.zeros(n, dtype=np.int8)
    прогрев = медленная * 3
    выше = f > s
    тренд[np.isfinite(f) & np.isfinite(s)] = np.where(выше, 1, -1)[np.isfinite(f) & np.isfinite(s)]
    for i in range(max(прогрев, 3), n):
        if not (math.isfinite(f[i]) and math.isfinite(s[i]) and math.isfinite(f[i - 1])):
            continue
        if выше[i] and not выше[i - 1]:
            сторона = 1
        elif (not выше[i]) and выше[i - 1]:
            сторона = -1
        else:
            continue
        if фильтр:
            if сторона == 1 and not (s[i] > s[i - 3]):
                continue
            if сторона == -1 and not (s[i] < s[i - 3]):
                continue
        сигнал[i] = сторона
    return сигнал, тренд


def карточка(имя, символ, тф, сделки, t, доп):
    куски, весь, живой = по_третям(сделки, t)
    дни = round(float(t[-1] - t[0]) / 86_400_000, 1)
    порог = МИН_N[тф]
    прошло = живой and all(к["n"] >= порог for к in куски)
    return {
        "имя": имя,
        "символ": символ,
        "тф": тф,
        "дни": дни,
        "трети": куски,
        "весь": весь,
        "прошло": прошло,
        **доп,
    }


def сетка_sol(символ="SOL-USDT"):
    ряды = []
    for тф in ТФЫ:
        данные = загрузить(символ, тф)
        if данные is None:
            continue
        t, o, h, l, c, _v = данные
        a = atr(h, l, c, 14)
        slip = слип(символ)
        for вид in ("ema", "sma"):
            кэш = {}
            for быстрая, медленная in ПАРЫ:
                кэш[(быстрая, медленная, False)] = сигналы_креста(c, вид, быстрая, медленная, False)
                кэш[(быстрая, медленная, True)] = сигналы_креста(c, вид, быстрая, медленная, True)
            for быстрая, медленная in ПАРЫ:
                for фильтр in (False, True):
                    сигнал, тренд = кэш[(быстрая, медленная, фильтр)]
                    стоп_шир = np.where(np.isfinite(a), 2.0 * a, np.nan)
                    тейк = np.where(сигнал != 0, c + сигнал * 2.0 * a, np.nan)
                    стоп_абс = np.where(сигнал != 0, c - сигнал * 1.0 * a, np.nan)
                    варианты = {
                        "разворот": провести(
                            o, h, l, c, t, сигнал, стоп_шир, тейк, тренд, ДЕРЖАТЬ_КРЕСТ[тф], slip, "крест"
                        ),
                        "тейк2_стоп1": провести(
                            o, h, l, c, t, сигнал, стоп_абс, тейк, тренд, ДЕРЖАТЬ_КРЕСТ[тф], slip, "скобка"
                        ),
                    }
                    for выход, сделки in варианты.items():
                        доп = {
                            "вид": вид,
                            "быстрая": быстрая,
                            "медленная": медленная,
                            "фильтр": фильтр,
                            "выход": выход,
                        }
                        имя = f"{вид.upper()} {быстрая}/{медленная} {'наклон' if фильтр else 'без фильтра'} {выход}"
                        ряды.append(карточка(имя, символ.replace("-USDT", ""), тф, сделки, t, доп))
    return ряды


def сосед(a, b) -> bool:
    ключи = ("вид", "тф", "фильтр", "выход", "символ")
    if any(a[k] != b[k] for k in ключи):
        return False
    df = abs(a["быстрая"] - b["быстрая"])
    ds = abs(a["медленная"] - b["медленная"])
    if df == 0 and ds == 0:
        return False
    return df <= 2 and ds <= 8


def скальп_отказ(o, h, l, c, t, slip, тф):
    """Откат к EMA21: тень проколола полосу и свеча закрылась обратно. Тейк — сама средняя."""
    n = len(c)
    e = ema(c, 21)
    a = atr(h, l, c, 14)
    сигнал = np.zeros(n, dtype=np.int8)
    стоп = np.full(n, np.nan)
    тейк = np.full(n, np.nan)
    держать = 8 if тф == "5m" else 6
    for i in range(60, n):
        if not (math.isfinite(e[i]) and math.isfinite(a[i]) and a[i] > 0):
            continue
        if a[i] / c[i] < 0.0018:
            continue
        диапазон = h[i] - l[i]
        if диапазон <= 0:
            continue
        низ = e[i] - 0.8 * a[i]
        верх = e[i] + 0.8 * a[i]
        if l[i] <= низ and c[i] > низ and c[i] > o[i] and (min(o[i], c[i]) - l[i]) >= 0.35 * диапазон:
            сигнал[i] = 1
            стоп[i] = l[i] - 0.1 * a[i]
            тейк[i] = e[i]
        elif h[i] >= верх and c[i] < верх and c[i] < o[i] and (h[i] - max(o[i], c[i])) >= 0.35 * диапазон:
            сигнал[i] = -1
            стоп[i] = h[i] + 0.1 * a[i]
            тейк[i] = e[i]
    return провести(o, h, l, c, t, сигнал, стоп, тейк, сигнал, держать, slip, "скобка")


def скальп_импульс(o, h, l, c, t, slip, тф):
    """Пересечение EMA 8/21 только по наклону медленной. Тейк 0.35%, стоп 0.22%."""
    n = len(c)
    сигнал, _тренд = сигналы_креста(c, "ema", 8, 21, True)
    a = atr(h, l, c, 14)
    стоп = np.full(n, np.nan)
    тейк = np.full(n, np.nan)
    for i in range(n):
        if сигнал[i] == 0 or not math.isfinite(a[i]):
            continue
        if a[i] / c[i] < 0.0015:
            сигнал[i] = 0
            continue
        стоп[i] = c[i] - сигнал[i] * c[i] * 0.0022
        тейк[i] = c[i] + сигнал[i] * c[i] * 0.0035
    держать = 12 if тф == "5m" else 8
    return провести(o, h, l, c, t, сигнал, стоп, тейк, сигнал, держать, slip, "скобка")


def скальп_лимит(o, h, l, c, t, slip, тф):
    """В тренде EMA8/21 лимит на EMA21. Тейк 0.40% от входа, стоп 0.25%. Ждём 3 свечи."""
    n = len(c)
    f = ema(c, 8)
    s = ema(c, 21)
    a = atr(h, l, c, 14)
    сигнал = np.zeros(n, dtype=np.int8)
    уровень = np.full(n, np.nan)
    for i in range(70, n):
        if not (math.isfinite(a[i]) and a[i] > 0 and math.isfinite(s[i])):
            continue
        отношение = a[i] / c[i]
        if отношение < 0.0015 or отношение > 0.012:
            continue
        if f[i] > s[i] and s[i] > s[i - 3] and c[i] > s[i]:
            сигнал[i] = 1
            уровень[i] = s[i]
        elif f[i] < s[i] and s[i] < s[i - 3] and c[i] < s[i]:
            сигнал[i] = -1
            уровень[i] = s[i]
    нули = np.zeros(n)
    стоп = np.full(n, 0.0025)
    тейк = np.full(n, 0.0040)
    держать = 10 if тф == "5m" else 6
    return провести(
        o, h, l, c, t, сигнал, стоп, тейк, нули, держать, slip, "скобка", лимит=True, уровень_лимита=уровень
    )


def монеты():
    имена = sorted({p.name.split("_")[0] for p in ПАПКА.glob("*-USDT_15m.json")})
    return имена


def короче(ряд):
    return {
        "имя": ряд["имя"],
        "символ": ряд["символ"],
        "тф": ряд["тф"],
        "дни": ряд["дни"],
        "трети": ряд["трети"],
        "весь": ряд["весь"],
        "вид": ряд.get("вид"),
        "быстрая": ряд.get("быстрая"),
        "медленная": ряд.get("медленная"),
        "фильтр": ряд.get("фильтр"),
        "выход": ряд.get("выход"),
    }


def main():
    ряды = сетка_sol()
    живые = [r for r in ряды if r["прошло"]]
    плато = []
    for r in живые:
        if any(сосед(r, q) for q in живые if q is not r):
            плато.append(короче(r))
    классика = [
        r
        for r in ряды
        if (r["вид"], r["быстрая"], r["медленная"], r["фильтр"])
        in {("ema", 9, 21, False), ("sma", 20, 50, False), ("ema", 9, 21, True), ("sma", 20, 50, True)}
    ]
    скальпы = []
    правила = {
        "отказ к EMA21": скальп_отказ,
        "импульс EMA8/21": скальп_импульс,
        "лимит на EMA21": скальп_лимит,
    }
    счёт = {имя: {"монет": 0, "все_трети": 0, "с_порогом": 0} for имя in правила}
    примеры = []
    for символ in монеты():
        for тф in ("5m", "15m"):
            данные = загрузить(символ, тф)
            if данные is None:
                continue
            t, o, h, l, c, _v = данные
            slip = слип(символ)
            for имя, фн in правила.items():
                сделки = фн(o, h, l, c, t, slip, тф)
                ряд = карточка(имя, символ.replace("-USDT", ""), тф, сделки, t, {})
                счёт[имя]["монет"] += 1
                куски = ряд["трети"]
                if all(к["pnl"] > 0 and к["n"] >= 1 for к in куски) and ряд["весь"]["pnl"] > 0:
                    счёт[имя]["все_трети"] += 1
                if ряд["прошло"]:
                    счёт[имя]["с_порогом"] += 1
                if символ == "SOL-USDT":
                    примеры.append(короче(ряд))
    отчёт = {
        "классика_sol": [короче(r) for r in классика],
        "сетка": {
            "прогонов": len(ряды),
            "все_трети_и_порог": len(живые),
            "плато": len(плато),
            "правила": плато[:20],
        },
        "скальп_sol": примеры,
        "скальп_счёт": счёт,
    }
    ИТОГ.write_text(json.dumps(отчёт, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        json.dumps(
            {
                "прогонов": len(ряды),
                "живых": len(живые),
                "плато": len(плато),
                "скальп": счёт,
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
