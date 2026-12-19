import ts from "typescript-browser";
import { runtimeMessages } from "../shared/i18n/macroRuntime";
import { MacroError } from "./valueConversion";

// 型検査済みの入口だけをジェネレーターに変える。再実行せず、同じ呼び出しの続きから再開する。
export function withBreakpoints(entry: ts.FunctionDeclaration, checker: ts.TypeChecker, lines: number[]): string {
  const file = entry.getSourceFile();
  const wanted = new Set(lines);
  const edits: { at: number; text: string }[] = [];
  const keyword = entry.getChildren().find((n) => n.kind === ts.SyntaxKind.FunctionKeyword)!;
  edits.push({ at: keyword.end, text: "*" });

  function visit(node: ts.Node) {
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
    if (ts.isStatement(node) && ts.isBlock(node.parent) && !ts.isBlock(node) &&
        !ts.isInterfaceDeclaration(node) && !ts.isTypeAliasDeclaration(node) && !ts.isEmptyStatement(node)) {
      const at = node.getStart(file);
      const line = file.getLineAndCharacterOfPosition(at).line + 1;
      if (wanted.delete(line)) {
        const names = checker.getSymbolsInScope(node, ts.SymbolFlags.Variable)
          .filter((s) => {
            const decl = s.valueDeclaration;
            return decl && decl.pos >= entry.pos && decl.end <= at && decl.getSourceFile() === file &&
              (ts.isParameter(decl) || ts.isVariableDeclaration(decl) || ts.isBindingElement(decl));
          })
          .map((s) => s.name).slice(0, 100);
        const values = names.map((name) => '[' + JSON.stringify(name) + ',' + name + ']');
        edits.push({ at, text: ';yield [' + line + ',[' + values.join(",") + ']];' });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(entry.body!);
  // 停止できない行を警告なしに通過すると、意図せず最後まで書き換えてしまう。
  if (wanted.size) throw new MacroError(runtimeMessages().breakpoint + " " + [...wanted].join(", "));
  let result = file.text;
  for (const { at, text } of edits.reverse()) result = result.slice(0, at) + text + result.slice(at);
  return result;
}
