import { useState } from "react";
import { CSV_ENCODINGS, type CsvFileEncoding } from "../../shared/protocol";
import { msg } from "../../shared/i18n";
import { Modal } from "../components/Modal";

export type EncodingRequest = {
  name: string;
  error: string | null;
  previous: CsvFileEncoding | undefined;
  resolve: (value: CsvFileEncoding | null) => void;
};

export function CsvEncodingDialog({ name, error, previous, resolve }: EncodingRequest) {
  const [encoding, setEncoding] = useState<CsvFileEncoding>(previous ?? (error ? "utf-8" : "shift_jis"));
  const cancel = () => resolve(null);
  return (
    <Modal title={msg.io.chooseEncoding} onClose={cancel} footer={
      <>
        <button className="btn" onClick={cancel}>{msg.common.cancel}</button>
        <button className="btn primary" onClick={() => resolve(encoding)}>{msg.io.reopen}</button>
      </>
    }>
      {error ? <p role="alert">{previous && CSV_ENCODINGS[previous] + " — "}{error}</p> : <p>{name} — {msg.io.inferredShiftJis}</p>}
      <select aria-label={msg.io.chooseEncoding} value={encoding} onChange={e => setEncoding(e.target.value as CsvFileEncoding)}>
        {Object.entries(CSV_ENCODINGS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </Modal>
  );
}
