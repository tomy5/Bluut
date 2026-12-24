import { useId, useState } from "react";
import type { HealthDots } from "../../grid/gridTypes";
import { msg } from "../../shared/i18n";
import { Modal } from "../components/Modal";
import type { ChoiceDetection } from "../preferences/viewSettings";

export function SettingsDialog({
  confirming, keepBlankRows, onToggleBlankRows, choiceDetection, onToggleDetection, recoveryEnabled, hasRecovery, busy, onRecovery, healthDots, onToggleDot, onClose,
}: {
  confirming: boolean;
  keepBlankRows: boolean;
  onToggleBlankRows: () => void;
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
  const id = useId();
  const [selected, setSelected] = useState(0);
  // 復旧データの削除確認中はモーダルだけを閉じ、戻ったときに同じタブを開く。
  if (confirming) return null;
  const check = (label: string, checked: boolean, onChange: () => void, disabled = false) => (
    <label><input type="checkbox" checked={checked} onChange={onChange} disabled={disabled} />{label}</label>
  );
  const tabs = [
    { label: msg.ribbon.detect, panel: <>
      {check(msg.ribbon.detectOnOpen, choiceDetection.file, () => onToggleDetection("file"))}
      {check(msg.ribbon.detectOnPaste, choiceDetection.paste, () => onToggleDetection("paste"))}
      {check(msg.ribbon.autoChoiceColors, choiceDetection.colors, () => onToggleDetection("colors"))}
    </> },
    { label: msg.recovery.label, panel: <>
      {check(msg.recovery.toggle, recoveryEnabled, () => onRecovery("toggle"), busy)}
      <div className="settings-recovery">
        <button type="button" className="btn" disabled={busy || !hasRecovery}
          onClick={() => { onClose(); onRecovery("restore"); }}>{msg.recovery.restore}</button>
        <button type="button" className="btn danger-outline" disabled={busy || !hasRecovery}
          onClick={() => onRecovery("delete")}>{msg.recovery.delete}</button>
      </div>
    </> },
    { label: msg.commands.save, panel: check(msg.ribbon.keepBlankRows, keepBlankRows, onToggleBlankRows) },
    { label: msg.dataCheck.name, panel: <>
      {check(msg.filter.kinds.duplicated, healthDots.duplicate, () => onToggleDot("duplicate"))}
      {check(msg.filter.kinds.empty, healthDots.empty, () => onToggleDot("empty"))}
    </> },
  ];
  return (
    <Modal title={msg.ribbon.settings} onClose={onClose}
      footer={<button type="button" className="btn primary" onClick={onClose}>{msg.common.close}</button>}>
      <div className="app-settings">
        <div role="tablist" aria-label={msg.ribbon.settings} aria-orientation="vertical">
          {tabs.map(({ label }, index) => (
            <button key={index} type="button" role="tab" id={id + "-tab-" + index}
              aria-controls={id + "-panel-" + index} aria-selected={index === selected}
              tabIndex={index === selected ? 0 : -1} onClick={() => setSelected(index)}
              onKeyDown={event => {
                if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                const next = event.key === "ArrowDown" ? (index + 1) % tabs.length
                  : event.key === "ArrowUp" ? (index + tabs.length - 1) % tabs.length
                  : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
                if (next === null) return;
                event.preventDefault();
                setSelected(next);
                document.getElementById(id + "-tab-" + next)?.focus();
              }}>{label}</button>
          ))}
        </div>
        {tabs.map(({ panel }, index) => (
          <div key={index} role="tabpanel" id={id + "-panel-" + index}
            aria-labelledby={id + "-tab-" + index} inert={index !== selected}>
            {panel}
          </div>
        ))}
      </div>
    </Modal>
  );
}
