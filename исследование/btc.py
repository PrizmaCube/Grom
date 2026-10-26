"""Добавить к выгрузке контекст BTC (ход в сторону пробоя за 5/15/60 мин до закрытия сигнальной свечи)."""
import json, sys
import numpy as np, pandas as pd
вход, выход = sys.argv[1], sys.argv[2]
д = pd.read_csv(вход)
б = pd.DataFrame(json.load(open("данные/свечи/BTC-USDT.json", encoding="utf8"))).set_index("t")["c"]
з = np.where(д["вверх"] == 1, 1.0, -1.0)
for м in (5, 15, 60):
    сейчас = б.reindex(д["t"].values).values
    раньше = б.reindex(д["t"].values - м * 60_000).values
    д[f"btc{м}"] = (сейчас / раньше - 1) * 100 * з
колонки = list(д.columns)
# Новые признаки — перед «верен», чтобы анализ подхватил их как признаки.
for c in ("btc5", "btc15", "btc60"):
    колонки.remove(c)
    колонки.insert(колонки.index("верен"), c)
д[колонки].dropna(subset=["btc5", "btc15", "btc60"]).to_csv(выход, index=False)
