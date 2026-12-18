// テーブルの検索と、置換の値づくり。
//
// 止まらないための作り：
// - 少しずつ（BLOCK_ROWS 行 × 1 列ずつ）照らし合わせ、時間がたったらほかのメッセージに順番を譲る
// - 照らし合わせそのものは MatchRunner に任せる。正規表現は検索用の Worker が受け持ち、時間がかかりすぎたら Worker ごと止める
// - 探している途中で表が変わったら（値・行の順・列）、やめて "stale" を返す（画面が新しい表で探し直す）
//
// 列ごとの照らし合わせ方：
// - 辞書化したテキストの列・選択肢・真偽値は、違う値の一覧（辞書・選択肢の名前・TRUE / FALSE）を一度だけ照らし合わせ、行には番号で当てはめる
// - ほかの列（数値・通貨・日付・日時・時刻・辞書化していないテキスト）は、行ごとに編集用の文字にして照らし合わせる
// 速くするための工夫（2026-12-10）：
// - 数値・通貨・日付・日時・時刻の編集用の文字に出てくる字は決まっている（数字と - . % : と空白）。ふつうの検索で、探す文字にほかの字があれば、その列は探さない
// - 数値・通貨・日付・日時・時刻の編集用の文字は半角の英字を含まないので、ふつうの検索は全角を半角にそろえずに直接照らし合わせる
// - 日付（日時の日付の部分）は、違う日ごとに1回だけ文字にする
// - 起点（今選んでいるセル）を渡されたら、起点から下へ（端まで行ったら上から）探し、最初に見つけたセルを先に知らせる
// 空のセルは探さない。絞り込み中は、見えている行だけを探し・置き換える（行の番号も見えている行の番号）。

import { TextColumn, type TypedColumn } from "../store/column";
import type { Table, TableColumn } from "../store/table";
import { editText } from "../types/values";
import { numericText, plainMatcher } from "./searchBlock";
import { requestWorker, type WorkerGroup } from "../parallel";
import type { SearchHits, SearchTask } from "../../shared/protocol";
import { MAX_FIND_RESULTS } from "../../shared/protocol";
import { foldWidth, type SearchOptions } from "./matcher";
import { msg } from "../../shared/i18n";

/** 照らし合わせの受け持ち。正規表現は別の Worker で行い、時間がかかりすぎたら SearchTimeoutError で止める */
export interface MatchRunner {
  /** 文字ごとに、当たる所があれば 1 */
  test(options: SearchOptions, texts: string[]): Promise<Uint8Array>;
  /** 文字ごとに、置き換えたあとの文字（当たる所がなければ null） */
  replace(options: SearchOptions, replacement: string, texts: string[]): Promise<(string | null)[]>;
}

export class SearchTimeoutError extends Error {
  constructor() {
    super(msg.check.regexTimeout);
  }
}

/** すべて置換で、置き換えるセルが上限（検索と同じ MAX_FIND_RESULTS）を超えた。表は変えずに理由を返す */
export class ReplaceLimitError extends Error {
  constructor(limit: number) {
    super(msg.handler.replaceTooMany(limit.toLocaleString("ja-JP")));
  }
}

/** 一度に照らし合わせる行数 */
export const BLOCK_ROWS = 16_384;

/** 探している途中の見張り：やめるか、順番を譲るか */
export type JobControl = {
  /** true ならやめる（新しい検索が来た、表が変わった） */
  shouldStop(): boolean;
  /** ほかのメッセージに順番を譲る */
  pause(): Promise<void>;
  onProgress?(done: number, total: number): void;
};

/** 表の今の状態の印。探している途中で表が変わったかを見分ける */
export function tableStamp(table: Table): () => boolean {
  const orderVersion = table.orderVersion;
  const rowCount = table.rowCount;
  const shownVersion = table.shownVersion;
  const columns = table.columns.map((c) => ({ meta: c.meta, data: c.data, version: c.data.version }));
  return () =>
    table.orderVersion === orderVersion &&
    table.rowCount === rowCount &&
    table.shownVersion === shownVersion &&
    table.columns.length === columns.length &&
    table.columns.every((c, i) => c.meta === columns[i]!.meta && c.data === columns[i]!.data && c.data.version === columns[i]!.version);
}

/** 列の値の扱い方 */
type ColumnSource =
  /** 違う値の一覧があり、行は番号で引く（code が -1 なら空のセル） */
  | { kind: "domain"; values: string[]; code: (slot: number) => number }
  /**
   * 行ごとに編集用の文字にする（null なら空のセル）。
   * chars：数値・通貨・日付・日時・時刻の列で、編集用の文字に出てくる字の全部（指数の e は小文字）。ほかの列は null。
   * shape：表示の形で打たれた探す文字を、編集用の形に直す（数は「,」と通貨の記号を除く、日付は「/」を「-」に）
   */
  | { kind: "rows"; text: (slot: number) => string | null; chars: string | null; shape?: "number" | "date" };

function sourceOf({ meta, data }: TableColumn, options: SearchOptions): ColumnSource {
  if (data instanceof TextColumn && data.encoding === "dict") {
    const text = data;
    return { kind: "domain", values: [...text.dictionary()], code: (slot) => (text.isNull(slot) ? -1 : text.code(slot)) };
  }
  if (meta.type === "choice") {
    const index = new Map(meta.options.map((o, i) => [o.id, i]));
    const values = (data as TypedColumn).values;
    return {
      kind: "domain",
      values: meta.options.map((o) => o.label),
      code: (slot) => (data.isNull(slot) ? -1 : (index.get(values[slot]!) ?? -1)),
    };
  }
  if (meta.type === "boolean") {
    const values = (data as TypedColumn).values;
    return { kind: "domain", values: ["FALSE", "TRUE"], code: (slot) => (data.isNull(slot) ? -1 : values[slot]!) };
  }
  if (data instanceof TextColumn) {
    return { kind: "rows", text: (slot) => data.isNull(slot) ? null : data.get(slot), chars: null };
  }
  const values = (data as TypedColumn).values;
  const format = numericText(meta, options.regex ? "" : foldWidth(options.query));
  const numeric = meta.type === "number" || meta.type === "currency";
  const date = meta.type === "date" || meta.type === "datetime";
  return {
    kind: "rows",
    text: (slot) => data.isNull(slot) ? null : format(values[slot]!),
    chars: numeric ? "0123456789-.%e" : meta.type === "date" ? "0123456789-" : meta.type === "datetime" ? "0123456789-:. " : "0123456789:.",
    ...(numeric && { shape: "number" as const }),
    ...(date && { shape: "date" as const }),
  };
}

/**
 * この列で探す文字。表示からそのまま写した形（1,200・¥1,200・2026/12/06）でも当たるよう、
 * 数値・通貨の列では「,」・通貨の記号・空白を除き、日付・日時の列では「/」を「-」にする。
 * 探す文字にその列に出てこない字があれば "skip"（その列は探さない）。正規表現とほかの列はそのまま
 */
function columnQuery(source: ColumnSource, options: SearchOptions): SearchOptions | "skip" {
  if (options.regex || source.kind !== "rows" || source.chars === null) return options;
  let needle = foldWidth(options.query);
  if (source.shape === "number") needle = needle.replace(/[,¥￥$€円\s]/g, "").replace(/E/g, "e");
  else if (source.shape === "date") needle = needle.replace(/\//g, "-");
  if (needle === "") return "skip";
  for (const ch of needle) if (!source.chars.includes(ch)) return "skip";
  return needle === options.query ? options : { ...options, query: needle };
}

/** テーブルの col 列目で探す文字（1つのセルの置換で使う）。その列に当たる所がありえなければ "skip" */
export function columnQueryAt(table: Table, col: number, options: SearchOptions): SearchOptions | "skip" {
  return columnQuery(sourceOf(table.columns[col]!, options), options);
}

/**
 * ふつうの検索で、編集用の文字に出てくる字が決まっている列（数値・日付など）の照らし合わせ方。
 * 探す文字にその列に出てこない字があれば "skip"（その列は探さない）。正規表現なら null（いつもの照らし合わせ）
 */
function plainMatch(source: ColumnSource, options: SearchOptions): "skip" | ((text: string) => boolean) | null {
  if (options.regex || source.kind !== "rows") return null;
  if (source.chars === null) {
    // 数字だけなら大文字小文字の区別はなく、全角数字を含む本文だけ変換すればよい。
    const digits = foldWidth(options.query);
    if (!/^[0-9]+$/.test(digits)) return null;
    const matches = plainMatcher(digits, options.matchMode);
    return (text) => matches(text) || (/[０-９]/.test(text) && matches(foldWidth(text)));
  }
  const query = columnQuery(source, options);
  if (query === "skip") return "skip";
  const needle = foldWidth(query.query);
  return plainMatcher(needle, options.matchMode);
}

/** 時間を見て、たまにほかのメッセージに順番を譲る */
function pacer(control: JobControl) {
  let last = performance.now();
  return async (): Promise<boolean> => {
    if (performance.now() - last > 12) {
      await control.pause();
      last = performance.now();
    }
    return control.shouldStop();
  };
}

/** 違う値の一覧を、少しずつ照らし合わせる */
async function testDomain(values: string[], runner: MatchRunner, options: SearchOptions, step: () => Promise<boolean>): Promise<Uint8Array | null> {
  const out = new Uint8Array(values.length);
  for (let i = 0; i < values.length; i += BLOCK_ROWS) {
    const part = values.slice(i, i + BLOCK_ROWS);
    const hits = await runner.test(options, part);
    for (let k = 0; k < part.length; k++) out[i + k] = part[k] === "" ? 0 : hits[k]!;
    if (await step()) return null;
  }
  return out;
}

export type FoundCells = {
  /** 見つけたセルの行（表示順の行番号）と列（左から何列目か）。行の順、同じ行では列の順 */
  rows: Uint32Array;
  cols: Uint32Array;
  /** 見つけたセルの数（上限で止めたときは上限の数） */
  total: number;
  /** 上限に届いて、探すのをやめた */
  capped: boolean;
};

/** 起点から最初に見つけたセルを先に知らせるとき（after なら起点のセルは含めない） */
export type FindStart = { row: number; col: number; after?: boolean; onFirst: (cell: { row: number; col: number }) => void };

/**
 * テーブル全体を探す。結果は表示順の上の行から MAX_FIND_RESULTS 件まで。途中でやめたら null。
 * start を渡すと、起点の行のかたまりから下へ（端まで行ったら上から）探し、起点から最初に見つけたセルを start.onFirst で先に知らせる
 */
export async function findInTable(
  table: Table,
  options: SearchOptions,
  runner: MatchRunner,
  control: JobControl,
  limit = MAX_FIND_RESULTS,
  start?: FindStart,
  workers?: WorkerGroup,
): Promise<FoundCells | null> {
  const step = pacer(control);
  const columns = table.columns.map((column) => sourceOf(column, options));
  const plain = columns.map((source) => plainMatch(source, options));
  const domainHits: (Uint8Array | null)[] = [];
  for (const [col, source] of columns.entries()) {
    if (source.kind !== "domain") {
      domainHits.push(null);
      continue;
    }
    const hits = await testDomain(source.values, runner, options, step);
    if (!hits) return null;
    // 辞書に一致する値がなければ行ごとの照合を省く。
    if (!hits.includes(1)) plain[col] = "skip";
    domainHits.push(hits);
  }
  const width = columns.length;
  const rowCount = table.viewCount();
  const blockCount = Math.ceil(rowCount / BLOCK_ROWS);

  // 大きな表の通常検索だけを分担する。文字列は複製せず、親で検索する。
  const needles = columns.map((source, col) => {
    if (source.kind !== "rows" || source.chars === null || plain[col] === "skip") return null;
    const query = columnQuery(source, options);
    return query === "skip" ? null : foldWidth(query.query);
  });
  const targets = needles.flatMap((needle, col) => needle ? [{ col, needle }] : []);
  const pool: Worker[] = [];
  const pending = new Map<number, Promise<SearchHits | null>>();
  const cancel = new AbortController();
  const abort = () => cancel.abort();
  const stopWorkers = () => {
    cancel.abort();
    workers?.signal?.removeEventListener("abort", abort);
    for (const worker of pool) worker.terminate();
    pool.length = 0;
    pending.clear();
  };

  function dispatch(worker: Worker, block: number) {
    const first = block * BLOCK_ROWS;
    const size = Math.min(rowCount - first, BLOCK_ROWS);
    const task: SearchTask = {
      first, width, matchMode: options.matchMode ?? "contains",
      columns: targets.map(({ col, needle }) => {
        const { meta, data } = table.columns[col]!;
        const raw = (data as TypedColumn).values;
        const values = new Float64Array(size);
        for (let i = 0; i < size; i++) {
          const slot = table.viewSlot(first + i);
          values[i] = data.isNull(slot) ? NaN : raw[slot]!;
        }
        return { col, meta, needle, values };
      }),
    };
    pending.set(block, requestWorker<SearchHits>(worker, task, task.columns.map((c) => c.values.buffer), cancel.signal));
  }

  /** 1つのかたまりで見つけたセル（行 × 列の数 + 列。小さい順）。やめたら null */
  const scanBlock = async (block: number, remote?: Promise<SearchHits | null>): Promise<number[] | null> => {
    const first = block * BLOCK_ROWS;
    const end = Math.min(rowCount, first + BLOCK_ROWS);
    const keys: number[] = [];
    for (let c = 0; c < width; c++) {
      const match = plain[c];
      if (match === "skip" || (remote && needles[c])) continue;
      const source = columns[c]!;
      if (source.kind === "domain") {
        const hits = domainHits[c]!;
        for (let r = first; r < end; r++) {
          const code = source.code(table.viewSlot(r));
          if (code >= 0 && hits[code] === 1) keys.push(r * width + c);
        }
        continue;
      }
      if (match) {
        for (let r = first; r < end; r++) {
          const text = source.text(table.viewSlot(r));
          if (text !== null && text !== "" && match(text)) keys.push(r * width + c);
        }
        if (await step()) return null;
        continue;
      }
      const texts: string[] = [];
      const at: number[] = [];
      for (let r = first; r < end; r++) {
        const text = source.text(table.viewSlot(r));
        if (text === null || text === "") continue;
        texts.push(text);
        at.push(r);
      }
      if (texts.length === 0) continue;
      const hits = await runner.test(options, texts);
      if (control.shouldStop()) return null;
      for (let k = 0; k < texts.length; k++) if (hits[k] === 1) keys.push(at[k]! * width + c);
      if (await step()) return null;
    }
    if (remote) {
      const hits = await remote;
      if (control.shouldStop() || workers?.signal?.aborted) return null;
      if (!(hits instanceof Float64Array)) {
        stopWorkers();
        return scanBlock(block);
      }
      for (const key of hits) keys.push(key);
    }
    keys.sort((a, b) => a - b);
    return keys;
  };

  // 起点のかたまりから下へ、端まで行ったら上から探す（起点がなければ上から）
  const startBlock = start ? Math.max(0, Math.min(blockCount - 1, Math.floor(start.row / BLOCK_ROWS))) : 0;
  const anchor = start ? start.row * width + start.col + (start.after ? 1 : 0) : 0;
  const found: (number[] | undefined)[] = new Array(blockCount);
  let total = 0;
  let firstSent = !start;
  let done = 0;
  try {
    for (let i = 0; i < blockCount; i++) {
      const block = (startBlock + i) % blockCount;
      // 起点のブロックは先に自分で調べ、最初の通知を起動待ちにしない。
      if (i === 1 && workers && workers.concurrency >= 2 && rowCount >= 100_000 && !options.regex &&
          options.query.length >= 3 && targets.length > 0 && targets.length <= 32) {
        if (workers.signal?.aborted) return null;
        workers.signal?.addEventListener("abort", abort);
        try {
          for (let j = 0; j < Math.min(workers.concurrency, blockCount - 1); j++) pool.push(workers.createWorker());
        } catch {
          stopWorkers();
        }
        pool.forEach((worker, j) => dispatch(worker, (block + j) % blockCount));
      }
      const keys = await scanBlock(block, pending.get(block));
      pending.delete(block);
      if (!keys) return null;
      found[block] = keys;
      total += keys.length;
      if (!firstSent && keys.length > 0) {
        // 起点のかたまりでは起点より後ろのセルだけ。端を回ったあとは、そのかたまりの最初のセル
        const first = block === startBlock && i === 0 ? keys.find((k) => k >= anchor) : keys[0];
        if (first !== undefined) {
          firstSent = true;
          start!.onFirst({ row: Math.floor(first / width), col: first % width });
        }
      }
      done += Math.min(rowCount, (block + 1) * BLOCK_ROWS) - block * BLOCK_ROWS;
      control.onProgress?.(done, rowCount);
      // 上限を超えたら、残りは探さない（結果は上の行から上限までにするので、足りなければ下で上のかたまりを探す）
      if (total > limit) break;
      if (await step()) return null;
      // 返答が前後しても検索順に取り出し、空いた Worker に次のブロックを渡す。
      if (pool.length && i + pool.length < blockCount) dispatch(pool[(i - 1) % pool.length]!, (block + pool.length) % blockCount);
    }
  } finally {
    stopWorkers();
  }
  // 起点のかたまりの、起点より前のセルしか当たらなかったとき
  if (!firstSent && found[startBlock]?.length) start!.onFirst({ row: Math.floor(found[startBlock]![0]! / width), col: found[startBlock]![0]! % width });

  const rows: number[] = [];
  const cols: number[] = [];
  let capped = false;
  for (let block = 0; block < blockCount && !capped; block++) {
    let keys = found[block];
    if (!keys) {
      // 上限を超えて止めたあと、まだ探していないかたまり（ほかに見つけたセルがあるので、上限に届いていれば打ち切り）
      if (rows.length >= limit) {
        capped = true;
        break;
      }
      keys = (await scanBlock(block)) ?? undefined;
      if (!keys) return null;
    }
    for (const key of keys) {
      if (rows.length >= limit) {
        capped = true;
        break;
      }
      rows.push(Math.floor(key / width));
      cols.push(key % width);
    }
  }
  return { rows: Uint32Array.from(rows), cols: Uint32Array.from(cols), total: rows.length, capped };
}

/** 置換で書き換えるセル（列は左から何列目か、行は表示順の行番号） */
export type Replacement = { col: number; row: number; text: string };

/**
 * テーブル全体で、当たる所を置き換えた文字を作る（表はまだ変えない）。途中でやめたら null。
 * 置き換えても文字が変わらないセルは含めない。置き換えるセルが limit を超えたら ReplaceLimitError
 * （大きな配列を作り続けて止まらないように。絞り込みで行を分ければ置き換えられる）
 */
export async function replacementsInTable(
  table: Table,
  options: SearchOptions,
  replacement: string,
  runner: MatchRunner,
  control: JobControl,
  limit = MAX_FIND_RESULTS,
): Promise<Replacement[] | null> {
  const step = pacer(control);
  const out: Replacement[] = [];
  const rowCount = table.viewCount();
  const total = rowCount * table.columns.length;
  let done = 0;
  for (let c = 0; c < table.columns.length; c++) {
    const source = sourceOf(table.columns[c]!, options);
    // 探す文字に出てこない字がある数値・日付の列は、置き換える所がない。表示の形（1,200）は編集用の形に直して探す
    const query = columnQuery(source, options);
    if (query === "skip") {
      done += rowCount;
      control.onProgress?.(done, total);
      if (await step()) return null;
      continue;
    }
    if (source.kind === "domain") {
      // 違う値ごとに一度だけ置き換え、行には番号で当てはめる
      const next: (string | null)[] = [];
      for (let i = 0; i < source.values.length; i += BLOCK_ROWS) {
        const part = source.values.slice(i, i + BLOCK_ROWS);
        const replaced = await runner.replace(options, replacement, part);
        for (let k = 0; k < part.length; k++) next.push(part[k] === "" || replaced[k] === part[k] ? null : replaced[k]!);
        if (await step()) return null;
      }
      if (next.every((value) => value === null)) {
        done += rowCount;
        control.onProgress?.(done, total);
        if (await step()) return null;
        continue;
      }
      for (let start = 0; start < rowCount; start += BLOCK_ROWS) {
        const end = Math.min(rowCount, start + BLOCK_ROWS);
        for (let r = start; r < end; r++) {
          const code = source.code(table.viewSlot(r));
          const text = code >= 0 ? next[code] : null;
          if (text !== null && text !== undefined) out.push({ col: c, row: r, text });
          if (out.length > limit) throw new ReplaceLimitError(limit);
        }
        done += end - start;
        control.onProgress?.(done, total);
        if (await step()) return null;
      }
      continue;
    }
    for (let start = 0; start < rowCount; start += BLOCK_ROWS) {
      const end = Math.min(rowCount, start + BLOCK_ROWS);
      const texts: string[] = [];
      const at: number[] = [];
      for (let r = start; r < end; r++) {
        const text = source.text(table.viewSlot(r));
        if (text === null || text === "") continue;
        texts.push(text);
        at.push(r);
      }
      if (texts.length > 0) {
        const replaced = await runner.replace(query, replacement, texts);
        if (control.shouldStop()) return null;
        for (let k = 0; k < texts.length; k++) {
          const text = replaced[k];
          if (text !== null && text !== undefined && text !== texts[k]) out.push({ col: c, row: at[k]!, text });
        }
        if (out.length > limit) throw new ReplaceLimitError(limit);
      }
      done += end - start;
      control.onProgress?.(done, total);
      if (await step()) return null;
    }
  }
  return out;
}

/** 1つのセルの編集用の文字（空のセルは null） */
export function cellEditText(table: Table, row: number, col: number): string | null {
  const column = table.columns[col];
  if (!column || row < 0 || row >= table.viewCount()) return null;
  const slot = table.viewSlot(row);
  return column.data.isNull(slot) ? null : editText(column.meta, column.data.get(slot));
}
