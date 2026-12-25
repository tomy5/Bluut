import { useEffect, useRef, useState } from "react";
import { msg } from "../../shared/i18n";

type Side = "left" | "right";

function maxWidth(side: Side) {
  // 左右を同時に広げても表を残す。
  return side === "left" ? Math.max(160, Math.floor(window.innerWidth * 0.4)) : Math.max(240, Math.floor(window.innerWidth / 2));
}

export function PanelResizer({ side, width, onResize }: {
  side: Side;
  width: number;
  onResize: (width: number) => void;
}) {
  const left = side === "left";
  const min = left ? 160 : 240;
  const [max, setMax] = useState(() => maxWidth(side));
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);
  const resize = (next: number) => onResize(Math.round(Math.max(min, Math.min(max, next))));
  const direction = left ? 1 : -1;

  useEffect(() => {
    const fit = () => setMax(maxWidth(side));
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [side]);

  useEffect(() => {
    if (width > max) onResize(max);
  }, [width, max, onResize]);

  useEffect(() => () => {
    if (drag.current) document.body.classList.remove("resizing-panel");
  }, []);

  return (
    <div
      className={left ? "panel-resizer sidebar-resizer" : "panel-resizer"}
      role="separator"
      aria-orientation="vertical"
      aria-label={left ? msg.app.sidebarWidth : msg.app.panelWidth}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      data-testid={left ? "sidebar-resizer" : "panel-resizer"}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary || drag.current) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { id: e.pointerId, x: e.clientX, width };
        document.body.classList.add("resizing-panel");
      }}
      onPointerMove={(e) => {
        const start = drag.current;
        if (start?.id === e.pointerId) resize(start.width + direction * (e.clientX - start.x));
      }}
      onLostPointerCapture={(e) => {
        if (drag.current?.id !== e.pointerId) return;
        drag.current = null;
        document.body.classList.remove("resizing-panel");
      }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        e.stopPropagation();
        resize(width + direction * (e.key === "ArrowRight" ? 16 : -16));
      }}
    />
  );
}
