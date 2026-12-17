import { useEffect, useState } from "react";
import { msg } from "../../shared/i18n";
import type { UpdateState } from "../../shared/desktopUpdate";

export function UpdateButton() {
  const [update, setUpdate] = useState<UpdateState | null>(null);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => window.bluutUpdates?.subscribe(state => {
    setUpdate(state);
    setBlocked(false);
  }), []);
  useEffect(() => {
    if (!blocked) return;
    const timer = setTimeout(() => setBlocked(false), 6000);
    return () => clearTimeout(timer);
  }, [blocked]);

  if (!update) return null;
  const label = msg.app.update[update.kind];
  return (
    <button type="button" className="palette-button update-button" data-testid="desktop-update"
      title={label + " · Bluut " + update.version} disabled={update.kind === "downloading"}
      onClick={async () => {
        setBlocked(false);
        const ok = await window.bluutUpdates?.apply().catch(() => false);
        if (!ok) setBlocked(true);
      }}>
      <span role="status">{blocked ? msg.app.update.blocked : label}</span>
    </button>
  );
}
