import { msg } from "../../shared/i18n";
import { initialChoiceColor, MAX_CHOICES, TYPE_LABELS, type ColumnMeta, type ColumnType } from "../../shared/schema";
import { swapBytes, createColumn, type Column } from "../store/column";
import type { Table, TableColumn } from "../store/table";
import { convertColumn } from "../types/convert";
import { inferType } from "../types/infer";
import type { CellRaw, ParseContext } from "../types/values";
import { updateChoiceFilters } from "../query/filterPresets";
import { combine, EditError, restoreMeta, type Step } from "./steps";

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

/** 列ごとに連続する行をまとめる。矩形の貼り付けでも各セルに列と行番号を持たせない。 */
export class CellChanges {
  private first?: ColumnChanges;
  private others?: Map<Column, ColumnChanges>;
  size = 0;

  constructor(private readonly table: Table) {}

  record(column: Column, slot: number, value: CellRaw | null): void {
    let part = this.first ??= new ColumnChanges(column);
    if (part.column !== column) {
      const others = this.others ??= new Map();
      const known = others.get(column);
      part = known ?? new ColumnChanges(column);
      if (!known) others.set(column, part);
    }
    part.record(slot, value);
    this.table.touch(slot);
    this.size++;
  }

  get bytes(): number {
    let total = this.first?.bytes ?? 0;
    this.others?.forEach(part => { total += part.bytes; });
    return total;
  }

  get firstWasBlank(): boolean {
    return this.first?.before[0] === null;
  }

  undo(): void {
    this.first?.undo(this.table);
    this.others?.forEach(part => part.undo(this.table));
  }

  redo(): void {
    this.first?.redo(this.table);
    this.others?.forEach(part => part.redo(this.table));
  }
}

class ColumnChanges {
  constructor(readonly column: Column) {}

  private textBytes = 0;

  get bytes(): number {
    // 値の前後を保持する配列は伸長時の余りを含めて1セル32バイト、
    // 飛び飛びの行番号は各8バイト。文字列は UTF-16 で見積もる。
    return 32 * this.before.length + 8 * (this.slots?.length ?? 0) + this.textBytes;
  }

  private firstSlot = 0;
  private slots?: number[];
  readonly before: (CellRaw | null)[] = [];
  readonly after: (CellRaw | null)[] = [];

  record(slot: number, value: CellRaw | null): void {
    const index = this.before.length;
    if (!index) this.firstSlot = slot;
    if (!this.slots && slot !== this.firstSlot + index) {
      this.slots = [];
      for (let i = 0; i < index; i++) this.slots.push(this.firstSlot + i);
    }
    this.slots?.push(slot);
    const old = this.column.value(slot);
    if (typeof old === "string") this.textBytes += old.length * 2;
    if (typeof value === "string") this.textBytes += value.length * 2;
    this.before.push(old);
    this.after.push(value);
    this.column.set(slot, value);
  }

  undo(table: Table): void {
    for (let i = this.before.length - 1; i >= 0; i--) {
      const slot = this.slots?.[i] ?? this.firstSlot + i;
      this.column.set(slot, this.before[i]!);
      table.touch(slot);
    }
  }

  redo(table: Table): void {
    for (let i = 0; i < this.before.length; i++) {
      const slot = this.slots?.[i] ?? this.firstSlot + i;
      this.column.set(slot, this.after[i]!);
      table.touch(slot);
    }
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
export function decideTypeStep(table: Table, column: TableColumn, values: readonly string[], context: () => ParseContext, inferChoices = false): { step: Step | null; decided: Decided } | null {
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
      bytes: swapBytes(before.data, next.data),
      undo: () => { restoreMeta(column, before.meta); column.data = before.data; },
      redo: () => { restoreMeta(column, next.meta); column.data = next.data; },
    };
    step.redo();
    const filters = updateChoiceFilters(table, before.meta, next.meta);
    return { step: filters ? combine([step, filters]) : step, decided: { name: before.meta.name, type: "text" } };
  }
  const present = values.filter((v) => v.trim() !== "");
  if (present.length === 0) return null;
  const inferred = inferType(present, context(), "clipboard", inferChoices);
  const decided = { name: column.meta.name, type: inferred.type };
  const same =
    inferred.type === column.meta.type &&
    inferred.type !== "choice" &&
    inferred.format.currency === column.meta.format.currency;
  if (same) return { step: null, decided };
  const before = { meta: column.meta, data: column.data };
  const data = createColumn(inferred.type);
  data.ensureLength(table.slotCount);
  const { choiceInference: _previous, ...meta } = column.meta;
  const after = {
    meta: { ...meta, type: inferred.type, format: inferred.format, options: inferred.options,
      ...(inferred.choiceInference && { choiceInference: inferred.choiceInference }) },
    data,
  };
  const apply = (state: { meta: ColumnMeta; data: Column }) => {
    restoreMeta(column, state.meta);
    column.data = state.data;
  };
  apply(after);
  const step = { bytes: swapBytes(before.data, data), undo: () => apply(before), redo: () => apply(after) };
  // 再判定した候補の ID は採番し直すため、同じ番号でも以前の候補とは別物。
  const filters = updateChoiceFilters(table, before.meta, { ...after.meta, options: [] });
  return { step: filters ? combine([step, filters]) : step, decided };
}

export function withNewChoice(meta: ColumnMeta, label: string, autoColors = true): ColumnMeta {
  if (meta.options.length >= MAX_CHOICES) {
    throw new EditError(msg.workbook.tooManyChoices(MAX_CHOICES.toLocaleString("ja-JP")));
  }
  const id = meta.options.reduce((max, o) => Math.max(max, o.id), 0) + 1;
  const color = initialChoiceColor(meta.options.length, autoColors);
  return { ...meta, autoType: false, options: [...meta.options, { id, label, color }] };
}
