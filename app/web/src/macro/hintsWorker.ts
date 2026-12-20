/// <reference lib="webworker" />
import ts from "typescript-browser";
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

self.onmessage = ({ data }: MessageEvent<MacroHintRequest>) => {
  if ("tables" in data) {
    const tables = data.tables.map(({ name, columns }) => ({ name, columns: columns.map(meta => ({ meta })) }));
    for (const [name, text] of macroLibraries({ tables })) files.set(name, ts.ScriptSnapshot.fromString(text));
    schema++;
    return;
  }
  const { id, source, caret } = data;
  files.set(entry, ts.ScriptSnapshot.fromString(source));
  revision++;
  const syntax = service.getSyntacticDiagnostics(entry);
  const diagnostics = syntax.length ? syntax : service.getSemanticDiagnostics(entry);
  const issues = diagnostics.map(d => {
    const start = d.start ?? 0;
    const pos = d.file?.getLineAndCharacterOfPosition(start) ?? { line: 0, character: 0 };
    return { start, length: d.length ?? 0, line: pos.line + 1, column: pos.character + 1,
      message: "TS" + d.code + " " + ts.flattenDiagnosticMessageText(d.messageText, "\n") };
  });
  const items = caret === null ? [] : candidates(source, caret);
  self.postMessage({ id, issues, items } satisfies MacroHintResult);
};
