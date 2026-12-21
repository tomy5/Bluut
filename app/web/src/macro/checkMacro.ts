/// <reference path="./raw.d.ts" />
// CLI と同じ API 型を使い、ブラウザではメモリ上のファイルだけを読む。DOM・Node の型は与えない。
import { macroFunctions } from "./entries";
import { withBreakpoints } from "./breakpoints";
import ts from "typescript-browser";
import type { Workbook } from "../engine/workbook";
import { runtimeMessages } from "../shared/i18n/macroRuntime";
import { macroLibraries, macroOptions } from "./language";
import { MacroError } from "./valueConversion";

export function compileMacro(source: string, wb?: Workbook, lines?: number[], step = false, selected?: string): string {
  const m = runtimeMessages();
  if (source.length > 64_000) throw new MacroError(m.source);
  const target = ts.ScriptTarget.ES2022;
  const script = ts.createSourceFile("macro.ts", source, target, true);
  function check(node: ts.Node): void {
    if ((ts.isImportDeclaration(node) && (!node.importClause?.isTypeOnly || !ts.isStringLiteral(node.moduleSpecifier) || !["bluut", "frogel"].includes(node.moduleSpecifier.text))) ||
      ts.isImportEqualsDeclaration(node) || node.kind === ts.SyntaxKind.ImportKeyword || ts.isExportDeclaration(node) || ts.isExportAssignment(node)) throw new MacroError(m.imports);
    ts.forEachChild(node, check);
  }
  check(script);
  const files = new Map([["macro.ts", script]]);
  for (const [name, text] of macroLibraries(wb)) files.set(name, ts.createSourceFile(name, text, target, true));
  const program = ts.createProgram([...files.keys()], macroOptions, {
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
  const checker = program.getTypeChecker();
  const entries = macroFunctions(script, checker);
  const entry = selected === undefined ? entries[0] : entries.find(fn => fn.name?.text === selected);
  if (!entry) throw new MacroError(m.entry);
  const legacy = entry.modifiers?.some(mod => mod.kind === ts.SyntaxKind.DefaultKeyword);
  if (legacy ? selected !== undefined : !entry.name) throw new MacroError(m.entry);
  // 型検査後にだけ入口を補い、編集画面の行・列と保存するコードをそのまま保つ。
  const body = lines && (lines.length || step) ? withBreakpoints(entry, checker, lines, step, entries) : source;
  const moduleSource = legacy ? body : body + "\nexport default " + entry.name!.getText(script) + ";\n";
  return ts.transpileModule(moduleSource, { compilerOptions: { target, module: ts.ModuleKind.CommonJS, strict: true } }).outputText;
}
