import { useLayoutEffect, useRef, useState, type ComponentProps, type PointerEvent, type ReactNode } from "react";
import { msg } from "../../shared/i18n";
import { debugMessages } from "../../shared/i18n/debug";
import { CloseIcon, MinusIcon, MacrosIcon } from "../components/icons";
import type { Modal } from "../components/Modal";

type Box = { left: number; top: number; width: number; height: number };
type Props = ComponentProps<typeof Modal> & {
  toolbar: ReactNode;
  explorer: ReactNode;
  bottom: ReactNode;
  minimized: boolean;
  minimize: () => void;
  restore: () => void;
  busy: boolean;
  confirming: boolean;
  dirty: boolean;
  name: string;
};

function fit(box?: Box): Box {
  const width = Math.min(innerWidth, Math.max(520, box?.width ?? Math.min(900, innerWidth * 0.74)));
  const height = Math.min(innerHeight, Math.max(480, box?.height ?? Math.min(840, innerHeight - 56)));
  return {
    width, height,
    left: Math.min(innerWidth - width, Math.max(0, box?.left ?? Math.round((innerWidth - width) / 2))),
    top: Math.min(innerHeight - height, Math.max(0, box?.top ?? Math.round((innerHeight - height) / 2))),
  };
}

// 表と同じ画面に置き、移動・最小化しても入力欄やデバッグ中の接続を作り直さない。
export function MacroWindow({ title, children, footer, toolbar, explorer, bottom, onClose, minimized, minimize, restore, busy, confirming, dirty, name }: Props) {
  const d = debugMessages();
  const panel = useRef<HTMLElement>(null);
  const [max, setMax] = useState(false);
  const [box, setBox] = useState(() => fit());
  const drag = useRef<{ x: number; y: number; box: Box; resize: boolean } | null>(null);
  useLayoutEffect(() => {
    if (!minimized) panel.current?.querySelector("textarea")?.focus({ preventScroll: true });
  }, [minimized]);
  useLayoutEffect(() => {
    const resize = () => setBox(prev => fit(prev));
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  function start(e: PointerEvent, resize = false) {
    if (max || !e.isPrimary || e.button !== 0 || (e.target as Element).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, box, resize };
  }
  function move(e: PointerEvent) {
    const from = drag.current;
    if (!from || !e.isPrimary) return;
    const { left, top, width, height } = from.box;
    const dx = e.clientX - from.x, dy = e.clientY - from.y;
    setBox(fit(from.resize
      ? { left, top, width: Math.min(width + dx, innerWidth - left), height: Math.min(height + dy, innerHeight - top) }
      : { left: left + dx, top: top + dy, width, height }));
  }

  const zoom = max ? d.unzoom : d.maximize;
  return <>
    {minimized && <button type="button" className="btn primary macro-restore" aria-label={d.restore} title={d.restore} onClick={restore}>
      <MacrosIcon /> {title}{dirty ? " •" : ""}{name && <span>{name}</span>}
    </button>}
    <section ref={panel} className="macro-panel" data-draft={dirty || undefined} hidden={minimized} aria-label={title}
      style={max ? { inset: 0, borderRadius: 0 } : box}
      onPointerMove={move} onLostPointerCapture={() => { drag.current = null; }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        // ボタン上でも、ブラウザによっては直前の入力欄に Undo が届く。
        const key = event.key.toLowerCase();
        if (!event.altKey && ((key === "z" && (event.ctrlKey || event.metaKey)) || (key === "y" && event.ctrlKey)) &&
            event.target instanceof Element && !event.target.closest("input, textarea, [contenteditable]")) {
          event.preventDefault();
          return;
        }
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}>
      <header className="macro-title" onPointerDown={e => start(e)}
        onDoubleClick={e => { if (!(e.target as Element).closest("button")) setMax(!max); }}>
        <MacrosIcon size={18} /><h2 title={msg.scripts.macroHint}>{title}</h2>
        {dirty && <span className="macro-draft">{d.draft}</span>}
        <button className="btn" disabled={busy || confirming} title={d.minimize} aria-label={d.minimize} onClick={minimize}><MinusIcon /></button>
        <button className="btn" title={zoom} aria-label={zoom} onClick={() => setMax(!max)}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
            <path d={max ? "M5 5V2h9v9h-3M2 5h9v9H2z" : "M2.5 2.5h11v11h-11z"}/>
          </svg>
        </button>
        <button className="btn" disabled={busy} title={msg.common.close} aria-label={msg.common.close} onClick={onClose}><CloseIcon /></button>
      </header>
      {toolbar}
      <div className="macro-workspace">
        {explorer}
        <div className="modal-body">{children}</div>
        {bottom}
      </div>
      {footer && <div className="modal-footer">{footer}</div>}
      {!max && <div className="macro-resize" aria-hidden="true" onPointerDown={e => start(e, true)} />}
    </section>
  </>;
}
