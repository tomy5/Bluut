import type { FunctionInfo } from "./functionInfo";
import type { Locale } from "./i18n";
import type { TableInfo } from "./protocol";

// 実データやブックの履歴は補完用 Worker に渡さない。
export type MacroHintRequest =
  | { source: string; cursor: number; assist: MessagePort }
  | { source: string; format: MessagePort }
  | { functions: true; locale: Locale }
  | { tables: Pick<TableInfo, "name" | "columns">[] }
  | { id: number; source: string; caret: number | null; cursor: number };

export type MacroIssue = { line: number; column: number; start: number; length: number; message: string };
export type MacroCandidate = { name: string; text: string; start: number; end: number };
export type MacroHintResult = { id: number; functions?: FunctionInfo[]; braces: number[]; signature: string; folds: { start: number; end: number }[]; entries: string[]; issues: MacroIssue[]; items: MacroCandidate[] };
