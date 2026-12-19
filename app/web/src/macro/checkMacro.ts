/// <reference path="./raw.d.ts" />
// CLI と同じ API 型を使い、ブラウザではメモリ上のファイルだけを読む。DOM・Node の型は与えない。
import { withBreakpoints } from "./breakpoints";
import ts from "typescript-browser";
import es5 from "typescript-browser/lib/lib.es5.d.ts?raw";
import core from "typescript-browser/lib/lib.es2015.core.d.ts?raw";
import collection from "typescript-browser/lib/lib.es2015.collection.d.ts?raw";
import symbol from "typescript-browser/lib/lib.es2015.symbol.d.ts?raw";
import iterable from "typescript-browser/lib/lib.es2015.iterable.d.ts?raw";
import array from "typescript-browser/lib/lib.es2016.array.include.d.ts?raw";
import strings from "typescript-browser/lib/lib.es2021.string.d.ts?raw";
import type { Workbook } from "../engine/workbook";
import { runtimeMessages } from "../shared/i18n/macroRuntime";
import { bookDts, bluutDts } from "./bluutTypes";
import { MacroError } from "./valueConversion";

const library = [es5, core, collection, symbol, iterable, array, strings].join("\n");

export function compileMacro(source: string, wb?: Workbook, lines?: number[]): string {
  const m = runtimeMessages();
  if (source.length > 64_000) throw new MacroError(m.source);
  const target = ts.ScriptTarget.ES2022;
  const script = ts.createSourceFile("macro.ts", source, target, true);
  const functions = script.statements.filter(ts.isFunctionDeclaration);
  const defaults = functions.filter((fn) => fn.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.DefaultKeyword));
  const entries = defaults.length ? defaults : functions.filter((fn) => fn.name?.text === "main");
  const entry = entries[0];
  if (entries.length !== 1 || !entry?.body || entry.asteriskToken || entry.parameters.length > 1 ||
      entry.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.AsyncKeyword)) throw new MacroError(m.entry);
  function check(node: ts.Node): void {
    if ((ts.isImportDeclaration(node) && (!node.importClause?.isTypeOnly || !ts.isStringLiteral(node.moduleSpecifier) || !["bluut", "frogel"].includes(node.moduleSpecifier.text))) ||
      ts.isImportEqualsDeclaration(node) || node.kind === ts.SyntaxKind.ImportKeyword || ts.isExportDeclaration(node) || ts.isExportAssignment(node)) throw new MacroError(m.imports);
    ts.forEachChild(node, check);
  }
  check(script);
  const files = new Map([["macro.ts", script]]);
  const add = (name: string, text: string) => files.set(name, ts.createSourceFile(name, text, target, true));
  add("lib.d.ts", library);
  add("bluut.d.ts", bluutDts() + '\ntype Book = import("bluut").Book;\n');
  // 保存済みのブックに書かれた旧名の型 import も、同じ API で検査する。
  add("legacy.d.ts", 'declare module "frogel" { export * from "bluut"; }');
  if (wb) add("book.d.ts", bookDts(wb));
  const program = ts.createProgram([...files.keys()], {
    target, moduleDetection: ts.ModuleDetectionKind.Force, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    noLib: true, types: [], strict: true, noUncheckedIndexedAccess: true, skipLibCheck: true, erasableSyntaxOnly: true,
  }, {
    getSourceFile: (name) => files.get(name),
    getDefaultLibFileName: () => "lib.d.ts",
    getCurrentDirectory: () => "",
    getCanonicalFileName: (name) => name,
    getDirectories: () => [],
    useCaseSensitiveFileNames: () => true,
    fileExists: (name) => files.has(name),
    readFile: (name) => files.get(name)?.text,
    getNewLine: () => "\n",
    writeFile: () => {},
  });
  // ブックを指定しない構文確認では、列名や型を照合できない。実行時には必ず照合する。
  const error = program.getSyntacticDiagnostics(script)[0] ?? (wb && program.getSemanticDiagnostics(script)[0]);
  if (error) {
    const pos = script.getLineAndCharacterOfPosition(error.start ?? 0);
    throw new MacroError(`${m.type}\n${pos.line + 1}:${pos.character + 1} TS${error.code} ${ts.flattenDiagnosticMessageText(error.messageText, "\n")}`);
  }
  if (wb) {
    // ブックを渡して呼び出せる関数かを、マクロ自身の型注釈とは独立に検査する。
    const checker = program.getTypeChecker();
    const book = files.get("bluut.d.ts")!.statements.find(ts.isTypeAliasDeclaration)!;
    const param = entry.parameters[0];
    if (param && !checker.isTypeAssignableTo(checker.getTypeAtLocation(book), checker.getTypeAtLocation(param))) throw new MacroError(m.entry);
    const signature = checker.getSignatureFromDeclaration(entry);
    if (!signature || !(signature.getReturnType().flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never))) throw new MacroError(m.entry);
  }
  // 型検査後にだけ入口を補い、編集画面の行・列と保存するコードをそのまま保つ。
  const body = lines?.length ? withBreakpoints(entry, program.getTypeChecker(), lines) : source;
  const moduleSource = defaults.length ? body : body + "\nexport default main;\n";
  return ts.transpileModule(moduleSource, { compilerOptions: { target, module: ts.ModuleKind.CommonJS, strict: true } }).outputText;
}
