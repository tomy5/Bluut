// 列の設定の下にセルの値を表示する。定数の設定は専用画面で開く。
import { type ReactNode } from "react";
import { msg } from "../../shared/i18n";
import { PanelResizer } from "../components/PanelResizer";
import { PanelToggle } from "../components/PanelToggle";

type Props = {
  constant: boolean;
  onBack: () => void;
  onCollapse: () => void;
  width: number;
  onResize: (width: number) => void;
  children: ReactNode;
};

export function RightPanel({ constant, onBack, onCollapse, width, onResize, children }: Props) {
  return (
    <aside className="side-panel right-panel" aria-label={msg.app.rightPanel} style={{ flexBasis: width }} data-testid="right-panel">
      <PanelResizer side="right" width={width} onResize={onResize} />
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
