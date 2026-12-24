import { msg } from "../../shared/i18n";
import { headerFitWidth, MAX_COLUMNS } from "../../shared/schema";
import { uniqueNames } from "../io/tableImport";
import type { Table, TableColumn } from "../store/table";
import { EditError, type Step } from "./steps";
import { insertColumnsStep } from "./structure";

// 1セルの区切りが多いだけでも、列ごとに非表示・削除済みを含む全スロットの容量が必要になる。
const MAX_NEW_CELLS = 20_000_000;
const SAMPLE_ROWS = 3;
const SAMPLE_COLS = 6;

function readText({ data, meta }: TableColumn) {
  // 選択肢を1行ごとに先頭から探すと、行数と候補数の積に比例して遅くなる。
  const labels = new Map(meta.options.map(option => [option.id, option.label]));
  return (slot: number) => {
    const value = data.value(slot);
    return typeof value === "string" ? value : value === null ? "" : labels.get(value) ?? "";
  };
}

/** 全行の分割片を保持せず、最大の列数と先頭の例だけを調べる。 */
export function previewSplit(table: Table, source: TableColumn, separator: string) {
  if (!separator || (source.meta.type !== "text" && source.meta.type !== "choice")) throw new EditError(msg.splitColumn.invalid);
  const textAt = readText(source);
  const rows = table.viewCount();
  const examples: string[][] = [];
  let count = 1;
  for (let row = 0; row < rows; row++) {
    const text = textAt(table.viewSlot(row));
    if (!text) continue;
    let fields = 1;
    for (let at = text.indexOf(separator); at !== -1; at = text.indexOf(separator, at + separator.length)) {
      fields++;
      if (fields + table.columns.length > MAX_COLUMNS) throw new EditError(msg.workbook.tooManyColumns(MAX_COLUMNS.toLocaleString("ja-JP")));
      if (fields * table.slotCount > MAX_NEW_CELLS) throw new EditError(msg.splitColumn.tooLarge);
    }
    count = Math.max(count, fields);
    if (examples.length < SAMPLE_ROWS) {
      const parts = text.split(separator, SAMPLE_COLS);
      examples.push(parts.map(part => part.length > 48 ? part.slice(0, 48).replace(/[\uD800-\uDBFF]$/, "") + "…" : part));
    }
  }
  if (count === 1) throw new EditError(msg.splitColumn.noMatch);
  const names = uniqueNames([
    ...table.columns.map(c => c.meta.name),
    ...Array.from({ length: count }, (_, i) => source.meta.name + " " + (i + 1)),
  ]).slice(table.columns.length);
  return { names, examples };
}

export function splitColumnStep(table: Table, index: number, source: TableColumn, separator: string): Step {
  const { names } = previewSplit(table, source, separator);
  const { columns, step } = insertColumnsStep(table, index + 1, names.length);
  try {
    columns.forEach(({ meta }, i) => {
      delete meta.autoType;
      meta.name = names[i]!;
      meta.width = headerFitWidth(meta.name, 120);
    });
    const textAt = readText(source);
    const rows = table.viewCount();
    for (let row = 0; row < rows; row++) {
      const slot = table.viewSlot(row);
      const text = textAt(slot);
      if (!text) continue;
      const parts = text.split(separator);
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i]!;
        if (part !== "") columns[i]!.data.set(slot, part);
      }
    }
    return { ...step, bytes: columns.reduce((total, c) => total + c.data.estimatedBytes, 0) };
  } catch (error) {
    step.undo();
    throw error;
  }
}
