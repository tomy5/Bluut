import { msg } from "../../shared/i18n";
import { CHOICE_COLOR_ORDER, MAX_CHOICES, TYPE_LABELS, type ColumnMeta, type ColumnType } from "../../shared/schema";
import { createColumn, type Column } from "../store/column";
import type { Table, TableColumn } from "../store/table";
import { convertColumn } from "../types/convert";
import { inferType } from "../types/infer";
import type { CellRaw, ParseContext } from "../types/values";
import { EditError, type Step } from "./steps";

/** 貼り付け・置換で入れなかったセルを、理由（型に合わない・10万字を超える）ごとに数える */
export class Skipped {
  private rejected = 0;
  private firstError: string | null = null;
  private tooLong = 0;
  private firstTooLong: string | null = null;

  add(parsed: { message: string; tooLong?: number }, table: Table, row: number, name: string): void {
    // 行番号の整形は最初のエラーを表示するときだけ行う。
    const where = () => msg.workbook.cellAt((table.viewPosition(row) + 1).toLocaleString("ja-JP"), name);
    if (parsed.tooLong !== undefined) {
      this.tooLong++;
      this.firstTooLong ??= msg.workbook.tooLongAt(where(), parsed.tooLong.toLocaleString("ja-JP"));
    } else {
      this.rejected++;
      this.firstError ??= msg.workbook.errorAt(where(), parsed.message);
    }
  }

  summary(): { rejected: number; firstError: string | null; tooLong: number; firstTooLong: string | null } {
    return { rejected: this.rejected, firstError: this.firstError, tooLong: this.tooLong, firstTooLong: this.firstTooLong };
  }
}

/** 書き換えたセルの記録（元に戻す用）。行オブジェクトを作らないよう、配列を並べて持つ */
export class CellChanges {
  /** table：絞り込み中なら、直した行を覚えさせる（条件に合わなくなっても見せたままにする） */
  constructor(private readonly table: Table) {}

  // 1列の連続編集なら先頭の座標だけで復元できる。並べ替えなどで規則が崩れた時点で展開する。
  private firstColumn?: Column;
  private firstSlot = 0;
  private columns?: Column[];
  private slots?: number[];
  readonly before: (CellRaw | null)[] = [];
  readonly after: (CellRaw | null)[] = [];

  record(column: Column, slot: number, value: CellRaw | null): void {
    const index = this.before.length;
    if (!index) {
      this.firstColumn = column;
      this.firstSlot = slot;
    }
    if (!this.columns && column !== this.firstColumn) {
      this.columns = Array<Column>(index).fill(this.firstColumn!);
    }
    if (!this.slots && slot !== this.firstSlot + index) {
      this.slots = [];
      for (let i = 0; i < index; i++) this.slots.push(this.firstSlot + i);
    }
    this.columns?.push(column);
    this.slots?.push(slot);
    this.before.push(column.value(slot));
    this.after.push(value);
    column.set(slot, value);
    this.table.touch(slot);
  }

  undo(): void {
    for (let i = this.before.length - 1; i >= 0; i--) {
      const slot = this.slots?.[i] ?? this.firstSlot + i;
      (this.columns?.[i] ?? this.firstColumn!).set(slot, this.before[i]!);
      this.table.touch(slot);
    }
  }

  redo(): void {
    for (let i = 0; i < this.before.length; i++) {
      const slot = this.slots?.[i] ?? this.firstSlot + i;
      (this.columns?.[i] ?? this.firstColumn!).set(slot, this.after[i]!);
      this.table.touch(slot);
    }
  }

  get size(): number {
    return this.before.length;
  }
}

/** 値から型を決めた列 */
export type Decided = { name: string; type: ColumnType };

export function typeNotice(decided: readonly Decided[]): string | null {
  if (decided.length === 0) return null;
  const tail = msg.workbook.typeTail;
  if (decided.length === 1) return msg.workbook.typeDecidedOne(decided[0]!.name, TYPE_LABELS[decided[0]!.type], tail);
  const list = decided.map((d) => msg.workbook.typeDecidedItem(d.name, TYPE_LABELS[d.type])).join(msg.workbook.typeDecidedSeparator);
  return msg.workbook.typeDecidedMany(decided.length, list, tail);
}

/**
 * 型がまだ決まっていない列（autoType で空の列）なら、入る値から型を決めて列を作り直す。
 * 決めなかったら null。型が今と同じなら step は null
 */
export function decideTypeStep(table: Table, column: TableColumn, values: readonly string[], context: () => ParseContext): { step: Step | null; decided: Decided } | null {
  if (!column.meta.autoType) return null;
  // 以前の貼り付けで自動判定された選択肢は、候補外の値を貼るときだけ文字列に戻す。
  if (!table.isEmpty(column.data)) {
    if (column.meta.type !== "choice") return null;
    const labels = new Set(column.meta.options.map((option) => option.label));
    if (!values.some((value) => value.trim() && !labels.has(value.trim()))) return null;
    const before = { meta: column.meta, data: column.data };
    const next = convertColumn(table, table.columns.indexOf(column), "text", context());
    if (next.failures) return null;
    next.meta.width = before.meta.width;
    const step = {
      undo: () => { column.meta = before.meta; column.data = before.data; },
      redo: () => { column.meta = next.meta; column.data = next.data; },
    };
    step.redo();
    return { step, decided: { name: before.meta.name, type: "text" } };
  }
  const present = values.filter((v) => v.trim() !== "");
  if (present.length === 0) return null;
  const inferred = inferType(present, context(), "clipboard");
  const decided = { name: column.meta.name, type: inferred.type };
  const same =
    inferred.type === column.meta.type &&
    inferred.type !== "choice" &&
    inferred.format.currency === column.meta.format.currency;
  if (same) return { step: null, decided };
  const before = { meta: column.meta, data: column.data };
  const data = createColumn(inferred.type);
  data.ensureLength(table.slotCount);
  const after = {
    meta: { ...column.meta, type: inferred.type, format: inferred.format, options: inferred.options },
    data,
  };
  const apply = (state: { meta: ColumnMeta; data: Column }) => {
    column.meta = state.meta;
    column.data = state.data;
  };
  apply(after);
  return { step: { undo: () => apply(before), redo: () => apply(after) }, decided };
}

export function withNewChoice(meta: ColumnMeta, label: string): ColumnMeta {
  if (meta.options.length >= MAX_CHOICES) {
    throw new EditError(msg.workbook.tooManyChoices(MAX_CHOICES.toLocaleString("ja-JP")));
  }
  const id = meta.options.reduce((max, o) => Math.max(max, o.id), 0) + 1;
  const color = CHOICE_COLOR_ORDER[meta.options.length % CHOICE_COLOR_ORDER.length]!;
  return { ...meta, autoType: false, options: [...meta.options, { id, label, color }] };
}
