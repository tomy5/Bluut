import { ensureWorkers, requestWorker, terminateWorkers, type WorkerGroup } from "../parallel";
// 健康診断：表の列ごとに、空のセル・文字列の両端の空白・重複する値・数式エラー・入力規則違反の件数を数える（ディスカッション #81）。
//
// - 見えている行だけを数える（絞り込み中なら、条件に合う行だけ）。集計行と同じ決まり。数を押して絞り込んだあとの行の数と合わせるため
// - 自動では直さない。数は、その列をその条件で絞り込む入口として見せる
// - 窓を開いたときだけ数える。途中でやめられる
// - 同じ値は、大文字と小文字、前後の空白を区別して比べる（「重複を削除」と同じ）。数値・日付・選択肢・真偽値は値で比べる
// - 空白だけの値は「空」には数えない。空は値がないセルだけ。
//   ふつうの入力では空白だけの値は空のセルになるので、残るのは計算列の結果などだけ

import { countDuplicates } from "./countDuplicates";
import type { DataCheckStatusResult, DataCheckColumn, DuplicateValues, DuplicateCount } from "../../shared/protocol";
import { TextColumn, type TypedColumn } from "../store/column";
import type { Table, TableColumn } from "../store/table";
import type { JobControl } from "../search/find";

/** 先頭か末尾が空白か。\s は半角・全角の空白、タブ、改行を含む */
const SPACE = /\s/;

/** 前後に空白があるか */
export function hasEdgeSpace(text: string): boolean {
  return text.length > 0 && (SPACE.test(text[0]!) || SPACE.test(text[text.length - 1]!));
}

/**
 * slots の行の中で、同じ値がほかの行にもあるスロットに 1 を付ける（1件目も付ける）。空のセルには付けない。
 * 返す配列の長さは slotCount（スロットの番号で引く）
 */
export function markDuplicates(column: TableColumn, slots: ArrayLike<number>, slotCount: number): Uint8Array {
  const marks = new Uint8Array(Math.max(slotCount, 1));
  const { data } = column;
  if (data instanceof TextColumn) {
    if (data.encoding === "dict") {
      // 辞書の番号ごとに数える
      const counts = new Uint32Array(data.dictionary().length);
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i]!;
        if (!data.isNull(slot)) counts[data.code(slot)]!++;
      }
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i]!;
        if (!data.isNull(slot) && counts[data.code(slot)]! > 1) marks[slot] = 1;
      }
      return marks;
    }
    const counts = new Map<string, number>();
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]!;
      if (!data.isNull(slot)) {
        const value = data.get(slot);
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    }
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]!;
      if (!data.isNull(slot) && counts.get(data.get(slot))! > 1) marks[slot] = 1;
    }
    return marks;
  }
  numericDuplicates(data as TypedColumn, slots, marks);
  return marks;
}

/** 絞り込みでは該当する行の位置に印を付ける。 */
function numericDuplicates(data: TypedColumn, slots: ArrayLike<number>, marks: Uint8Array): void {
  const values = data.values;
  let n = 0;
  let min = Infinity;
  let max = -Infinity;
  let integers = true;
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i]!;
    if (data.isNull(slot)) continue;
    const v = values[slot]!;
    n++;
    if (!Number.isSafeInteger(v)) integers = false;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (n < 2) return;
  // 日付・選択肢・連番などの狭い整数範囲は、最初のスロット + 1 を直接引く。
  // 一時配列は下の並べ替え用と同じバイト数までに抑える。
  if (integers && max - min < 2 * n) {
    const first = new Uint32Array(max - min + 1);
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]!;
      if (data.isNull(slot)) continue;
      const key = values[slot]! - min;
      const previous = first[key]!;
      if (previous === 0) first[key] = slot + 1;
      else {
        marks[previous - 1] = 1;
        marks[slot] = 1;
      }
    }
    return;
  }

  // 小数や値の幅が広い列は並べ替え、同じ値が隣にあるかを二分探索で見る。
  const sorted = new Float64Array(n);
  n = 0;
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i]!;
    if (!data.isNull(slot)) sorted[n++] = values[slot]!;
  }
  sorted.sort();
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i]!;
    if (data.isNull(slot)) continue;
    const v = values[slot]!;
    // v が最初に出てくる位置
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (sorted[mid]! < v) lo = mid + 1;
      else hi = mid;
    }
    if (sorted[lo + 1] === v) marks[slot] = 1;
  }
}

/** 前後に空白がある値か、を照らし合わせる関数（テキストの列。辞書化した列は、違う値ごとに一度だけ調べる） */
export function edgeSpaceTest(column: TableColumn): (slot: number) => boolean {
  const text = column.data as TextColumn;
  if (text.encoding === "dict") {
    const dict = text.dictionary();
    const hits = new Uint8Array(dict.length);
    for (let i = 0; i < dict.length; i++) hits[i] = hasEdgeSpace(dict[i]!) ? 1 : 0;
    return (slot) => !text.isNull(slot) && hits[text.code(slot)] === 1;
  }
  return (slot) => !text.isNull(slot) && hasEdgeSpace(text.get(slot));
}

/** 見えている行のスロット（表示順） */
export function visibleSlots(table: Table): Uint32Array {
  const n = table.viewCount();
  const slots = new Uint32Array(n);
  for (let r = 0; r < n; r++) slots[r] = table.viewSlot(r);
  return slots;
}

function copyValues(data: TypedColumn, slots: Uint32Array): DuplicateValues {
  const values = new Float64Array(slots.length);
  let n = 0;
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i]!;
    if (!data.isNull(slot)) values[n++] = data.values[slot]!;
  }
  return values.subarray(0, n);
}

export function checkColumn(table: Table, column: TableColumn, slots: Uint32Array): DataCheckColumn {
  const scan = scanColumn(table, column, slots, false);
  let step = scan.next();
  while (!step.done) step = scan.next();
  return step.value;
}

function* scanColumn(table: Table, column: TableColumn, slots: Uint32Array, interruptible: boolean): Generator<void, DataCheckColumn> {
  const { data } = column;
  // 大きな数値列は子 Worker が使えないときだけ、途中で止められるように Map で数える。
  if (!(data instanceof TextColumn) && (!interruptible || slots.length < 16384)) {
    const values = copyValues(data as TypedColumn, slots);
    return resultFor(table, column, slots, slots.length - values.length, countDuplicates(values));
  }
  // 件数だけなら行ごとの印は不要。初回・2回目・それ以降を区別し、1回の走査で数える。
  let empty = 0;
  let edgeSpace = 0;
  const hasSpace = data instanceof TextColumn ? edgeSpaceTest(column) : null;
  let duplicated = 0;
  if (data instanceof TextColumn && data.encoding === "dict") {
    const seen = new Uint8Array(data.dictionary().length);
    for (let i = 0; i < slots.length; i++) {
      if (i && (i & 16383) === 0) yield;
      const slot = slots[i]!;
      if (data.isNull(slot)) { empty++; continue; }
      if (hasSpace?.(slot)) edgeSpace++;
      const key = data.code(slot);
      if (!seen[key]) seen[key] = 1;
      else {
        duplicated += seen[key] === 1 ? 2 : 1;
        seen[key] = 2;
      }
    }
  } else {
    const seen = new Map<string | number, boolean>();
    for (let i = 0; i < slots.length; i++) {
      if (i && (i & 16383) === 0) yield;
      const slot = slots[i]!;
      if (data.isNull(slot)) { empty++; continue; }
      if (hasSpace?.(slot)) edgeSpace++;
      const value = data.get(slot);
      const repeated = seen.get(value);
      if (repeated === undefined) seen.set(value, false);
      else if (repeated) duplicated++;
      else {
        duplicated += 2;
        seen.set(value, true);
      }
    }
  }
  return resultFor(table, column, slots, empty, duplicated, hasSpace ? edgeSpace : null);
}

function resultFor(table: Table, column: TableColumn, slots: Uint32Array, empty: number, duplicated: number, edgeSpace: number | null = null): DataCheckColumn {
  const { meta } = column;
  let errors: number | null = null;
  if (meta.formula !== undefined) {
    errors = 0;
    const at = column.errors?.at;
    if (at) for (let i = 0; i < slots.length; i++) if ((at[slots[i]!] ?? 0) !== 0) errors++;
  }
  let violations = 0;
  if (column.violations) {
    for (const slot of slots) violations += column.violations.marks[slot] ?? 0;
  }
  return {
    columnId: meta.id,
    ...(meta.validation && { violations: column.violations ? violations : null }),
    empty,
    edgeSpace,
    duplicated,
    errors,
    filtered: table.filters.some((f) => f.columnId === meta.id) || table.groups.some(g => g.some(f => f.columnId === meta.id)),
  };
}

/** 完了順に進捗を送り、結果は元の列順で返す。 */
export async function checkTable(
  table: Table, control: JobControl, options?: WorkerGroup, targets: readonly TableColumn[] = table.columns,
): Promise<DataCheckColumn[] | null> {
  const slots = visibleSlots(table);
  const total = targets.length;
  const results = new Array<DataCheckColumn>(total);
  const stopped = () => control.shouldStop() || options?.signal?.aborted;
  let done = 0;
  control.onProgress?.(0, total);
  const numeric: number[] = [];
  const local: number[] = [];
  for (let i = 0; i < total; i++) {
    if (targets[i]!.data instanceof TextColumn) local.push(i);
    else numeric.push(i);
  }
  const workers = options && slots.length >= 100_000 ? Math.min(numeric.length, options.concurrency) : 0;
  let next = 0;
  async function runWorker(worker: Worker, config: WorkerGroup) {
    while (!stopped() && next < numeric.length) {
      const i = numeric[next++]!;
      const column = targets[i]!;
      const values = copyValues(column.data as TypedColumn, slots);
      // 転送後は配列を読めないので空の件数を先に確定する。
      const empty = slots.length - values.length;
      const count = await requestWorker<DuplicateCount>(worker, values, [values.buffer], config.signal);
      if (count === null || !Number.isInteger(count) || count < 0 || count > slots.length - empty || stopped()) return;
      results[i] = resultFor(table, column, slots, empty, count);
      control.onProgress?.(++done, total);
    }
  }
  async function runLocal(indices: number[]) {
    for (const i of indices) {
      if (stopped()) return;
      if (results[i]) continue;
      const scan = scanColumn(table, targets[i]!, slots, true);
      let step = scan.next();
      while (!step.done) {
        await control.pause();
        if (stopped()) return;
        step = scan.next();
      }
      results[i] = step.value;
      control.onProgress?.(++done, total);
      await control.pause();
    }
  }
  const pool: Worker[] = [];
  if (options && !stopped() && (workers >= 2 || (workers === 1 && options.signal)) && ensureWorkers(options, pool, workers)) {
    try {
      await Promise.all([...pool.map(worker => runWorker(worker, options)), runLocal(local)]);
    } finally {
      terminateWorkers(pool);
    }
  }
  // 小さい表では対象列すべて、子 Worker が使えなかった場合は未完了の列だけを調べる。
  if (!stopped() && done < total) await runLocal([...targets.keys()]);
  return stopped() ? null : results;
}

type ColumnStatus = {
  data: TableColumn["data"];
  version: number;
  order: number;
  shown: number;
  errors: TableColumn["errors"];
  violations: TableColumn["violations"];
  issues: DataCheckStatusResult["columns"][number];
};
const statusCache = new WeakMap<Table, WeakMap<TableColumn, ColumnStatus>>();

function validStatus(table: Table, column: TableColumn) {
  const cached = statusCache.get(table)?.get(column);
  if (!cached || cached.data !== column.data || cached.version !== column.data.version ||
      cached.order !== table.orderVersion || cached.shown !== table.shownVersion) return;
  const errors = column.meta.formula === undefined ? undefined : column.errors;
  const violations = column.meta.validation ? column.violations : undefined;
  if (cached.errors === errors && cached.violations === violations) return cached.issues;
}

export function cachedColumnIssues(table: Table): DataCheckStatusResult["columns"] {
  const columns: DataCheckStatusResult["columns"] = {};
  for (const [index, column] of table.columns.entries()) {
    const issues = validStatus(table, column);
    if (issues?.length) columns[index] = issues;
  }
  return columns;
}

/** 表示行を列ごとに一度ずつ調べる。空欄は列の情報として返すが、警告には含めない。 */
export async function checkStatus(table: Table, control: JobControl): Promise<DataCheckStatusResult> {
  if (control.shouldStop()) return { status: "stopped", columns: {} };
  const rows = table.viewCount();
  const columns: DataCheckStatusResult["columns"] = {};
  let incomplete = false;
  let cache = statusCache.get(table);
  if (!cache) statusCache.set(table, cache = new WeakMap());
  let deadline = performance.now() + 5;
  for (const [index, column] of table.columns.entries()) {
    const { data, meta } = column;
    const errors = meta.formula === undefined ? undefined : column.errors;
    const violations = meta.validation ? column.violations : undefined;
    if (meta.validation && !violations) incomplete = true;
    const cached = validStatus(table, column);
    if (cached) {
      if (cached.length) columns[index] = cached;
      continue;
    }
    const text = data instanceof TextColumn ? data : undefined;
    let empty = false;
    let edgeSpace = false;
    let formula = false;
    let validation = false;
    for (let row = 0; row < rows; row++) {
      if ((row & 4095) === 0 && performance.now() >= deadline) {
        await control.pause();
        if (control.shouldStop()) return { status: "stopped", columns: {} };
        deadline = performance.now() + 5;
      }
      const slot = table.viewSlot(row);
      if (errors?.at[slot]) formula = true;
      if (violations?.marks[slot]) validation = true;
      if (data.isNull(slot)) empty = true;
      else if (text && !edgeSpace && hasEdgeSpace(text.get(slot))) edgeSpace = true;
      if (empty && (!text || edgeSpace) && (!errors?.count || formula) && (!violations?.count || validation)) break;
    }
    const issues: ColumnStatus["issues"] = [];
    if (empty) issues.push("empty");
    if (edgeSpace) issues.push("edgeSpace");
    if (formula) issues.push("formula");
    if (validation) issues.push("validation");
    cache.set(column, { data, version: data.version, order: table.orderVersion, shown: table.shownVersion, errors, violations, issues });
    if (issues.length) columns[index] = issues;
  }
  const issues = Object.values(columns);
  const error = issues.some((list) => list.includes("formula") || list.includes("validation"));
  const warning = issues.some((list) => list.includes("edgeSpace"));
  return { status: error ? "error" : incomplete ? "incomplete" : warning ? "warning" : "normal", columns };
}
