import { useEffect, useEffectEvent, useState } from "react";
import { msg } from "../../shared/i18n";
import type { EngineResultMap } from "../../shared/protocol";
import { message } from "../appText";
import { Modal } from "../components/Modal";

type Preview = EngineResultMap["previewSplitColumn"];

export function SplitColumnDialog({ name, filtered, onPreview, onSplit, onClose }: {
  name: string;
  filtered: boolean;
  onPreview: (separator: string) => Promise<Preview>;
  onSplit: (separator: string, version: number) => Promise<void>;
  onClose: () => void;
}) {
  const t = msg.splitColumn;
  const [kind, setKind] = useState(",");
  const [custom, setCustom] = useState("");
  const separator = kind || custom;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const previewSplit = useEffectEvent(onPreview);
  useEffect(() => {
    if (!separator) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const result = await previewSplit(separator);
        if (current) setPreview(result);
      } catch (e) {
        if (current) setError(message(e));
      }
    }, 180);
    return () => { current = false; clearTimeout(timer); };
  }, [separator]);
  function change(next: string) {
    if (separator !== next) {
      setPreview(null);
      setError("");
    }
  }
  async function submit() {
    if (!preview || saving) return;
    setSaving(true);
    try {
      await onSplit(separator, preview.version);
      onClose();
    } catch (e) {
      setError(message(e));
      setSaving(false);
      setPreview(null);
    }
  }
  return (
    <Modal title={t.title} onClose={() => !saving && onClose()} footer={
      <>
        <button type="button" className="btn" onClick={onClose} disabled={saving}>{msg.common.cancel}</button>
        <button type="button" className="btn primary" disabled={!preview || saving} onClick={submit}>{t.run}</button>
      </>
    }>
      <p className="modal-lead">{name}</p>
      <label className="field">
        <span>{t.separator}</span>
        <select disabled={saving} value={kind} onChange={e => { change(e.target.value || custom); setKind(e.target.value); }}>
          <option value=",">,</option>
          <option value="-">-</option>
          <option value="_">_</option>
          <option value="/">/</option>
          <option value=" ">{t.space}</option>
          <option value={"\t"}>{t.tab}</option>
          <option value="">{t.custom}</option>
        </select>
      </label>
      {!kind && (
        <label className="field">
          <input aria-label={t.custom} disabled={saving} value={custom}
            onChange={e => { change(e.target.value); setCustom(e.target.value); }} />
        </label>
      )}
      {filtered && <p className="modal-note">{t.filtered}</p>}
      {error && <div className="field-error" role="alert">{error}</div>}
      {preview && (
        <>
          <p role="status">{t.result(preview.names.length)}</p>
          <div style={{ overflowX: "auto" }}>
            <table className="change-preview" aria-label={msg.group.preview}>
              <thead><tr>{preview.names.slice(0, 6).map(title => <th key={title} scope="col">{title}</th>)}
                {preview.names.length > 6 && <th>…</th>}</tr></thead>
              <tbody>{preview.examples.map((row, i) => (
                <tr key={i}>{preview.names.slice(0, 6).map((title, j) => <td key={title}>{row[j]}</td>)}
                  {preview.names.length > 6 && <td>…</td>}</tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}
