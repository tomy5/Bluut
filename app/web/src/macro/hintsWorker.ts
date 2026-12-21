/// <reference lib="webworker" />
import ts from "typescript-browser";
import { setLocale } from "../shared/i18n";
import { macroEntries } from "./entries";
import { macroLibraries, macroOptions } from "./language";
import type { MacroHintRequest, MacroHintResult, MacroCandidate } from "../shared/macroHints";

declare const self: DedicatedWorkerGlobalScope;
const entry = "macro.ts";
const files = new Map<string, ts.IScriptSnapshot>();
let revision = 0;
let schema = 0;

// マクロだけを編集するときには数式エンジンを読み込まない。
let functions: typeof import("../engine/formula/custom") | undefined;
const keywords = new Set(["export", "function", "number", "string", "boolean", "const", "if", "else", "return", "true", "false"]);

function functionCandidate(option: ts.CompletionEntry): boolean {
  const kind = ts.ScriptElementKind;
  if (option.kind === kind.keyword) return keywords.has(option.name);
  if (option.kind === kind.memberFunctionElement || option.kind === kind.memberVariableElement) return true;
  if (option.kind === kind.functionElement) return true;
  return option.kind === kind.parameterElement || option.kind === kind.constElement;
}

// ソースが変わっても標準ライブラリと表の型情報は再利用する。コードの実行は行わない。
const service = ts.createLanguageService({
  getCompilationSettings: () => macroOptions,
  getScriptFileNames: () => [...files.keys()],
  getScriptVersion: name => String(name === entry ? revision : schema),
  getScriptSnapshot: name => files.get(name),
  getCurrentDirectory: () => "",
  getDefaultLibFileName: () => "lib.d.ts",
  fileExists: name => files.has(name),
  readFile: name => {
    const snapshot = files.get(name);
    return snapshot?.getText(0, snapshot.getLength());
  },
});

function candidates(source: string, caret: number, restricted = false): MacroCandidate[] {
  const result = service.getCompletionsAtPosition(entry, caret, {});
  if (!result) return [];
  const token = /[\p{ID_Continue}$]*$/u.exec(source.slice(0, caret))![0];
  const items: MacroCandidate[] = [];
  const enclosing = restricted ? service.getProgram()?.getSourceFile(entry)?.statements.find(
    node => ts.isFunctionDeclaration(node) && node.body && node.body.pos <= caret && caret < node.end,
  ) : undefined;
  for (const option of result.entries) {
    if (restricted && !functionCandidate(option)) continue;
    if (enclosing && ts.isFunctionDeclaration(enclosing) && option.name === enclosing.name?.text) continue;
    const span = option.replacementSpan ?? result.optionalReplacementSpan;
    const start = span?.start ?? caret - token.length;
    const prefix = source.slice(start, caret).toLowerCase();
    if (!option.name.toLowerCase().startsWith(prefix)) continue;
    const end = span ? start + span.length : caret;
    const text = option.insertText ?? option.name;
    items.push({ name: option.name, text, start, end });
  }
  return items;
}

// 行番号にひも付くブレークポイントを保つため、改行をまたぐ編集は適用しない。
function format(source: string): string {
  if (service.getSyntacticDiagnostics(entry).length) return source;
  const edits = service.getFormattingEditsForDocument(entry, {
    ...ts.getDefaultFormatCodeSettings(), indentSize: 2, tabSize: 2, convertTabsToSpaces: true,
  });
  const parts: string[] = [];
  let offset = 0;
  for (const { span: { start, length }, newText } of edits) {
    if (start < offset) return source;
    if (/[^\t ]/.test(newText) || /[^\t ]/.test(source.slice(start, start + length))) continue;
    parts.push(source.slice(offset, start), newText);
    offset = start + length;
  }
  parts.push(source.slice(offset));
  const result = parts.join("");
  return result.length <= 64_000 ? result : source;
}

function assistance(source: string, cursor: number) {
  const at = /[(){}[\]]/.test(source.charAt(cursor)) ? cursor : cursor - 1;
  const braces = at >= 0 && /[(){}[\]]/.test(source.charAt(at))
    ? service.getBraceMatchingAtPosition(entry, at).map(span => span.start) : [];
  const help = service.getSignatureHelpItems(entry, cursor, undefined);
  const item = help?.items[help.selectedItemIndex];
  const param = item && help && item.parameters[item.isVariadic
    ? Math.min(help.argumentIndex, item.parameters.length - 1) : help.argumentIndex];
  const signature = param ? ts.displayPartsToString(param.displayParts) : "";
  return { braces, signature };
}

function outline(source: string) {
  return service.getOutliningSpans(entry).map(({ textSpan }) => ({
    start: textSpan.start, end: textSpan.start + textSpan.length,
  })).filter(({ start, end }) => source.slice(start, end).includes("\n"));
}

function diagnostic(d: ts.Diagnostic) {
  const start = d.start ?? 0;
  const pos = d.file?.getLineAndCharacterOfPosition(start) ?? { line: 0, character: 0 };
  return { start, length: d.length ?? 0, line: pos.line + 1, column: pos.character + 1,
    message: "TS" + d.code + " " + ts.flattenDiagnosticMessageText(d.messageText, "\n") };
}

async function hints(data: MacroHintRequest) {
  if ("functions" in data) {
    files.clear();
    functions = await import("../engine/formula/custom");
    await setLocale(data.locale);
    const methods = functions.functionMathNames.map(name => {
      const params = name === "min" || name === "max" ? "x: number, ...values: number[]"
        : name === "pow" ? "x: number, y: number" : "x: number";
      return `${name}(${params}): number;`;
    });
    files.set("lib.d.ts", ts.ScriptSnapshot.fromString(`
      interface Array<T> { length: number; [i: number]: T }
      interface String {
        readonly length: number;
        trim(): string; toUpperCase(): string; toLowerCase(): string;
        slice(start?: number, end?: number): string;
        includes(value: string, position?: number): boolean;
        startsWith(value: string, position?: number): boolean;
        endsWith(value: string, position?: number): boolean;
        padStart(length: number, fill?: string): string;
        replace(search: string, replacement: string): string;
      }
      declare function String(value: number | string | boolean): string;
      declare function Number(value: number | string | boolean): number;
      declare const Math: { ${methods.join(" ")} };`));
    schema++;
    return;
  }
  if ("tables" in data) {
    functions = undefined;
    files.clear();
    const tables = data.tables.map(({ name, columns }) => ({ name, columns: columns.map(meta => ({ meta })) }));
    for (const [name, text] of macroLibraries({ tables })) files.set(name, ts.ScriptSnapshot.fromString(text));
    schema++;
    return;
  }
  const { source } = data;
  if ("assist" in data) {
    const current = files.get(entry);
    try {
      data.assist.postMessage(current?.getText(0, current.getLength()) === source ? assistance(source, data.cursor) : null);
    } finally {
      data.assist.close();
    }
    return;
  }
  files.set(entry, ts.ScriptSnapshot.fromString(source));
  revision++;
  if ("format" in data) {
    try {
      data.format.postMessage(format(source));
    } catch {
      data.format.postMessage(source);
    } finally {
      data.format.close();
    }
    return;
  }
  const { id, caret } = data;
  const assist = { ...assistance(source, data.cursor), folds: outline(source) };
  if (functions) {
    const { compileFunctions, FunctionError } = functions;
    const issues = [];
    let definitions;
    try {
      definitions = await compileFunctions(source);
    } catch (error) {
      if (!(error instanceof FunctionError)) throw error;
      const position = error.position ?? { start: 0, length: 0, line: 1, column: 1 };
      const text = source.slice(position.start, position.start + position.length);
      const message = /^[\p{ID_Start}$_][\p{ID_Continue}$]*$/u.test(text) ? `${text} — ${error.reason}` : error.reason;
      issues.push({ ...position, message });
      // 反映時と同じ診断を先頭に残し、重ならない別の問題を追加する。
      const syntax = service.getSyntacticDiagnostics(entry);
      const extra = syntax.length ? syntax : service.getSemanticDiagnostics(entry);
      for (const d of extra) {
        // 数式の呼び出し規則は TypeScript より緩く、関数名の大小文字を区別しない。
        if (d.code === 2304 || d.code === 2552) {
          const name = source.slice(d.start ?? 0, (d.start ?? 0) + (d.length ?? 0)).toUpperCase();
          if (d.file?.statements.some(node => ts.isFunctionDeclaration(node) &&
            node.name?.text.toUpperCase() === name)) continue;
        }
        const issue = diagnostic(d);
        if (issue.start < position.start + Math.max(1, position.length) &&
            position.start < issue.start + Math.max(1, issue.length)) continue;
        issues.push(issue);
      }
    }
    const items = caret === null ? [] : candidates(source, caret, true);
    self.postMessage({ id, ...assist, functions: definitions ? Array.from(definitions.values(), f => f.info) : [], entries: [], issues, items } satisfies MacroHintResult);
    return;
  }
  const syntax = service.getSyntacticDiagnostics(entry);
  const diagnostics = syntax.length ? syntax : service.getSemanticDiagnostics(entry);
  const issues = diagnostics.map(diagnostic);
  const items = caret === null ? [] : candidates(source, caret);
  const program = service.getProgram();
  const file = program?.getSourceFile(entry);
  const entries = program && file ? macroEntries(file, program.getTypeChecker()) : [];
  self.postMessage({ id, ...assist, entries, issues, items } satisfies MacroHintResult);
}

// 言語と型定義の読み込みが終わってから、受け取った順に同じ文書を更新する。
let pending = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<MacroHintRequest>) => {
  pending = pending.then(() => hints(data)).catch(error => self.reportError(error));
};
