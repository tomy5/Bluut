import ts from "typescript-browser";
import { runtimeMessages } from "../shared/i18n/macroRuntime";
import { MacroError } from "./valueConversion";

// 型検査済みのコードにだけ停止点を挿入する。待機中も呼び出しスタックは QuickJS に残す。
export function withBreakpoints(entry: ts.FunctionDeclaration, checker: ts.TypeChecker, lines: number[], step: boolean, entries: readonly ts.FunctionDeclaration[]): string {
  const file = entry.getSourceFile();
  const wanted = new Set(lines);
  let suffix = 0;
  while (file.text.includes("__bluut" + suffix)) suffix++;
  const prefix = "__bluut" + suffix + "_";
  // 長い識別子と多数の文が組み合わさっても、VM に渡す前の変換でメモリを使い切らない。
  let remaining = 2 * 1024 * 1024;
  const callers = prefix + "Callers";
  const depth = callers + ".length";
  const limit = prefix + "Limit";
  const call = prefix + "Call";
  const resume = prefix + "Resume";

  // 直接呼ぶ補助関数はデバッグ用のコピーだけをジェネレーターにする。
  // 同じ関数を map などに渡す場合、元の関数の戻り値は変えない。
  const functions = new Map<ts.FunctionDeclaration, string>([[entry, ""]]);
  function instrument(fn: ts.FunctionDeclaration, name: string) {
    const label = JSON.stringify((fn.name?.text ?? "default").slice(0, 128));
    const keyword = fn.getChildren().find((n) => n.kind === ts.SyntaxKind.FunctionKeyword)!;
    const edits: { at: number; end: number; text: string }[] = [];
    function insert(at: number, text: string, end = at) {
      remaining -= text.length;
      if (remaining < 0) throw new MacroError(runtimeMessages().limit);
      edits.push({ at, end, text });
    }
    if (name) insert(keyword.end, "* " + name, fn.name!.end);
    else insert(keyword.end, "*");

    function visit(node: ts.Node) {
      if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
      if (ts.isStatement(node) && ts.isBlock(node.parent) && !ts.isBlock(node) &&
          !ts.isInterfaceDeclaration(node) && !ts.isTypeAliasDeclaration(node) && !ts.isEmptyStatement(node)) {
        const at = node.getStart(file);
        const line = file.getLineAndCharacterOfPosition(at).line + 1;
        const breakpoint = wanted.delete(line);
        const names = checker.getSymbolsInScope(node, ts.SymbolFlags.Variable)
          .filter((s) => {
            const decl = s.valueDeclaration;
            return decl && decl.pos >= fn.pos && decl.end <= at && decl.getSourceFile() === file &&
              (ts.isParameter(decl) || ts.isVariableDeclaration(decl) || ts.isBindingElement(decl));
          })
          .map((s) => s.name).slice(0, 100);
        const values = names.map((key) => '[' + JSON.stringify(key) + ',' + key + ']');
        // F5 は指定行のみ、F10 は現在の深さまで、F11 は呼び出し先も、Shift+F11 は呼び出し元まで。
        const guard = breakpoint ? "" : `if (${depth} <= ${limit})`;
        insert(at, `;${guard}{const ${resume} = yield [${line},[${values.join(",")}],${label},${callers}];
          ${limit} = ${resume} === "into" ? 1/0 : ${resume} === "over" ? ${depth}
            : ${resume} === "out" ? ${depth} - 1 : -1;}`);
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const target = checker.getSymbolAtLocation(node.expression)?.valueDeclaration;
        if (target && ts.isFunctionDeclaration(target) && target.parent === file && target.body &&
            !target.asteriskToken && !target.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) {
          if (!functions.has(target)) functions.set(target, prefix + functions.size);
          const callee = functions.get(target) || node.expression.text;
          const at = node.getStart(file);
          const line = file.getLineAndCharacterOfPosition(at).line + 1;
          insert(at, `(yield* ${call}(${label}, ${line}, ${callee}`, node.expression.end);
          insert(node.end, "))");
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(fn.body!);
    let result = "";
    let pos = name ? keyword.getStart(file) : fn.getStart(file);
    for (const { at, end, text } of edits.sort((a, b) => a.at - b.at)) {
      result += file.text.slice(pos, at) + text;
      pos = end;
    }
    return result + file.text.slice(pos, fn.end);
  }

  // Map に新しく見つけた呼び出し先を追加し、再帰があっても各関数を一度だけ変換する。
  let body = file.text.slice(0, entry.getStart(file)) + instrument(entry, "") + file.text.slice(entry.end);
  for (const [fn, name] of functions) {
    if (name) body += "\n" + instrument(fn, name);
  }
  // 同じモジュールの別のマクロに置いた停止点は、そのマクロを呼ばない実行では使わない。
  if (wanted.size) {
    for (const fn of entries) {
      if (functions.has(fn)) continue;
      const first = file.getLineAndCharacterOfPosition(fn.getStart(file)).line + 1;
      const last = file.getLineAndCharacterOfPosition(fn.end).line + 1;
      for (let line = first; line <= last; line++) wanted.delete(line);
    }
  }
  if (wanted.size) throw new MacroError(runtimeMessages().breakpoint + " " + [...wanted].join(", "));
  return `const ${callers} = [];
    let ${limit} = ${step ? 0 : -1};
    function* ${call}(name, line, generator) {
      ${callers}[${depth}] = {name, line};
      try { return yield* generator; } finally { ${depth}--; }
    }
    ${body}`;
}
