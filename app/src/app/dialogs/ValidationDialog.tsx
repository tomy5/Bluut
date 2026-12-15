import { useEffect, useEffectEvent, useId, useMemo, useState } from "react";
import { msg } from "../../shared/i18n";
import type { ColumnMeta, InputRule } from "../../shared/schema";
import { Modal } from "../components/Modal";

export function ValidationDialog({
  column,
  onPreview,
  onSave,
  onClose,
}: {
  column: ColumnMeta;
  onPreview: (rule: InputRule) => Promise<{ ok: true; count: number } | { ok: false; message: string }>;
  onSave: (rule: InputRule | null) => Promise<string | null>;
  onClose: () => void;
}) {
  const labels = msg.validation;
  const rule = column.validation;
  const [kind, setKind] = useState<InputRule["kind"]>(rule?.kind ?? "regex");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const formId = useId();

  const save = async (next: InputRule | null) => {
    if (saving) return;
    setSaving(true);
    const problem = await onSave(next);
    setSaving(false);
    if (problem) setError(problem);
    else onClose();
  };

  const [value, setValue] = useState(rule && "value" in rule ? rule.value : "");
  const [bounds, setBounds] = useState({
    min: String(rule && "min" in rule ? rule.min ?? "" : ""),
    max: String(rule && "max" in rule ? rule.max ?? "" : ""),
  });
  const draft = useMemo<InputRule>(() => {
    if (kind !== "number" && kind !== "length") return { kind, value };
    return { kind, ...(bounds.min && { min: Number(bounds.min) }), ...(bounds.max && { max: Number(bounds.max) }) };
  }, [kind, value, bounds]);

  const [preview, setPreview] = useState<string | null>(null);
  const previewRule = useEffectEvent(onPreview);
  useEffect(() => {
    setPreview(null);
    if (saving || ("value" in draft ? !draft.value : draft.min === undefined && draft.max === undefined)) return;
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const result = await previewRule(draft);
        if (!live) return;
        if (!result.ok) setPreview(result.message);
        else if (result.count > 0) setPreview(labels.found(result.count));
      } catch {
        if (live) setPreview(labels.incomplete);
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [draft, saving, labels]);

  return (
    <Modal
      title={labels.title}
      onClose={() => !saving && onClose()}
      footer={
        <>
          {rule && (
            <button type="button" className="btn" disabled={saving} onClick={() => void save(null)}>
              {labels.remove}
            </button>
          )}
          <button type="button" className="btn" disabled={saving} onClick={onClose}>
            {msg.common.cancel}
          </button>
          <button type="submit" form={formId} className="btn primary" disabled={saving}>
            {labels.apply}
          </button>
        </>
      }
    >
      <p className="modal-lead">{column.name}</p>
      <form id={formId} className="field" onSubmit={(event) => { event.preventDefault(); void save(draft); }} onChange={() => setError(null)}>
        <label className="field">
          <span>{labels.kind}</span>
          <select value={kind} disabled={saving} onChange={(e) => setKind(e.target.value as InputRule["kind"])}>
            <option value="regex">{labels.regex}</option>
            <option value="contains">{labels.contains}</option>
            <option value="startsWith">{labels.startsWith}</option>
            <option value="endsWith">{labels.endsWith}</option>
            <option value="length">{labels.length}</option>
            {(column.type === "number" || column.type === "currency") && <option value="number">{labels.number}</option>}
          </select>
        </label>
        {kind === "length" || kind === "number" ? (
          (["min", "max"] as const).map((bound) => (
            <label key={bound} className="field">
              <span>{labels[bound]}</span>
              <input
                name={bound}
                type="number"
                min={kind === "length" ? 0 : undefined}
                step={kind === "length" ? 1 : "any"}
                value={bounds[bound]}
                onChange={(e) => setBounds({ ...bounds, [bound]: e.target.value })}
                disabled={saving}
              />
            </label>
          ))
        ) : (
          <label className="field">
            <span>{kind === "regex" ? labels.regex : labels.text}</span>
            <input name="value" spellCheck={false} value={value} onChange={(e) => setValue(e.target.value)} disabled={saving} />
          </label>
        )}
        {kind === "regex" && <span className="modal-note">{labels.hint}</span>}
        {!error && preview && <span className="modal-note" role="status">{preview}</span>}
        {error && <div className="field-error" role="alert">{error}</div>}
      </form>
    </Modal>
  );
}
