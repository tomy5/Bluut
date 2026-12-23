import { CLIPBOARD_CONFIRM_CELLS, type CellRange, type PasteResult } from "../../shared/protocol";
import { formulaCellMessage } from "../../shared/formula/formulaMessages";
import { msg } from "../../shared/i18n";
import { quoteTsv } from "../../shared/tsv";
import { clipboardColumn } from "../io/clipboard/columnText";
import type { Table } from "../store/table";
import { parseInput, type ParseContext, type CellRaw } from "../types/values";
import { CellChanges, Skipped, decideTypeStep, typeNotice, type Decided } from "./cells";
import { insertColumnsStep, insertRowsStep } from "./structure";
import { combine, EditError, type Step } from "./steps";

export function pasteRange(
  table: Table, row: number, col: number, values: string[][], confirmed: boolean, context: () => ParseContext, inferChoices = false,
): { step: Step | null; summary: Omit<PasteResult, "workbook"> } {
  // 短い行の不足分も空欄として書き込むため、実際に処理する矩形で判定する。
  const width = values.reduce((w, r) => Math.max(w, r.length), 0);
  if (!confirmed && width * values.length > CLIPBOARD_CONFIRM_CELLS) {
    throw new EditError(msg.workbook.pasteTooMany(CLIPBOARD_CONFIRM_CELLS.toLocaleString("ja-JP")));
  }
  // 絞り込み中は、見えている行にだけ貼る（隠れた行を書き換えない）
  const shownRows = table.viewCount();
  if (row < 0 || row > shownRows || col < 0 || col > table.columns.length) {
    throw new EditError(msg.workbook.pasteOutside);
  }
  const ctx = context();
  const columnsAdded = Math.max(0, col + width - table.columns.length);
  const rowsAdded = Math.max(0, row + values.length - shownRows);
  const steps: Step[] = [];
  if (columnsAdded > 0) steps.push(insertColumnsStep(table, table.columns.length, columnsAdded).step);
  const first = table.slotCount;
  if (rowsAdded > 0) steps.push(insertRowsStep(table, table.rowCount, rowsAdded));
  const original = rowsAdded ? table.columns.slice(col, col + width).map(c => c.data) : [];
  const decided: Decided[] = [];
  for (let j = 0; j < width; j++) {
    const column = table.columns[col + j]!;
    if (!column.meta.autoType) continue;
    const d = decideTypeStep(table, column, values.map((line) => line[j] ?? ""), context, inferChoices);
    if (!d) continue;
    if (d.step) steps.push(d.step);
    decided.push(d.decided);
  }
  const changes = new CellChanges(table);
  const skipped = new Skipped();
  // 同じ日付・選択肢などが繰り返される表でも解析回数を抑える。長文は保持しない。
  const cache = table.columns.slice(col, col + width).map(({ meta }) =>
    values.length >= 1024 && meta.type !== "text" ? new Map<string, ReturnType<typeof parseInput>>() : null);
  let applied = 0;
  let addedTextBytes = 0;
  const previous = new Array<ReturnType<typeof parseInput>>(width);
  for (let i = 0; i < values.length; i++) {
    const slot = table.viewSlot(row + i);
    const line = values[i]!;
    for (let j = 0; j < width; j++) {
      const { meta, data } = table.columns[col + j]!;
      if (meta.formula !== undefined) {
        skipped.add({ message: formulaCellMessage(meta.name) }, table, row + i, meta.name);
        continue;
      }
      const input = line[j] ?? "";
      let parsed = i > 0 && input === (values[i - 1]![j] ?? "") ? previous[j] : cache[j]?.get(input);
      if (!parsed) {
        parsed = parseInput(meta, input, ctx);
        const seen = cache[j];
        if (seen && seen.size < 512 && input.length <= 64) seen.set(input, parsed);
      }
      previous[j] = parsed;
      if (!parsed.ok) {
        skipped.add(parsed, table, row + i, meta.name);
        continue;
      }
      // 追加行は列単位で退避するため、セル別の履歴は不要。
      if (row + i >= shownRows) {
        data.set(slot, parsed.value);
        if (typeof parsed.value === "string" && data === original[j]) addedTextBytes += parsed.value.length * 2;
      } else changes.record(data, slot, parsed.value);
      applied++;
    }
  }
  if (rowsAdded) {
    // 追加行は取り消して領域を解放するときだけ退避する。自動判定で入れ替えた
    // 列は型の変更手順が保持し、計算列は再計算で戻る。
    const columns = original.filter((data, j) => {
      const column = table.columns[col + j]!;
      return data === column.data && column.meta.formula === undefined;
    });
    let saved: (CellRaw | null)[][] = [];
    steps.push({
      bytes: rowsAdded * columns.length * 8 + addedTextBytes,
      undo: () => {
        saved = columns.map(data => Array.from({ length: rowsAdded }, (_, i) => data.value(first + i)));
      },
      redo: () => {
        columns.forEach((data, j) => {
          saved[j]!.forEach((value, i) => { if (value !== null) data.set(first + i, value); });
        });
        saved = [];
      },
    });
  }
  if (changes.size) steps.push(changes);
  return {
    step: steps.length ? combine(steps) : null,
    summary: { applied, ...skipped.summary(), rowsAdded, columnsAdded, typeNotice: typeNotice(decided) },
  };
}

export function copyRange(table: Table, r: CellRange, confirmed: boolean): string {
  const cells = Math.max(0, r.rowEnd - r.rowStart) * Math.max(0, r.colEnd - r.colStart);
  if (!confirmed && cells > CLIPBOARD_CONFIRM_CELLS) {
    throw new EditError(msg.workbook.copyTooMany(CLIPBOARD_CONFIRM_CELLS.toLocaleString("ja-JP")));
  }
  const readers = table.columns.slice(r.colStart, r.colEnd).map((column) => clipboardColumn(table, column, false));
  const rows: string[] = [];
  const single = readers.length === 1;
  const line: string[] = [];
  for (let row = r.rowStart; row < r.rowEnd; row++) {
    const slot = table.viewSlot(row);
    for (let c = 0; c < readers.length; c++) {
      line[c] = quoteTsv(readers[c]!(slot), single && r.rowEnd - r.rowStart > 1);
    }
    rows.push(line.join("\t"));
  }
  if (single && line[0] === "") rows.push("");
  return rows.join("\n");
}
