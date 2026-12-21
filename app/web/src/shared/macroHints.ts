import type { TableInfo } from "./protocol";

// 実データやブックの履歴は補完用 Worker に渡さない。
export type MacroHintRequest =
  | { source: string; format: MessagePort }
  | { tables: Pick<TableInfo, "name" | "columns">[] }
  | { id: number; source: string; caret: number | null };

export type MacroIssue = { line: number; column: number; start: number; length: number; message: string };
export type MacroCandidate = { name: string; text: string; start: number; end: number };
export type MacroHintResult = { id: number; entries: string[]; issues: MacroIssue[]; items: MacroCandidate[] };
