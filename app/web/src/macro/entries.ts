import ts from "typescript-browser";

/** 補完 Worker と実行 Worker で同じ入口を選ぶ。旧形式は default のみを使う。 */
export function macroFunctions(script: ts.SourceFile, checker: ts.TypeChecker): ts.FunctionDeclaration[] {
  const functions = script.statements.filter(ts.isFunctionDeclaration);
  const defaults = functions.filter(fn => fn.modifiers?.some(mod => mod.kind === ts.SyntaxKind.DefaultKeyword));
  if (defaults.length > 1) return [];

  // ソース内の同名の型や import ではなく、ライブラリが宣言したグローバル Book を使う。
  const symbol = checker.resolveName("Book", undefined, ts.SymbolFlags.Type, false);
  if (!symbol) return [];
  const book = checker.getDeclaredTypeOfSymbol(symbol);
  const entries = (defaults.length ? defaults : functions).filter(fn => {
    if (!fn.body || fn.asteriskToken || fn.parameters.length > 1 ||
        fn.modifiers?.some(mod => mod.kind === ts.SyntaxKind.AsyncKeyword)) return false;
    const param = fn.parameters[0];
    if (param && !checker.isTypeAssignableTo(book, checker.getTypeAtLocation(param))) return false;
    const signature = checker.getSignatureFromDeclaration(fn);
    return !!signature && !!(signature.getReturnType().flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never));
  });
  const main = entries.findIndex(fn => fn.name?.text === "main");
  if (main > 0) entries.unshift(...entries.splice(main, 1));
  return entries;
}

export function macroEntries(script: ts.SourceFile, checker: ts.TypeChecker): string[] {
  return macroFunctions(script, checker).flatMap(fn =>
    fn.name && !fn.modifiers?.some(mod => mod.kind === ts.SyntaxKind.DefaultKeyword) ? [fn.name.text] : []);
}
