// 絞り込み：列ごとの条件を、すべて満たす行だけを見せる。
//
// - 照らし合わせるのは編集用の文字か元の値（数値・日付の範囲は元の値の大小で比べる）
// - テキストの「含む」「等しい」は、大文字・小文字、全角・半角を区別しない（検索と同じ決まり）。値の一覧（values）は、そのままの値で比べる
// - 辞書化したテキストの列は、違う値ごとに一度だけ照らし合わせ、行には番号で当てはめる
// - 絞り込みは見た目の設定で、データも元に戻す記録も変えない。条件は保存しない（開き直すとすべての行が見える）
// - 止まらないよう、行を少しずつ照らし合わせ、時間がたったらほかのメッセージに順番を譲る
// - 「重複する値」（duplicated）は、ほかの列の条件を通った行の中で比べる。健康診断の窓が、見えている行だけを数えるのと合わせるため。
//   duplicated の条件が2つの列にあるときは、どちらも duplicated 以外の条件を通った行の中で比べる

import {
  MAX_FILTER_VALUES,
  type ColumnFilter,
  type FilterCondition,
  type FilterValuesResult,
} from "../../shared/protocol";
import { TextColumn, type TypedColumn } from "../store/column";
import { filterFitsType, type Table, type TableColumn } from "../store/table";
import { editText, isoDate, MS_PER_DAY, parseInput, parseYmdAscii, type ParseContext } from "../types/values";
import { compileSearch, foldWidth } from "../search/matcher";
import { BLOCK_ROWS, type JobControl } from "../search/find";
import { TYPE_LABELS } from "../../shared/schema";
import { msg } from "../../shared/i18n";
import { edgeSpaceTest, markDuplicates } from "./dataCheck";

/** 条件が正しくないときのエラー（画面に出せる日本語） */
export class FilterError extends Error {}

/** スロットが条件に合うか */
type Predicate = (slot: number) => boolean;

const fold = (text: string) => foldWidth(text).toLowerCase();

/**
 * 1つの列の条件から、スロットごとの照らし合わせを作る。条件が正しくなければ FilterError。
 * duplicated は、比べる行の中で同じ値がある行の印（duplicates）を渡す。predicateForAll が作る
 */
export function predicateFor(column: TableColumn, condition: FilterCondition, ctx: ParseContext, duplicates?: Uint8Array): Predicate {
  const { meta, data } = column;
  if (!filterFitsType(condition.kind, meta.type)) {
    throw new FilterError(msg.check.filterWrongType(meta.name, TYPE_LABELS[meta.type]));
  }
  switch (condition.kind) {
    case "validationErrors":
      if (!meta.validation) throw new FilterError(msg.validation.invalid);
      if (!column.violations) throw new FilterError(msg.validation.incomplete);
      return (slot) => column.violations?.marks[slot] === 1;
    case "formulaErrors":
      if (meta.formula === undefined) throw new FilterError(msg.check.filterNotFormula(meta.name));
      // 計算し直すたびにエラーの印は作り直すので、そのときの印を見る
      return (slot) => (column.errors?.at[slot] ?? 0) !== 0;
    case "edgeSpace":
      return edgeSpaceTest(column);
    case "duplicated": {
      if (!duplicates) throw new Error("duplicated の条件には、比べる行の印が要ります");
      const marks = duplicates;
      return (slot) => marks[slot] === 1;
    }
    case "empty":
      return (slot) => data.isNull(slot);
    case "notEmpty":
      return (slot) => !data.isNull(slot);
    case "contains":
    case "notContains":
    case "equals": {
      if (condition.text === "") throw new FilterError(msg.check.filterEmptyText);
      let test: (text: string) => boolean;
      if (condition.kind === "equals") {
        const target = fold(condition.text);
        test = (text) => fold(text) === target;
      } else {
        const compiled = compileSearch({ query: condition.text, regex: false });
        if (!compiled.ok) throw new FilterError(compiled.message);
        test = compiled.matcher.test;
      }
      const negate = condition.kind === "notContains";
      // 空のセルは「含む」「等しい」には合わず、「含まない」には合う
      const text = data as TextColumn;
      if (text.encoding === "dict") {
        const dict = text.dictionary();
        const hits = new Uint8Array(dict.length);
        for (let i = 0; i < dict.length; i++) hits[i] = test(dict[i]!) ? 1 : 0;
        return (slot) => (text.isNull(slot) ? negate : (hits[text.code(slot)] === 1) !== negate);
      }
      return (slot) => (text.isNull(slot) ? negate : test(text.get(slot)) !== negate);
    }
    case "range": {
      const bound = (input: string, label: string): number | null => {
        if (input.trim() === "") return null;
        const parsed = parseInput(meta, input, ctx);
        if (!parsed.ok || parsed.value === null) {
          throw new FilterError(msg.check.filterBadBound(label, parsed.ok ? "" : parsed.message));
        }
        return parsed.value as number;
      };
      const min = bound(condition.min, msg.filter.atLeast);
      const max = bound(condition.max, msg.filter.atMost);
      if (min === null && max === null) throw new FilterError(msg.check.filterNoBound(msg.filter.atLeast, msg.filter.atMost));
      if (min !== null && max !== null && min > max) throw new FilterError(msg.check.filterMinOverMax(msg.filter.atLeast, msg.filter.atMost));
      const values = (data as TypedColumn).values;
      const lo = min ?? -Infinity;
      const hi = max ?? Infinity;
      return (slot) => !data.isNull(slot) && values[slot]! >= lo && values[slot]! <= hi;
    }
    case "values": {
      const wanted = new Set(condition.values);
      const empty = condition.empty;
      if (wanted.size === 0 && !empty) throw new FilterError(msg.check.filterNothingChosen);
      if (meta.type === "text") {
        const text = data as TextColumn;
        if (text.encoding === "dict") {
          const dict = text.dictionary();
          const hits = new Uint8Array(dict.length);
          for (let i = 0; i < dict.length; i++) hits[i] = wanted.has(dict[i]!) ? 1 : 0;
          return (slot) => (text.isNull(slot) ? empty : hits[text.code(slot)] === 1);
        }
        return (slot) => (text.isNull(slot) ? empty : wanted.has(text.get(slot)));
      }
      // 選択肢・真偽値・日付・日時は、選んだ値を一度だけ内部の数値に直しておく
      const values = (data as TypedColumn).values;
      const keys = new Set<number>();
      if (meta.type === "date" || meta.type === "datetime") {
        for (const value of wanted) {
          const days = parseYmdAscii(value, 0, value.length);
          if (days != null) keys.add(days);
        }
        if (meta.type === "datetime") {
          return (slot) => data.isNull(slot) ? empty : keys.has(Math.floor(values[slot]! / MS_PER_DAY));
        }
      } else if (meta.type === "choice") {
        for (const o of meta.options) if (wanted.has(o.label)) keys.add(o.id);
      } else {
        if (wanted.has("TRUE")) keys.add(1);
        if (wanted.has("FALSE")) keys.add(0);
      }
      return (slot) => (data.isNull(slot) ? empty : keys.has(values[slot]!));
    }
  }
}

/** 条件すべてから、行が合うかの照らし合わせを作る */
export function predicateForAll(table: Table, filters: readonly ColumnFilter[], ctx: ParseContext): Predicate {
  const columnOf = (f: ColumnFilter) => {
    const column = table.columns.find((c) => c.meta.id === f.columnId);
    if (!column) throw new FilterError(msg.check.columnNotFound);
    return column;
  };
  // duplicated 以外の条件を先に作り、それを通った行の中で、duplicated の列の同じ値を探す
  const others = filters.filter((f) => f.condition.kind !== "duplicated").map((f) => predicateFor(columnOf(f), f.condition, ctx));
  const duplicateFilters = filters.filter((f) => f.condition.kind === "duplicated");
  let among: number[] | null = null;
  if (duplicateFilters.length > 0) {
    among = [];
    for (let r = 0; r < table.rowCount; r++) {
      const slot = table.order[r]!;
      if (others.every((p) => p(slot))) among.push(slot);
    }
  }
  const parts = [
    ...others,
    ...duplicateFilters.map((f) => {
      const column = columnOf(f);
      if (!filterFitsType(f.condition.kind, column.meta.type)) throw new FilterError(msg.check.filterWrongType(column.meta.name, TYPE_LABELS[column.meta.type]));
      return predicateFor(column, f.condition, ctx, markDuplicates(column, among!, table.slotCount));
    }),
  ];
  if (parts.length === 1) return parts[0]!;
  return (slot) => {
    for (const p of parts) if (!p(slot)) return false;
    return true;
  };
}

/**
 * すべての行を照らし合わせ、スロットごとに見せるか（1 = 見せる）を作る。表はまだ変えない。
 * 少しずつ進め、時間がたったらほかのメッセージに順番を譲る。途中でやめたら null
 */
export async function matchRows(table: Table, predicate: Predicate, control: JobControl): Promise<Uint8Array | null> {
  const shown = new Uint8Array(Math.max(table.slotCount, 1));
  let last = performance.now();
  for (let start = 0; start < table.rowCount; start += BLOCK_ROWS) {
    const end = Math.min(table.rowCount, start + BLOCK_ROWS);
    for (let r = start; r < end; r++) {
      const slot = table.order[r]!;
      if (predicate(slot)) shown[slot] = 1;
    }
    control.onProgress?.(end, table.rowCount);
    if (performance.now() - last > 12) {
      await control.pause();
      last = performance.now();
    }
    if (control.shouldStop()) return null;
  }
  return shown;
}

/** 絞り込んだあとに直した・足した行のうち、条件に合わないのに見せている行の数 */
export function countStale(table: Table, ctx: ParseContext): number {
  if (!table.filtered || table.touched.size === 0 || table.filters.length === 0) return 0;
  let predicate: Predicate;
  try {
    predicate = predicateForAll(table, table.filters, ctx);
  } catch {
    return 0;
  }
  let n = 0;
  for (const slot of table.touched) if (table.isShown(slot) && !predicate(slot)) n++;
  return n;
}

/**
 * 値の一覧で絞り込むための、列の違う値と行数（絞り込む前の全部の行で数える）。
 * テキストは違う値が MAX_FILTER_VALUES を超えたら数えるのをやめる
 */
export function filterValues(table: Table, column: TableColumn): FilterValuesResult {
  const { meta, data } = column;
  if (!filterFitsType("values", meta.type)) return { ok: false };
  const counts = new Map<string, number>();
  let empty = 0;
  if (meta.type === "text") {
    const text = data as TextColumn;
    for (let r = 0; r < table.rowCount; r++) {
      const slot = table.order[r]!;
      if (text.isNull(slot)) {
        empty++;
        continue;
      }
      const value = text.get(slot);
      const n = counts.get(value);
      if (n === undefined && counts.size >= MAX_FILTER_VALUES) return { ok: false };
      counts.set(value, (n ?? 0) + 1);
    }
  } else {
    const byKey = new Map<number, number>();
    const isDate = meta.type === "date" || meta.type === "datetime";
    const values = (data as TypedColumn).values;
    for (let r = 0; r < table.rowCount; r++) {
      const slot = table.order[r]!;
      if (data.isNull(slot)) empty++;
      else {
        // 1970年より前の日時も当日の午前0時に切り下げる。
        const key = meta.type === "datetime" ? Math.floor(values[slot]! / MS_PER_DAY) : values[slot]!;
        byKey.set(key, (byKey.get(key) ?? 0) + 1);
      }
    }
    if (isDate) {
      // 列の表示が年月だけでも、日付を区別できるよう年・月・日をすべて返す。
      const dates = [...byKey].sort(([a], [b]) => a - b);
      return { ok: true, values: dates.map(([days, count]) => ({ value: isoDate(days), count })), empty };
    }
    // 選択肢は選択肢の並び順で、使っていない選択肢も 0 行として出す
    if (meta.type === "choice") {
      return { ok: true, values: meta.options.map((o) => ({ value: o.label, count: byKey.get(o.id) ?? 0 })), empty };
    }
    return { ok: true, values: [1, 0].map((k) => ({ value: k === 1 ? "TRUE" : "FALSE", count: byKey.get(k) ?? 0 })), empty };
  }
  // 並べ替えと同じ文字の比べ方
  const collator = new Intl.Collator("ja", { numeric: true });
  const list = [...counts].map(([value, count]) => ({ value, count }));
  list.sort((a, b) => b.count - a.count || collator.compare(a.value, b.value));
  return { ok: true, values: list, empty };
}

/** セルの値と同じ行だけを見せる条件（空のセルなら「空のセル」） */
export function conditionFromCell(table: Table, column: TableColumn, slot: number): FilterCondition {
  const { meta, data } = column;
  if (data.isNull(slot)) return { kind: "empty" };
  const text = editText(meta, data.get(slot));
  // セルからの絞り込みでは日時の時刻まで一致させる。
  if (filterFitsType("range", meta.type)) return { kind: "range", min: text, max: text };
  return { kind: "values", values: [text], empty: false };
}
