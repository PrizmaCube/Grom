"""
Трансформер на последовательности баров перед пробоем — сравнение с бустингом на тех же OOS-отрезках.
Вход: 64 бара до сигнальной свечи включительно (OHLC относительно закрытия сигнала в ATR, по ходу пробоя,
объём z, расстояние до цены уровня) + табличные признаки. Walk-forward с шагом 14 дней.
  python исследование/ml_трансформер.py данные/пробой/ml-oos.pkl <схема>
Пишет OOS-вероятности в данные/пробой/tr-oos.npy.
"""
import json
import os
import sys
import time

import numpy as np
import pandas as pd
import torch
import torch.nn as nn
from sklearn.metrics import roc_auc_score

torch.manual_seed(7)
np.random.seed(7)
torch.set_num_threads(6)
ДЕНЬ = 86_400_000
L = 64

д = pd.read_pickle(sys.argv[1])
СХЕМА = sys.argv[2]
ПРИЗНАКИ = [к for к in д.columns[д.columns.get_loc("типУровня") + 1 :] if ":" not in к and к not in ("час", "i")]
if "типГоризонт" not in ПРИЗНАКИ:
    ПРИЗНАКИ.append("типГоризонт")

# последовательности
seq = np.zeros((len(д), L, 6), dtype=np.float32)
for с, гр in д.groupby("символ"):
    сырые = json.load(open(os.path.join("данные", "свечи", f"{с}.json"), encoding="utf8"))
    o = np.array([б["o"] for б in сырые]); h = np.array([б["h"] for б in сырые])
    l = np.array([б["l"] for б in сырые]); c = np.array([б["c"] for б in сырые]); v = np.array([б["v"] for б in сырые])
    lv = np.log1p(v)
    for idx, i, вверх, у, a in zip(гр.index, гр.i, гр.вверх, гр.ценаУровня, гр.atr):
        з = 1 if вверх else -1
        sl = slice(i - L + 1, i + 1)
        база = c[i]
        hh, ll = (h[sl], l[sl]) if вверх else (l[sl], h[sl])
        vv = lv[i - 240 : i + 1]
        seq[idx, :, 0] = з * (o[sl] - база) / a
        seq[idx, :, 1] = з * (hh - база) / a
        seq[idx, :, 2] = з * (ll - база) / a
        seq[idx, :, 3] = з * (c[sl] - база) / a
        seq[idx, :, 4] = (lv[sl] - vv.mean()) / (vv.std() + 1e-6)
        seq[idx, :, 5] = з * (c[sl] - у) / a
seq = np.clip(seq, -20, 20)
таб = д[ПРИЗНАКИ].fillna(0).values.astype(np.float32)


class Модель(nn.Module):
    def __init__(self, nтаб, d=48):
        super().__init__()
        self.вход = nn.Linear(6, d)
        self.поз = nn.Parameter(torch.randn(1, L, d) * 0.02)
        слой = nn.TransformerEncoderLayer(d, 4, 96, dropout=0.15, batch_first=True)
        self.энк = nn.TransformerEncoder(слой, 2)
        self.таб = nn.Sequential(nn.Linear(nтаб, 64), nn.GELU(), nn.Dropout(0.2))
        self.голова = nn.Sequential(nn.Linear(d * 2 + 64, 64), nn.GELU(), nn.Dropout(0.2), nn.Linear(64, 1))

    def forward(self, s, t):
        z = self.энк(self.вход(s) + self.поз)
        return self.голова(torch.cat([z[:, -1], z.mean(1), self.таб(t)], 1)).squeeze(1)


м = д[f"{СХЕМА}:взят"].values
y_все = д[f"{СХЕМА}:метка"].fillna(0).values.astype(np.float32)
t = д.t.values
p = np.full(len(д), np.nan)
ШАГ = 14
for a in np.arange(t.min() + 35 * ДЕНЬ, t.max() + 1, ШАГ * ДЕНЬ):
    t1 = time.time()
    обуч = np.where(м & (t < a - ДЕНЬ))[0]
    тест = np.where((t >= a) & (t < a + ШАГ * ДЕНЬ))[0]
    if len(обуч) < 2000 or not len(тест):
        continue
    mu, sd = таб[обуч].mean(0), таб[обуч].std(0) + 1e-6
    T = lambda ix: torch.tensor((таб[ix] - mu) / sd).clamp(-8, 8)
    # последние 15% обучения — для ранней остановки
    n_вал = int(len(обуч) * 0.15)
    тр, вал = обуч[:-n_вал], обуч[-n_вал:]
    модель = Модель(таб.shape[1])
    опт = torch.optim.AdamW(модель.parameters(), lr=1e-3, weight_decay=1e-2)
    лосс = nn.BCEWithLogitsLoss()
    S, Tt, Y = torch.tensor(seq), None, torch.tensor(y_все)
    лучший, сост, терпение = -1, None, 0
    for эпоха in range(25):
        модель.train()
        перм = np.random.permutation(тр)
        for k in range(0, len(перм), 256):
            b = перм[k : k + 256]
            опт.zero_grad()
            l_ = лосс(модель(S[b], T(b)), Y[b])
            l_.backward()
            nn.utils.clip_grad_norm_(модель.parameters(), 1.0)
            опт.step()
        модель.eval()
        with torch.no_grad():
            pv = torch.sigmoid(модель(S[вал], T(вал))).numpy()
        auc = roc_auc_score(y_все[вал], pv)
        if auc > лучший:
            лучший, сост, терпение = auc, {k: v.clone() for k, v in модель.state_dict().items()}, 0
        else:
            терпение += 1
            if терпение >= 4:
                break
    модель.load_state_dict(сост)
    модель.eval()
    with torch.no_grad():
        p[тест] = torch.sigmoid(модель(S[тест], T(тест))).numpy()
    print(f"отрезок {pd.Timestamp(a, unit='ms').date()}: обучение {len(обуч)}, вал AUC {лучший:.3f}, {time.time() - t1:.0f} с", flush=True)

np.save(os.path.join(os.path.dirname(sys.argv[1]), "tr-oos.npy"), p)
есть = ~np.isnan(p) & м & ~np.isnan(д[f"{СХЕМА}:p"].values)
y = y_все[есть]
pl = д[f"{СХЕМА}:p"].values[есть]
pt = p[есть]
ранг = lambda x: pd.Series(x).rank(pct=True).values
print(f"\nOOS {есть.sum()}: AUC бустинг {roc_auc_score(y, pl):.3f} · трансформер {roc_auc_score(y, pt):.3f} · среднее рангов {roc_auc_score(y, ранг(pl) + ранг(pt)):.3f}")
for q in (0.8, 0.9, 0.95):
    for имя, x in (("бустинг", pl), ("трансформер", pt), ("ансамбль", ранг(pl) + ранг(pt))):
        отб = x >= np.quantile(x, q)
        print(f"  топ {100 - q * 100:.0f}% {имя:12s}: точность {y[отб].mean() * 100:5.1f}%  средн. {д.loc[есть, f'{СХЕМА}:проц'].values[отб].mean():+.3f}% нетто")
