import { defaultColumnName, msg } from "../../shared/i18n";
import { DEFAULT_FORMAT, MAX_COLUMNS, headerFitWidth, type ColumnMeta } from "../../shared/schema";
import { createColumn } from "../store/column";
import type { Table, TableColumn } from "../store/table";
import { EditError, type Step } from "./steps";

/** 新しく作る列の幅（名前が収まらなければ広げる。headerFitWidth） */
const NEW_COLUMN_WIDTH = 120;

export function range(start: number, end: number): number[] {
  return Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);
}

export function insertRowsStep(table: Table, at: number, count: number): Step {
  const first = table.allocateSlots(count);
  const slots = range(first, first + count);
  table.insertRows(at, slots);
  return {
    bytes: slots.length * 8,
    undo: () => {
      table.removeRows(range(at, at + count));
      table.releaseSlots(first);
    },
    redo: () => {
      table.allocateSlots(count);
      table.insertRows(at, slots);
    },
  };
}

/** 表示順の位置 rows（昇順）の行を消す */
export function removeRowsStep(table: Table, rows: number[]): Step {
  const slots = table.removeRows(rows);
  return {
    bytes: rows.length * 8 + slots.byteLength,
    undo: () => table.restoreRows(rows, slots),
    redo: () => table.removeRows(rows),
  };
}

export function insertColumnsStep(table: Table, at: number, count: number): { columns: TableColumn[]; step: Step } {
  if (table.columns.length + count > MAX_COLUMNS) {
    throw new EditError(msg.workbook.tooManyColumns(MAX_COLUMNS.toLocaleString("ja-JP")));
  }
  const index = Math.max(0, Math.min(at, table.columns.length));
  const names = new Set(table.columns.map((c) => c.meta.name));
  const columns: TableColumn[] = [];
  let n = table.columns.length + 1;
  for (let k = 0; k < count; k++) {
    while (names.has(defaultColumnName(n))) n++;
    names.add(defaultColumnName(n));
    const meta: ColumnMeta = {
      id: table.newColumnId(),
      name: defaultColumnName(n),
      type: "text",
      format: { ...DEFAULT_FORMAT },
      options: [],
      width: headerFitWidth(defaultColumnName(n), NEW_COLUMN_WIDTH),
      autoType: true,
    };
    const data = createColumn(meta.type);
    data.ensureLength(table.slotCount);
    columns.push({ meta, data });
  }
  const frozenBefore = table.frozenColumns;
  const add = () => {
    table.columns.splice(index, 0, ...columns);
    if (index < frozenBefore) table.frozenColumns = frozenBefore + count;
  };
  add();
  return {
    columns,
    step: {
      bytes: columns.reduce((n, c) => n + c.data.estimatedBytes, 0),
      undo: () => {
        table.columns.splice(index, count);
        table.frozenColumns = frozenBefore;
      },
      redo: add,
    },
  };
}

/** 列を消す。targets は左から順 */
export function removeColumnsStep(table: Table, targets: readonly { column: TableColumn; index: number }[]): Step {
  const frozenBefore = table.frozenColumns;
  const frozenAfter = frozenBefore - targets.filter((t) => t.index < frozenBefore).length;
  const remove = () => {
    for (let i = targets.length - 1; i >= 0; i--) table.columns.splice(targets[i]!.index, 1);
    table.frozenColumns = frozenAfter;
  };
  remove();
  return {
    bytes: targets.reduce((n, t) => n + t.column.data.estimatedBytes + (t.column.errors?.at.byteLength ?? 0), 0),
    undo: () => {
      for (const t of targets) {
        table.columns.splice(t.index, 0, t.column);
      }
      table.frozenColumns = frozenBefore;
    },
    redo: remove,
  };
}
