import { cellEditText, columnQueryAt, findInTable, ReplaceLimitError, replacementsInTable, SearchTimeoutError, tableStamp, type MatchRunner } from "../search/find";
import { compileSearch } from "../search/matcher";
import { LocalRunner } from "../search/runner";
import type { WorkerGroup } from "../parallel";
import { msg } from "../../shared/i18n";
import type { FindFirst, FindFrom, FindQuery, FindResult, ReplacePreviewResult, ReplaceResult } from "../../shared/protocol";
import type { Workbook } from "../workbook";
import { inputError } from "../validation";
import { cancelled, yieldToEvents } from "./control";

/** 長文では最初に変わる箇所の前後を抜き出す。絵文字などの途中では切らない。 */
function replacementExample(row: number, col: number, before: string, after: string) {
  if (Math.max(before.length, after.length) <= 80) return { row, col, before, after };
  let at = 0;
  while (at < before.length && before[at] === after[at]) at++;
  const segmenter = new Intl.Segmenter();
  const excerpt = (text: string) => {
    const segments = segmenter.segment(text);
    const start = segments.containing(Math.max(0, at - 16))?.index ?? 0;
    const end = segments.containing(at + 64)?.index ?? text.length;
    return (start ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
  };
  return { row, col, before: excerpt(before), after: excerpt(after) };
}

export function createSearchHandlers(
  currentBook: () => Workbook,
  pendingRecalc: () => Promise<void> | undefined,
  searchWorkers: WorkerGroup | undefined,
  createRegexRunner: (() => MatchRunner) | undefined,
) {
  const localRunner = new LocalRunner();
  let regexRunner: MatchRunner | null = null;
  /** 正規表現は（あれば）検索用の Worker で、ふつうの検索は同じスレッドで照らし合わせる（爆発しないため） */
  const runnerFor = (query: FindQuery): MatchRunner =>
    query.regex ? (regexRunner ??= createRegexRunner?.() ?? localRunner) : localRunner;
  const validationRunner = () => runnerFor({ query: "", regex: true });

  let activeFind: AbortController | undefined;

  /**
   * テーブルを探す。順番待ちの外で呼ばれ、少しずつ進めてほかのメッセージに順番を譲る。
   * 新しい検索が来た・ブックが替わった・表が変わったときはやめて "stopped" を返す（画面は新しい表で探し直す）
   */
  async function find(
    tableId: string,
    query: FindQuery,
    from: FindFrom | undefined,
    onProgress: (done: number, total: number) => void,
    onFirst: (cell: FindFirst) => void,
  ): Promise<FindResult> {
    activeFind?.abort();
    activeFind = new AbortController();
    const { signal } = activeFind;
    const recalculating = pendingRecalc();
    if (recalculating) await recalculating;
    if (signal.aborted) return { status: "stopped" };
    const compiled = compileSearch(query);
    if (!compiled.ok) return { status: "error", message: compiled.message };
    const current = currentBook();
    const table = current.tables.find((t) => t.id === tableId);
    if (!table) return { status: "stopped" };
    const unchanged = tableStamp(table);
    const control = {
      shouldStop: () => signal.aborted || currentBook() !== current || !current.tables.includes(table) || !unchanged(),
      pause: yieldToEvents,
      onProgress,
    };
    try {
      const found = await findInTable(table, query, runnerFor(query), control, undefined, from && { ...from, onFirst: (cell) => !control.shouldStop() && onFirst(cell) },
        searchWorkers && { ...searchWorkers, signal });
      if (!found || control.shouldStop()) return { status: "stopped" };
      return { status: "done", ...found };
    } catch (e) {
      if (signal.aborted) return { status: "stopped" };
      if (e instanceof SearchTimeoutError) return { status: "error", message: e.message };
      throw e;
    }
  }

  /** 1つのセルの当たる所を置き換える */
  async function replaceCell(tableId: string, row: number, col: number, query: FindQuery, replacement: string): Promise<ReplaceResult> {
    const compiled = compileSearch(query);
    if (!compiled.ok) return { ok: false, message: compiled.message };
    const wb = currentBook();
    const table = wb.table(tableId);
    const text = cellEditText(table, row, col);
    const cellQuery = columnQueryAt(table, col, query);
    if (text === null || text === "" || cellQuery === "skip") return { ok: false, message: msg.handler.notFoundInCell };
    try {
      const [next] = await runnerFor(query).replace(cellQuery, replacement, [text]);
      if (next === null || next === undefined) return { ok: false, message: msg.handler.notFoundInCell };
      if (next !== text) {
        const message = await inputError(table.columns[col]!.meta, [next], validationRunner);
        if (message) return { ok: false, message };
      }
      const applied = next === text ? { applied: 0, rejected: 0, firstError: null, tooLong: 0, firstTooLong: null } : wb.applyReplacements(tableId, [{ col, row, text: next }], msg.history.replace);
      return { ok: true, workbook: wb.info(), ...applied };
    } catch (e) {
      if (e instanceof SearchTimeoutError) return { ok: false, message: e.message };
      throw e;
    }
  }

  /** 表示中の行の当たる所を置き換える。先に全部の新しい文字を作ってから、1回の「元に戻す」にまとめて書く */
  async function replaceAll(tableId: string, query: FindQuery, replacement: string, onProgress: (done: number, total: number) => void, signal: AbortSignal | undefined, preview: boolean): Promise<ReplaceResult | ReplacePreviewResult> {
    const compiled = compileSearch(query);
    if (!compiled.ok) return { ok: false, message: compiled.message };
    const wb = currentBook();
    const table = wb.table(tableId);
    try {
      if (signal?.aborted) return cancelled();
      // 順番待ちの中で行うので、作っているあいだに表は変わらない
      const edits = await replacementsInTable(table, query, replacement, runnerFor(query), { shouldStop: () => !!signal?.aborted, pause: yieldToEvents, onProgress });
      if (!edits || signal?.aborted) return cancelled();
      const ruled = new Map<number, string[]>();
      for (const { col, text } of edits) {
        if (!table.columns[col]!.meta.validation) continue;
        const values = ruled.get(col);
        if (values) values.push(text);
        else ruled.set(col, [text]);
      }
      for (const [col, values] of ruled) {
        const message = await inputError(table.columns[col]!.meta, values, validationRunner);
        if (signal?.aborted) return cancelled();
        if (message) return { ok: false, message };
      }
      if (signal) await yieldToEvents();
      if (signal?.aborted) return cancelled();
      if (preview) {
        const examples: ReturnType<typeof replacementExample>[] = [];
        const counts = wb.applyReplacements(tableId, edits, msg.history.replaceAll, (row, col, before, after) => {
          examples.push(replacementExample(row, col, before, after));
        });
        return { ok: true, ...counts, examples };
      }
      // ここから先は履歴と表を一括で更新するため、中止しない。
      const applied = wb.applyReplacements(tableId, edits, msg.history.replaceAll);
      return { ok: true, workbook: wb.info(), ...applied };
    } catch (e) {
      if (e instanceof SearchTimeoutError || e instanceof ReplaceLimitError) return { ok: false, message: e.message };
      throw e;
    }
  }

  return { find, cancelFind: () => activeFind?.abort(), replaceCell, replaceAll, validationRunner };
}
