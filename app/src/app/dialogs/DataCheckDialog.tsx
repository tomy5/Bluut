import { useEffect, useState } from "react";
import { Modal } from "../components/Modal";
import { msg } from "../../shared/i18n";
import type { DataCheckColumn, DataCheckResult, FilterCondition } from "../../shared/protocol";

type Column = { id: string; name: string; formula?: string };
/** 窓の欄。押したときに使う絞り込みの条件の種類 */
type Check = "empty" | "edgeSpace" | "duplicated" | "formulaErrors" | "validationErrors";

const CHECKS: readonly { key: Check; label: () => string; count: (c: DataCheckColumn) => number | null }[] = [
  { key: "empty", label: () => msg.dataCheck.empty, count: (c) => c.empty },
  { key: "edgeSpace", label: () => msg.filter.kinds.edgeSpace, count: (c) => c.edgeSpace },
  { key: "duplicated", label: () => msg.filter.kinds.duplicated, count: (c) => c.duplicated },
  { key: "formulaErrors", label: () => msg.dataCheck.errors, count: (c) => c.errors },
  { key: "validationErrors", label: () => msg.validation.violations, count: (c) => c.violations ?? null },
];

/**
 * 健康診断の窓（ディスカッション #81）。開いたときに、見えている行の列ごとの数を数えて並べる。
 * 件数を押すと、窓を閉じて、その列をその条件で絞り込む。その列がすでに絞り込まれていたら、
 * 1つの列に条件は1つだけなので押せず、理由を出す（押したあとの行の数を窓の数と合わせるため）。
 * 不可視文字は削除ボタンを押した列だけ直す。窓を途中で閉じたら、数えるのをやめる
 */
export function DataCheckDialog({
  tableName,
  columns,
  check,
  cancel,
  onResult,
  onFilter,
  onTrim,
  onClose,
}: {
  tableName: string;
  columns: readonly Column[];
  /** 数える。進み具合は、調べ終えた列の数 */
  check: (onProgress: (done: number, total: number) => void) => Promise<DataCheckResult | { message: string }>;
  /** 数えるのをやめる */
  cancel: () => void;
  onResult: (result: Extract<DataCheckResult, { status: "done" }>) => void;
  onTrim: ((columnId: string) => void) | null;
  onFilter: (columnId: string, condition: FilterCondition) => void;
  onClose: () => void;
}) {
  const [result, setResult] = useState<DataCheckResult | { message: string } | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [reason, setReason] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void check((done, total) => {
      if (live) setProgress({ done, total });
    }).then((r) => {
      if (!live) return;
      setResult(r);
      if ("status" in r && r.status === "done") onResult(r);
    });
    return () => {
      live = false;
      cancel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasRules = result && "status" in result && result.status === "done" && result.columns.some((c) => c.violations != null);
  const checks = hasRules ? CHECKS : CHECKS.filter((c) => c.key !== "validationErrors");
  const byId = new Map(columns.map((c) => [c.id, c]));
  const fmt = (n: number) => n.toLocaleString("ja-JP");

  const cell = (column: DataCheckColumn, c: (typeof CHECKS)[number]) => {
    const count = c.count(column);
    if (!count) return null;
    const meta = byId.get(column.columnId);
    const name = meta?.name ?? "";
    const countButton = (
      <button
        type="button"
        className="data-check-count"
        data-testid={`data-check-${c.key}-${column.columnId}`}
        aria-label={msg.dataCheck.showRows(fmt(count), name, c.label())}
        title={c.key === "edgeSpace" ? msg.dataCheck.edgeSpaceHint : msg.dataCheck.showRows(fmt(count), name, c.label())}
        onClick={() => {
          if (column.filtered) {
            setReason(msg.dataCheck.columnFiltered(name));
            return;
          }
          onClose();
          onFilter(column.columnId, { kind: c.key });
        }}
      >
        {fmt(count)}
      </button>
    );
    if (c.key !== "edgeSpace" || !onTrim || !meta || meta.formula !== undefined) return countButton;
    const label = msg.dataCheck.trimLabel(name, fmt(count));
    return (
      <>
        {countButton}
        <button
          type="button"
          className="btn small data-check-trim"
          aria-label={label}
          title={label}
          onClick={() => {
            onClose();
            onTrim(column.columnId);
          }}
        >
          {msg.dataCheck.trim}
        </button>
      </>
    );
  };

  return (
    <Modal
      title={msg.dataCheck.title(tableName)}
      onClose={onClose}
      wide
      footer={
        <button type="button" className="btn primary" onClick={onClose}>
          {msg.common.close}
        </button>
      }
    >
      <p className="modal-lead">{msg.dataCheck.lead}</p>
      {result === null ? (
        <p className="data-check-status" role="status" data-testid="data-check-status">
          {progress && progress.total > 0 ? `${msg.dataCheck.checking} ${progress.done} / ${progress.total}` : msg.dataCheck.checking}
        </p>
      ) : "message" in result ? (
        <p className="data-check-status" role="status" data-testid="data-check-status">
          {result.message}
        </p>
      ) : result.status === "done" ? (
        <>
          <p className="data-check-status" role="status" data-testid="data-check-status">
            {result.filtered ? msg.dataCheck.filtered(fmt(result.rows)) : msg.dataCheck.rows(fmt(result.rows))}
            {!result.columns.some((column) => checks.some((c) => c.count(column))) && (
              <span>{msg.dataCheck.noMatches}</span>
            )}
          </p>
          <div className="data-check-scroll">
            <table className="data-check-table" data-testid="data-check-table">
              <thead>
                <tr>
                  <th scope="col">{msg.dataCheck.column}</th>
                  {checks.map((c) => (
                    <th key={c.key} scope="col" title={c.key === "edgeSpace" ? msg.dataCheck.edgeSpaceHint : undefined}>
                      {c.label()}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.columns.map((column) => (
                  <tr key={column.columnId}>
                    <th scope="row">{byId.get(column.columnId)?.name ?? ""}</th>
                    {checks.map((c) => (
                      <td key={c.key} title={c.key === "edgeSpace" ? msg.dataCheck.edgeSpaceHint : undefined}>{cell(column, c)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {reason && (
            <p className="data-check-reason" role="alert" data-testid="data-check-reason">
              {reason}
            </p>
          )}
        </>
      ) : null}
    </Modal>
  );
}
