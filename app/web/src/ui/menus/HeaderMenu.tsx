import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDownIcon } from "../components/icons";

/** ヘッダーの表示言語と配色。開いたら現在の項目に移り、外側のクリック・Esc で閉じる。 */
export function HeaderMenu<T extends { id: string; name: string }>({
  current, choices, label, buttonLabel = label, title, trigger, swatch, testId, onChoose, onDone,
}: {
  current: string;
  choices: readonly T[];
  label: string;
  buttonLabel?: string;
  title: string;
  trigger?: ReactNode;
  swatch?: (item: T) => ReactNode;
  testId: string;
  onChoose: (item: T) => void;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [position, setPosition] = useState({ right: 0, top: 0 });
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const box = button.current.getBoundingClientRect();
    // ヘッダーの右端にあるので、メニューの右端をボタンの右端にそろえる
    const width = document.documentElement.clientWidth;
    const right = width - Math.max(box.right, (menu.current?.offsetWidth ?? 0) + 4);
    setPosition({ right: Math.max(4, right), top: box.bottom + 2 });
    // 開いたら今の設定の項目へ移る
    const items = itemList();
    (items.find((b) => b.getAttribute("aria-checked") === "true") ?? items[0])?.focus();
  }, [open]);

  const itemList = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]") ?? [])];
  const focusItem = (index: number) => {
    const list = itemList();
    list[(index + list.length) % list.length]?.focus();
  };

  const dismiss = () => {
    setOpen(false);
    onDone();
  };

  // 外側を押したら閉じて表へ戻る。押した先がボタンや入力欄ならそちらにフォーカスを移したままにし、
  // 何もない所なら（ブラウザがフォーカスを外して body に移すので、押し終えたあとで）表へ戻す
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapper.current?.contains(e.target as Node)) return;
      setOpen(false);
      window.setTimeout(() => {
        const active = document.activeElement;
        if (!active || active === document.body || wrapper.current?.contains(active)) onDone();
      });
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  const choose = (item: T) => {
    setOpen(false);
    onChoose(item);
  };

  const onMenuKeyDown = (e: KeyboardEvent) => {
    const list = itemList();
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
        dismiss();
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
      className="header-menu"
      onBlur={(e) => {
        // Tab などでメニューの外へ移ったら閉じる（フォーカスは移った先のまま）
        if (open && !wrapper.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        className={`header-menu-button${open ? " pressed" : ""}`}
        title={title}
        aria-label={buttonLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-testid={testId}
        onClick={() => (open ? dismiss() : setOpen(true))}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            setOpen(true);
          } else if (e.key === "Escape") {
            e.preventDefault();
            dismiss();
          }
        }}
      >
        {trigger}
        <ChevronDownIcon size={14} />
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          className="header-dropdown"
          style={{ ...position, maxHeight: `calc(100dvh - ${position.top + 4}px)` }}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
        >
          {choices.map((c) => (
            <button
              key={c.id}
              type="button"
              role="menuitemradio"
              aria-label={c.name}
              aria-checked={c.id === current}
              className="header-menu-item"
              tabIndex={-1}
              onClick={() => choose(c)}
            >
              {swatch?.(c)}
              {c.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
