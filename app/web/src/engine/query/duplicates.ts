import type { JobControl } from "../jobControl";
import type { EngineResultMap } from "../../shared/protocol";
import { TextColumn, type Column, type TypedColumn } from "../store/column";
import type { Table } from "../store/table";

type DuplicateStatus = { version: number; order: number; count: number; complete: boolean };
const duplicateCache = new WeakMap<Table, WeakMap<Column, DuplicateStatus>>();

function validDuplicateStatus(table: Table, data: Column) {
  const cached = duplicateCache.get(table)?.get(data);
  return cached && cached.version === data.version && cached.order === table.orderVersion ? cached : undefined;
}

export function cachedDuplicateColumns(table: Table): number[] {
  const columns: number[] = [];
  for (const [index, { data }] of table.columns.entries()) {
    if (validDuplicateStatus(table, data)?.count) columns.push(index);
  }
  return columns;
}

/** 見出し用は最初の重複で打ち切り、削除の候補は入力列だけを最後まで調べる。空行は別に扱う。 */
async function scanDuplicates(table: Table, control: JobControl, mode: "first" | "counts"): Promise<number[] | null> {
  if (control.shouldStop()) return null;
  const counts: number[] = [];
  let cache = duplicateCache.get(table);
  if (!cache) duplicateCache.set(table, cache = new WeakMap());
  let deadline = performance.now() + 5;
  for (const [index, { data, meta }] of table.columns.entries()) {
    if (mode === "counts" && meta.formula !== undefined) continue;
    const cached = validDuplicateStatus(table, data);
    if (cached && (cached.complete || mode === "first")) {
      counts[index] = cached.count;
      continue;
    }
    const dict = data instanceof TextColumn && data.encoding === "dict" ? data : undefined;
    const seen = new Set<string | number>();
    let count = 0;
    for (let row = 0; row < table.rowCount; row++) {
      if ((row & 4095) === 0 && performance.now() >= deadline) {
        await control.pause();
        if (control.shouldStop()) return null;
        deadline = performance.now() + 5;
      }
      const slot = table.order[row]!;
      if (data.isNull(slot)) continue;
      const value = dict ? dict.code(slot) : data.get(slot);
      const size = seen.size;
      seen.add(value);
      if (seen.size === size) {
        count++;
        if (mode === "first") break;
      }
    }
    cache.set(data, { version: data.version, order: table.orderVersion, count, complete: mode === "counts" || count === 0 });
    counts[index] = count;
  }
  return counts;
}

export async function duplicateColumns(table: Table, control: JobControl): Promise<EngineResultMap["duplicateColumns"]> {
  const counts = await scanDuplicates(table, control, "first");
  if (!counts) return { status: "stopped" };
  const columns: number[] = [];
  counts.forEach((count, index) => { if (count) columns.push(index); });
  return { status: "done", columns };
}

export async function duplicateCounts(table: Table, control: JobControl): Promise<Record<string, number> | null> {
  const counts = await scanDuplicates(table, control, "counts");
  if (!counts) return null;
  // 完全な空行は全列に共通し、別の列の編集でも増減するので列のキャッシュには含めない。
  const blanks = Math.max(0, table.blankRows().length - 1);
  const result: Record<string, number> = Object.create(null);
  counts.forEach((count, index) => { result[table.columns[index]!.meta.id] = count + blanks; });
  return result;
}

export type DuplicateArgs = [
  order: Uint32Array, n: number, columns: { type: string; data: Column }[], isBlankRow: (position: number) => boolean,
];

/**
 * 重複している行を探す。表示順 order の先頭 n 行を上から見て、比べる列の値がすべて同じ行が前にあれば、その行を重複とする
 * （今の並びで一番上の行を残す）。比べ方は見たとおり：文字は大文字と小文字・前後の空白も区別し、空のセルどうしは同じ。
 * 比べる列がすべて空なら、行全体が空のときだけ比べる。選ばなかった列にあるデータを誤って消さないため。
 *
 * 1列ずつ「値の番号」（0 から。同じ値は同じ番号）を作り、前の列までの組の番号と重ねて、組の番号を作り直す。
 * 行ごとに文字をつないだ鍵を作らないので、100万行でも文字を作らずに済む。
 * 組の数が行の数に達したら（どの行もほかと違うと分かったら）、残りの列は見ずに止める（ID の列があればすぐ終わる）。
 * 番号の振りやすい文字でない列から先に重ねる（文字の列は1つの値ごとに文字を読むので遅い）。
 * 結果は重ねる順によらない（すべての列が同じ行どうしが同じ組になる）。
 * 返すのは、重複している行の表示順の位置（昇順）。
 */
export function duplicatePositions(...args: DuplicateArgs): number[] {
  const rows: number[] = [];
  const scan = scanPositions(args, (_, removed) => rows.push(removed));
  let step = scan.next();
  while (!step.done) step = scan.next();
  return rows;
}

/** 削除とプレビューで同じ順に残す行と消す行を通知する。プレビューでは削除位置の全件を保持しない。 */
export function* scanPositions(
  [order, n, columns, isBlankRow]: DuplicateArgs,
  found: (kept: number, removed: number) => void,
): Generator<void, number> {
  if (n === 0 || columns.length === 0) return 0;
  // 比べる列がすべて空の行
  const blank = new Uint8Array(n).fill(1);
  const ordered = [...columns.filter((c) => c.type !== "text"), ...columns.filter((c) => c.type === "text")];
  // 行ごとの、比べる列の値の組の番号（前の列まで）
  // 最初の列は値の番号がそのまま組の番号になる。0 は空のセル用。
  const firstColumn = ordered[0]!;
  const initial = yield* valueIds(order, n, firstColumn.type, firstColumn.data, blank);
  if (initial.count - 1 === n) return 0;
  const group = initial.ids;
  let groups = initial.count;
  for (let c = 1; c < ordered.length; c++) {
    // 行数が少なくても列数が多い場合は、列の途中で中止を受け付ける。
    if (n < 16384 && c % Math.ceil(16384 / n) === 0) yield;
    const column = ordered[c]!;
    const ids = yield* valueIds(order, n, column.type, column.data, blank);
    if (ids.count - 1 === n) return 0;
    const seen = new Map<number, number>();
    const width = ids.count + 1;
    for (let i = 0; i < n; i++) {
      if (i && (i & 16383) === 0) yield;
      const key = group[i]! * width + ids.ids[i]!;
      let id = seen.get(key);
      if (id === undefined) {
        id = seen.size;
        seen.set(key, id);
      }
      group[i] = id;
    }
    groups = seen.size;
    // どの行もほかの行と違う：重複はない（残りの列を見ないので blank は途中までだが、重複がなければ要らない）
    if (groups === n) return 0;
  }
  // 0 は未出。先頭の行位置に 1 を足して保持する。
  const first = new Uint32Array(groups);
  let count = 0;
  for (let i = 0; i < n; i++) {
    if (i && (i & 16383) === 0) yield;
    if (blank[i] && !isBlankRow(i)) continue;
    const g = group[i]!;
    if (first[g]) {
      found(first[g]! - 1, i);
      count++;
    } else {
      first[g] = i + 1;
    }
  }
  return count;
}

/** 1列の、表示順の位置ごとの値の番号（空のセルは 0、値は 1 から）。値のあるセルの行は blank を 0 にする */
function* valueIds(order: Uint32Array, n: number, type: string, data: Column, blank: Uint8Array): Generator<void, { ids: Uint32Array; count: number }> {
  const ids = new Uint32Array(n);
  if (type === "text") {
    const text = data as TextColumn;
    const seen = new Map<string, number>();
    for (let i = 0; i < n; i++) {
      if (i && (i & 16383) === 0) yield;
      const slot = order[i]!;
      if (text.isNull(slot)) continue;
      const value = text.get(slot);
      let id = seen.get(value);
      if (id === undefined) {
        id = seen.size + 1;
        seen.set(value, id);
      }
      ids[i] = id;
      blank[i] = 0;
    }
    return { ids, count: seen.size + 1 };
  }
  // 数値・通貨・日付・日時・真偽値・選択肢（選択肢は番号）。Map は -0 と 0 を同じに扱う
  const values = (data as TypedColumn).values;
  const seen = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    if (i && (i & 16383) === 0) yield;
    const slot = order[i]!;
    if (data.isNull(slot)) continue;
    const value = values[slot]!;
    let id = seen.get(value);
    if (id === undefined) {
      id = seen.size + 1;
      seen.set(value, id);
    }
    ids[i] = id;
    blank[i] = 0;
  }
  return { ids, count: seen.size + 1 };
}
