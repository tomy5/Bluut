import { useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ShowReason } from "../components/ActionButton";

export type MenuItem =
  /**
   * checked を渡すと、選んでいるものに印が付く（3つから1つを選ぶメニューなど）。title はマウスを乗せたときに出す説明。
   * reason は選べない理由（あれば、選ぶと操作の代わりに理由を出す）。
   * detail は名前の右に並べる値（集計の一覧で、選んだら出る値など。表の値と同じ等幅の文字）
   */
  | { kind: "item"; label: string; shortcut?: string; detail?: string; reason?: string | null; danger?: boolean; checked?: boolean; title?: string; onSelect: () => void }
  | { kind: "separator" };

type Props = {
  /** 画面（ビューポート）上の位置 */
  x: number;
  y: number;
  label: string;
  items: MenuItem[];
  onClose: () => void;
};

/** 右クリックのメニュー。矢印キーで選び、Enter で実行、Esc や外を押すと閉じる。選べない項目にも移れ、選ぶと閉じて理由を出す */
export function ContextMenu({ x, y, label, items, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const showReason = useContext(ShowReason);
  const [pos, setPos] = useState({ left: x, top: y });

  // 画面からはみ出さないように寄せる（あとから値が入って幅が変わったときも寄せ直す）
  const contentKey = items.map((item) => (item.kind === "item" ? `${item.label}\t${item.detail ?? ""}` : "-")).join("\n");
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const margin = 4;
    setPos({
      left: Math.max(margin, Math.min(x, window.innerWidth - width - margin)),
      top: Math.max(margin, y + height > window.innerHeight - margin ? y - height : y),
    });
  }, [x, y, contentKey]);

  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("[role^=menuitem]:not([aria-disabled=true])")?.focus();
    const onPointerDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const close = () => onClose();
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [onClose]);

  const onKeyDown = (e: KeyboardEvent) => {
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>("[role^=menuitem]") ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const focusAt = (n: number) => buttons[(n + buttons.length) % buttons.length]?.focus();
    switch (e.key) {
      case "ArrowDown":
        focusAt(i + 1);
        break;
      case "ArrowUp":
        focusAt(i < 0 ? -1 : i - 1);
        break;
      case "Home":
        focusAt(0);
        break;
      case "End":
        focusAt(-1);
        break;
      case "Escape":
      case "Tab":
        onClose();
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={ref}
      className="context-menu"
      role="menu"
      aria-label={label}
      style={{ left: pos.left, top: pos.top }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item, i) =>
        item.kind === "separator" ? (
          <div key={i} className="menu-separator" role="separator" />
        ) : (
          <button
            key={i}
            type="button"
            role={item.checked === undefined ? "menuitem" : "menuitemradio"}
            aria-checked={item.checked}
            className={`menu-item${item.danger ? " danger" : ""}`}
            aria-disabled={item.reason ? true : undefined}
            title={[item.reason ?? item.title, item.shortcut].filter(Boolean).join("\n") || undefined}
            onClick={() => {
              onClose();
              if (item.reason) showReason(item.label, item.reason);
              else item.onSelect();
            }}
          >
            {item.checked !== undefined && (
              <span className="menu-check" aria-hidden="true">
                {item.checked ? "✓" : ""}
              </span>
            )}
            <span className="menu-label">{item.label}</span>
            {item.detail !== undefined && <span className="menu-detail">{item.detail}</span>}
            {item.shortcut && <span className="menu-shortcut">{item.shortcut}</span>}
          </button>
        ),
      )}
    </div>
  );
}
