import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ColumnPopover } from "../actions/filter";
import { msg } from "../../shared/i18n";
import type { DataCheckColumn, DataCheckResult, FilterCondition } from "../../shared/protocol";

type Column = { id: string; name: string; formula?: string };
/** 列の診断項目。押したときに使う絞り込みの条件の種類 */
type Check = "empty" | "edgeSpace" | "duplicated" | "formulaErrors" | "validationErrors";

const CHECKS: readonly { key: Check; label: () => string; count: (c: DataCheckColumn) => number | null }[] = [
  { key: "empty", label: () => msg.dataCheck.empty, count: (c) => c.empty },
  { key: "edgeSpace", label: () => msg.filter.kinds.edgeSpace, count: (c) => c.edgeSpace },
  { key: "duplicated", label: () => msg.filter.kinds.duplicated, count: (c) => c.duplicated },
  { key: "formulaErrors", label: () => msg.dataCheck.errors, count: (c) => c.errors },
  { key: "validationErrors", label: () => msg.validation.violations, count: (c) => c.violations ?? null },
];

export function DataCheckMenu({ anchor, column, check, onFilter, onTrim, onClose }: {
  anchor: ColumnPopover["anchor"];
  column: Column;
  check: (signal: AbortSignal) => Promise<DataCheckResult | { message: string }>;
  onTrim: ((columnId: string) => void) | null;
  onFilter: (columnId: string, condition: FilterCondition) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [result, setResult] = useState<DataCheckResult | { message: string } | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void check(controller.signal).then((r) => { if (!controller.signal.aborted) setResult(r); });
    return () => controller.abort();
    // テーブル・列・版が変わると親が key で作り直す。
  }, []);

  useLayoutEffect(() => {
    const el = ref.current!;
    el.style.left = Math.max(6, Math.min(anchor.left, window.innerWidth - el.offsetWidth - 6)) + "px";
    el.style.top = Math.max(6, Math.min(anchor.top, window.innerHeight - el.offsetHeight - 6)) + "px";
    if (!reason) (el.querySelector("button") ?? el).focus();
  }, [anchor, result, reason]);

  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  const fmt = (n: number) => n.toLocaleString("ja-JP");
  const done = result && "status" in result && result.status === "done" ? result : null;
  const data = done?.columns[0];
  const checks = data ? CHECKS.filter((c) => c.count(data)) : [];
  const status = !result ? msg.dataCheck.checking : "message" in result ? result.message
    : !done ? msg.dataCheck.failed : done.filtered ? msg.dataCheck.filtered(fmt(done.rows)) : "";
  return (
    <div ref={ref} className="context-menu data-check-menu" role="dialog" tabIndex={-1}
      aria-label={msg.dataCheck.title(column.name)} data-testid="data-check-menu"
      onKeyDown={(e) => {
        if (e.key === "Escape" || e.key === "Tab") onClose();
        else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          const buttons = [...e.currentTarget.querySelectorAll("button")];
          const index = buttons.findIndex((button) => button === document.activeElement);
          buttons[(index + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
        } else return;
        e.stopPropagation();
        e.preventDefault();
      }}
    >
      <div className="data-check-title">{column.name}</div>
      {(status || !checks.length) && (
        <div className="data-check-status" role="status" data-testid="data-check-status">
          {status}{done && !checks.length && <span> {msg.dataCheck.noMatches}</span>}
        </div>
      )}
      {data && checks.map((c) => {
        const rows = c.count(data)!;
        const count = fmt(rows);
        const all = c.key === "duplicated" && done && rows > 0 && rows === done.rows
          ? (done.filtered ? msg.dataCheck.allVisibleRows : msg.dataCheck.allRows)
          : null;
        const label = msg.dataCheck.showRows(count, column.name, c.label());
        return (
          <div key={c.key} className="data-check-row">
            <button className="menu-item" type="button" aria-label={all ? undefined : label}
              title={c.key === "edgeSpace" ? msg.dataCheck.edgeSpaceHint : label}
              data-testid={`data-check-${c.key}-${column.id}`}
              onClick={() => {
                if (data.filtered) return setReason(msg.dataCheck.columnFiltered(column.name));
                onClose();
                onFilter(column.id, { kind: c.key });
              }}>
              <span>{c.label()}</span><strong>{all ?? count}</strong>
            </button>
            {c.key === "edgeSpace" && onTrim && column.formula === undefined && (
              <button className="btn small" type="button" aria-label={msg.dataCheck.trimLabel(column.name, count)}
                title={msg.dataCheck.trimLabel(column.name, count)}
                onClick={() => { onClose(); onTrim(column.id); }}>{msg.dataCheck.trim}</button>
            )}
          </div>
        );
      })}
      {reason && <div className="data-check-status" role="alert" data-testid="data-check-reason">{reason}</div>}
    </div>
  );
}
