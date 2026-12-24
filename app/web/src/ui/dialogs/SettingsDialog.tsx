import type { HealthDots } from "../../grid/gridTypes";
import { msg } from "../../shared/i18n";
import { Modal } from "../components/Modal";
import type { ChoiceDetection } from "../preferences/viewSettings";

export function SettingsDialog({
  choiceDetection, onToggleDetection, recoveryEnabled, hasRecovery, busy, onRecovery, healthDots, onToggleDot, onClose,
}: {
  choiceDetection: ChoiceDetection;
  onToggleDetection: (key: keyof ChoiceDetection) => void;
  recoveryEnabled: boolean;
  hasRecovery: boolean;
  busy: boolean;
  onRecovery: (action: "toggle" | "restore" | "delete") => void;
  healthDots: HealthDots;
  onToggleDot: (key: keyof HealthDots) => void;
  onClose: () => void;
}) {
  const check = (label: string, checked: boolean, onChange: () => void, disabled = false) => (
    <label><input type="checkbox" checked={checked} onChange={onChange} disabled={disabled} />{label}</label>
  );
  return (
    <Modal title={msg.ribbon.settings} onClose={onClose}
      footer={<button type="button" className="btn primary" onClick={onClose}>{msg.common.close}</button>}>
      <div className="app-settings">
        <fieldset>
          <legend>{msg.ribbon.detect}</legend>
          {check(msg.ribbon.detectOnOpen, choiceDetection.file, () => onToggleDetection("file"))}
          {check(msg.ribbon.detectOnPaste, choiceDetection.paste, () => onToggleDetection("paste"))}
          {check(msg.ribbon.autoChoiceColors, choiceDetection.colors, () => onToggleDetection("colors"))}
        </fieldset>
        <fieldset>
          <legend>{msg.recovery.label}</legend>
          {check(msg.recovery.toggle, recoveryEnabled, () => onRecovery("toggle"), busy)}
          <div className="settings-recovery">
            <button type="button" className="btn" disabled={busy || !hasRecovery}
              onClick={() => { onClose(); onRecovery("restore"); }}>{msg.recovery.restore}</button>
            <button type="button" className="btn danger-outline" disabled={busy || !hasRecovery}
              onClick={() => onRecovery("delete")}>{msg.recovery.delete}</button>
          </div>
        </fieldset>
        <fieldset>
          <legend>{msg.dataCheck.name}</legend>
          {check(msg.filter.kinds.duplicated, healthDots.duplicate, () => onToggleDot("duplicate"))}
          {check(msg.filter.kinds.empty, healthDots.empty, () => onToggleDot("empty"))}
        </fieldset>
      </div>
    </Modal>
  );
}
