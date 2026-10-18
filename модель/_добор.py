"""Экзамен всех, кто прошёл обучение, плюс тот же z на BTC и ETH. Новых параметров нет."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import strategy_search as s

отчёт = json.loads(Path(s.ОТЧЁТ).read_text(encoding="utf-8"))
конец = отчёт["конец"]
тест = отчёт["экзамен"]

print("ALL TRAIN PASSERS ON THE SEALED MONTH")
for r in отчёт["лидеры_обучения"]:
    итог = s.экзамен(r, тест, конец + s.ТАКТ_5М)
    t = итог
    print(
        f"{r['семья']:8} {r['монета']:10} {r['тф']:4} "
        f"test eq {t['equity']:.1f} wr {t['wr']*100:.0f}% n {t['trades']} pf {t['pf']:.2f} "
        f"t {t['tstat']:.2f} L {t['long']:.1f} S {t['short']:.1f} dd {t['dd']*100:.0f}%"
    )

print("TRANSFER same z params")
для = [
    ("BTC-USDT", "4h", {"lb": 96, "k": 1.6, "buf": 0.3, "hold": 40, "quiet": True}),
    ("ETH-USDT", "4h", {"lb": 96, "k": 1.6, "buf": 0.3, "hold": 40, "quiet": True}),
    ("SOL-USDT", "4h", {"lb": 96, "k": 1.6, "buf": 0.3, "hold": 40, "quiet": True}),
    ("BTC-USDT", "1h", {"lb": 96, "k": 1.6, "buf": 0.3, "hold": 40, "quiet": True}),
    ("ETH-USDT", "1h", {"lb": 96, "k": 1.6, "buf": 0.3, "hold": 40, "quiet": True}),
    ("SOL-USDT", "1h", {"lb": 96, "k": 1.6, "buf": 0.3, "hold": 40, "quiet": True}),
]
старт = отчёт["старт"]
for монета, тф, p in для:
    запись = {"семья": "z", "монета": монета, "тф": тф, "p": p}
    train = s.экзамен(запись, старт, тест)
    test = s.экзамен(запись, тест, конец + s.ТАКТ_5М)
    print(
        f"z {монета:10} {тф:4} TRAIN eq {train['equity']:.1f} wr {train['wr']*100:.0f}% n {train['trades']} "
        f"L {train['long']:.1f} S {train['short']:.1f} | TEST eq {test['equity']:.1f} wr {test['wr']*100:.0f}% "
        f"n {test['trades']} t {test['tstat']:.2f} L {test['long']:.1f} S {test['short']:.1f}"
    )
