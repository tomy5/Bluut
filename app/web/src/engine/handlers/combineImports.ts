import { msg } from "../../shared/i18n";
import { CURRENCIES, DEFAULT_FORMAT, MAX_CHOICES, MAX_COLUMNS, defaultWidth, type ColumnMeta } from "../../shared/schema";
import { uniqueNames } from "../io/tableImport";
import { createColumn } from "../store/column";
import { Table, type TableColumn } from "../store/table";
import { editText } from "../types/values";
import { yieldToEvents } from "./control";

// 見出しがほとんど重ならないと、わずかな入力から巨大な空欄の配列を作れてしまう。
const MAX_COMBINED_CELLS = 32_000_000;

type Layout = { meta: ColumnMeta; choiceIds: Map<string, number> };

/** 空の列では型を決めない。同名の選択肢は、入力ごとに番号が違っていても1つにまとめる。 */
function reconcile(layout: Layout, input: ColumnMeta): boolean {
  const { meta, choiceIds } = layout;
  if (meta.type !== input.type) return false;
  const a = meta.format, b = input.format;
  if (meta.type === "currency" && a.currency !== b.currency) return false;
  if (meta.type === "number" && !!a.percent !== !!b.percent) return false;
  if (meta.type === "choice") {
    for (const option of input.options) {
      if (choiceIds.has(option.label)) continue;
      if (choiceIds.size >= MAX_CHOICES) return false;
      const id = choiceIds.size + 1;
      choiceIds.set(option.label, id);
      meta.options.push({ ...option, id });
    }
  }
  if (meta.type === "time" && b.timePattern && b.timePattern.length > (a.timePattern?.length ?? 0)) a.timePattern = b.timePattern;
  if (meta.type === "datetime" && b.datetimePattern && b.datetimePattern.length > (a.datetimePattern?.length ?? 0)) a.datetimePattern = b.datetimePattern;
  return true;
}

/** 読み込み直後の表だけを受け取る。表示順は格納順で、入力の列は組み立てながら解放する。 */
export async function combineImports(
  tables: Table[], fileNames: string[], name: string, options: { source: boolean; textColumns: string[] },
  progress: (done: number, total: number) => void, signal?: AbortSignal,
) {
  const layout = new Map<string, Layout | null>();
  const conflicts = new Set<string>();
  const inputs = tables.map(table => {
    const columns = new Map<string, TableColumn>();
    for (const column of table.columns) {
      const { meta } = column;
      if (!layout.has(meta.name)) layout.set(meta.name, null);
      if (table.isEmpty(column.data)) continue;
      columns.set(meta.name, column);
      const target = layout.get(meta.name) ?? {
        meta: { ...meta, format: { ...meta.format }, options: [] }, choiceIds: new Map<string, number>(),
      };
      layout.set(meta.name, target);
      if (!reconcile(target, meta)) conflicts.add(meta.name);
    }
    return { columns, rows: table.rowCount };
  });
  if (layout.size + Number(options.source) > MAX_COLUMNS) {
    return { ok: false as const, message: msg.workbook.tooManyColumns(MAX_COLUMNS.toLocaleString("ja-JP")) };
  }
  const rows = inputs.reduce((sum, input) => sum + input.rows, 0);
  const total = rows * (layout.size + Number(options.source));
  if (total > MAX_COMBINED_CELLS) {
    return { ok: false as const, message: msg.io.combineLimit(MAX_COMBINED_CELLS.toLocaleString("ja-JP")) };
  }
  const textColumns = [...conflicts];
  if (textColumns.some(column => !options.textColumns.includes(column))) {
    return { ok: false as const, message: msg.io.combineAsText + " " + textColumns.join(", "), textColumns };
  }

  const output = new Table(tables[0]!.id, name);
  for (const table of tables) table.columns = [];
  const source = options.source ? uniqueNames([...layout.keys(), msg.io.sourceFileName]).at(-1) : undefined;
  if (source) layout.set(source, null);
  let done = 0;
  let lastYield = 0;
  for (const [columnName, target] of layout) {
    const id = `c${output.nextColumnId++}`;
    const meta: ColumnMeta = target && !conflicts.has(columnName)
      ? { ...target.meta, id }
      : { id, name: columnName, type: "text", options: [], format: { ...DEFAULT_FORMAT }, width: defaultWidth("text") };
    delete meta.choiceInference;
    const data = createColumn(meta.type);
    for (const [index, input] of inputs.entries()) {
      const column = input.columns.get(columnName);
      const names = column?.meta.type === "choice" ? new Map(column.meta.options.map(o => [o.id, o.label])) : null;
      for (let start = 0; start < input.rows; start += 65536) {
        const end = Math.min(input.rows, start + 65536);
        if (columnName === source) {
          for (let r = start; r < end; r++) data.push(fileNames[index]!);
        } else if (!column) {
          data.ensureLength(data.length + end - start);
        } else {
          for (let r = start; r < end; r++) {
            const value = column.data.value(r);
            if (value === null) data.push(null);
            else if (names) {
              const label = names.get(value as number)!;
              data.push(meta.type === "text" ? label : target!.choiceIds.get(label)!);
            } else if (meta.type === "text" && column.meta.type !== "text") {
              const unit = column.meta.type === "currency" ? CURRENCIES[column.meta.format.currency].symbol : "";
              data.push(unit + editText(column.meta, value));
            } else data.push(value);
          }
        }
        done += end - start;
        if (done - lastYield >= 65536) {
          lastYield = done;
          progress(done, total);
          if (signal) await yieldToEvents();
          signal?.throwIfAborted();
        }
      }
      input.columns.delete(columnName);
    }
    output.columns.push({ meta, data });
  }
  output.resetOrder(rows);
  return { ok: true as const, table: output };
}
