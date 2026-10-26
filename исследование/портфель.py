"""
Портфельный бэктест на дневках Binance USDⓈ-M (2019→сейчас, с делистнутыми монетами).
Сигнал — на закрытии дня d по данным ≤ d; позиция держится весь день d+1 (вход по закрытию d).
Расходы: комиссия+проскальзывание с оборота (КОМИССИЯ за единицу оборота) и фактический фандинг по монете.
Вселенная дня — топ-N по среднему обороту за 30 дней (только прошлое).

  python исследование/портфель.py            — перебор семейств стратегий: обучение 2020–2023, тест 2024→
"""
import glob
import os
import sys
import itertools
import numpy as np
import pandas as pd

КОМИССИЯ = float(os.environ.get("FEE", "0.001"))  # 0.05% тейкер + 0.05% проскальзывание на каждую единицу оборота
ГРАНИЦА = pd.Timestamp(os.environ.get("SPLIT", "2024-01-01"))


def загрузить():
    кэш = "данные/бинанс/панель.pkl"
    if os.path.exists(кэш):
        return pd.read_pickle(кэш)
    закр, обор, мин, макс = {}, {}, {}, {}
    for ф in glob.glob("данные/бинанс/klines-1d/*.csv"):
        с = os.path.basename(ф)[:-4]
        д = pd.read_csv(ф, header=None, usecols=[0, 2, 3, 4, 7])
        д.columns = ["t", "h", "l", "c", "qv"]
        д = д[pd.to_numeric(д["t"], errors="coerce").notna()]
        д["t"] = pd.to_datetime(д["t"].astype("int64"), unit="ms").dt.normalize()
        д = д.drop_duplicates("t").set_index("t").astype(float)
        закр[с], обор[с], мин[с], макс[с] = д["c"], д["qv"], д["l"], д["h"]
    фанд = {}
    for ф in glob.glob("данные/бинанс/funding/*.csv"):
        с = os.path.basename(ф)[:-4]
        д = pd.read_csv(ф, header=None)
        # Колонки: calc_time, [funding_interval_hours,] last_funding_rate — ставка всегда последняя.
        t = pd.to_datetime(pd.to_numeric(д.iloc[:, 0], errors="coerce"), unit="ms")
        r = pd.to_numeric(д.iloc[:, -1], errors="coerce")
        s = pd.Series(r.values, index=t).dropna()
        фанд[с] = s.groupby(s.index.normalize()).sum()
    панель = {
        "c": pd.DataFrame(закр).sort_index(),
        "qv": pd.DataFrame(обор).sort_index(),
        "l": pd.DataFrame(мин).sort_index(),
        "h": pd.DataFrame(макс).sort_index(),
        "f": pd.DataFrame(фанд).sort_index(),
    }
    панель["f"] = панель["f"].reindex(index=панель["c"].index, columns=панель["c"].columns).fillna(0.0)
    pd.to_pickle(панель, кэш)
    return панель


П = загрузить()
C = П["c"]
R = C.pct_change(fill_method=None)              # доход дня d (закрытие d-1 → d)
F = П["f"]                                       # фандинг, начисленный за день d (лонг платит при >0)
QV = П["qv"]
возраст = C.notna().cumsum()


def вселенная(n):
    """Маска: монета в топ-n по обороту за прошлые 30 дней, торгуется ≥ 60 дней, есть цена сегодня."""
    ср = QV.rolling(30, min_periods=20).mean()
    ранг = ср.rank(axis=1, ascending=False)
    return (ранг <= n) & (возраст >= 60) & C.notna()


def прогон(веса):
    """веса[d] — позиция на день d+1. Возвращает дневной ряд дохода портфеля после расходов."""
    w = веса.fillna(0.0)
    w_вчера = w.shift(1).fillna(0.0)               # позиция, державшаяся в день d
    грязный = (w_вчера * R.fillna(0.0)).sum(1)
    фандинг = (w_вчера * F).sum(1)                 # лонг при положительной ставке платит
    оборот = (w - w_вчера).abs().sum(1)
    return грязный - фандинг - оборот * КОМИССИЯ, оборот


def метрики(r):
    r = r.dropna()
    r = r[r.index >= "2020-01-01"]
    if len(r) < 30 or r.std() == 0:
        return {}
    год = 365
    кривая = (1 + r).cumprod()
    пр = (кривая / кривая.cummax() - 1).min()
    лет = len(r) / год
    return {
        "доход_год": кривая.iloc[-1] ** (1 / лет) - 1,
        "шарп": r.mean() / r.std() * np.sqrt(год),
        "просадка": пр,
        "дней": len(r),
    }


def по_периодам(r):
    out = {}
    for имя, м in (("обучение", r.index < ГРАНИЦА), ("тест", r.index >= ГРАНИЦА)):
        out[имя] = метрики(r[м])
    for год in range(2020, 2027):
        x = r[r.index.year == год]
        out[str(год)] = (1 + x).prod() - 1 if len(x) else np.nan
    return out


def нормировать(w, валовая=1.0):
    s = w.abs().sum(1).replace(0, np.nan)
    return w.div(s, axis=0).mul(валовая).fillna(0.0)


def вол(окно=30):
    return R.rolling(окно, min_periods=15).std()


# ——— Семейства стратегий ———

def xs_моментум(n, L, k, ребаланс, лонг_шорт=True, пропуск=0):
    м = вселенная(n)
    доход = C.shift(пропуск) / C.shift(L + пропуск) - 1
    s = доход.where(м)
    ранг = s.rank(axis=1, ascending=False)
    кол = м.sum(1)
    w = (ранг <= k).astype(float)
    if лонг_шорт:
        w = w - (ранг > кол.values[:, None] - k).astype(float).where(м, 0)
    w = нормировать(w.where(м, 0))
    return w.iloc[::ребаланс].reindex(w.index).ffill()


def xs_реверсия(n, L, k, ребаланс):
    return -xs_моментум(n, L, k, ребаланс)


def ts_моментум(n, L, только_лонг=False, вол_таргет=True):
    м = вселенная(n)
    доход = C / C.shift(L) - 1
    знак = np.sign(доход).where(м, 0)
    if только_лонг:
        знак = знак.clip(lower=0)
    w = знак / вол() if вол_таргет else знак
    return нормировать(w.replace([np.inf, -np.inf], 0).fillna(0))


def фандинг_кэрри(n, L, k, ребаланс):
    """Шорт самых «дорогих» по фандингу, лонг самых дешёвых: платят нам, а не мы."""
    м = вселенная(n)
    ср = F.rolling(L, min_periods=max(1, L // 2)).mean().where(м)
    ранг = ср.rank(axis=1, ascending=False)
    кол = м.sum(1)
    w = -(ранг <= k).astype(float) + (ранг > кол.values[:, None] - k).astype(float).where(м, 0)
    w = нормировать(w.where(м, 0))
    return w.iloc[::ребаланс].reindex(w.index).ffill()


def шорт_листингов(от_дня, до_дня, мин_оборот_млн, ребаланс=1):
    """Шорт монет, которым от_дня..до_дня дней с листинга на фьючерсах, при обороте ≥ мин_оборот_млн $/день."""
    ср = QV.rolling(7, min_periods=3).mean()
    # Настоящий листинг, а не начало архива: монета появилась позже чем через 60 дней после первой даты данных.
    первый = C.apply(lambda x: x.first_valid_index())
    новые = первый > C.index[0] + pd.Timedelta(days=60)
    м = (возраст >= от_дня) & (возраст <= до_дня) & C.notna() & (ср >= мин_оборот_млн * 1e6) & новые.values[None, :]
    w = -нормировать(м.astype(float))
    return w.iloc[::ребаланс].reindex(w.index).ffill().where(C.notna(), 0)


def btc_тренд(L, только_лонг=True):
    w = pd.DataFrame(0.0, index=C.index, columns=C.columns)
    for с in ("BTCUSDT", "ETHUSDT"):
        ma = C[с].rolling(L).mean()
        сиг = (C[с] > ma).astype(float) if только_лонг else np.sign(C[с] - ma)
        w[с] = сиг * 0.5
    return w


if __name__ == "__main__":
    print(f"монет {C.shape[1]}, дней {C.shape[0]}, {C.index[0].date()} → {C.index[-1].date()}, комиссия {КОМИССИЯ * 100:.2f}% на оборот")
    строки = []

    def записать(имя, параметры, w):
        r, оборот = прогон(w)
        п = по_периодам(r)
        if not п["обучение"] or not п["тест"]:
            return
        строки.append({"стратегия": имя, **параметры,
                       "об_шарп": п["обучение"]["шарп"], "об_год": п["обучение"]["доход_год"], "об_просадка": п["обучение"]["просадка"],
                       "тест_шарп": п["тест"]["шарп"], "тест_год": п["тест"]["доход_год"], "тест_просадка": п["тест"]["просадка"],
                       "оборот": оборот.mean(), **{г: п[г] for г in map(str, range(2020, 2027))}})

    for n, L, k, rb in itertools.product([30, 60, 100], [3, 7, 14, 30, 60], [3, 5, 10], [1, 3, 7]):
        записать("xs_моментум", dict(n=n, L=L, k=k, rb=rb), xs_моментум(n, L, k, rb))
        записать("xs_моментум_лонг", dict(n=n, L=L, k=k, rb=rb), xs_моментум(n, L, k, rb, лонг_шорт=False))
        записать("xs_реверсия", dict(n=n, L=L, k=k, rb=rb), xs_реверсия(n, L, k, rb))
    for n, L, k, rb in itertools.product([30, 60, 100], [1, 3, 7, 14], [3, 5, 10], [1, 3, 7]):
        записать("фандинг_кэрри", dict(n=n, L=L, k=k, rb=rb), фандинг_кэрри(n, L, k, rb))
    for n, L, лонг in itertools.product([10, 30, 60], [7, 14, 30, 60, 100], [False, True]):
        записать("ts_моментум" + ("_лонг" if лонг else ""), dict(n=n, L=L), ts_моментум(n, L, лонг))
    for а, б, об in itertools.product([1, 3, 7], [14, 30, 60, 90], [1, 5, 20]):
        записать("шорт_листингов", dict(от=а, до=б, оборот=об), шорт_листингов(а, б, об))
    for L, лонг in itertools.product([20, 50, 100, 200], [True, False]):
        записать("btc_тренд" + ("_лонг" if лонг else ""), dict(L=L), btc_тренд(L, лонг))

    т = pd.DataFrame(строки)
    т.to_csv("данные/бинанс/перебор.csv", index=False)
    pd.set_option("display.width", 260)
    pd.set_option("display.max_columns", 30)
    for имя, г in т.groupby("стратегия"):
        лучшие = г.sort_values("об_шарп", ascending=False).head(3)
        print(f"\n=== {имя}: конфигураций {len(г)}, с шарпом>0 на тесте {(г['тест_шарп'] > 0).mean() * 100:.0f}%, медиана тест-шарпа {г['тест_шарп'].median():.2f}")
        print(лучшие.drop(columns=["стратегия"]).round(3).to_string(index=False))
