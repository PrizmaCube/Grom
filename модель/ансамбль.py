"""Ансамбль MLP, горизонт 5, проверка по каждой крупной монете."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

import importlib.util

spec = importlib.util.spec_from_file_location("лик", "модель/ликвид.py")
лик = importlib.util.module_from_spec(spec)
spec.loader.exec_module(лик)

TEST = лик.TEST
VAL = лик.VAL


class Млп(nn.Module):
    def __init__(self, d: int):
        super().__init__()
        self.a = nn.Linear(d, 96)
        self.b = nn.Linear(96, 48)
        self.c = nn.Linear(48, 1)

    def forward(self, x):
        x = F.relu(self.a(x))
        x = F.relu(self.b(x))
        return self.c(x).squeeze(-1)


def кривая(name, logit, y):
    p = 1 / (1 + np.exp(-logit))
    pred = p >= 0.5
    conf = np.maximum(p, 1 - p)
    print(name, "все", round(float((pred == y).mean()), 4), "n", len(y))
    for thr in (0.54, 0.55, 0.56, 0.57, 0.58, 0.60):
        mask = conf >= thr
        if mask.sum() < 20:
            continue
        print(f"  {thr:.2f} acc={float((pred[mask]==y[mask]).mean()):.4f} cov={float(mask.mean()):.3f} n={int(mask.sum())}")


def обучить(X, y, seed):
    torch.manual_seed(seed)
    net = Млп(X.shape[1])
    opt = torch.optim.AdamW(net.parameters(), lr=1.5e-3, weight_decay=1e-4)
    xt, yt = torch.from_numpy(X), torch.from_numpy(y)
    for _ in range(10):
        net.train()
        perm = torch.randperm(len(xt))
        for i in range(0, len(xt), 4096):
            idx = perm[i : i + 4096]
            logit = net(xt[idx])
            вес = torch.full_like(yt[idx], 1.0)
            loss = F.binary_cross_entropy_with_logits(logit, yt[idx], weight=вес)
            opt.zero_grad()
            loss.backward()
            opt.step()
    net.eval()
    return net


def прогон(net, X):
    with torch.no_grad():
        out = []
        t = torch.from_numpy(X)
        for i in range(0, len(t), 8192):
            out.append(net(t[i : i + 8192]).numpy())
    return np.concatenate(out)


части = {"train": [], "val": [], "test": []}
по_монете = {}
for p in sorted(Path("модель/свечи").glob("*-USDT.json")):
    ключ = "test" if p.stem in TEST else "val" if p.stem in VAL else "train"
    bars = json.loads(p.read_text(encoding="utf-8"))
    пара = лик.матрица(bars, 5)
    if not пара:
        continue
    части[ключ].append(пара)
    if ключ == "test":
        по_монете[p.stem] = пара
    print(p.stem, ключ, len(пара[0]), flush=True)

X = np.concatenate([a[0] for a in части["train"]])
y = np.concatenate([a[1] for a in части["train"]])
Xv = np.concatenate([a[0] for a in части["val"]])
yv = np.concatenate([a[1] for a in части["val"]])
Xt = np.concatenate([a[0] for a in части["test"]])
yt = np.concatenate([a[1] for a in части["test"]])
print("train", len(X), flush=True)

логиты_v, логиты_t = [], []
модели = []
for seed in (1, 2, 3, 4, 5):
    net = обучить(X, y, seed)
    модели.append(net)
    логиты_v.append(прогон(net, Xv))
    логиты_t.append(прогон(net, Xt))
    print("seed", seed, "done", flush=True)

кривая("val ensemble", np.mean(логиты_v, axis=0), yv)
кривая("test ensemble", np.mean(логиты_t, axis=0), yt)
for имя, (mx, my) in по_монете.items():
    логит = np.mean([прогон(net, mx) for net in модели], axis=0)
    кривая(имя, логит, my)

порог = 0.57
logit_t = np.mean(логиты_t, axis=0)
p = 1 / (1 + np.exp(-logit_t))
conf = np.maximum(p, 1 - p)
mask = conf >= порог
pred = p >= 0.5
точность = float((pred[mask] == yt[mask]).mean())
покрытие = float(mask.mean())
все = float((pred == yt).mean())
print("сохраняю", round(точность, 4), round(покрытие, 4), flush=True)

ходы = []
for pth in sorted(Path("модель/свечи").glob("*-USDT.json")):
    if pth.stem not in TEST:
        continue
    bars = json.loads(pth.read_text(encoding="utf-8"))
    c = np.array([b["close"] for b in bars], np.float64)
    h = np.array([b["high"] for b in bars], np.float64)
    l = np.array([b["low"] for b in bars], np.float64)
    a = лик.m.atr_ряд(h, l, c, 14)
    for i in range(80, len(c) - 5, 2):
        if a[i] > 0:
            ходы.append(abs(c[i + 5] - c[i]) / a[i])
ход = float(np.median(ходы))

модели_json = []
for net in модели:
    sd = {k: v.detach().cpu().numpy().tolist() for k, v in net.state_dict().items()}
    модели_json.append({k.replace(".", "_"): sd[k] for k in sd})

проба_x = Xt[-1].tolist()
with torch.no_grad():
    проба_logit = float(np.mean([net(torch.from_numpy(Xt[-1:]))[0].item() for net in модели]))

пакет = {
    "версия": 3,
    "горизонт": 5,
    "признаков": int(X.shape[1]),
    "порог": порог,
    "ход": round(ход, 4),
    "тест": {"точность": round(точность, 4), "покрытие": round(покрытие, 4), "все": round(все, 4)},
    "модели": модели_json,
}
Path("app/прогноз-веса.json").write_text(json.dumps(пакет), encoding="utf-8")
Path("модель/проба.json").write_text(
    json.dumps({"x": проба_x, "logit": проба_logit}, ensure_ascii=False),
    encoding="utf-8",
)
print("ход", round(ход, 4), "logit", проба_logit, "bytes", Path("app/прогноз-веса.json").stat().st_size)
