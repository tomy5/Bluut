import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { GridView } from "../../grid/GridView";
import { msg } from "../../shared/i18n";
import type { EngineClient } from "../engineClient";
import type { SidePanel } from "../actions/constants";
import type { TextPanelHandle } from "./TextPanel";
import { PANEL_DEFAULT_WIDTH, clampPanelWidth } from "./RightPanel";

export function usePanels(grid: RefObject<GridView | null>, engine: EngineClient | null) {
  const [sidePanel, setSidePanel] = useState<NonNullable<SidePanel>>("column");
  const leaveConstant = useCallback(() => setSidePanel("column"), []);
  /** 定数の設定で開いている定数の id */
  const [constantId, setConstantId] = useState<string | null>(null);
  const [constantFocus, setConstantFocus] = useState(0);
  const panelOpen = sidePanel === "column";
  // 起動時は表を広く使えるよう、前回の開閉状態を引き継がない。
  const [panelCollapsed, setPanelCollapsed] = useState(true);
  /**
   * true：右サイドパネルを「列の設定」で開く。
   * false：別のブックを開いたときなど。定数の設定を開いていれば列の設定に戻す。開閉は変えない
   */
  const setPanelOpen = useCallback(
    (open: boolean) => {
      if (open) {
        setPanelCollapsed(false);
        setSidePanel("column");
      } else leaveConstant();
    },
    [setSidePanel, leaveConstant],
  );
  /** 定数の操作から：「constant」なら定数の設定を開き、null なら列の設定に戻す */
  const openSidePanel = useCallback(
    (v: SidePanel | ((s: SidePanel) => SidePanel)) => {
      const next = typeof v === "function" ? v("constant") : v;
      if (next === null) leaveConstant();
      else {
        setPanelCollapsed(false);
        setSidePanel(next);
      }
    },
    [setSidePanel, leaveConstant],
  );
  const textPanel = useRef<TextPanelHandle>(null);
  /** 入力中の Alt+Enter で「セルの値」に渡す文字 */
  const [textDraft, setTextDraft] = useState<{ text: string; caret: number; n: number } | null>(null);
  const [textPanelFocus, setTextPanelFocus] = useState(0);
  // 引き渡し済みの下書きやフォーカス要求を、次のブックで再実行しない。
  useEffect(() => {
    if (textDraft) setTextDraft(null);
    if (textPanelFocus) setTextPanelFocus(0);
  }, [textDraft, textPanelFocus]);
  /** 右サイドパネルの幅。タブで共通にし、左の境界線を引っ張ると変わる（ページを開いているあいだだけ覚える） */
  const [panelWidth, setPanelWidth] = useState(() => clampPanelWidth(PANEL_DEFAULT_WIDTH));
  /** 列の設定を開いたときに、パネルへフォーカスを移す（キーボードで開いたとき）。数が変わるたびに移す */
  const [panelFocus, setPanelFocus] = useState(0);
  /** 数が変わったら、列の設定で今の列の数式の欄を出す */
  const [formulaRequest, setFormulaRequest] = useState(0);
  /** 変わったら、列の設定で列 columnId の集計の式の欄を出してフォーカスを移す */
  const [summaryFormulaRequest, setSummaryFormulaRequest] = useState<{ columnId: string; n: number } | null>(null);
  // 右サイドパネルの「セルの値」
  const loadCellText = useCallback(
    async (tableId: string, row: number, columnId: string) =>
      engine ? (await engine.request({ type: "getEditText", tableId, row, columnId })).text : "",
    [engine],
  );
  const saveCellText = useCallback(
    async (target: { tableId: string; row: number; columnId: string | null }, text: string) =>
      grid.current
        ? grid.current.setCellText(target.tableId, target.row, target.columnId, text)
        : { ok: false as const, message: msg.app.gridNotReady },
    [grid],
  );

  const commitTextPanel = async () => (await textPanel.current?.commit()) ?? true;
  const toggleColumnSettings = (focusPanel: boolean) => {
    if (panelOpen && !panelCollapsed) {
      void togglePanelCollapsed();
      return;
    }
    setPanelOpen(true);
    if (focusPanel) setPanelFocus((n) => n + 1);
  };
  const focusTextPanel = () => {
    setPanelOpen(true);
    setTextPanelFocus((n) => n + 1);
  };
  /** 右サイドパネルを開閉する。閉じるときは、全文の書きかけを先に確定する（確定できなければ閉じない） */
  const togglePanelCollapsed = async () => {
    if (panelCollapsed) {
      setPanelCollapsed(false);
      return;
    }
    if (!(await commitTextPanel())) return;
    setPanelCollapsed(true);
    grid.current?.focus();
  };
  useEffect(() => {
    if (!panelOpen || panelCollapsed) setPanelFocus(0);
  }, [panelOpen, panelCollapsed]);

  return {
    sidePanel, leaveConstant, openSidePanel, panelOpen, setPanelOpen, panelCollapsed,
    constantId, setConstantId, constantFocus, setConstantFocus, panelWidth, setPanelWidth,
    textPanel, textDraft, setTextDraft, textPanelFocus, setTextPanelFocus, panelFocus,
    formulaRequest, setFormulaRequest, summaryFormulaRequest, setSummaryFormulaRequest,
    loadCellText, saveCellText, commitTextPanel, toggleColumnSettings, focusTextPanel, togglePanelCollapsed,
  };
}
