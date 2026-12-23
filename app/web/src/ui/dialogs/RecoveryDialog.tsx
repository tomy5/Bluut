import { useId, useState } from "react";
import { msg } from "../../shared/i18n";
import type { RecoveryCandidate } from "../../shared/recovery";
import { nf } from "../appText";
import { Modal } from "../components/Modal";
import { localDateTime } from "./SnapshotDialogs";
import "../styles/recovery.css";

export function RecoveryDialog({ candidates, onRestore, onDiscard, onClose, busy }: {
  candidates: readonly RecoveryCandidate[];
  onRestore: (id: string, previous: boolean) => void;
  onDiscard: (id: string) => void;
  onClose: () => void;
  busy: boolean;
}) {
  const t = msg.recovery;
  const group = useId();
  const [id, setId] = useState(candidates[0]?.id);
  const [previous, setPrevious] = useState(false);
  const selected = candidates.find(c => c.id === id);
  const timeAndRows = ({ time, rows }: RecoveryCandidate["current"]) =>
    localDateTime(new Date(time)) + " · " + t.rows(nf.format(rows));
  return (
    <Modal
      title={t.title}
      onClose={() => { if (!busy) onClose(); }}
      footer={
        <>
          <button type="button" className="btn danger-outline modal-left" disabled={busy || !selected}
            onClick={() => selected && onDiscard(selected.id)}>{t.discard}</button>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>{t.later}</button>
          <button type="button" className="btn primary" disabled={busy || !selected || (previous && !selected.previous)}
            onClick={() => selected && onRestore(selected.id, previous)}>{t.restore}</button>
        </>
      }
    >
      <div className="recovery-books">
        {candidates.map(({ id: key, current }) => (
          <label key={key} className="recovery-option">
            <input type="radio" name={group} value={key} checked={id === key} disabled={busy}
              onChange={() => { setId(key); setPrevious(false); }} />
            <span>
              <bdi>{current.name || msg.io.untitled}</bdi>
              <small>{timeAndRows(current)}</small>
            </span>
          </label>
        ))}
      </div>
      {selected?.previous && (
        <label className="recovery-option">
          <input type="checkbox" checked={previous} disabled={busy} onChange={e => setPrevious(e.target.checked)} />
          <span>{t.previous}<small>{timeAndRows(selected.previous)}</small></span>
        </label>
      )}
    </Modal>
  );
}
