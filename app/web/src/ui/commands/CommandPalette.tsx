import { useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { ShowReason } from "../components/ActionButton";
import { searchCommands, type Command } from "./commandSearch";
import { shortcutTip } from "./shortcuts";
import { msg } from "../../shared/i18n";

export type { Command };

/**
 * 操作を名前で探して実行する画面（⌘K / Ctrl+K）。打つと絞り込み、↑↓で選び、Enter で実行、Esc で閉じる。
 * ショートカットキーのない操作も含め、すべての操作をキーボードだけで行えるようにする。
 * 使えない操作を選ぶと、閉じて理由を下の欄に出す（右クリックのメニューと同じ）
 */
export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  // ↑↓ やマウスで選んだ位置。まだ選んでいなければ null で、使える最初の操作を選んでおく
  const [active, setActive] = useState<number | null>(null);
  const showReason = useContext(ShowReason);
  const listId = useId();
  const titleId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const shown = useMemo(() => searchCommands(commands, query), [commands, query]);
  const index = active === null ? Math.max(0, shown.findIndex((c) => !c.disabledReason)) : Math.min(active, shown.length - 1);
  const current = shown[index] ?? null;

  useEffect(() => setActive(null), [query]);
  useEffect(() => {
    if (!current) return;
    listRef.current?.querySelector(`[data-command="${current.id}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const run = (command: Command) => {
    onClose();
    if (command.disabledReason) {
      showReason(command.label, command.disabledReason);
      return;
    }
    // 画面を閉じてから実行する（実行した操作がフォーカスを移せるように）
    setTimeout(() => void command.run());
  };

  return (
    <div className="modal-backdrop palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal palette" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className="visually-hidden">
          {msg.palette.title}
        </h2>
        <input
          className="palette-input"
          role="combobox"
          aria-label={msg.palette.title}
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={current ? `${listId}-${current.id}` : undefined}
          placeholder={msg.palette.placeholder}
          value={query}
          autoFocus
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Tab") {
              // 検索欄だけがフォーカスを持ち、候補は矢印で移動する。
              e.preventDefault();
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (shown.length === 0) return;
              setActive((index + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (current) run(current);
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }
          }}
        />
        <ul ref={listRef} id={listId} className="palette-list" role="listbox" aria-label={msg.palette.list}>
          {shown.length === 0 && <li className="palette-empty">{msg.palette.none(query)}</li>}
          {shown.map((c, i) => {
            const disabled = !!c.disabledReason;
            return (
              <li
                key={c.id}
                id={`${listId}-${c.id}`}
                data-command={c.id}
                role="option"
                aria-selected={c === current}
                aria-disabled={disabled || undefined}
                title={shortcutTip(c.shortcut)}
                aria-description={c.disabledReason ?? c.description}
                className={`palette-item${c === current ? " active" : ""}${disabled ? " disabled" : ""}`}
                onMouseMove={() => setActive(i)}
                onClick={() => run(c)}
              >
                <span className="palette-group">{c.group}</span>
                <span className="palette-label">{c.label}</span>
                {c.shortcut && <kbd className="palette-shortcut">{shortcutTip(c.shortcut)}</kbd>}
              </li>
            );
          })}
        </ul>
        <p className="palette-hint">{msg.palette.hint}</p>
      </div>
    </div>
  );
}
