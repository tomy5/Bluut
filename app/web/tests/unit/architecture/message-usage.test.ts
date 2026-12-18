import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript-browser";
import { expect, it } from "vitest";

it("文言表の各グループに未使用のキー候補がない", () => {
  const src = join(import.meta.dirname, "../../../src");
  const dictionary = join(src, "shared/i18n/ja.ts");
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter(f => /\.tsx?$/.test(f))
    .map(f => join(src, f)).filter(f => f === dictionary || readFileSync(f, "utf8").includes("msg"));
  const program = ts.createProgram(files, {
    noResolve: true, noLib: true, types: [], target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.ReactJSX,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(dictionary)!;
  const used = new Set<ts.Declaration>();
  function mark(symbol: ts.Symbol | undefined) {
    for (const d of symbol?.declarations ?? []) if (d.getSourceFile() === source) used.add(d);
  }
  function visit(node: ts.Node) {
    // const h = msg.help のような別名も追う。動的な添字を使う表は安全側に倒して候補から除く。
    if (ts.isPropertyAccessExpression(node)) mark(checker.getSymbolAtLocation(node.name));
    if (ts.isElementAccessExpression(node)) checker.getTypeAtLocation(node.expression).getProperties().forEach(mark);
    ts.forEachChild(node, visit);
  }
  for (const file of files) if (!file.includes(join("shared", "i18n"))) visit(program.getSourceFile(file)!);

  const ja = checker.getExportsOfModule(checker.getSymbolAtLocation(source)!).find(s => s.name === "ja")!;
  const unused: string[] = [];
  for (const group of checker.getTypeOfSymbol(ja).getProperties()) {
    for (const key of checker.getTypeOfSymbol(group).getProperties()) {
      if (!key.declarations?.some(d => used.has(d))) unused.push(group.name + "." + key.name);
    }
  }
  expect(unused).toEqual([]);
});
