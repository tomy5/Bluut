// 型推測を通さず、テストごとに独立した表を用意する。
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../../../src/shared/schema";
import { createColumn } from "../../../src/engine/store/column";
import { Table } from "../../../src/engine/store/table";

export function meta(id: string, name: string, type: ColumnType, extra: Partial<ColumnMeta> = {}): ColumnMeta {
  return { id, name, type, format: { ...DEFAULT_FORMAT }, options: [], width: 120, ...extra };
}

export function testTable(id: string, name: string, columns: [ColumnMeta, (number | string | null)[]][]): Table {
  const table = new Table(id, name);
  const rows = columns[0]?.[1].length ?? 0;
  for (const [meta, values] of columns) {
    if (values.length !== rows) throw new Error(`テスト用の表「${name}」の列「${meta.name}」の行数が揃っていません`);
    const data = createColumn(meta.type);
    for (const value of values) data.push(value);
    table.columns.push({ meta, data });
  }
  table.nextColumnId = columns.length + 1;
  table.resetOrder(rows);
  return table;
}
