"""Что вообще предсказуемо после пробоя: размах движения или его направление?
  python исследование/ml_диагноз.py данные/пробой/ml-5-oos.pkl"""
import sys, json, os
import numpy as np, pandas as pd, lightgbm as lgb
from sklearn.metrics import roc_auc_score
д = pd.read_pickle(sys.argv[1]).reset_index(drop=True)
П = [к for к in д.columns[д.columns.get_loc("типУровня") + 1 :] if ":" not in к and к not in ("час", "i")]
H = 60
дв, разм = np.full(len(д), np.nan), np.full(len(д), np.nan)
for с, гр in д.groupby("символ"):
    s = json.load(open(os.path.join("данные", "свечи", f"{с}.json"), encoding="utf8"))
    c = np.array([b["c"] for b in s]); h = np.array([b["h"] for b in s]); l = np.array([b["l"] for b in s])
    for idx, i, в in zip(гр.index, гр.i, гр.вверх):
        if i + H >= len(c): continue
        з = 1 if в else -1
        дв[idx] = з * (c[i + H] - c[i]) / c[i] * 100
        разм[idx] = (h[i+1:i+H+1].max() - l[i+1:i+H+1].min()) / c[i] * 100
ok = ~np.isnan(дв)
д = д[ok].reset_index(drop=True); дв = дв[ok]; разм = разм[ok]
цели = {"направление: через 60 мин цена по ходу пробоя": (дв > 0).astype(int),
        "размах: за 60 мин диапазон > медианы": (разм > np.median(разм)).astype(int)}
t = д.t.values; гр = np.quantile(t, 0.6)
for имя, y in цели.items():
    тр, тс = t < гр - 86_400_000, t >= гр
    м = lgb.train(dict(objective="binary", learning_rate=0.05, num_leaves=15, min_data_in_leaf=100, verbose=-1), lgb.Dataset(д.loc[тр, П].values, y[тр]), 200)
    print(f"{имя}: доля {y[тс].mean()*100:.1f}%, AUC на отложенных 40% = {roc_auc_score(y[тс], м.predict(д.loc[тс, П].values)):.3f}")
