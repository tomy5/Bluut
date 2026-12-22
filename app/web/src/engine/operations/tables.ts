import { createColumn } from "../store/column";
import { Table, type TableColumn } from "../store/table";

/** 保存するときに消す、空のテーブル・行・列 */
export type Blanks = {
  tables: Table[];
  /** 残すテーブルの、空の行（表示順の位置。昇順）と空の列 */
  inTables: { table: Table; rows: number[]; columns: TableColumn[] }[];
};

/** 消した行は除き、現在の表示順で詰めて写す。 */
export function copyTableData(source: Table, id: string, name: string): Table {
  const copy = new Table(id, name);
  for (const { meta, data } of source.columns) {
    const values = createColumn(meta.type);
    for (let r = 0; r < source.rowCount; r++) values.push(data.value(source.slot(r)));
    copy.columns.push({ meta: structuredClone(meta), data: values });
  }
  copy.savedFilters = structuredClone(source.savedFilters);
  copy.nextColumnId = source.nextColumnId;
  copy.frozenColumns = source.frozenColumns;
  copy.rowStripes = source.rowStripes;
  copy.columnStripes = source.columnStripes;
  copy.resetOrder(source.rowCount);
  return copy;
}

/** 保存用の表は列データを共有し、空行を除いた並びだけを作る。 */
export function tablesWithoutBlanks(source: readonly Table[], blanks: Blanks): Table[] {
  const { tables, inTables } = blanks;
  const dropped = new Set(tables);
  return source
    .filter((t) => !dropped.has(t))
    .map((table) => {
      const blank = inTables.find((b) => b.table === table);
      if (!blank) return table;
      const copy = new Table(table.id, table.name);
      const removedColumns = new Set(blank.columns);
      copy.columns = table.columns.filter((c) => !removedColumns.has(c));
      copy.frozenColumns = table.columns.slice(0, table.frozenColumns).filter((c) => !removedColumns.has(c)).length;
      copy.rowStripes = table.rowStripes;
      copy.columnStripes = table.columnStripes;
      copy.readOnly = table.readOnly;
      copy.savedFilters = table.savedFilters;
      copy.group = table.group;
      copy.groupStale = table.groupStale;
      copy.groupFiltered = table.groupFiltered;
      copy.nextColumnId = table.nextColumnId;
      copy.loadOrder(table.order.subarray(0, table.rowCount), table.slotCount, blank.rows);
      return copy;
    });
}
