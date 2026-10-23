const fs = require("fs");
const ts = require("typescript");
const src = fs.readFileSync("app/бектест.tsx", "utf8");
const r = ts.transpileModule(src, {
  fileName: "бектест.tsx",
  reportDiagnostics: true,
  compilerOptions: { jsx: 4, target: 99, module: 99 },
});
for (const d of r.diagnostics ?? []) {
  const pos = d.start == null ? null : ts.getLineAndCharacterOfPosition(ts.createSourceFile("бектест.tsx", src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), d.start);
  console.log(ts.flattenDiagnosticMessageText(d.messageText, "\n"), pos);
}
