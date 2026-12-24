import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ActionButton } from "../components/ActionButton";

type Option<T> = { value: T; title: string; detail?: string; disabled?: boolean; checked?: boolean };
type Contents<T> =
  | { options: readonly Option<T>[]; onChoose: (value: T) => void; children?: never }
  | { children: (close: () => void) => ReactNode; options?: never; onChoose?: never };

export function RibbonDropdown<T extends string>({
  icon, label, menuLabel, title, description, disabledReason, options, children, openNow, onOpened, onChoose, hover = false,
}: {
  icon: ReactNode;
  label: string;
  menuLabel: string;
  title?: string;
  description?: string;
  disabledReason: string | null;
  openNow?: boolean;
  onOpened?: () => void;
  hover?: boolean;
} & Contents<T>) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  /** Esc でボタンへ戻るときは、フォーカスでまた開かないようにする */
  const quietFocus = useRef(false);
  const menuId = useId();
  // リボンは横にスクロールする（はみ出しを切る）ので、メニューは画面に対する位置で、ボタンのすぐ下に出す
  const [position, setPosition] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const box = button.current.getBoundingClientRect();
    setPosition({ left: Math.max(0, Math.min(box.left, window.innerWidth - (menu.current?.offsetWidth ?? 0))), top: box.bottom + 2 });
  }, [open]);

  const disabled = disabledReason !== null;
  const show = () => {
    window.clearTimeout(closeTimer.current);
    if (!disabled) setOpen(true);
  };
  const items = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
  const focusItem = (index: number) => {
    const list = items();
    list[(index + list.length) % list.length]?.focus();
  };
  /** メニューを開いて最初の項目へ移る。開いたあと（描いた直後）に移すので、続けて押したキーもメニューが受け取る */
  const pendingFocus = useRef(false);
  const openAndFocus = () => {
    if (disabled) return;
    window.clearTimeout(closeTimer.current);
    if (open && menu.current) {
      focusItem(0);
      return;
    }
    pendingFocus.current = true;
    setOpen(true);
  };
  useLayoutEffect(() => {
    if (!open || !pendingFocus.current) return;
    pendingFocus.current = false;
    focusItem(0);
  });

  const backToButton = () => {
    setOpen(false);
    quietFocus.current = true;
    button.current?.focus();
    quietFocus.current = false;
  };

  // ショートカットキーから開く
  useEffect(() => {
    if (!openNow) return;
    onOpened?.();
    openAndFocus();
  }, [openNow]);

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const onMenuKeyDown = (e: KeyboardEvent) => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    switch (e.key) {
      case "ArrowDown":
        focusItem(i + 1);
        break;
      case "ArrowUp":
        focusItem(i < 0 ? -1 : i - 1);
        break;
      case "Home":
        focusItem(0);
        break;
      case "End":
        focusItem(-1);
        break;
      case "Escape":
        backToButton();
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={wrapper}
      className="ribbon-menu"
      onMouseEnter={hover ? show : undefined}
      onMouseLeave={() => {
        // 少し待ってから閉じる（ボタンからメニューへマウスを動かすあいだに閉じないように）
        window.clearTimeout(closeTimer.current);
        closeTimer.current = window.setTimeout(() => {
          if (!wrapper.current?.contains(document.activeElement)) setOpen(false);
        }, 200);
      }}
      onBlur={(e) => {
        if (!wrapper.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <ActionButton
        ref={button}
        name={label}
        reason={disabledReason}
        className={`ribbon-button${open ? " pressed" : ""}`}
        title={title}
        aria-description={disabledReason ?? description}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onFocus={() => hover && !quietFocus.current && show()}
        onClick={() => open && !hover ? setOpen(false) : openAndFocus()}
        onKeyDown={(e) => {
          // 使えないときの Enter・Space は、ふつうのボタンとして押して理由を出す
          if (disabled) return;
          if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            openAndFocus();
          } else if (e.key === "Escape" && open) {
            e.preventDefault();
            setOpen(false);
          }
        }}
      >
        {icon}
        <span className="ribbon-label">{label}{!hover && <span className="dropdown-caret" aria-hidden="true" />}</span>
      </ActionButton>
      {open && (
        <div
          ref={menu}
          id={menuId}
          className="ribbon-dropdown"
          style={position}
          role="menu"
          aria-label={menuLabel}
          onKeyDown={onMenuKeyDown}
        >
          {children?.(backToButton)}
          {options?.map((o) => (
            <button
              key={o.value}
              type="button"
              role={o.checked === undefined ? "menuitem" : "menuitemcheckbox"}
              aria-checked={o.checked}
              aria-label={o.checked === undefined ? undefined : o.title}
              className="dropdown-item"
              disabled={o.disabled}
              tabIndex={-1}
              onClick={(e) => {
                if (o.checked === undefined) setOpen(false);
                else e.stopPropagation(); // 折り畳んだリボンでも続けて選べるようにする
                onChoose?.(o.value);
              }}
            >
              <span className="dropdown-title">{o.title}</span>
              {o.detail && <span className="dropdown-detail">{o.detail}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
