import { useEffect, useState } from "react";
import type { DuplicatePreview } from "../../shared/protocol";
import { Modal } from "../components/Modal";
import { msg } from "../../shared/i18n";

type Column = { id: string; name: string };
/** 重複の数（消す前に見せる）。数えられなければ理由 */
export type DuplicateCount = DuplicatePreview | { message: string };

/**
 * 重複を削除する窓。比べる列を選ぶ（初めはすべての入力の列）。選んだ列の値がすべて同じ行を重複とみなし、
 * 今の並びで一番上の行を残して消す。列を選び直すたびに、消す行の数と残る行の数を数え直して見せる（消す前に件数を見せる）。
 * テーブル全体を比べる（絞り込みによらない）。計算列は入力の列から決まるので、比べる列に出さない
 */
export function DuplicateDialog({
  columns,
  filtered,
  count,
  countColumns,
  onRemove,
  onClose,
}: {
  /** 比べられる列（入力の列だけ） */
  columns: readonly Column[];
  /** 絞り込み中か（テーブル全体を比べることを知らせる） */
  filtered: boolean;
  countColumns: (signal: AbortSignal) => Promise<Record<string, number>>;
  count: (columnIds: string[], signal: AbortSignal) => Promise<DuplicateCount>;
  onRemove: (columnIds: string[]) => void;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(columns.map((c) => c.id)));
  const [preview, setPreview] = useState<{ key: string; result: DuplicateCount } | null>(null);
  const ids = columns.filter((c) => chosen.has(c.id)).map((c) => c.id);
  const key = ids.join("\u0000");

  const result = preview?.key === key ? preview.result : null;
  const labels = msg.changePreview;

  useEffect(() => {
    if (ids.length === 0) return;
    const controller = new AbortController();
    setPreview(null);
    void count(ids, controller.signal).then((r) => {
      if (!controller.signal.aborted) setPreview({ key, result: r });
    });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void countColumns(signal).then((values) => {
      if (!signal.aborted) setCounts(values);
    }).catch(() => {
      if (!signal.aborted) setCounts({});
    });
    return () => controller.abort();
  }, [countColumns]);

  const toggle = (id: string) =>
    setChosen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const all = ids.length === columns.length;
  const ready = result !== null && "duplicates" in result && result.duplicates > 0;

  return (
    <Modal
      title={msg.duplicateDialog.title}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {msg.common.cancel}
          </button>
          <button
            type="button"
            className="btn primary"
            data-testid="duplicate-dialog-apply"
            disabled={!ready}
            onClick={() => {
              onClose();
              onRemove(ids);
            }}
          >
            {msg.duplicateDialog.run}
          </button>
        </>
      }
    >
      <p className="modal-lead">{msg.duplicateDialog.lead}</p>
      {filtered && <p className="modal-lead">{msg.duplicateDialog.wholeTable}</p>}
      <fieldset className="duplicate-columns">
        <legend>{msg.duplicateDialog.columns}</legend>
        <label className="duplicate-column">
          <input type="checkbox" data-testid="duplicate-all" checked={all} onChange={() => setChosen(all ? new Set() : new Set(columns.map((c) => c.id)))} />
          {msg.duplicateDialog.all}
        </label>
        {columns.map((c) => (
          <label key={c.id} className="duplicate-column">
            <input type="checkbox" aria-label={c.name} checked={chosen.has(c.id)} onChange={() => toggle(c.id)} />
            <span className="duplicate-column-name">{c.name}</span>
            <span className="duplicate-column-count" data-testid="duplicate-column-count">
              {counts === null ? "…" : counts[c.id]?.toLocaleString("ja-JP") ?? "—"}
            </span>
          </label>
        ))}
      </fieldset>
      <p className="duplicate-count" data-testid="duplicate-count" role="status">
        {ids.length === 0
          ? msg.duplicateDialog.chooseColumns
          : result === null
            ? msg.duplicateDialog.counting
            : "message" in result
              ? result.message
              : result.duplicates === 0
                ? msg.duplicateDialog.none
                : msg.duplicateDialog.count(result.duplicates.toLocaleString("ja-JP"), result.remaining.toLocaleString("ja-JP"))}
      </p>
      {ready && (
        <table className="change-preview" data-testid="duplicate-preview">
          <thead>
            <tr><th scope="col">{labels.keep}</th><th scope="col">{labels.remove}</th><th scope="col">{labels.sample}</th></tr>
          </thead>
          <tbody>
            {result.examples.map(({ kept, removed, values }) => (
              <tr key={removed}>
                <td>{(kept + 1).toLocaleString("ja-JP")}</td>
                <td>{(removed + 1).toLocaleString("ja-JP")}</td>
                <td>{values.map(v => v || "(" + msg.dataCheck.empty + ")").join(" · ")}{ids.length > values.length && " …"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
