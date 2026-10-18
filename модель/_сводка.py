import json

p = r"c:\Users\89000\Desktop\Новая папка\модель\поиск-отчёт.json"
d = json.load(open(p, encoding="utf-8"))
print("passed", d["прошли"], "universal", d["универсальных_наборов"])
print("bench", json.dumps(d["бенчмарк_1x"], ensure_ascii=False))
print("--- train leaders")
for r in d["лидеры_обучения"]:
    t = r["train"]
    print(
        f"{r['семья']:8} {r['монета']:10} {r['тф']:4} eq {t['equity']:.1f} wr {t['wr']*100:.0f}% "
        f"n {t['trades']} pf {t['pf']:.2f} dd {t['dd']*100:.0f}% L {t['long']:.1f} S {t['short']:.1f} {r['p']}"
    )
print("--- halves of examined")
for e in d["экзамен_лидеров"]:
    if e["семья"] != "z":
        continue
    print(e["монета"], e["тф"], e["p"])
    print(" h1", e["h1"])
    print(" h2", e["h2"])
    print(" sides test", e["test"]["long"], e["test"]["short"])
    for s in e["сделки"]:
        print(" ", s["сторона"], s["итог"], round(s["pnl"], 2), s["t"])
print("--- exams")
for e in d["экзамен_лидеров"]:
    t = e["test"]
    tr = e["train"]
    print(
        f"{e['семья']:8} {e['монета']:10} {e['тф']:4} TEST eq {t['equity']:.1f} wr {t['wr']*100:.0f}% "
        f"n {t['trades']} pf {t['pf']:.2f} t {t['tstat']:.2f} | TRAIN eq {tr['equity']:.1f} "
        f"wr {tr['wr']*100:.0f}% n {tr['trades']}"
    )
