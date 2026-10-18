"""
Прогноз направления следующей 1m-свечи по реальным OHLC+объёму.

Рисуем свечу только когда модель уверена: на всём потоке минутка почти случайна,
а на отобранных ходах точность заметно выше. Порог выбирается на отложенных монетах,
итог считается на монетах, которые в обучении не было.
"""
from __future__ import annotations

import json
import random
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import DataLoader, TensorDataset

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

КОРЕНЬ = Path(__file__).resolve().parents[1]
КОРОТКИЕ = КОРЕНЬ / "tests" / "скан" / "данные"
ДЛИННЫЕ = КОРЕНЬ / "модель" / "свечи"
ВЫХОД = КОРЕНЬ / "app" / "прогноз-веса.json"
ОТЧЁТ = КОРЕНЬ / "модель" / "прогноз-отчёт.json"

ОКНО = 48
КОНТЕКСТ = 18
КАНАЛЫ = 6
ATR = 14
VOL = 20
ШАГ = 4
ЭПОХ = 8
БАТЧ = 2048
SEED = 7
ДНЕЙ = 12
МОНЕТ_СКАЧАТЬ = 48

torch.manual_seed(SEED)
np.random.seed(SEED)
random.seed(SEED)


class Сеть(nn.Module):
    def __init__(self):
        super().__init__()
        self.c1 = nn.Conv1d(КАНАЛЫ, 32, 5, padding=2)
        self.c2 = nn.Conv1d(32, 48, 3, padding=2, dilation=2)
        self.ctx = nn.Linear(КОНТЕКСТ, 48)
        self.h = nn.Linear(96, 48)
        self.logit = nn.Linear(48, 1)
        self.ohlc = nn.Linear(48, 4)

    def forward(self, seq: torch.Tensor, ctx: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        x = torch.relu(self.c1(seq.transpose(1, 2)))
        x = torch.relu(self.c2(x))[:, :, -1]
        z = torch.relu(self.ctx(ctx))
        h = torch.relu(self.h(torch.cat([x, z], dim=-1)))
        return self.logit(h).squeeze(-1), self.ohlc(h)


def atr_ряд(h: np.ndarray, l: np.ndarray, c: np.ndarray, n: int) -> np.ndarray:
    tr = np.empty(len(c), dtype=np.float64)
    tr[0] = h[0] - l[0]
    prev = c[:-1]
    tr[1:] = np.maximum(h[1:] - l[1:], np.maximum(np.abs(h[1:] - prev), np.abs(l[1:] - prev)))
    out = np.empty(len(c), dtype=np.float64)
    acc = 0.0
    for i, v in enumerate(tr):
        acc += float(v)
        if i >= n:
            acc -= float(tr[i - n])
        out[i] = acc / min(i + 1, n)
    return out


def ema(c: np.ndarray, n: int) -> np.ndarray:
    k = 2.0 / (n + 1)
    out = np.empty_like(c)
    out[0] = c[0]
    for i in range(1, len(c)):
        out[i] = c[i] * k + out[i - 1] * (1 - k)
    return out


def rsi_норм(c: np.ndarray, n: int = 14) -> np.ndarray:
    d = np.diff(c, prepend=c[0])
    gain = np.clip(d, 0, None)
    loss = np.clip(-d, 0, None)
    ag = np.zeros(len(c))
    al = np.zeros(len(c))
    out = np.zeros(len(c))
    if len(c) <= n:
        return out
    ag[n] = gain[1 : n + 1].mean()
    al[n] = loss[1 : n + 1].mean()
    for i in range(n + 1, len(c)):
        ag[i] = (ag[i - 1] * (n - 1) + gain[i]) / n
        al[i] = (al[i - 1] * (n - 1) + loss[i]) / n
    rs = ag / np.maximum(al, 1e-12)
    rsi = 100 - 100 / (1 + rs)
    rsi[:n] = 50
    return (rsi - 50) / 50


def позиция_диапазона(h: np.ndarray, l: np.ndarray, c: np.ndarray, n: int) -> np.ndarray:
    out = np.zeros(len(c))
    for i in range(len(c)):
        a = max(0, i - n + 1)
        hi = h[a : i + 1].max()
        lo = l[a : i + 1].min()
        out[i] = (c[i] - lo) / (hi - lo + 1e-12) * 2 - 1
    return out


def серия(c: np.ndarray) -> np.ndarray:
    s = np.zeros(len(c))
    cur = 0
    for i in range(1, len(c)):
        if c[i] > c[i - 1]:
            cur = cur + 1 if cur > 0 else 1
        elif c[i] < c[i - 1]:
            cur = cur - 1 if cur < 0 else -1
        else:
            cur = 0
        s[i] = max(-6, min(6, cur)) / 6
    return s


def клип(x: float) -> float:
    return -8.0 if x < -8 else 8.0 if x > 8 else x


def разобрать(бары: list[dict]) -> tuple[np.ndarray, np.ndarray, np.ndarray] | None:
    n = len(бары)
    нужно = 130 + ОКНО
    if n < нужно:
        return None
    o = np.array([б["open"] for б in бары], np.float64)
    h = np.array([б["high"] for б in бары], np.float64)
    l = np.array([б["low"] for б in бары], np.float64)
    c = np.array([б["close"] for б in бары], np.float64)
    v = np.array([max(float(б.get("volume", 0.0)), 0.0) for б in бары], np.float64)
    t = np.array([int(б["time"]) for б in бары], np.int64)
    if not np.all(np.isfinite(c)) or np.any(c <= 0) or np.any(h < l):
        return None
    a14 = atr_ряд(h, l, c, ATR)
    a5 = atr_ряд(h, l, c, 5)
    e8, e21, e55 = ema(c, 8), ema(c, 21), ema(c, 55)
    rsi = rsi_норм(c)
    r30 = позиция_диапазона(h, l, c, 30)
    r120 = позиция_диапазона(h, l, c, 120)
    streak = серия(c)
    vol_sma = np.empty(n)
    acc = 0.0
    for i, val in enumerate(v):
        acc += val
        if i >= VOL:
            acc -= v[i - VOL]
        vol_sma[i] = acc / min(i + 1, VOL)

    тело = (c - o) / np.maximum(a14, 1e-12)
    верх = (h - np.maximum(o, c)) / np.maximum(a14, 1e-12)
    низ = (np.minimum(o, c) - l) / np.maximum(a14, 1e-12)
    ret = np.zeros(n)
    ret[1:] = (c[1:] - c[:-1]) / np.maximum(a14[1:], 1e-12)
    rng = (h - l) / np.maximum(a14, 1e-12)
    volz = np.log(v / np.maximum(vol_sma, 1e-9) + 1e-9)
    кадр = np.stack([тело, верх, низ, ret, rng, volz], axis=1)
    np.clip(кадр, -8, 8, out=кадр)

    xs, xc, ys = [], [], []
    лаги = (1, 2, 3, 5, 8, 13, 21)

    def вектор(i: int) -> tuple[np.ndarray, np.ndarray]:
        a = a14[i]
        доля = (int(t[i]) % 86400) / 86400
        сырой = [
            *[(c[i] - c[i - k]) / a for k in лаги],
            (c[i] - e8[i]) / a,
            (c[i] - e21[i]) / a,
            (c[i] - e55[i]) / a,
            float(rsi[i]),
            float(r30[i]),
            float(r120[i]),
            float(volz[i]),
            float(a5[i] / a - 1),
            float(np.sin(2 * np.pi * доля)),
            float(np.cos(2 * np.pi * доля)),
            float(streak[i]),
        ]
        ctx = [сырой[j] if j in (15, 16) else клип(сырой[j]) for j in range(18)]
        return кадр[i + 1 - ОКНО : i + 1].astype(np.float32), np.array(ctx, dtype=np.float32)

    for i in range(120, n - 1, ШАГ):
        a = a14[i]
        if not (a > 0 and c[i] > 0 and a14[i + 1] > 0):
            continue
        seq, ctx = вектор(i)
        цель = np.array(
            [
                (o[i + 1] - c[i]) / a,
                (h[i + 1] - c[i]) / a,
                (l[i + 1] - c[i]) / a,
                (c[i + 1] - c[i]) / a,
            ],
            dtype=np.float32,
        )
        if not np.all(np.isfinite(цель)) or not np.all(np.isfinite(ctx)):
            continue
        xs.append(seq)
        xc.append(ctx)
        ys.append(цель)
    if a14[-1] > 0 and c[-1] > 0:
        seq, ctx = вектор(n - 1)
        разобрать.снимок = {"бары": бары[-220:], "seq": seq.tolist(), "ctx": ctx.tolist()}
    if len(xs) < 40:
        return None
    return np.stack(xs), np.stack(xc), np.stack(ys)


def запрос(путь: str, параметры: dict) -> object:
    q = urllib.parse.urlencode({**параметры, "timestamp": str(int(time.time() * 1000))})
    url = f"https://open-api.bingx.com{путь}?{q}"
    with urllib.request.urlopen(url, timeout=25) as ответ:
        данные = json.loads(ответ.read().decode())
    if данные.get("code") not in (0, "0"):
        raise RuntimeError(f"{путь}: {данные.get('code')} {данные.get('msg')}")
    return данные.get("data")


def скачать() -> None:
    print(f"скачиваю {ДНЕЙ}д 1m, топ {МОНЕТ_СКАЧАТЬ} монет", flush=True)
    try:
        тикеры = запрос("/openApi/swap/v2/quote/ticker", {})
    except Exception as e:
        print("тикеры недоступны, учусь на уже скачанном:", e, flush=True)
        return
    монеты = sorted(
        (
            т
            for т in тикеры
            if str(т.get("symbol", "")).endswith("-USDT") and not str(т.get("symbol", "")).startswith("NC")
        ),
        key=lambda т: float(т.get("quoteVolume") or 0),
        reverse=True,
    )[:МОНЕТ_СКАЧАТЬ]
    ДЛИННЫЕ.mkdir(parents=True, exist_ok=True)
    от = int(time.time() * 1000) - ДНЕЙ * 86_400_000
    for i, т in enumerate(монеты, 1):
        символ = т["symbol"]
        путь = ДЛИННЫЕ / f"{символ}.json"
        if путь.exists() and путь.stat().st_size > 1000:
            try:
                есть = json.loads(путь.read_text(encoding="utf-8"))
                if есть and int(есть[0]["time"]) <= от / 1000 + 3600:
                    print(f"  {i}/{len(монеты)} {символ} уже есть ({len(есть)})", flush=True)
                    continue
            except Exception:
                pass
        все: dict[int, dict] = {}
        до = None
        try:
            for _ in range(40):
                п = {"symbol": символ, "interval": "1m", "limit": "1000"}
                if до:
                    п["endTime"] = str(до)
                данные = запрос("/openApi/swap/v3/quote/klines", п)
                if not данные:
                    break
                for к in данные:
                    сырое = int(float(к["time"]))
                    сек = сырое // 1000 if сырое > 10_000_000_000 else сырое
                    все[сек] = {
                        "time": сек,
                        "open": float(к["open"]),
                        "high": float(к["high"]),
                        "low": float(к["low"]),
                        "close": float(к["close"]),
                        "volume": float(к.get("volume") or 0),
                    }
                мин = min(int(float(к["time"])) for к in данные)
                if мин <= от or (до and мин >= до):
                    break
                до = мин - 1
                time.sleep(0.12)
            ряд = [все[k] for k in sorted(все) if k * 1000 >= от]
            путь.write_text(json.dumps(ряд), encoding="utf-8")
            print(f"  {i}/{len(монеты)} {символ} {len(ряд)}", flush=True)
        except Exception as e:
            print(f"  {i}/{len(монеты)} {символ} пропуск: {e}", flush=True)
            time.sleep(0.4)


def файлы() -> list[Path]:
    длинные = {p.stem: p for p in ДЛИННЫЕ.glob("*-USDT.json")} if ДЛИННЫЕ.exists() else {}
    итог = []
    видели = set()
    for символ, p in длинные.items():
        if символ.startswith("NC"):
            continue
        итог.append(p)
        видели.add(символ)
    if КОРОТКИЕ.exists():
        for p in sorted(КОРОТКИЕ.glob("*-USDT_1m.json")):
            символ = p.name.replace("_1m.json", "")
            if символ.startswith("NC") or символ in видели:
                continue
            итог.append(p)
    return итог


def метрики(logit: np.ndarray, y: np.ndarray, порог: float) -> dict:
    p = 1 / (1 + np.exp(-logit))
    увер = np.maximum(p, 1 - p)
    знак_п = np.where(p >= 0.5, 1, -1)
    факт = y[:, 3]
    знак_ф = np.sign(факт)
    живые = знак_ф != 0
    маска = (увер >= порог) & живые
    база = float((знак_п[живые] == знак_ф[живые]).mean()) if живые.any() else 0.5
    if not маска.any():
        return {"порог": порог, "точность": база, "покрытие": 0.0, "все": база, "n": 0}
    точность = float((знак_п[маска] == знак_ф[маска]).mean())
    return {
        "порог": round(float(порог), 3),
        "точность": round(точность, 4),
        "покрытие": round(float(маска.mean()), 4),
        "все": round(база, 4),
        "n": int(маска.sum()),
    }


def выбрать_порог(logit: np.ndarray, y: np.ndarray) -> dict:
    ряды = []
    for порог in np.arange(0.56, 0.74, 0.02):
        м = метрики(logit, y, float(порог))
        if 0.18 <= м["покрытие"] <= 0.6:
            ряды.append(м)
    if not ряды:
        return метрики(logit, y, 0.58)
    return max(ряды, key=lambda м: (м["точность"], м["покрытие"]))


def прогнать(сеть: Сеть, seq: np.ndarray, ctx: np.ndarray) -> np.ndarray:
    сеть.eval()
    куски = []
    with torch.no_grad():
        for i in range(0, len(seq), 4096):
            logit, _ = сеть(torch.from_numpy(seq[i : i + 4096]), torch.from_numpy(ctx[i : i + 4096]))
            куски.append(logit.numpy())
    return np.concatenate(куски) if куски else np.zeros(0)


def веса(сеть: Сеть) -> dict:
    с = {k: v.detach().cpu().numpy() for k, v in сеть.state_dict().items()}
    return {k.replace(".", "_"): с[k].tolist() for k in с}


def главный() -> None:
    скачать()
    пути = файлы()
    if not пути:
        print("нет 1m данных")
        sys.exit(1)
    random.shuffle(пути)
    n_test = max(24, len(пути) // 7)
    n_val = max(24, len(пути) // 7)
    тест_пути = set(пути[:n_test])
    вал_пути = set(пути[n_test : n_test + n_val])
    корзины = {"train": [], "val": [], "test": []}
    for p in пути:
        try:
            бары = json.loads(p.read_text(encoding="utf-8"))
        except Exception as e:
            print("пропуск", p.name, e)
            continue
        пара = разобрать(бары)
        if пара is None:
            continue
        ключ = "test" if p in тест_пути else "val" if p in вал_пути else "train"
        корзины[ключ].append(пара)
        if ключ == "test":
            главный.снимок = getattr(разобрать, "снимок", None)
        print(f"{p.stem}: {len(пара[0])} окон -> {ключ}", flush=True)
    if not корзины["train"] or not корзины["val"] or not корзины["test"]:
        print("мало данных для train/val/test")
        sys.exit(1)

    def склеить(список):
        return np.concatenate([x[0] for x in список]), np.concatenate([x[1] for x in список]), np.concatenate([x[2] for x in список])

    X, C, Y = склеить(корзины["train"])
    Xv, Cv, Yv = склеить(корзины["val"])
    Xt, Ct, Yt = склеить(корзины["test"])
    print(f"train {len(X)} val {len(Xv)} test {len(Xt)}", flush=True)

    сеть = Сеть()
    opt = torch.optim.AdamW(сеть.parameters(), lr=2e-3, weight_decay=1e-4)
    loader = DataLoader(TensorDataset(torch.from_numpy(X), torch.from_numpy(C), torch.from_numpy(Y)), batch_size=БАТЧ, shuffle=True)
    лучший = -1.0
    состояние = None
    for эпоха in range(1, ЭПОХ + 1):
        сеть.train()
        сумма = 0.0
        n = 0
        for seq, ctx, y in loader:
            logit, ohlc = сеть(seq, ctx)
            цель = y[:, 3]
            живые = цель.abs() > 1e-4
            вес = цель.abs().clamp(0.2, 2.5)
            bce = F.binary_cross_entropy_with_logits(logit[живые], (цель[живые] > 0).float(), weight=вес[живые])
            reg = F.smooth_l1_loss(ohlc, y)
            loss = bce + 0.25 * reg
            opt.zero_grad()
            loss.backward()
            nn.utils.clip_grad_norm_(сеть.parameters(), 1.0)
            opt.step()
            сумма += float(loss.detach()) * len(seq)
            n += len(seq)
        val_logit = прогнать(сеть, Xv, Cv)
        м = метрики(val_logit, Yv, 0.5)
        print(f"эпоха {эпоха}/{ЭПОХ} loss={сумма / max(n, 1):.4f} val_все={м['все']}", flush=True)
        if м["все"] > лучший:
            лучший = м["все"]
            состояние = {k: v.detach().clone() for k, v in сеть.state_dict().items()}
    if состояние:
        сеть.load_state_dict(состояние)

    val_logit = прогнать(сеть, Xv, Cv)
    выбран = выбрать_порог(val_logit, Yv)
    тест = метрики(прогнать(сеть, Xt, Ct), Yt, выбран["порог"])
    инерция = float((np.sign(Xt[:, -1, 3]) == np.sign(Yt[:, 3])).mean())
    print("порог", выбран, flush=True)
    print("тест", тест, "инерция", round(инерция, 4), flush=True)

    сеть.eval()
    with torch.no_grad():
        logit0, ohlc0 = сеть(torch.from_numpy(Xt[:1]), torch.from_numpy(Ct[:1]))
    пакет = {
        "версия": 2,
        "окно": ОКНО,
        "горизонт": 1,
        "каналы": КАНАЛЫ,
        "контекст": КОНТЕКСТ,
        "atr": ATR,
        "vol": VOL,
        "порог": выбран["порог"],
        "тест": тест,
        "валидация": выбран,
        "инерция": round(инерция, 4),
        "окон_train": int(len(X)),
        "окон_test": int(len(Xt)),
        "веса": веса(сеть),
        "проба": {
            "seq": Xt[0].tolist(),
            "ctx": Ct[0].tolist(),
            "logit": float(logit0[0]),
            "ohlc": ohlc0[0].tolist(),
        },
        "проба_признаки": getattr(главный, "снимок", None),
    }
    ВЫХОД.write_text(json.dumps(пакет), encoding="utf-8")
    ОТЧЁТ.parent.mkdir(parents=True, exist_ok=True)
    ОТЧЁТ.write_text(json.dumps({k: v for k, v in пакет.items() if k not in ("веса", "проба")}, indent=2), encoding="utf-8")
    print("веса записаны", ВЫХОД, flush=True)


if __name__ == "__main__":
    главный()
