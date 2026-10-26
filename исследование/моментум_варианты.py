"""Варианты моментума: ансамбль окон, веса по волатильности, фильтр режима BTC."""
import sys, warnings, importlib.util
import numpy as np, pandas as pd
warnings.filterwarnings("ignore"); sys.argv = sys.argv[:1]
spec = importlib.util.spec_from_file_location("п", "исследование/портфель.py"); П = importlib.util.module_from_spec(spec); spec.loader.exec_module(П)
C, R = П.C, П.R

def шарп(r): return r.mean() / r.std() * np.sqrt(365)
def кратко(r):
    к = (1 + r).cumprod()
    return f"шарп {шарп(r):5.2f} год {к.iloc[-1] ** (365 / len(r)) - 1:+7.1%} просадка {(к / к.cummax() - 1).min():6.1%}"
def показать(имя, w):
    r, об = П.прогон(w); r = r[r.index >= "2020-01-01"]
    print(f"{имя:42s} весь {кратко(r)} | тест {кратко(r[r.index >= '2024-01-01'])} | об {об.mean():.2f}")
    return r

def xs(n, L, k, вол=False):
    w = П.xs_моментум(n, L, k, 1)
    if вол:
        σ = R.rolling(30, min_periods=15).std()
        w = П.нормировать((w / σ).replace([np.inf, -np.inf], 0).fillna(0))
    return w

база = показать("база n30 L14 k5", xs(30, 14, 5))
анс = sum(xs(30, L, 5) for L in (7, 14, 21, 30)) / 4
показать("ансамбль L 7/14/21/30, n30 k5", анс)
анс20 = sum(xs(20, L, 5) for L in (7, 14, 21, 30)) / 4
показать("ансамбль L 7/14/21/30, n20 k5", анс20)
показать("ансамбль n30, k3", sum(xs(30, L, 3) for L in (7, 14, 21, 30)) / 4)
показать("ансамбль n30, k8", sum(xs(30, L, 8) for L in (7, 14, 21, 30)) / 4)
показать("база, веса 1/вол", xs(30, 14, 5, вол=True))
показать("ансамбль, веса 1/вол", sum(xs(30, L, 5, вол=True) for L in (7, 14, 21, 30)) / 4)
# Фильтр режима: когда BTC ниже 50-дневной средней, лонг-нога урезана вдвое (шорт оставлен).
btc_ниже = (C["BTCUSDT"] < C["BTCUSDT"].rolling(50).mean())
w = анс.copy(); w[btc_ниже.values] = w[btc_ниже.values].where(w[btc_ниже.values] < 0, w[btc_ниже.values] * 0.5)
показать("ансамбль + режим BTC (лонг×0.5 ниже MA50)", П.нормировать(w) * w.abs().sum(1).clip(upper=1).values[:, None] / w.abs().sum(1).replace(0, 1).values[:, None] if False else w)
