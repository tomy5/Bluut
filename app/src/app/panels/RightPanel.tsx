// 右パネルの「列の設定」「全文」はタブで切り替える。定数の設定には専用の見出しを出す。
// 右上に共通の開閉ボタンを置く。幅はタブで共通にし、左の境界線を引っ張って変える。
// 開閉・選んだタブは App がブラウザに覚える。ここは見た目とキーボードの操作だけを持つ。

import { useEffect, useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { msg } from "../../shared/i18n";
import { PanelToggle } from "../components/PanelToggle";
import type { PanelTab } from "../ribbon/quickAccess";

/** パネルの幅の範囲。最小は 240px、上限は窓の幅の半分（窓を狭くしても、表と矢印が画面に残るように） */
export const PANEL_MIN_WIDTH = 240;
export const PANEL_DEFAULT_WIDTH = 320;
export function clampPanelWidth(width: number, windowWidth: number = window.innerWidth): number {
  return Math.round(Math.max(PANEL_MIN_WIDTH, Math.min(width, Math.floor(windowWidth / 2))));
}

type Props = {
  tabs: readonly { id: PanelTab; label: string }[];
  selected: PanelTab | "constant";
  onBack: () => void;
  /** タブを選んだ。全文の書きかけを確定できないなどで切り替えなければ、App が選んだままにする */
  onSelect: (tab: PanelTab) => void;
  onCollapse: () => void;
  width: number;
  onResize: (width: number) => void;
  children: ReactNode;
};

export function RightPanel({ tabs, selected, onBack, onSelect, onCollapse, width, onResize, children }: Props) {
  const tabRefs = useRef(new Map<PanelTab, HTMLButtonElement>());
  /** 矢印キーで動いたあと、選んだタブにフォーカスを合わせる */
  const focusAfterSelect = useRef(false);
  useEffect(() => {
    if (!focusAfterSelect.current) return;
    focusAfterSelect.current = false;
    if (selected !== "constant") tabRefs.current.get(selected)?.focus();
  }, [selected]);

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

  /** タブの並びの中は ← → Home End で移り、移った先を選ぶ（WAI-ARIA のタブの作法） */
  const onTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const at = tabs.findIndex((t) => t.id === selected);
    let next = -1;
    if (e.key === "ArrowRight") next = (at + 1) % tabs.length;
    else if (e.key === "ArrowLeft") next = (at - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    focusAfterSelect.current = true;
    onSelect(tabs[next]!.id);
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
        {selected === "constant" ? (
          <>
            <button
              type="button"
              className="sidebar-toggle"
              aria-label={msg.constant.back}
              title={msg.constant.back}
              onClick={() => {
                focusAfterSelect.current = true;
                onBack();
              }}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M7 3 2 8l5 5M2 8h12" />
              </svg>
            </button>
            <h2 className="constant-panel-heading">{msg.constant.panel}</h2>
          </>
        ) : (
          <div className="right-panel-tabs" role="tablist" aria-label={msg.app.panelTabs}>
            {tabs.map((t) => (
              <button
                key={t.id}
                ref={(el) => {
                  if (el) tabRefs.current.set(t.id, el);
                  else tabRefs.current.delete(t.id);
                }}
                type="button"
                role="tab"
                id={`right-panel-tab-${t.id}`}
                aria-selected={t.id === selected}
                aria-controls="right-panel-body"
                tabIndex={t.id === selected ? 0 : -1}
                className={`right-panel-tab${t.id === selected ? " selected" : ""}`}
                data-testid={`panel-tab-${t.id}`}
                onClick={() => onSelect(t.id)}
                onKeyDown={onTabKeyDown}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
        <PanelToggle side="right" open onToggle={onCollapse} />
      </div>
      <div
        className="right-panel-body"
        id="right-panel-body"
        role={selected === "constant" ? undefined : "tabpanel"}
        aria-labelledby={selected === "constant" ? undefined : `right-panel-tab-${selected}`}
      >
        {children}
      </div>
    </aside>
  );
}
