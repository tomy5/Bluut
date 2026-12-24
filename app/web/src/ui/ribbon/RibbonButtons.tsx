import type { ReactNode } from "react";
import { ActionButton } from "../components/ActionButton";
import type { Command } from "../commands/commandSearch";
import { shortcutTip } from "../commands/shortcuts";

/** リボンとヘッダーで共用する操作。 */
export type RibbonItem = {
  command: Command;
  icon: (p: { size?: number }) => ReactNode;
  label?: string;
  title?: string;
  pressed?: boolean;
};

export function HeaderActions({ items }: { items: Record<string, RibbonItem> }) {
  return (
    <div className="book-actions">
      {["save", "undo", "redo"].map(id => {
        const { command, icon, title } = items[id]!;
        return (
          <ActionButton key={id} name={command.label} aria-label={command.label}
            reason={command.disabledReason} aria-description={command.disabledReason ?? title}
            title={shortcutTip(command.shortcut)} onClick={() => void command.run()}>
            {icon({ size: 16 })}
          </ActionButton>
        );
      })}
    </div>
  );
}

export function RibbonCommand({ item, closeMenu }: { item: RibbonItem; closeMenu?: () => void }) {
  const { command, icon, label = command.label, title, pressed } = item;
  return (
    <ActionButton
      name={command.label}
      reason={command.disabledReason}
      className={closeMenu ? "dropdown-item dropdown-command" : `ribbon-button${pressed ? " pressed" : ""}`}
      role={closeMenu ? "menuitem" : undefined}
      data-command-id={command.id}
      tabIndex={closeMenu ? -1 : undefined}
      title={shortcutTip(command.shortcut)}
      aria-description={command.disabledReason ?? title}
      aria-pressed={pressed}
      onClick={() => { closeMenu?.(); void command.run(); }}
    >
      {icon({ size: closeMenu ? 16 : 22 })}
      <span className={closeMenu ? "dropdown-title" : "ribbon-label"}>{label}</span>
    </ActionButton>
  );
}
