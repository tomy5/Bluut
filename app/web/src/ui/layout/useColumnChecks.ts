import { useEffect } from "react";
import { msg } from "../../shared/i18n";
import type { ActionContext } from "../actions/context";

/** 見出しは編集が落ち着いてから調べる。操作で中断された検査だけを再試行する。 */
export function useColumnChecks(ctx: ActionContext, enabled: boolean) {
  const { activeTable, engine, grid, setNotice } = ctx;
  const tableId = activeTable?.id;
  const revision = activeTable?.revision;
  useEffect(() => {
    if (tableId === undefined || revision === undefined) return;
    if (!enabled || !engine) {
      grid.current?.setColumnIssues(tableId, revision, {});
      grid.current?.setDuplicateColumns(tableId, revision, new Set());
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const timers = new Set<number>();
    const schedule = (type: "dataCheckStatus" | "duplicateColumns") => {
      const timer = window.setTimeout(async () => {
        timers.delete(timer);
        try {
          if (type === "dataCheckStatus") {
            const result = await engine.request({ type, tableId }, undefined, undefined, signal);
            if (signal.aborted) return;
            if (result.status === "stopped") return schedule(type);
            grid.current?.setColumnIssues(tableId, revision, result.columns);
          } else {
            const result = await engine.request({ type, tableId }, undefined, undefined, signal);
            if (signal.aborted) return;
            if (result.status === "stopped") return schedule(type);
            const columns = new Set(result.columns);
            grid.current?.setDuplicateColumns(tableId, revision, columns);
          }
        } catch {
          if (signal.aborted) return;
          setNotice(msg.dataCheck.failed);
        }
      }, 300);
      timers.add(timer);
    };
    schedule("dataCheckStatus");
    schedule("duplicateColumns");
    return () => {
      controller.abort();
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [grid, engine, enabled, tableId, revision, setNotice]);
}
