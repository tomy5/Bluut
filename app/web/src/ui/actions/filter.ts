// 絞り込み

import { single } from "../../grid/layout/selection";
import { msg } from "../../shared/i18n";
import type { ColumnFilter, EngineRequestBody, FilterCondition, TableInfo } from "../../shared/protocol";
import { message } from "../appText";
import type { EngineClient } from "../engineClient";
import type { ActionContext, Busy, Setter } from "./context";

type FilterRequest = Extract<EngineRequestBody, { type: "applyFilter" | "setFilter" | "filterByCell" | "reapplyFilter" }>;

/** 開いている欄やメニュー（どの列か、どこに出すか） */
export type ColumnPopover = { columnId: string; anchor: { left: number; top: number } };

export function filterActions(ctx: ActionContext, { filterOpen, setFilterOpen, setBusy }: {
  filterOpen: ColumnPopover | null;
  setFilterOpen: Setter<ColumnPopover | null>;
  setBusy: Setter<Busy | null>;
}) {
  const { engine, grid, switching, busy, activeTable, activeCol, selection, apply, fail, setError, setNotice, tableOp } = ctx;

  const nothingToFilter = msg.commands.reasons.filterSelectColumn;

  /** 列の絞り込みの欄を、対象の列ヘッダーの下に出す */
  const openFilter = (col = activeCol) => {
    const meta = activeTable?.columns[col];
    if (!meta || busy !== null) {
      if (activeTable && !meta) setError(nothingToFilter);
      return;
    }
    grid.current?.revealColumn(col);
    // 見えるところまでスクロールしてから、見出しの位置を測る
    requestAnimationFrame(() => {
      const rect = grid.current?.headerScreenRect(col);
      setFilterOpen({ columnId: meta.id, anchor: rect ? { left: rect.left, top: rect.bottom + 2 } : { left: 200, top: 160 } });
    });
  };

  /** 見出しの絞り込みのボタンを押した */
  const clickFilter = (col: number) => {
    if (filterOpen) setFilterOpen(null);
    else openFilter(col);
  };

  const closeFilter = () => {
    setFilterOpen(null);
    grid.current?.focus();
  };

  /** 絞り込んだあとの知らせ（行数は左下に出るので、何をしたかだけを書く） */
  const filterNotice = (info: TableInfo | undefined, done: string) => {
    if (!info) return;
    setNotice(info.filter ? done : msg.app.filterCleared);
  };

  /** 短い絞り込みでは進捗を出さず、別の操作の表示も上書きしない。 */
  const requestFilter = async (engine: EngineClient, request: FilterRequest) => {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    const start = performance.now();
    let visible = false;
    const progress = (loaded: number, total: number) => {
      if (loaded >= total || (!visible && performance.now() - start < 300)) return;
      visible = true;
      setBusy((current) => current && current.cancel !== cancel ? current : { label: msg.filter.applying, loaded, total, cancel });
    };
    try {
      return await engine.request(request, progress, undefined, controller.signal);
    } finally {
      if (visible) setBusy((current) => current?.cancel === cancel ? null : current);
    }
  };

  /** 列の条件を決める（null なら消す）。うまくいかなければ理由を返す */
  const setFilter = async (columnId: string, condition: FilterCondition | null, onApplied?: (table: TableInfo) => void): Promise<string | null> => {
    if (!engine || !activeTable || switching.current) return null;
    const tableId = activeTable.id;
    try {
      const r = await requestFilter(engine, { type: "setFilter", tableId, columnId, condition });
      if (!r.ok) return r.cancelled ? null : r.message;
      apply(r.workbook);
      const name = activeTable.columns.find((c) => c.id === columnId)?.name ?? "";
      const table = r.workbook.tables.find((t) => t.id === tableId);
      if (table) onApplied?.(table);
      filterNotice(table, condition ? msg.app.filteredBy(name) : msg.app.filterRemoved(name));
      return null;
    } catch (e) {
      return message(e);
    }
  };

  /** 選んでいるセルの値と同じ行だけを見せる */
  const filterByCell = async () => {
    const meta = activeTable?.columns[activeCol];
    if (!engine || !activeTable || !meta || switching.current) return;
    if (selection.anchor.row >= activeTable.rowCount) {
      setError(msg.app.filterCellSelect);
      return;
    }
    const tableId = activeTable.id;
    try {
      const r = await requestFilter(engine, { type: "filterByCell", tableId, row: selection.anchor.row, columnId: meta.id });
      if (!r.ok) {
        if (!r.cancelled) setError(r.message);
      } else {
        apply(r.workbook);
        filterNotice(r.workbook.tables.find((t) => t.id === tableId), msg.app.filteredByCell(meta.name));
        setTimeout(() => grid.current?.select(single(0, activeCol)));
      }
    } catch (e) {
      fail(e);
    } finally {
      grid.current?.focus();
    }
  };

  const clearFilter = async () => {
    if (!engine || !activeTable || !activeTable.filter || switching.current) return;
    const tableId = activeTable.id;
    const r = await tableOp(engine.request({ type: "clearFilter", tableId }));
    if (r) filterNotice(r.workbook.tables.find((t) => t.id === tableId), "");
  };

  const reapplyFilter = async () => {
    if (!engine || !activeTable || !activeTable.filter || switching.current) return;
    const tableId = activeTable.id;
    try {
      const r = await requestFilter(engine, { type: "reapplyFilter", tableId });
      if (!r.ok) {
        if (!r.cancelled) setError(r.message);
        return;
      }
      apply(r.workbook);
      filterNotice(r.workbook.tables.find((t) => t.id === tableId), msg.app.refiltered);
    } catch (e) {
      fail(e);
    } finally {
      grid.current?.focus();
    }
  };

  const applyConditions = async (groups: ColumnFilter[][], filters?: ColumnFilter[]) => {
    if (!engine || !activeTable || switching.current) throw new Error(msg.commands.reasons.loading);
    const r = await requestFilter(engine, { type: "applyFilter", tableId: activeTable.id, groups, ...(filters && { filters }) });
    if (!r.ok) throw new Error(r.message);
    apply(r.workbook);
    setNotice(null);
  };

  return { applyConditions, nothingToFilter, openFilter, clickFilter, closeFilter, setFilter, filterByCell, clearFilter, reapplyFilter };
}
