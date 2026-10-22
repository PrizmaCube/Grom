import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

папка = Path(__file__).parent
данные = json.loads((папка / "синтетика-пробой.json").read_text(encoding="utf-8"))
база = 1_700_000_000_000

fig, оси = plt.subplots(2, 2, figsize=(14, 8))
fig.patch.set_facecolor("#0e1116")
for ось, сценарий, кадр in zip(оси.ravel(), данные["сценарии"], данные["стало"]["кадры"]):
    бары = сценарий["бары"]
    ось.set_facecolor("#0e1116")
    for i, б in enumerate(бары):
        цвет = "#26a69a" if б["close"] >= б["open"] else "#ef5350"
        ось.vlines(i, б["low"], б["high"], color=цвет, linewidth=0.6)
        ось.vlines(i, б["open"], б["close"], color=цвет, linewidth=2.2)
    ось.axhline(100, color="#64b5f6", linewidth=1.2)
    for ж in сценарий["ждать"]:
        б = бары[ж["i"]]
        ось.scatter(ж["i"], б["close"], marker="o", s=160, facecolors="none", edgecolors="#ffe082", linewidths=1.6, zorder=4)
    for н in кадр["индексы"]:
        ось.scatter(н["i"], н["цена"], marker="^" if н["вверх"] else "v", s=90, color="#b9f6ca", edgecolors="white", linewidths=0.5, zorder=5)
    лишние = len(кадр["индексы"]) - sum(1 for н in кадр["индексы"] if any(ж["i"] == н["i"] for ж in сценарий["ждать"]))
    поймано = sum(1 for ж in сценарий["ждать"] if any(н["i"] == ж["i"] and н["вверх"] == ж["вверх"] for н in кадр["индексы"]))
    ось.set_title(f"{сценарий['имя']}  ·  вход {поймано}/{len(сценарий['ждать'])}  ·  лишних {max(0, лишние)}", color="white", fontsize=11)
    ось.tick_params(colors="#9aa0a6")
    for сторона in ось.spines.values():
        сторона.set_color("#333")
    ось.set_xlim(60, 185)

правило = данные["стало"]["правило"]
fig.suptitle(
    f"Синтетика · поймано {данные['стало']['поймано']} из {данные['стало']['нужно']}, лишних {данные['стало']['лишние']}"
    f" · тело {правило['телоAtr']} ATR, закрытие {правило['закрытиеAtr']} ATR, подход {правило['подход']} свечи",
    color="white",
)
fig.tight_layout()
путь = папка / "синтетика-пробой.png"
fig.savefig(путь, dpi=130)
print(путь)
