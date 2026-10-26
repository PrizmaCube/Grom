"""
Проверка моментума на часовых свечах: «сутки» начинаются в час H (0–23 UTC), вход через `задержка` часов после сигнала.
Если эффект держится при любой границе суток и при входе через 1–2 часа — он не артефакт 00:00 и исполним.
  python исследование/моментум_час.py
"""
import glob
import os
import warnings
import numpy as np
import pandas as pd

warnings.filterwarnings("ignore")
FEE = float(os.environ.get("FEE", "0.001"))

кэш = "данные/бинанс/часы.pkl"
if os.path.exists(кэш):
    CH = pd.read_pickle(кэш)
else:
    ряды = {}
    for ф in glob.glob("данные/бинанс/klines-1h/*.csv"):
        д = pd.read_csv(ф, header=None, usecols=[0, 4])
        д = д[pd.to_numeric(д[0], errors="coerce").notna()]
        t = pd.to_datetime(д[0].astype("int64"), unit="ms")
        ряды[os.path.basename(ф)[:-4]] = pd.Series(д[4].astype(float).values, index=t).groupby(level=0).last()
    CH = pd.DataFrame(ряды).sort_index()
    CH = CH.asfreq("h")
    pd.to_pickle(CH, кэш)

П = pd.read_pickle("данные/бинанс/панель.pkl")
QV = П["qv"].reindex(columns=CH.columns)
F = П["f"].reindex(columns=CH.columns).fillna(0.0)
ранг_об = QV.rolling(30, min_periods=20).mean().rank(axis=1, ascending=False)
возраст = П["c"].reindex(columns=CH.columns).notna().cumsum()


def прогон(H, задержка, n=30, L=14, k=5):
    дни = pd.date_range(CH.index[0].normalize() + pd.Timedelta(days=1), CH.index[-1].normalize() - pd.Timedelta(days=1), freq="D")
    T = дни + pd.Timedelta(hours=H)
    S = CH.reindex(T)                                      # цены сигнала
    P = CH.reindex(T + pd.Timedelta(hours=задержка))       # цены исполнения
    S.index = P.index = дни
    # Вселенная по обороту за прошлые полные сутки (до дня сигнала).
    м = (ранг_об.shift(1).reindex(дни) <= n) & (возраст.shift(1).reindex(дни) >= 60) & S.notna() & P.notna()
    доход = (S / S.shift(L) - 1).where(м)
    ранг = доход.rank(axis=1, ascending=False)
    кол = м.sum(axis=1)
    w = (ранг <= k).astype(float) - (ранг > кол.values[:, None] - k).astype(float).where(м, 0)
    w = w.where(м, 0)
    w = w.div(w.abs().sum(axis=1).replace(0, np.nan), axis=0).fillna(0)
    r_цены = (P.shift(-1) / P - 1).fillna(0)               # держим от исполнения d до исполнения d+1
    r = (w * r_цены).sum(axis=1) - (w * F.shift(-1).reindex(дни).fillna(0)).sum(axis=1) - (w - w.shift(1).fillna(0)).abs().sum(axis=1) * FEE
    return r[r.index >= "2020-03-01"]


def шарп(r):
    return r.mean() / r.std() * np.sqrt(365)


print(f"монет {CH.shape[1]}, часов {CH.shape[0]}, комиссия {FEE * 100:.2f}%")
стр = []
for H in range(0, 24, 3):
    for зад in (0, 1, 2, 3):
        r = прогон(H, зад)
        тест = r[r.index >= "2024-01-01"]
        обуч = r[r.index < "2024-01-01"]
        к = (1 + r).cumprod()
        стр.append({"час": H, "задержка": зад, "обуч_шарп": шарп(обуч), "тест_шарп": шарп(тест),
                    "тест_год": (1 + тест).prod() ** (365 / len(тест)) - 1, "просадка": (к / к.cummax() - 1).min()})
т = pd.DataFrame(стр)
pd.set_option("display.width", 200)
print(т.round(2).to_string(index=False))
print("\nсредний тест-шарп по задержке:", т.groupby("задержка")["тест_шарп"].mean().round(2).to_dict())
print("средний обуч-шарп по задержке:", т.groupby("задержка")["обуч_шарп"].mean().round(2).to_dict())
