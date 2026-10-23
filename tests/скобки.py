from pathlib import Path

s = Path("app/бектест.tsx").read_text(encoding="utf-8")
start = s.find("export function Бектест")
i = s.find("\n", s.find(") {", start))
depth = 1
line = s[:i].count("\n") + 1
mode = None
j = i
while j < len(s):
    c = s[j]
    nxt = s[j + 1] if j + 1 < len(s) else ""
    if mode is None:
        if c == "/" and nxt == "/":
            mode = "line"
        elif c == "/" and nxt == "*":
            mode = "block"
        elif c == "'":
            mode = "sq"
        elif c == '"':
            mode = "dq"
        elif c == "`":
            mode = "tpl"
        elif c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                print("function closed at", line)
                break
        if c == "\n":
            line += 1
    elif mode == "line":
        if c == "\n":
            mode = None
            line += 1
    elif mode == "block":
        if c == "*" and nxt == "/":
            mode = None
            j += 1
        elif c == "\n":
            line += 1
    elif mode in ("sq", "dq", "tpl"):
        end = {"sq": "'", "dq": '"', "tpl": "`"}[mode]
        if c == "\\":
            j += 1
        elif c == end:
            mode = None
        elif c == "\n":
            line += 1
    j += 1
for n, line in enumerate(s.splitlines(), 1):
    if n < 890:
        continue
    if any(x in line for x in ("? (", ": null", "</", "<>", "{с", "{вид", "{сделки")):
        print(f"{n}: {line}")
