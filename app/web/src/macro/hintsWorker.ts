/// <reference lib="webworker" />
import ts from "typescript-browser";
import { macroEntries } from "./entries";
import { macroLibraries, macroOptions } from "./language";
import type { MacroHintRequest, MacroHintResult, MacroCandidate } from "../shared/macroHints";

declare const self: DedicatedWorkerGlobalScope;
const entry = "macro.ts";
const files = new Map<string, ts.IScriptSnapshot>();
let revision = 0;
let schema = 0;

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

function candidates(source: string, caret: number): MacroCandidate[] {
  const result = service.getCompletionsAtPosition(entry, caret, {});
  if (!result) return [];
  const token = /[\p{ID_Continue}$]*$/u.exec(source.slice(0, caret))![0];
  const items: MacroCandidate[] = [];
  for (const option of result.entries) {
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

self.onmessage = ({ data }: MessageEvent<MacroHintRequest>) => {
  if ("tables" in data) {
    const tables = data.tables.map(({ name, columns }) => ({ name, columns: columns.map(meta => ({ meta })) }));
    for (const [name, text] of macroLibraries({ tables })) files.set(name, ts.ScriptSnapshot.fromString(text));
    schema++;
    return;
  }
  const { source } = data;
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
  const syntax = service.getSyntacticDiagnostics(entry);
  const diagnostics = syntax.length ? syntax : service.getSemanticDiagnostics(entry);
  const issues = diagnostics.map(d => {
    const start = d.start ?? 0;
    const pos = d.file?.getLineAndCharacterOfPosition(start) ?? { line: 0, character: 0 };
    return { start, length: d.length ?? 0, line: pos.line + 1, column: pos.character + 1,
      message: "TS" + d.code + " " + ts.flattenDiagnosticMessageText(d.messageText, "\n") };
  });
  const items = caret === null ? [] : candidates(source, caret);
  const program = service.getProgram();
  const file = program?.getSourceFile(entry);
  const entries = program && file ? macroEntries(file, program.getTypeChecker()) : [];
  self.postMessage({ id, entries, issues, items } satisfies MacroHintResult);
};
