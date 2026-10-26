"""
Глубокая проверка кросс-секционного моментума (портфель.py → xs_моментум).
  python исследование/моментум.py
"""
import os
import sys
import itertools
import warnings
import numpy as np
import pandas as pd

warnings.filterwarnings("ignore")
sys.argv = sys.argv[:1]
import importlib.util

spec = importlib.util.spec_from_file_location("портфель", "исследование/портфель.py")
П = importlib.util.module_from_spec(spec)
spec.loader.exec_module(П)
C, R, F = П.C, П.R, П.F


def веса(n, L, k, rb, задержка=0, пропуск=0):
    w = П.xs_моментум(n, L, k, rb, лонг_шорт=True, пропуск=пропуск)
    return w.shift(задержка).fillna(0.0) if задержка else w


def ряд(w, fee=None):
    if fee is not None:
        П.КОМИССИЯ = fee
    r, об = П.прогон(w)
    П.КОМИССИЯ = 0.001
    return r[r.index >= "2020-01-01"], об


def шарп(r):
    return r.mean() / r.std() * np.sqrt(365) if r.std() > 0 else np.nan


def кратко(r):
    к = (1 + r).cumprod()
    return f"шарп {шарп(r):5.2f} · год {к.iloc[-1] ** (365 / len(r)) - 1:+7.1%} · просадка {(к / к.cummax() - 1).min():6.1%}"


тест = lambda r: r[r.index >= "2024-01-01"]
обуч = lambda r: r[r.index < "2024-01-01"]

print("=== 1. Соседи: тест-шарп по n × L (k=5, rb=1) ===")
таб = pd.DataFrame(index=[20, 30, 40, 60], columns=[5, 7, 10, 14, 21, 30], dtype=float)
for n, L in itertools.product(таб.index, таб.columns):
    r, _ = ряд(веса(n, L, 5, 1))
    таб.loc[n, L] = round(шарп(тест(r)), 2)
print(таб.to_string())
print("обучение:")
таб2 = таб.copy()
for n, L in itertools.product(таб.index, таб.columns):
    r, _ = ряд(веса(n, L, 5, 1))
    таб2.loc[n, L] = round(шарп(обуч(r)), 2)
print(таб2.to_string())

база = dict(n=30, L=14, k=5, rb=1)
w = веса(**база)
r, об = ряд(w)
print(f"\n=== 2. База {база}: оборот {об.mean():.2f}/день ===")
print("весь   ", кратко(r)); print("обуч   ", кратко(обуч(r))); print("тест   ", кратко(тест(r)))
for fee in (0.0005, 0.002, 0.003):
    rr, _ = ряд(w, fee)
    print(f"комиссия {fee * 100:.2f}%: тест {кратко(тест(rr))} · весь {кратко(rr)}")

print("\n=== 3. Задержка исполнения на день (сигнал вчерашний) ===")
rr, _ = ряд(веса(**база, задержка=1))
print("тест", кратко(тест(rr)), "· весь", кратко(rr))

print("\n=== 4. Выбросы: без 10 лучших дней / доходы дня монеты обрезаны до ±30% ===")
лучшие = r.nlargest(10)
print("10 лучших дней:", ", ".join(f"{d.date()} {v:+.0%}" for d, v in лучшие.items()))
print("без них:", кратко(r.drop(лучшие.index)))
R_обр = R.clip(-0.3, 0.3)
w_ = w.fillna(0.0)
r_обр = (w_.shift(1).fillna(0) * R_обр.fillna(0)).sum(1) - (w_.shift(1).fillna(0) * F).sum(1) - (w_ - w_.shift(1).fillna(0)).abs().sum(1) * 0.001
print("обрезка ±30%:", кратко(r_обр[r_обр.index >= "2020-01-01"]), "· тест", кратко(тест(r_обр)))

print("\n=== 5. Лонг и шорт ноги по отдельности ===")
for имя, ww in (("лонг", w.clip(lower=0) * 2), ("шорт", w.clip(upper=0) * 2)):
    rr, _ = ряд(ww)
    print(имя, кратко(rr), "· тест", кратко(тест(rr)))

print("\n=== 6. Таргет волатильности 30% годовых (плечо по скользящей 30-дн вол стратегии) ===")
вол = r.rolling(30).std().shift(1) * np.sqrt(365)
плечо = (0.30 / вол).clip(upper=3).fillna(1)
rv = r * плечо
print("весь", кратко(rv), "· тест", кратко(тест(rv)), f"· среднее плечо {плечо.mean():.2f}")

print("\n=== 7. По годам (база) ===")
print(r.groupby(r.index.year).apply(lambda x: f"{(1 + x).prod() - 1:+.0%} шарп {шарп(x):.2f}").to_string())

print("\n=== 8. Месяцы: доля плюсовых, худший ===")
м = (1 + r).groupby(r.index.to_period("M")).prod() - 1
print(f"плюсовых {(м > 0).mean():.0%}, худший {м.min():+.1%} ({м.idxmin()}), лучший {м.max():+.1%}")
r.to_frame("доход").to_csv("данные/бинанс/моментум-база.csv")
