// 下の欄：表の大きさ・絞り込み・読み取り専用・選んだ範囲・エラーと知らせ・エンジンの状態・表示倍率

import { useEffect, useState } from "react";
import { msg } from "../../shared/i18n";
import type { CellRange, TableInfo } from "../../shared/protocol";
import { nf } from "../appText";
import { CloseIcon, FilterIcon, LockIcon } from "../components/icons";
import type { EngineClient } from "../engineClient";
import { filterSummary } from "../filterSummary";
import { SelectionSummary } from "./SelectionSummary";
import { ZoomControl } from "./ZoomControl";

/** 計算エンジン（Worker）の状態 */
export type EngineStatus = { kind: "connecting" } | { kind: "ready" } | { kind: "failed"; message: string };

export function StatusBar({
  engine,
  status,
  activeTable,
  tableName,
  range,
  error,
  notice,
  blocked,
  loadSeconds,
  zoom,
  onEditFilter,
  onClearFilter,
  onReapplyFilter,
  onUnlock,
  onOpenRecovery,
  onCloseError,
  onZoom,
}: {
  engine: EngineClient | null;
  status: EngineStatus;
  activeTable: TableInfo | null;
  /** 左サイドパネルを閉じているときに出す、開いているテーブルの名前。開いているときは null */
  tableName: string | null;
  /** 選んでいる範囲 */
  range: CellRange | null;
  error: string | null;
  notice: string | null;
  blocked: { text: string } | null;
  /** ファイルを読み込んで、見えている範囲が描けるまでの秒数 */
  loadSeconds: number | null;
  zoom: number;
  onEditFilter: () => void;
  onClearFilter: () => void;
  onReapplyFilter: () => void;
  onUnlock: (table: TableInfo) => void;
  onOpenRecovery: (() => void) | null;
  onCloseError: () => void;
  onZoom: (zoom: number) => void;
}) {
  const selectedCells = range ? (range.rowEnd - range.rowStart) * (range.colEnd - range.colStart) : 0;
  return (
    <footer className="statusbar">
      {tableName !== null && (
        <span className="statusbar-table" title={tableName} data-testid="statusbar-table">
          {msg.app.currentTable(tableName)}
        </span>
      )}
      {activeTable &&
        (activeTable.filter ? (
          <span className="statusbar-filter" data-testid="table-size">
            <button className="statusbar-link filter-summary" onClick={onEditFilter}
              title={filterSummary(activeTable, activeTable.filter.conditions, activeTable.filter.groups ?? [])}>
              <FilterIcon size={13} />
              <span>{activeTable.filter.name ?? msg.filter.conditionCount(activeTable.filter.conditions.length +
                (activeTable.filter.groups ?? []).reduce((n, group) => n + group.length, 0))}</span>
            </button>
            {msg.app.filteredSize(nf.format(activeTable.rowCount), nf.format(activeTable.filter.totalRows), nf.format(activeTable.columns.length))}
            <button type="button" className="statusbar-link" data-testid="filter-clear-all" onClick={onClearFilter}>
              {msg.app.showAll}
            </button>
          </span>
        ) : (
          <span data-testid="table-size">
            {msg.app.tableSize(nf.format(activeTable.rowCount), nf.format(activeTable.columns.length))}
          </span>
        ))}
      {activeTable?.readOnly && (
        <span className="statusbar-readonly" data-testid="read-only">
          <LockIcon size={13} />
          {msg.app.readOnly}
          {!activeTable.group && <button type="button" className="statusbar-link" onClick={() => onUnlock(activeTable)}>
            {msg.app.unlock}
          </button>}
        </span>
      )}
      {activeTable?.filter && (activeTable.filter.stale > 0 || activeTable.filter.outdated) && (
        <span className="statusbar-filter-stale" data-testid="filter-stale">
          {activeTable.filter.stale > 0
            ? msg.app.staleRows(nf.format(activeTable.filter.stale))
            : msg.app.conditionChanged}
          <button type="button" className="statusbar-link" data-testid="filter-reapply" onClick={onReapplyFilter}>
            {msg.app.refilter}
          </button>
        </span>
      )}
      {activeTable && selectedCells > 1 && range && (
        <span data-testid="selection-size">
          {msg.app.selectionSize(nf.format(range.rowEnd - range.rowStart), nf.format(range.colEnd - range.colStart))}
        </span>
      )}
      {engine && status.kind === "ready" && activeTable && range && selectedCells > 1 && range.rowStart < activeTable.rowCount && range.colStart < activeTable.columns.length && (
        <SelectionSummary
          key={JSON.stringify([activeTable.id, range.colStart, range.colEnd])}
          engine={engine} table={activeTable} range={range}
        />
      )}
      {/* エラーは知らせと同じ並びに出す（表の上に帯を出すと、表が下へずれるため）。閉じるまで残す */}
      {error && (
        <span className="statusbar-error" role="alert" data-testid="error">
          <span className="statusbar-error-text" title={error}>
            {error}
          </span>
          <button type="button" className="statusbar-error-close" aria-label={msg.app.closeError} title={msg.app.closeError} onClick={onCloseError}>
            <CloseIcon size={12} />
          </button>
        </span>
      )}
      <StatusNotice text={notice} blocked={blocked} />
      {onOpenRecovery && (
        <span className="statusbar-recovery" role="status">
          <button type="button" className="statusbar-link" aria-haspopup="dialog"
            title={msg.recovery.available} onClick={onOpenRecovery}>
            {msg.recovery.available}
          </button>
        </span>
      )}
      {loadSeconds !== null && (
        <span data-testid="load-time" data-seconds={loadSeconds.toFixed(3)}>
          {msg.app.loadTime(loadSeconds.toFixed(1))}
        </span>
      )}
      <span className="spacer" />
      {/* ふだん（準備完了）は何も出さない。起動中とエラーのときだけ出す */}
      <span role="status" data-engine-status={status.kind} className={status.kind === "failed" ? "engine-error" : undefined}>
        {status.kind === "connecting" ? msg.app.engineStarting : status.kind === "failed" ? msg.app.engineError(status.message) : ""}
      </span>
      {/* Excel と同じく右下に置く */}
      <ZoomControl zoom={zoom} onChange={onZoom} />
    </footer>
  );
}

// モーダルを閉じた直後は、背後のステータスバーがまだ読み上げの対象に戻っていない。
// 常設の領域を空にした状態で一度描画し、同じ理由でも新しい通知として届ける。
function StatusNotice({ text, blocked }: { text: string | null; blocked: { text: string } | null }) {
  const [announced, setAnnounced] = useState<typeof blocked>(null);
  useEffect(() => {
    if (!blocked) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setAnnounced(blocked));
    });
    return () => cancelAnimationFrame(frame);
  }, [blocked]);
  return (
    <>
      {text && (
        <span className="notice" role={blocked ? undefined : "status"} aria-hidden={blocked ? true : undefined} data-testid="notice" title={text}>
          {text}
        </span>
      )}
      <span className="visually-hidden" role="status" aria-atomic="true">
        {blocked && blocked === announced && text && msg.app.labeled(msg.app.actionUnavailable, text)}
      </span>
    </>
  );
}
