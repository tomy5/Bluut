// 健康診断：表の列ごとに、空のセル・重複する値・数式エラーの件数を数える（ディスカッション #81）。
//
// - 見えている行だけを数える（絞り込み中なら、条件に合う行だけ）。集計行と同じ決まり。数を押して絞り込んだあとの行の数と合わせるため
// - 自動では直さない。数は、その列をその条件で絞り込む入口として見せる
// - 窓を開いたときだけ数える。1列ずつ数え、列ごとに一時データを作って捨てる。途中でやめられる
// - 同じ値は、大文字と小文字、前後の空白を区別して比べる（「重複を削除」と同じ）。数値・日付・選択肢・真偽値は値で比べる
// - 空白だけの値は「空」には数えない。空は値がないセルだけ。
//   ふつうの入力では空白だけの値は空のセルになるので、残るのは計算列の結果などだけ

import type { DataCheckColumn } from "../../shared/protocol";
import { TextColumn, type TypedColumn } from "../store/column";
import type { Table, TableColumn } from "../store/table";
import type { JobControl } from "../search/find";

/** 先頭か末尾が空白か。\s は半角・全角の空白、タブ、改行を含む */
const EDGE_SPACE = /^\s|\s$/;

/** 前後に空白があるか */
export function hasEdgeSpace(text: string): boolean {
  return EDGE_SPACE.test(text);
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

/** 診断時は件数だけを返し、絞り込み時は該当スロットにも印を付ける。 */
function numericDuplicates(data: TypedColumn, slots: ArrayLike<number>, marks?: Uint8Array): number {
  const values = data.values;
  let count = 0;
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
  if (n < 2) return 0;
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
        // 2件目を見つけたときだけ、1件目も数える。
        if (previous !== 0xffffffff) {
          count++;
          if (marks) marks[previous - 1] = 1;
          first[key] = 0xffffffff;
        }
        count++;
        if (marks) marks[slot] = 1;
      }
    }
    return count;
  }

  // 小数や値の幅が広い列は並べ替え、同じ値が隣にあるかを二分探索で見る。
  const sorted = new Float64Array(n);
  n = 0;
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i]!;
    if (!data.isNull(slot)) sorted[n++] = values[slot]!;
  }
  sorted.sort();
  if (!marks) {
    // 数えるだけなら元のスロットへの照合は不要。
    for (let i = 0; i < n; i++) {
      if (sorted[i] === sorted[i - 1] || sorted[i] === sorted[i + 1]) count++;
    }
    return count;
  }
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
    if (sorted[lo + 1] === v) {
      marks[slot] = 1;
      count++;
    }
  }
  return count;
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

/** 1つの列の数 */
export function checkColumn(table: Table, column: TableColumn, slots: Uint32Array): DataCheckColumn {
  const { meta, data } = column;
  let empty = 0;
  for (let i = 0; i < slots.length; i++) if (data.isNull(slots[i]!)) empty++;
  let duplicated = 0;
  if (data instanceof TextColumn) {
    const marks = markDuplicates(column, slots, table.slotCount);
    for (let i = 0; i < slots.length; i++) duplicated += marks[slots[i]!]!;
  } else {
    duplicated = numericDuplicates(data as TypedColumn, slots);
  }
  let errors: number | null = null;
  if (meta.formula !== undefined) {
    errors = 0;
    const at = column.errors?.at;
    if (at) for (let i = 0; i < slots.length; i++) if ((at[slots[i]!] ?? 0) !== 0) errors++;
  }
  return {
    columnId: meta.id,
    empty,
    duplicated,
    errors,
    filtered: table.filters.some((f) => f.columnId === meta.id),
  };
}

/** 表のすべての列を、1列ずつ数える。進み具合は調べ終えた列の数。途中でやめたら null */
export async function checkTable(table: Table, control: JobControl): Promise<DataCheckColumn[] | null> {
  const slots = visibleSlots(table);
  const columns: DataCheckColumn[] = [];
  const total = table.columns.length;
  control.onProgress?.(0, total);
  for (let i = 0; i < total; i++) {
    if (control.shouldStop()) return null;
    columns.push(checkColumn(table, table.columns[i]!, slots));
    control.onProgress?.(i + 1, total);
    await control.pause();
  }
  return control.shouldStop() ? null : columns;
}
