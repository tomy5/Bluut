import { msg } from "../../shared/i18n";
import { withShortcut } from "../commands/shortcuts";
import { PanelToggleIcon } from "./icons";

type Props = { side: "left" | "right"; open: boolean; onToggle: () => void };

export function PanelToggle({ side, open, onToggle }: Props) {
  const left = side === "left";
  const label = left
    ? (open ? msg.app.sidebarClose : msg.app.sidebarOpen)
    : (open ? msg.app.panelCollapse : msg.app.panelExpand);
  return (
    <button
      type="button"
      className="sidebar-toggle"
      data-testid={left ? "sidebar-toggle" : open ? "panel-collapse" : "panel-expand"}
      aria-expanded={open}
      aria-label={label}
      title={withShortcut(label, left ? "toggleSidebar" : "togglePanelCollapsed")}
      onClick={onToggle}
    >
      <PanelToggleIcon pointLeft={left ? open : !open} size={16} />
    </button>
  );
}
