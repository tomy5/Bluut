// 選択範囲から決まる値（どの行・列が対象か、消せるか）

import { msg } from "../../shared/i18n";
import type { Selection } from "../../grid/layout/selection";
import type { CellRange, TableInfo } from "../../shared/protocol";

/** 選んでいる範囲から決まる値（開いているテーブルがなければ、範囲は null、数は 0） */
export type SelectionInfo = ReturnType<typeof selectionInfo>;

export function selectionInfo(activeTable: TableInfo | null, selection: Selection) {
  const range: CellRange | null = activeTable
    ? {
        rowStart: Math.min(selection.anchor.row, selection.focus.row),
        rowEnd: Math.max(selection.anchor.row, selection.focus.row) + 1,
        colStart: Math.min(selection.anchor.col, selection.focus.col),
        colEnd: Math.max(selection.anchor.col, selection.focus.col) + 1,
      }
    : null;

  // 右端の空の列を選んでいるときは columns.length（列の設定にはその旨を出す）
  const activeCol = activeTable ? Math.min(selection.anchor.col, activeTable.columns.length) : 0;

  /** 選んだ範囲のうち、値の入る行・列（一番下の空の行と右端の空の列を除く） */
  const dataRange: CellRange | null =
    activeTable && range
      ? {
          rowStart: Math.min(range.rowStart, activeTable.rowCount),
          rowEnd: Math.min(range.rowEnd, activeTable.rowCount),
          colStart: Math.min(range.colStart, activeTable.columns.length),
          colEnd: Math.min(range.colEnd, activeTable.columns.length),
        }
      : null;

  const selectedRows = dataRange ? dataRange.rowEnd - dataRange.rowStart : 0;

  const selectedCols = dataRange ? dataRange.colEnd - dataRange.colStart : 0;

  /**
   * 選んだ範囲のうち、消せる行・列があるか。値の入っている最後の行（列）より下（右）の空の行・列は、
   * 表の下の空の行（右端の空の列）と同じに見え、消しても何も変わらないので消せない
   */
  const canDeleteRows = !!activeTable && !!dataRange && selectedRows > 0 && dataRange.rowStart < activeTable.dataRows;

  const canDeleteColumns = !!activeTable && !!dataRange && selectedCols > 0 && dataRange.colStart < activeTable.dataColumns;

  // グループ化は選択の起点、デコードと幅調整は選択した列のいずれかに値が必要。
  const why = msg.commands.reasons;
  const values = activeTable?.columnHasValues ?? [];
  const hasValues = dataRange && values.slice(dataRange.colStart, dataRange.colEnd).some(Boolean);
  const emptyReason = hasValues ? null : why.noColumnValues;
  const groupReason = activeCol >= values.length ? why.hideRepeatsSelect : values[activeCol] ? null : why.noColumnValues;
  const decodeReason = selectedRows === 0 || selectedCols === 0 ? why.decodeSelect : emptyReason;
  const formula = dataRange && activeTable?.columns.slice(dataRange.colStart, dataRange.colEnd).find(c => c.formula !== undefined);
  const fillBlanksReason = selectedRows < 2 || selectedCols === 0
    ? why.fillBlanksSelect
    : formula ? msg.engineCommon.formulaCell(formula.name) : emptyReason;
  const fitReason = selectedCols === 0 ? why.fitSelect : emptyReason;

  return { range, activeCol, dataRange, selectedRows, selectedCols, canDeleteRows, canDeleteColumns, groupReason, decodeReason, fillBlanksReason, fitReason };
}
