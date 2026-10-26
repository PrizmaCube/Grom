"""Капитал на 8 частей, каждая ребалансируется раз в сутки в свой час (0,3,…,21 UTC), вход через 1 час."""
import os, sys, warnings, importlib.util
import numpy as np, pandas as pd
warnings.filterwarnings("ignore")
def загрузить(fee):
    os.environ["FEE"] = str(fee)
    spec = importlib.util.spec_from_file_location("ч", "исследование/моментум_час.py")
    м = importlib.util.module_from_spec(spec)
    import io, contextlib
    with contextlib.redirect_stdout(io.StringIO()):
        м.__name__ = "ч"
        src = open("исследование/моментум_час.py", encoding="utf8").read().split('print(f"монет')[0]
        exec(compile(src, "моментум_час", "exec"), м.__dict__)
    return м
def шарп(r): return r.mean() / r.std() * np.sqrt(365)
def кратко(r):
    к = (1 + r).cumprod()
    return f"шарп {шарп(r):5.2f} год {к.iloc[-1] ** (365 / len(r)) - 1:+7.1%} просадка {(к / к.cummax() - 1).min():6.1%}"
for fee in (0.001, 0.002):
    м = загрузить(fee)
    for L in (14, 21):
        части = [м.прогон(H, 1, L=L) for H in range(0, 24, 3)]
        r = pd.concat(части, axis=1).mean(axis=1)
        т = r[r.index >= "2024-01-01"]; о = r[r.index < "2024-01-01"]
        print(f"комиссия {fee*100:.1f}% L{L}: весь {кратко(r)} | обуч {кратко(о)} | тест {кратко(т)}")
        if fee == 0.001 and L == 14:
            print(r.groupby(r.index.year).apply(lambda x: f"{(1 + x).prod() - 1:+.0%}").to_dict())
            мес = (1 + r).groupby(r.index.to_period("M")).prod() - 1
            print(f"месяцев в плюсе {(мес > 0).mean():.0%}, худший {мес.min():+.1%}")
            r.to_frame("доход").to_csv("данные/бинанс/моментум-транши.csv")
