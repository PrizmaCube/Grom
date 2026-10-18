"""Час суток: знак берётся только из первой трети истории и проверяется на двух других."""
from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

import numpy as np

ЗДЕСЬ = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("poisk", ЗДЕСЬ / "поиск.py")
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)

КОМИССИЯ = 0.0010  # тейкер туда и обратно


def main():
    живые = []
    for путь in sorted(p.ПАПКА.glob("*-USDT_*.json")):
        символ, тф = путь.stem.rsplit("_", 1)
        if тф not in ("15m", "1h", "4h"):
            continue
        данные = p.загрузить(символ, тф)
        if данные is None:
            continue
        t, o, h, l, c, v = данные
        if (t[-1] - t[0]) / p.МS < 70:
            continue
        рет = (c - o) / np.maximum(o, 1e-12)
        час = ((t // 3_600_000) % 24).astype(np.int32)
        if тф == "4h":
            час = (час // 4) * 4
        a, b = float(t[0]), float(t[-1])
        границы = [a + (b - a) * i / 3 for i in range(4)]
        слоты = sorted(set(int(x) for x in час))
        for ч in слоты:
            м = час == ч
            знаки = []
            блоки = []
            for i in range(3):
                кусок = м & (t >= границы[i]) & (t < границы[i + 1] + (1 if i == 2 else 0))
                выборка = рет[кусок]
                n = int(выборка.size)
                if n < 12:
                    знаки.append(0)
                    блоки.append({"n": n, "wr": 0, "среднее": 0})
                    continue
                среднее = float(выборка.mean())
                знаки.append(1 if среднее > 0 else -1)
                if i == 0:
                    знак = знаки[0]
                чистые = выборка * знак - КОМИССИЯ
                блоки.append(
                    {
                        "n": n,
                        "wr": round(float((чистые > 0).mean()), 3),
                        "среднее": round(float(чистые.mean()) * 100, 4),
                    }
                )
            if знаки[0] == 0 or any(з != знаки[0] for з in знаки):
                continue
            if all(б["n"] >= 12 and б["среднее"] > 0 and б["wr"] >= 0.54 for б in блоки):
                живые.append(
                    {
                        "символ": символ,
                        "тф": тф,
                        "час_utc": ч,
                        "сторона": "лонг" if знаки[0] == 1 else "шорт",
                        "блоки": блоки,
                    }
                )
        print(символ, тф, flush=True)
    живые.sort(key=lambda r: min(б["среднее"] for б in r["блоки"]), reverse=True)
    (p.ПАПКА / "часы.json").write_text(json.dumps(живые[:40], ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({"прошли": len(живые), "топ": живые[:12]}, ensure_ascii=False, indent=2), flush=True)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
