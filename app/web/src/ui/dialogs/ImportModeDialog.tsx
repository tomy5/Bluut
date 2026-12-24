import { useState } from "react";
import { msg } from "../../shared/i18n";
import { Modal } from "../components/Modal";
import type { ImportMode } from "../files/bookFiles";

export function ImportModeDialog({ resolve }: { resolve: (value: ImportMode | null) => void }) {
  const [combine, setCombine] = useState(false);
  const [source, setSource] = useState(false);
  const cancel = () => resolve(null);
  return (
    <Modal title={msg.commands.importFiles} onClose={cancel} footer={
      <>
        <button type="button" className="btn" onClick={cancel}>{msg.common.cancel}</button>
        <button type="button" className="btn primary" onClick={() => resolve(!combine ? "separate" : source ? "withSource" : "combine")}>
          {msg.commands.importFiles}
        </button>
      </>
    }>
      <p><label><input type="radio" name="importMode" checked={!combine} onChange={() => setCombine(false)} /> {msg.io.separateTables}</label></p>
      <p><label><input type="radio" name="importMode" checked={combine} onChange={() => setCombine(true)} /> {msg.io.combineTables}</label></p>
      <label><input type="checkbox" disabled={!combine} checked={combine && source} onChange={() => setSource(!source)} /> {msg.io.includeFileName}</label>
    </Modal>
  );
}
