import { useEffect, useState, type RefObject } from "react";
import type { GridView } from "../../grid/GridView";
import { msg } from "../../shared/i18n";
import type { DataCheckStatusResult, TableInfo } from "../../shared/protocol";
import type { EngineClient } from "../engineClient";
import type { Command } from "../commands/commands";
import { iconButtonTip } from "../commands/shortcuts";
import { ActionButton } from "../components/ActionButton";
import { DataCheckIcon, DataCheckingIcon, DataWarningIcon, DataErrorIcon, DataUnknownIcon } from "../components/icons";

type Result = Exclude<DataCheckStatusResult["status"], "stopped"> | "failed";
const icons = {
  normal: DataCheckIcon,
  unavailable: DataCheckIcon,
  checking: DataCheckingIcon,
  warning: DataWarningIcon,
  error: DataErrorIcon,
  incomplete: DataUnknownIcon,
  failed: DataUnknownIcon,
};

export function DataCheckIndicator({ grid, engine, table, command }: {
  grid: RefObject<GridView | null>;
  engine: EngineClient | null;
  table: TableInfo | null;
  command: Command;
}) {
  const tableId = table?.id;
  const revision = table?.revision;
  const enabled = !!engine && !!table && !command.disabledReason;
  const [result, setResult] = useState<{ tableId: string; revision: number; status: Result } | null>(null);

  useEffect(() => {
    if (!enabled || !engine || tableId === undefined || revision === undefined) {
      setResult(null);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    // 連続編集が落ち着いてから検査する。操作を優先して中断した場合も、同じ表示なら再試行する。
    const check = async () => {
      try {
        const { status, columns } = await engine.request({ type: "dataCheckStatus", tableId }, undefined, undefined, signal);
        if (signal.aborted) return;
        if (status === "stopped") timer = window.setTimeout(check, 300);
        else {
          grid.current?.setColumnIssues(tableId, revision, columns);
          setResult({ tableId, revision, status });
        }
      } catch {
        if (!signal.aborted) setResult({ tableId, revision, status: "failed" });
      }
    };
    let timer = window.setTimeout(check, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      grid.current?.setColumnIssues(tableId, revision, {});
    };
  }, [grid, engine, enabled, tableId, revision]);

  // 別の表や編集前の結果を、最新の状態として表示しない。
  const state = !enabled ? "unavailable" : result && result.tableId === tableId && result.revision === revision ? result.status : "checking";
  const Icon = icons[state];
  const name = msg.dataCheck.name;
  const reason = command.disabledReason ?? (enabled ? null : msg.commands.reasons.loading);
  const note = state === "unavailable" ? reason : msg.dataCheck[state];
  return (
    <ActionButton
      className="data-check-indicator"
      data-testid="data-check-indicator"
      data-state={state}
      name={name}
      reason={reason}
      aria-label={name}
      aria-description={note ?? undefined}
      title={iconButtonTip({ name, reason, note: note ?? undefined, shortcut: command.shortcut })}
      onClick={() => void command.run()}
    >
      <Icon size={18} />
    </ActionButton>
  );
}
