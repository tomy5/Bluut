import { useState } from "react";
import { SaveIcon, OpenIcon, TrashIcon, CloseIcon } from "../components/icons";
import { msg } from "../../shared/i18n";
import { debugMessages } from "../../shared/i18n/debug";
import type { BookScripts } from "../../shared/protocol";
import { Modal } from "../components/Modal";

type Macro = BookScripts["macros"][number];
type Props = Macro & { format: () => Promise<string>; onSaved: (source: string) => void; dirty: boolean; onLoad: (item: Macro) => void; onClose: () => void };
type Action = { kind: "remove" | "overwrite" | "load"; item: Macro };

// ブックや編集中の下書きは保存しない。別タブでほかのマクロを編集しても影響しないよう、名前ごとに保存する。
const prefix = "bluut.macroLibrary.v1.";

function readLibrary(): Macro[] | null {
  try {
    const entries: Macro[] = [];
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      const name = key.slice(prefix.length);
      const source = localStorage.getItem(key);
      if (name && name.length <= 64 && name === name.trim() && source?.trim() && source.length <= 64000) {
        entries.push({ name, source });
      }
    }
    return entries.sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return null;
  }
}

export function MacroLibrary({ name, source, format, onSaved, dirty, onLoad, onClose }: Props) {
  const t = debugMessages();
  const [entries, setEntries] = useState(readLibrary);
  const [saving, setSaving] = useState(false);
  const [input, setInput] = useState(name);
  const [confirm, setConfirm] = useState<Action | null>(null);
  const [error, setError] = useState("");
  const key = input.trim();
  const existing = entries?.find(item => item.name === key);
  const canSave = entries && key && key.length <= 64 && source.trim() && source.length <= 64000 && existing?.source !== source;

  async function perform({ kind, item }: Action | { kind: "save"; item: Macro }) {
    if (saving) return;
    setConfirm(null);
    setError("");
    try {
      const write = kind === "save" || kind === "overwrite";
      if (write) setSaving(true);
      const formatted = write ? await format() : source;
      const id = prefix + item.name;
      if (localStorage.getItem(id) !== (kind === "save" ? null : item.source)) {
        setError(t.changed);
        setEntries(readLibrary());
        return;
      }
      if (kind === "load") {
        onLoad(item);
        return;
      }
      if (kind === "remove") localStorage.removeItem(id);
      else {
        localStorage.setItem(id, formatted);
        onSaved(formatted);
      }
      setEntries(readLibrary());
    } catch {
      setError(t.storageError);
    } finally {
      setSaving(false);
    }
  }

  function save() {
    if (existing) setConfirm({ kind: "overwrite", item: existing });
    else perform({ kind: "save", item: { name: key, source } });
  }

  function cancel() {
    if (saving) return;
    if (confirm) setConfirm(null);
    else onClose();
  }

  return <Modal title={t.libraryTitle} onClose={cancel} footer={<>
    <button className="btn" disabled={saving} onClick={cancel}><CloseIcon />{confirm ? msg.common.cancel : msg.common.close}</button>
    {confirm && <button className="btn primary danger" onClick={() => perform(confirm)}>
      {confirm.kind === "remove" ? <TrashIcon /> : confirm.kind === "overwrite" ? <SaveIcon /> : <OpenIcon />}
      {confirm.kind === "remove" ? msg.scripts.confirmRemove : confirm.kind === "overwrite" ? t.overwrite : t.load}
    </button>}
  </>}>
    {saving ? <p role="status">{msg.scripts.pending}</p> : confirm ? <p role="alert" className="script-confirm">
      {confirm.kind === "remove" ? msg.scripts.removeMacro(confirm.item.name)
        : confirm.kind === "overwrite" ? t.overwriteWarning : msg.scripts.discardWarning}
    </p> : <>
      <p className="modal-note">{t.libraryHint}</p>
      <div className="library-entry">
        <input aria-label={msg.scripts.name} placeholder={msg.scripts.name} data-testid="library-name"
          maxLength={64} value={input} onChange={e => setInput(e.target.value)} />
        <button className="btn primary" disabled={!canSave} onClick={save}><SaveIcon />{msg.commands.save}</button>
      </div>
      {(!entries || error) && <p role="alert" className="field-error">{error || t.storageError}</p>}
      {entries?.length === 0 && <p className="modal-note">{t.noEntries}</p>}
      {entries && <ul className="library-list">{entries.map(item => (
        <li key={item.name} className="library-entry">
          <span>{item.name}</span>
          <button className="btn" onClick={() => dirty ? setConfirm({ kind: "load", item }) : perform({ kind: "load", item })}><OpenIcon />{t.load}</button>
          <button className="btn danger-outline" onClick={() => setConfirm({ kind: "remove", item })}><TrashIcon />{msg.scripts.remove}</button>
        </li>
      ))}</ul>}
    </>}
  </Modal>;
}
