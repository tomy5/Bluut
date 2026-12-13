// 履歴の時点の窓（ディスカッション #107）：「履歴に残す」と「履歴」の一覧

import { useState } from "react";
import { Modal } from "./Modal";
import { msg } from "../shared/i18n";
import { MAX_SNAPSHOT_NAME, type SnapshotInfo } from "../shared/protocol";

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

/** 名前を聞いて、今の中身を履歴に残す。add は、うまくいけば null、断られたら理由を返す */
export function AddSnapshotDialog({ add, onClose }: { add: (name: string) => Promise<string | null>; onClose: () => void }) {
  const [name, setName] = useState(() => localDateTime(new Date()));
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const submit = async () => {
    if (running) return;
    if (name.trim() === "") {
      setError(msg.workbook.snapshotNameEmpty);
      return;
    }
    setRunning(true);
    const reason = await add(name);
    setRunning(false);
    if (reason === null) onClose();
    else setError(reason);
  };
  return (
    <Modal
      title={msg.snapshotDialog.addTitle}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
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
          <span>{msg.snapshotDialog.nameLabel}</span>
          <input
            data-autofocus
            data-testid="snapshot-name"
            aria-invalid={error !== null}
            aria-describedby={error ? "snapshot-name-error" : undefined}
            maxLength={MAX_SNAPSHOT_NAME}
            value={name}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
          />
        </label>
        {error && (
          <p id="snapshot-name-error" className="field-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

export type SnapshotOps = {
  /** 名前を変える。うまくいけば null、断られたら理由 */
  rename: (id: string, name: string) => Promise<string | null>;
  /** 別のブックとして保存する */
  saveAs: (id: string) => void;
  remove: (id: string) => void;
};

/** 残した時点の一覧。1行ごとに、名前の変更・別のブックとして保存・削除ができる */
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
  const [editing, setEditing] = useState<{ id: string; name: string; error: string | null } | null>(null);
  const finishRename = async () => {
    if (!editing) return;
    const reason = await ops.rename(editing.id, editing.name);
    if (reason === null) setEditing(null);
    else setEditing({ ...editing, error: reason });
  };
  const t = msg.snapshotDialog;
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
                  <th scope="col">{t.nameColumn}</th>
                  <th scope="col">{t.dateColumn}</th>
                  <th scope="col">{t.sizeColumn}</th>
                  <th scope="col">{t.versionColumn}</th>
                  <th scope="col" aria-hidden="true" />
                </tr>
              </thead>
              <tbody>
                {snapshots.map((s) => (
                  <tr key={s.id}>
                    <th scope="row">
                      {editing?.id === s.id ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void finishRename();
                          }}
                        >
                          <input
                            autoFocus
                            aria-label={t.rename}
                            aria-invalid={editing.error !== null}
                            maxLength={MAX_SNAPSHOT_NAME}
                            value={editing.name}
                            onChange={(e) => setEditing({ ...editing, name: e.target.value, error: null })}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                e.stopPropagation();
                                setEditing(null);
                              }
                            }}
                          />
                          <button type="submit" className="btn">
                            {t.renameDone}
                          </button>
                          {editing.error && (
                            <span className="field-error" role="alert">
                              {editing.error}
                            </span>
                          )}
                        </form>
                      ) : (
                        s.name
                      )}
                    </th>
                    <td>{localDateTime(new Date(s.createdAt))}</td>
                    <td>{t.counts(s.tables, s.rows)}</td>
                    <td>{s.appVersion}</td>
                    <td className="snapshot-actions">
                      <button type="button" className="btn" onClick={() => setEditing({ id: s.id, name: s.name, error: null })}>
                        {t.rename}
                      </button>
                      <button type="button" className="btn" onClick={() => ops.saveAs(s.id)}>
                        {t.saveAs}
                      </button>
                      <button type="button" className="btn danger-outline" onClick={() => ops.remove(s.id)}>
                        {t.remove}
                      </button>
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
