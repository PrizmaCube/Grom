"""Одно заранее заданное правило на всех монетах: закрытие у края широкой свечи — вход по ходу."""
from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

import numpy as np

ЗДЕСЬ = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("pat", ЗДЕСЬ / "паттерны.py")
pat = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pat)
p = pat.p


def main():
    сводка = []
    for путь in sorted(p.ПАПКА.glob("*-USDT_*.json")):
        символ, тф = путь.stem.rsplit("_", 1)
        if тф not in ("15m", "1h", "4h"):
            continue
        данные = p.загрузить(символ, тф)
        if данные is None or (данные[0][-1] - данные[0][0]) / p.МS < 70:
            continue
        t, o, h, l, c, v = данные
        a = p.atr(h, l, c, 14)
        набор = pat.фигуры(o, h, l, c, a)
        лонг, шорт = набор["закрытие у края по ходу"]
        sig, sl, tp = pat.поставить(len(c), лонг, шорт, c, a, 1.6, 0.9)
        slip = 0.00012 if символ in p.МАЖОРЫ else 0.00025
        slip_sl = 0.00018 if символ in p.МАЖОРЫ else 0.0004
        держать = {"15m": 10, "1h": 6, "4h": 4}[тф]
        сделки = p.симуляция(o, h, l, c, t, sig, sl, tp, держать, 2, False, slip, slip_sl)
        части = pat.три_части(t)
        блоки = [p.статистика(p.срез(сделки, a0, b0)) for a0, b0 in части]
        if min(б["n"] for б in блоки) < 8:
            continue
        сводка.append(
            {
                "символ": символ.replace("-USDT", ""),
                "тф": тф,
                "pnl": [round(б["pnl"], 2) for б in блоки],
                "wr": [round(б["wr"], 3) for б in блоки],
                "n": [б["n"] for б in блоки],
                "все_плюс": all(б["pnl"] > 0 for б in блоки),
            }
        )
    плюс = [s for s in сводка if s["все_плюс"]]
    плюс.sort(key=lambda s: min(s["pnl"]), reverse=True)
    print("всего", len(сводка), "плюс во всех третях", len(плюс), flush=True)
    print(json.dumps(плюс[:15], ensure_ascii=False, indent=2), flush=True)
    (p.ПАПКА / "край.json").write_text(json.dumps({"плюс": плюс, "всего": len(сводка)}, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
