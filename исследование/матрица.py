"""Часовые свечи Binance → бинарная матрица для TS-бэктеста: часы × монеты, закрытие и оборот в USDT."""
import glob, json, os
import numpy as np, pandas as pd
c, qv = {}, {}
for ф in glob.glob("данные/бинанс/klines-1h/*.csv"):
    д = pd.read_csv(ф, header=None, usecols=[0, 4, 7])
    д = д[pd.to_numeric(д[0], errors="coerce").notna()]
    t = д[0].astype("int64").values
    s = os.path.basename(ф)[:-4]
    c[s] = pd.Series(д[4].astype(float).values, index=t).groupby(level=0).last()
    qv[s] = pd.Series(д[7].astype(float).values, index=t).groupby(level=0).last()
C = pd.DataFrame(c).sort_index(); Q = pd.DataFrame(qv).reindex(index=C.index, columns=C.columns)
полный = np.arange(C.index[0], C.index[-1] + 1, 3_600_000)
C = C.reindex(полный); Q = Q.reindex(полный)
символы = [ (s[:-4] + "-USDT") for s in C.columns ]
os.makedirs("данные/матрица", exist_ok=True)
C.T.values.astype("<f8").tofile("данные/матрица/c.bin")
Q.T.values.astype("<f8").tofile("данные/матрица/qv.bin")
json.dump({"часы0": int(полный[0]), "часов": len(полный), "символы": символы}, open("данные/матрица/мета.json", "w"))
# Фандинг по часам начисления: {символ: {t: ставка}}
ф = {}
for файл in glob.glob("данные/бинанс/funding/*.csv"):
    s = os.path.basename(файл)[:-4]
    if s not in c: continue
    д = pd.read_csv(файл, header=None)
    t = (pd.to_numeric(д.iloc[:, 0], errors="coerce") // 3_600_000 * 3_600_000).astype("Int64")
    r = pd.to_numeric(д.iloc[:, -1], errors="coerce")
    ф[s[:-4] + "-USDT"] = {int(a): float(b) for a, b in zip(t, r) if pd.notna(a) and pd.notna(b)}
json.dump(ф, open("данные/матрица/фандинг.json", "w"))
print(C.shape, len(ф))
