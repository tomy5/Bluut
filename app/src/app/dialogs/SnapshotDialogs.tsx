// 履歴の時点の窓（ディスカッション #107・#116）：「履歴に残す」と「履歴」の一覧。時点は番号・残した日時・メモで見分ける

import { useState } from "react";
import { Modal } from "../components/Modal";
import { msg } from "../../shared/i18n";
import { IS_MAC } from "../commands/shortcuts";
import { MAX_SNAPSHOT_MEMO, type SnapshotInfo } from "../../shared/protocol";

const pad = (n: number) => String(n).padStart(2, "0");

/** 日時を、この端末の時刻で ISO の書き方にする（例：2026-12-13 09:30） */
export function localDateTime(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** バイト数を、目安の大きさにする（例：1.2 MB）。単位は言語で変えない */
export function byteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** メモを添えて、今の中身を履歴に残す。メモは空でもよい。add は、うまくいけば null、断られたら理由を返す */
export function AddSnapshotDialog({ add, onClose }: { add: (memo: string, signal: AbortSignal, progress: (done: number, total: number) => void) => Promise<string | null>; onClose: () => void }) {
  const [memo, setMemo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [task, setTask] = useState<AbortController | null>(null);
  const [percent, setPercent] = useState(0);
  const running = task !== null;
  const cancel = () => task ? task.abort() : onClose();
  const submit = async () => {
    if (running) return;
    const controller = new AbortController();
    setTask(controller);
    setPercent(0);
    const reason = await add(memo, controller.signal, (done, total) => {
      if (total > 0) setPercent(Math.floor(100 * done / total));
    });
    setTask(null);
    if (reason === null) onClose();
    else setError(reason);
  };
  return (
    <Modal
      title={msg.snapshotDialog.addTitle}
      onClose={cancel}
      footer={
        <>
          <button type="button" className="btn" onClick={cancel}>
            {msg.snapshotDialog.cancel}
          </button>
          <button type="button" className="btn primary" disabled={running} onClick={() => void submit()}>
            {msg.snapshotDialog.add}
          </button>
        </>
      }
    >
      <p>{msg.snapshotDialog.addMessage}</p>
      <form
        className="field"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          <span>{msg.snapshotDialog.memoLabel}</span>
          <input
            data-autofocus
            disabled={running}
            data-testid="snapshot-memo"
            aria-invalid={error !== null}
            aria-describedby={error ? "snapshot-memo-error" : "snapshot-memo-hint"}
            maxLength={MAX_SNAPSHOT_MEMO}
            value={memo}
            onChange={(e) => {
              setMemo(e.target.value);
              setError(null);
            }}
          />
        </label>
        {running && <progress aria-label={msg.snapshotDialog.addTitle} value={percent} max={100} />}
        <p id="snapshot-memo-hint" className="snapshot-hint">
          {msg.snapshotDialog.memoHint}
        </p>
        {error && (
          <p id="snapshot-memo-error" className="field-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

export type SnapshotOps = {
  /** メモを変える。うまくいけば null、断られたら理由 */
  setMemo: (number: number, memo: string) => Promise<string | null>;
  /** 別のブックとして保存する */
  saveAs: (number: number) => void;
  remove: (number: number) => void;
};

/** 消したあとの知らせ（元に戻すキーを添える） */
export const snapshotRemoved = (number: number): string => msg.snapshotDialog.removed(number, IS_MAC ? "⌘Z" : "Ctrl+Z");

/** 残した時点の一覧。新しい順に並べ、1行ごとに、メモの変更・別のブックとして保存・削除ができる */
export function SnapshotsDialog({
  snapshots,
  bytes,
  ops,
  onClose,
}: {
  snapshots: readonly SnapshotInfo[];
  /** 履歴がファイルに足す大きさ（圧縮した中身の合計） */
  bytes: number;
  ops: SnapshotOps;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState<{ number: number; memo: string; error: string | null } | null>(null);
  const finishEdit = async () => {
    if (!editing) return;
    const reason = await ops.setMemo(editing.number, editing.memo);
    if (reason === null) setEditing(null);
    else setEditing({ ...editing, error: reason });
  };
  const t = msg.snapshotDialog;
  const newestFirst = [...snapshots].sort((a, b) => b.number - a.number);
  return (
    <Modal
      title={t.listTitle}
      onClose={onClose}
      wide
      footer={
        <button type="button" className="btn primary" onClick={onClose}>
          {t.close}
        </button>
      }
    >
      {snapshots.length === 0 ? (
        <p>{t.empty}</p>
      ) : (
        <>
          <p>{t.listHint}</p>
          <div className="data-check-scroll">
            <table className="data-check-table snapshot-table" data-testid="snapshot-list">
              <thead>
                <tr>
                  <th scope="col">{t.numberColumn}</th>
                  <th scope="col">{t.dateColumn}</th>
                  <th scope="col">{t.memoColumn}</th>
                  <th scope="col" aria-hidden="true" />
                </tr>
              </thead>
              <tbody>
                {newestFirst.map((s) => (
                  <tr key={s.number} data-testid={`snapshot-${s.number}`}>
                    <th scope="row" className="snapshot-number">
                      {s.number}
                    </th>
                    <td className="snapshot-date">
                      <span>{localDateTime(new Date(s.createdAt))}</span>
                      <span className="snapshot-version">{t.appVersion(s.appVersion)}</span>
                    </td>
                    <td className="snapshot-memo">
                      {editing?.number === s.number ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void finishEdit();
                          }}
                        >
                          <input
                            autoFocus
                            aria-label={t.editMemoOf(s.number)}
                            aria-invalid={editing.error !== null}
                            maxLength={MAX_SNAPSHOT_MEMO}
                            value={editing.memo}
                            onChange={(e) => setEditing({ ...editing, memo: e.target.value, error: null })}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                e.stopPropagation();
                                setEditing(null);
                              }
                            }}
                          />
                          <button type="submit" className="btn">
                            {t.editMemoDone}
                          </button>
                          {editing.error && (
                            <span className="field-error" role="alert">
                              {editing.error}
                            </span>
                          )}
                        </form>
                      ) : (
                        <div className="snapshot-memo-text">{s.memo}</div>
                      )}
                    </td>
                    <td className="snapshot-actions">
                      <div className="snapshot-buttons">
                        <button type="button" className="btn" aria-label={t.editMemoOf(s.number)} onClick={() => setEditing({ number: s.number, memo: s.memo, error: null })}>
                          {t.editMemo}
                        </button>
                        <button type="button" className="btn" aria-label={t.saveAsOf(s.number)} onClick={() => ops.saveAs(s.number)}>
                          {t.saveAs}
                        </button>
                        <button type="button" className="btn danger-outline" aria-label={t.removeOf(s.number)} onClick={() => ops.remove(s.number)}>
                          {t.remove}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="snapshot-size">{t.totalSize(byteSize(bytes))}</p>
        </>
      )}
    </Modal>
  );
}
