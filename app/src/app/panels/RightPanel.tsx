// 列の設定と全文を上下に並べる。定数の設定はパネル全体で表示する。
import { useEffect, type PointerEvent, type ReactNode } from "react";
import { msg } from "../../shared/i18n";
import { PanelToggle } from "../components/PanelToggle";

/** パネルの幅の範囲。最小は 240px、上限は窓の幅の半分（窓を狭くしても、表と矢印が画面に残るように） */
export const PANEL_MIN_WIDTH = 240;
export const PANEL_DEFAULT_WIDTH = 320;
export function clampPanelWidth(width: number, windowWidth: number = window.innerWidth): number {
  return Math.round(Math.max(PANEL_MIN_WIDTH, Math.min(width, Math.floor(windowWidth / 2))));
}

type Props = {
  constant: boolean;
  onBack: () => void;
  onCollapse: () => void;
  width: number;
  onResize: (width: number) => void;
  children: ReactNode;
};

export function RightPanel({ constant, onBack, onCollapse, width, onResize, children }: Props) {
  // 窓を狭くしたら、幅を上限に合わせる
  useEffect(() => {
    const fit = () => {
      const next = clampPanelWidth(width);
      if (next !== width) onResize(next);
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [width, onResize]);

  /** 左の境界線を引っ張って幅を変える（右端は動かないので、左へ引くほど広がる） */
  const startResize = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startWidth = width;
    const move = (ev: globalThis.PointerEvent) => onResize(clampPanelWidth(startWidth + startX - ev.clientX));
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.classList.remove("resizing-panel");
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
    document.body.classList.add("resizing-panel");
  };

  return (
    <aside className="side-panel right-panel" aria-label={msg.app.rightPanel} style={{ flexBasis: width }} data-testid="right-panel">
      <div
        className="panel-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label={msg.app.panelWidth}
        aria-valuenow={width}
        aria-valuemin={PANEL_MIN_WIDTH}
        tabIndex={0}
        data-testid="panel-resizer"
        onPointerDown={startResize}
        onKeyDown={(e) => {
          // ← → でも幅を変えられる（境界線は左にあるので、← で広がる）
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          onResize(clampPanelWidth(width + (e.key === "ArrowLeft" ? 16 : -16)));
        }}
      />
      <div className="right-panel-header">
        {constant ? (
          <>
            <button
              type="button"
              className="sidebar-toggle"
              aria-label={msg.constant.back}
              title={msg.constant.back}
              onClick={onBack}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M7 3 2 8l5 5M2 8h12" />
              </svg>
            </button>
            <h2 className="right-panel-heading">{msg.constant.panel}</h2>
          </>
        ) : (
          <h2 className="right-panel-heading">{msg.columnPanel.title}</h2>
        )}
        <PanelToggle side="right" open onToggle={onCollapse} />
      </div>
      <div className="right-panel-body">{children}</div>
    </aside>
  );
}
