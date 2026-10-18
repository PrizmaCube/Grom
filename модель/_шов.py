import json
import sys
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import strategy_search as s

p = {"lb": 96, "k": 1.6, "buf": 0.3, "hold": 40, "quiet": True}
запись = {"семья": "z", "монета": "SOL-USDT", "тф": "4h", "p": p}
отчёт = json.loads((s.КОРЕНЬ / "модель" / "поиск-отчёт.json").read_text(encoding="utf-8"))
старт, конец = отчёт["старт"], отчёт["конец"]
итог = s.экзамен(запись, старт, конец + s.ТАКТ_5М)
print("full", {k: итог[k] for k in ("equity", "dd", "trades", "wr", "pf", "long", "short", "tstat")})
pnls = []
for сд in итог["сделки"]:
    день = datetime.fromtimestamp(сд["t"] / 1000, timezone.utc).strftime("%Y-%m-%d %H:%M")
    print(f"{день} {сд['сторона']:5} {сд['итог']:4} {сд['pnl']:+7.2f} eq {сд['equity']:.1f}")
    pnls.append(сд["pnl"])
без = sorted(pnls)[:-1]
print("without best trade, sum", round(sum(без), 2), "n", len(без), "wins", sum(x > 0 for x in без))
