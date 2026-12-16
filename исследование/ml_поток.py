"""
Даёт ли поток ордеров / позиционирование (OI, long/short, taker-дельта, фандинг) направление пробоя?
  python исследование/ml_поток.py данные/пробой/ml-5-oos.pkl [данные/пробой/ml-15-oos.pkl ...]
Признаки потока — только по данным, закрытым до момента решения (закрытие сигнальной свечи):
  1m taker (Binance): бары, открытые не позже T − 1 мин; метрики 5m: снимки не позже T − 5 мин (запас на публикацию);
  фандинг: последнее начисление ≤ T.
Направленные признаки умножены на сторону пробоя (+ значит «поток за пробой»).
Сравнение walk-forward (шаг 7 дней, зазор 1 день): свечи / свечи+поток / только поток.
"""
import json
import os
import sys
import warnings

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score

warnings.filterwarnings("ignore")
ДЕНЬ = 86_400_000
ПОТОК = os.path.join("данные", "поток")


def загрузить(м):
    мет = pd.read_csv(os.path.join(ПОТОК, f"{м}-metrics.csv")).dropna().sort_values("t").drop_duplicates("t")
    тк = pd.read_csv(os.path.join(ПОТОК, f"{м}-taker.csv")).sort_values("t").drop_duplicates("t")
    фн = pd.read_csv(os.path.join(ПОТОК, f"{м}-funding.csv")).sort_values("t")
    return мет, тк, фн


def признаки_потока(д):
    out = pd.DataFrame(index=д.index, dtype=float)
    for м, гр in д.groupby("символ"):
        try:
            мет, тк, фн = загрузить(м)
        except FileNotFoundError:
            continue
        T = (гр.t + гр.tf * 60_000).values  # момент решения
        з = np.where(гр.вверх.values == 1, 1.0, -1.0)
        # taker 1m
        tt, v, vb = тк.t.values, тк.v.values.astype(float), тк.vBuy.values.astype(float)
        дельта = 2 * vb - v
        cs_d, cs_v = np.concatenate([[0], np.cumsum(дельта)]), np.concatenate([[0], np.cumsum(v)])
        k = np.searchsorted(tt, T - 60_000, side="right")  # число баров, открытых ≤ T−1мин
        def окно(n):
            a = np.clip(k - n, 0, None)
            return cs_d[k] - cs_d[a], cs_v[k] - cs_v[a]
        ок = k > 1440
        d1440, v1440 = окно(1440)
        средV = np.where(v1440 > 0, v1440 / 1440, np.nan)
        for n in (1, 5, 15, 60, 240):
            d_, v_ = окно(n)
            out.loc[гр.index, f"дельта{n}"] = np.where(ок & (v_ > 0), з * d_ / np.maximum(v_, 1e-12), np.nan)
        for n in (15, 60):
            d_, _ = окно(n)
            out.loc[гр.index, f"cvd{n}"] = np.where(ок, з * d_ / (средV * n), np.nan)
        _, v5 = окно(5)
        out.loc[гр.index, "объёмБин5"] = np.where(ок, v5 / 5 / средV, np.nan)
        # метрики 5m
        mt = мет.t.values
        j = np.searchsorted(mt, T - 5 * 60_000, side="right") - 1
        def м_(кол, сдвиг=0):
            jj = j - сдвиг
            x = мет[кол].values.astype(float)
            return np.where((jj >= 0) & (j >= 0) & (mt[np.clip(j, 0, None)] > T - 30 * 60_000), x[np.clip(jj, 0, None)], np.nan)
        oi = м_("oi")
        for n, имя in ((1, "oi5"), (6, "oi30"), (24, "oi120"), (96, "oi480")):
            out.loc[гр.index, имя] = (oi / м_("oi", n) - 1) * 100
        for кол, имя in (("топПозLS", "топПоз"), ("топСчётLS", "топСчёт"), ("всеLS", "всеLS"), ("takerLS", "takerLS")):
            x = np.log(м_(кол))
            out.loc[гр.index, имя] = з * x
            out.loc[гр.index, имя + "Δ60"] = з * (x - np.log(м_(кол, 12)))
        out.loc[гр.index, "takerLS30"] = з * np.mean([np.log(м_("takerLS", s)) for s in range(6)], axis=0)
        # фандинг
        ft, fr = фн.t.values, фн.funding.values.astype(float)
        q = np.searchsorted(ft, T, side="right") - 1
        out.loc[гр.index, "фандинг"] = np.where(q >= 0, з * fr[np.clip(q, 0, None)] * 1e4, np.nan)
        out.loc[гр.index, "фандинг3"] = np.where(q >= 2, з * np.array([fr[max(0, x - 2) : x + 1].mean() for x in q]) * 1e4, np.nan)
    return out


ПАРАМЫ = dict(objective="binary", learning_rate=0.03, num_leaves=15, min_data_in_leaf=80, feature_fraction=0.7,
              bagging_fraction=0.8, bagging_freq=1, lambda_l2=5.0, verbose=-1, seed=7, num_threads=6)


def wf(д, X, y, м):
    t = д.t.values
    p = np.full(len(д), np.nan)
    for a in np.arange(t.min() + 35 * ДЕНЬ, t.max() + 1, 7 * ДЕНЬ):
        тр = м & (t < a - ДЕНЬ)
        тс = (t >= a) & (t < a + 7 * ДЕНЬ) & м
        if тр.sum() < 500 or not тс.any():
            continue
        p[тс] = lgb.train(ПАРАМЫ, lgb.Dataset(X[тр], y[тр]), 300).predict(X[тс])
    return p


for файл in sys.argv[1:]:
    д = pd.read_pickle(файл).reset_index(drop=True)
    tf = int(д.tf.iloc[0])
    БАЗА = [к for к in д.columns[д.columns.get_loc("типУровня") + 1 :] if ":" not in к and к not in ("час", "i") and not к.endswith("_p")]
    БАЗА = [к for к in БАЗА if к in д.columns and д[к].dtype != object]
    П = признаки_потока(д)
    ПОТОК_П = list(П.columns)
    д = pd.concat([д, П], axis=1)
    покрытие = д[ПОТОК_П].notna().all(axis=1).mean()
    # направление: цена через H минут по ходу пробоя (с закрытия сигнальной свечи)
    H = int(60 * max(1, round(tf**0.5)))
    напр = np.full(len(д), np.nan)
    for с, гр in д.groupby("символ"):
        c = np.array([b["c"] for b in json.load(open(os.path.join("данные", "свечи", f"{с}.json"), encoding="utf8"))])
        i = гр.i.values
        ок = i + H < len(c)
        напр[гр.index[ок]] = (np.where(гр.вверх.values[ок] == 1, 1, -1) * (c[i[ок] + H] - c[i[ок]]) > 0).astype(float)
    д["напр"] = напр
    print(f"\n######## ТФ {tf}m · пробоев {len(д)} · покрытие потоком {покрытие * 100:.0f}% · горизонт направления {H} мин")
    for метка, схема in (("напр", None), ("рынок_ст1_R1:метка", "рынок_ст1_R1"), ("против_ст1_R1:метка", "против_ст1_R1"), ("рынок_ст0.5_R1:метка", "рынок_ст0.5_R1")):
        м = д[метка].notna().values.copy()
        if схема:
            м &= д[f"{схема}:взят"].values.astype(bool)
        y = д[метка].fillna(0).values
        строки = []
        for имя, кол in (("свечи", БАЗА), ("свечи+поток", БАЗА + ПОТОК_П), ("только поток", ПОТОК_П)):
            p = wf(д, д[кол].values.astype(float), y, м)
            е = ~np.isnan(p)
            auc = roc_auc_score(y[е], p[е])
            # порог по первой половине OOS → точность и результат на второй
            сер = np.quantile(д.t.values[е], 0.5)
            п1, п2 = е & (д.t.values < сер), е & (д.t.values >= сер)
            порог = np.quantile(p[п1], 0.95)
            отб = п2 & (p >= порог)
            рез = ""
            if схема:
                рез = f" · нетто {д.loc[отб, f'{схема}:проц'].mean():+.3f}%/сд"
            строки.append(f"   {имя:13s} AUC {auc:.3f} · топ-5% (порог из 1-й половины) на 2-й: точность {y[отб].mean() * 100:5.1f}% (n={отб.sum()}){рез}  [база {y[п2].mean() * 100:.1f}%]")
        print(f" — {метка}")
        print("\n".join(строки))
    if "--важность" in sys.argv or True:
        м = д["напр"].notna().values
        мод = lgb.train(ПАРАМЫ, lgb.Dataset(д.loc[м, ПОТОК_П].values.astype(float), д.loc[м, "напр"].values), 300)
        в = sorted(zip(ПОТОК_П, мод.feature_importance("gain")), key=lambda x: -x[1])
        print("   важность потока (направление): " + ", ".join(f"{a} {b / sum(x for _, x in в) * 100:.0f}%" for a, b in в[:10]))
    # простая проверка без ML: доля «по ходу» в зависимости от знака дельты и OI
    for кол in ("дельта15", "cvd60", "oi30", "топПоз", "takerLS30", "фандинг"):
        x = д[кол]
        if x.notna().sum() < 1000:
            continue
        кв = pd.qcut(x, 5, labels=False, duplicates="drop")
        print(f"   {кол:10s} квинтили → доля по ходу через {H} мин: " + " | ".join(f"{д.loc[кв == q, 'напр'].mean() * 100:.1f}%" for q in sorted(кв.dropna().unique())))
