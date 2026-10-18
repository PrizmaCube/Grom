"""Модель только на ликвидных 12д-рядах. BTC/ETH/SOL/XRP в тест не попадают."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

import importlib.util

spec = importlib.util.spec_from_file_location("m", "модель/обучить-прогноз.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

TEST = {"BTC-USDT", "ETH-USDT", "SOL-USDT", "XRP-USDT"}
VAL = {"DOGE-USDT", "AVAX-USDT", "LINK-USDT", "ADA-USDT", "BCH-USDT", "LTC-USDT"}
ЛАГИ = (1, 2, 3, 5, 8, 13, 21, 34)


def матрица(bars: list[dict], горизонт: int, только_конец: bool = False) -> tuple[np.ndarray, np.ndarray] | np.ndarray | None:
    n = len(bars)
    if n < 200 + горизонт:
        return None
    o = np.array([b["open"] for b in bars], np.float64)
    h = np.array([b["high"] for b in bars], np.float64)
    l = np.array([b["low"] for b in bars], np.float64)
    c = np.array([b["close"] for b in bars], np.float64)
    v = np.array([max(float(b.get("volume", 0.0)), 0.0) for b in bars], np.float64)
    t = np.array([int(b["time"]) for b in bars], np.int64)
    a = m.atr_ряд(h, l, c, 14)
    a5 = m.atr_ряд(h, l, c, 5)
    e8, e21, e55 = m.ema(c, 8), m.ema(c, 21), m.ema(c, 55)
    rsi = m.rsi_норм(c)
    r30 = m.позиция_диапазона(h, l, c, 30)
    r120 = m.позиция_диапазона(h, l, c, 120)
    streak = m.серия(c)
    vol_sma = np.empty(n)
    acc = 0.0
    for i, val in enumerate(v):
        acc += val
        if i >= 20:
            acc -= v[i - 20]
        vol_sma[i] = acc / min(i + 1, 20)
    volz = np.log(v / np.maximum(vol_sma, 1e-9) + 1e-9)
    body = (c - o) / np.maximum(a, 1e-12)
    upper = (h - np.maximum(o, c)) / np.maximum(a, 1e-12)
    lower = (np.minimum(o, c) - l) / np.maximum(a, 1e-12)
    rng = (h - l) / np.maximum(a, 1e-12)
    pos = (c - l) / np.maximum(h - l, 1e-12) * 2 - 1
    up10 = np.zeros(n)
    for i in range(1, n):
        up10[i] = up10[i - 1] + (1.0 if c[i] > c[i - 1] else 0.0)
        if i >= 11:
            up10[i] -= 1.0 if c[i - 10] > c[i - 11] else 0.0
    доля_up = up10 / 10

    def vec(i: int) -> np.ndarray:
        доля = (int(t[i]) % 86400) / 86400.0
        сырой = [
            *[(c[i] - c[i - k]) / a[i] for k in ЛАГИ],
            (c[i] - e8[i]) / a[i],
            (c[i] - e21[i]) / a[i],
            (c[i] - e55[i]) / a[i],
            float(rsi[i]),
            float(r30[i]),
            float(r120[i]),
            float(volz[i]),
            float(a5[i] / a[i] - 1),
            float(np.sin(2 * np.pi * доля)),
            float(np.cos(2 * np.pi * доля)),
            float(streak[i]),
            float(body[i]),
            float(upper[i]),
            float(lower[i]),
            float(rng[i]),
            float(pos[i]),
            float(доля_up[i] * 2 - 1),
        ]
        return np.array([m.клип(x) if j not in (16, 17) else x for j, x in enumerate(сырой)], np.float32)

    if только_конец:
        if n < 90 or not (a[n - 1] > 0 and c[n - 1] > 0):
            return None
        row = vec(n - 1)
        return row if np.all(np.isfinite(row)) else None

    xs, ys = [], []
    for i in range(80, n - горизонт, 2):
        if not (a[i] > 0 and c[i] > 0):
            continue
        ход = (c[i + горизонт] - c[i]) / a[i]
        if not np.isfinite(ход) or abs(ход) < 1e-6:
            continue
        row = vec(i)
        if not np.all(np.isfinite(row)):
            continue
        xs.append(row)
        ys.append(1.0 if ход > 0 else 0.0)
    if len(xs) < 500:
        return None
    return np.stack(xs), np.array(ys, np.float32)


class Млп(nn.Module):
    def __init__(self, d: int):
        super().__init__()
        self.f = nn.Sequential(
            nn.Linear(d, 64),
            nn.ReLU(),
            nn.Linear(64, 32),
            nn.ReLU(),
            nn.Linear(32, 1),
        )

    def forward(self, x):
        return self.f(x).squeeze(-1)


def кривая(logit: np.ndarray, y: np.ndarray) -> None:
    p = 1 / (1 + np.exp(-logit))
    pred = (p >= 0.5).astype(np.float32)
    conf = np.maximum(p, 1 - p)
    base = float((pred == y).mean())
    print(f"  все {base:.4f} n={len(y)}")
    for thr in (0.52, 0.54, 0.56, 0.58, 0.60, 0.62, 0.65):
        mask = conf >= thr
        if mask.sum() < 30:
            print(f"  thr {thr:.2f} мало")
            continue
        acc = float((pred[mask] == y[mask]).mean())
        print(f"  thr {thr:.2f} acc={acc:.4f} cov={mask.mean():.3f} n={int(mask.sum())}")


def учить(X, y, Xv, yv, Xt, yt):
    torch.manual_seed(7)
    net = Млп(X.shape[1])
    opt = torch.optim.AdamW(net.parameters(), lr=2e-3, weight_decay=1e-4)
    xt = torch.from_numpy(X)
    yt_ = torch.from_numpy(y)
    лучший, состояние = -1.0, None
    for эпоха in range(1, 9):
        net.train()
        perm = torch.randperm(len(xt))
        сумма, n = 0.0, 0
        for i in range(0, len(xt), 4096):
            idx = perm[i : i + 4096]
            logit = net(xt[idx])
            loss = F.binary_cross_entropy_with_logits(logit, yt_[idx])
            opt.zero_grad()
            loss.backward()
            opt.step()
            сумма += float(loss.detach()) * len(idx)
            n += len(idx)
        net.eval()
        with torch.no_grad():
            pv = torch.sigmoid(net(torch.from_numpy(Xv))).numpy()
        acc = float(((pv >= 0.5).astype(np.float32) == yv).mean())
        print(f"эпоха {эпоха} loss={сумма/n:.4f} val={acc:.4f}", flush=True)
        if acc > лучший:
            лучший = acc
            состояние = {k: v.detach().clone() for k, v in net.state_dict().items()}
    net.load_state_dict(состояние)
    net.eval()
    with torch.no_grad():
        lv = net(torch.from_numpy(Xv)).numpy()
        lt = net(torch.from_numpy(Xt)).numpy()
    print("val")
    кривая(lv, yv)
    print("test BTC/ETH/SOL/XRP")
    кривая(lt, yt)
    return net


def главная():
    корзины = {"train": [], "val": [], "test": []}
    for p in sorted(Path("модель/свечи").glob("*-USDT.json")):
        ключ = "test" if p.stem in TEST else "val" if p.stem in VAL else "train"
        bars = json.loads(p.read_text(encoding="utf-8"))
        print("гружу", p.stem, ключ, flush=True)
        корзины[ключ].append(bars)
    for h in (1, 3, 5):
        print("\n==== горизонт", h, "====", flush=True)
        части = {}
        for ключ, списки in корзины.items():
            xs, ys = [], []
            for bars in списки:
                пара = матрица(bars, h)
                if пара:
                    xs.append(пара[0])
                    ys.append(пара[1])
            части[ключ] = (np.concatenate(xs), np.concatenate(ys))
            print(ключ, len(части[ключ][0]), "up", round(float(части[ключ][1].mean()), 3), flush=True)
        учить(*части["train"], *части["val"], *части["test"])


if __name__ == "__main__":
    главная()
