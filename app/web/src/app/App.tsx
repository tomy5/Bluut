import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode } from "react";
import type { TableHint } from "../shared/formula/formulaComplete";
import { MAX_TEXT_LENGTH } from "../shared/textLimit";
import { transposeTsv } from "../shared/tsv";
import { PanelToggle } from "./components/PanelToggle";
import { DownloadIcon } from "./components/icons";
import { CLIPBOARD_CONFIRM_CELLS } from "../shared/protocol";
import type { BookScripts, MacroPause, BookInfo, CellRange, SaveStatus, TableInfo, WorkbookInfo } from "../shared/protocol";
import type { GridView } from "../grid/GridView";
import type { ContextMenuKind, FrameInfo, GridActions } from "../grid/gridTypes";
import { single, type Selection } from "../grid/layout/selection";
import { ConstantPanel } from "./panels/ConstantPanel";
import { ColumnPanel } from "./panels/ColumnPanel";
import { formulaCellMessage } from "../shared/formula/formulaMessages";
import { readOnlyMessage } from "../shared/readOnly";
import { MAX_CONSTANTS } from "../shared/schema";
import { applyColorSchemeToPage, loadColorScheme, saveColorScheme, type ColorScheme } from "./preferences/colorScheme";
import { TextPanel, type TextPanelHandle } from "./panels/TextPanel";
import { PANEL_DEFAULT_WIDTH, RightPanel, clampPanelWidth } from "./panels/RightPanel";
import { EngineClient } from "./engineClient";
import { GridHost } from "./GridHost";
import { ConfirmDialog, type ConfirmRequest } from "./components/Modal";
import { ContextMenu } from "./menus/ContextMenu";
import { CommandPalette, type Command } from "./commands/CommandPalette";
import { SHORTCUTS, formatShortcut, matchesInsertShortcut, matchesShortcut } from "./commands/shortcuts";
import { QuickAccessBar, ribbonContextMenu, type QuickAccessMenuOpener } from "./ribbon/RibbonButtons";
import { loadActiveBands, saveActiveBands, loadQuickAccess, loadRibbonCollapsed, loadSidebarCollapsed, saveRibbonCollapsed, saveSidebarCollapsed } from "./ribbon/quickAccess";
import { BookNameDialog, UnsavedDialog } from "./dialogs/BookDialogs";
import { DownloadMenu } from "./menus/DownloadMenu";
import { AboutDialog, FormulaGuideDialog, ShortcutsDialog, VersionDialog, type HelpPage } from "./dialogs/HelpDialogs";
import { SortDialog } from "./dialogs/SortDialog";
import { ValidationDialog } from "./dialogs/ValidationDialog";
import { DuplicateDialog } from "./dialogs/DuplicateDialog";
import { debugMessages } from "../shared/i18n/debug";
import { ScriptsDialog, type ScriptActions } from "./dialogs/ScriptsDialog";
import { DataCheckMenu } from "./menus/DataCheckMenu";
import { AddSnapshotDialog, SnapshotsDialog, snapshotRemoved } from "./dialogs/SnapshotDialogs";
import { locale, msg, setLocale, type Locale } from "../shared/i18n";
import { applyLocaleToPage, saveLocale } from "./preferences/localeChoice";
import { FindBar, type FindBarHandle } from "./search/FindBar";
import { FilterPopover } from "./menus/FilterPopover";
import { TypeMenu } from "./components/TypeIcon";
import { browserFileAccess } from "./files/fileAccess";
import { BookFiles, type UnsavedChoice } from "./files/bookFiles";
import { readSampleParam } from "./files/sample";
import { ShowReason } from "./components/ActionButton";
import { message, nf, switchingMessage, tooLongMessage, transposedMessage } from "./appText";
import { writeClipboard } from "./clipboard";
import { createCommands } from "./commands/commandList";
import { gridMenu, quickAccessMenu, tableMenuItems } from "./menus/menus";
import { createRibbonItems } from "./ribbon/ribbonItems";
import { columnActions } from "./actions/columns";
import { constantActions, type SidePanel } from "./actions/constants";
import { actionContext, type Busy } from "./actions/context";
import { filterActions, type ColumnPopover } from "./actions/filter";
import { fitColumnActions } from "./actions/fitColumns";
import { rowColumnActions } from "./actions/rowsColumns";
import { sortDuplicateActions } from "./actions/sortDuplicates";
import { summaryActions, type SummaryPreview } from "./actions/summary";
import { tableActions, type PickedTables } from "./actions/tables";
import { FIND_COMMANDS } from "./commands/commandRules";
import { ColumnNameEditor, NEW_COLUMN } from "./components/NameEditors";
import { Ribbon, type RibbonTab } from "./ribbon/Ribbon";
import { RibbonContent } from "./ribbon/RibbonContent";
import { ConstantList, TableList } from "./layout/Sidebar";
import { useColumnChecks } from "./layout/useColumnChecks";
import { StatusBar, type EngineStatus } from "./layout/StatusBar";
import { TopBar } from "./layout/TopBar";

/** 読み込みを始めてから、表の見えている範囲がすべて描けるまでの時間を測る */
type LoadTiming = { tableId: string; startedAt: number };

const EMPTY_WORKBOOK: WorkbookInfo = { tables: [], constants: [], undoLabel: null, redoLabel: null, blank: true, snapshots: [], snapshotBytes: 0 };

declare global {
  interface Window {
    /** ?debug を付けて開いたときだけ置く。性能の計測とテストに使う */
    __bluut?: { grid: GridView | null; lastFrame?: FrameInfo; frames?: number };
  }
}

const debug = new URLSearchParams(location.search).has("debug");

/** 表の入力欄のほかの入力欄（検索の欄・列の設定など）にフォーカスがある */
// マクロ実行時は inert で表をロックする。window で受けるショートカットも止める。
const workbookBlocked = () => !!document.querySelector("[role=dialog], .app[inert]");
const typingElsewhere = () => !!document.activeElement?.closest("input, select, textarea:not(.cell-editor), [contenteditable]");

export function App({ localeChoices = ["ja"] }: { localeChoices?: readonly Locale[] }) {
  const [engine, setEngine] = useState<EngineClient | null>(null);
  const [status, setStatus] = useState<EngineStatus>({ kind: "connecting" });
  const [workbook, setWorkbook] = useState<WorkbookInfo>(EMPTY_WORKBOOK);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection>(single(0, 0));
  const [sidePanel, setSidePanel] = useState<NonNullable<SidePanel>>("column");
  const leaveConstant = useCallback(() => setSidePanel("column"), []);
  /** 定数の設定で開いている定数の id */
  const [constantId, setConstantId] = useState<string | null>(null);
  const [constantFocus, setConstantFocus] = useState(0);
  const panelOpen = sidePanel === "column";
  // 起動時は表を広く使えるよう、前回の開閉状態を引き継がない。
  const [panelCollapsed, setPanelCollapsed] = useState(true);
  /**
   * true：右パネルを「列の設定」で開く。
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
  /** 左サイドパネルでテーブルをドラッグしているとき：どのテーブルを、どのすき間（gap 番目のテーブルの上）へ。gap が null なら動かさない */
  const [tableDrop, setTableDrop] = useState<{ tableId: string; gap: number | null } | null>(null);
  const suppressTableClick = useRef(false);
  /** 左サイドパネルで複数選んだテーブル（Shift・⌘＋クリック、Shift+↑↓）。null なら開いているテーブルだけ。anchor は Shift で広げる起点 */
  const [pickedTables, setPickedTables] = useState<PickedTables | null>(null);
  /** 右パネルの幅。タブで共通にし、左の境界線を引っ張ると変わる（ページを開いているあいだだけ覚える） */
  const [panelWidth, setPanelWidth] = useState(() => clampPanelWidth(PANEL_DEFAULT_WIDTH));
  /** 列ヘッダーから列全体を選択した直後か */
  const headerPicked = useRef(false);
  const saveStatusRef = useRef<SaveStatus>("saved");
  const [save, setSave] = useState<SaveStatus>("saved");
  /** 開いているのが、起動したときの新しいブックのままか（ファイルを開いたら false） */
  const [startBook, setStartBook] = useState(true);
  /**
   * 保存・ダウンロードの進み具合。表の真ん中には出さず、ヘッダー（ブック名の右）に「保存中… 45%」のように出す
   * （2026-12-09 に開発者が決めた）。保存中も入力できる（保存内容は依頼時点のもの。エンジンは頼まれた順に1つずつ処理する）
   */
  const [headerTask, setHeaderTask] = useState<Busy | null>(null);
  const headerTaskIdRef = useRef(0);
  const headerProgress = useCallback((label: string, cancel?: () => void) => {
    const id = ++headerTaskIdRef.current;
    setHeaderTask({ label, loaded: 0, total: 0, ...(cancel && { cancel }) });
    return {
      progress: (loaded: number, total: number) => {
        if (headerTaskIdRef.current === id) setHeaderTask({ label, loaded, total, ...(cancel && { cancel }) });
      },
      done: () => {
        if (headerTaskIdRef.current === id) setHeaderTask(null);
      },
    };
  }, []);
  const headerProgressRef = useRef(headerProgress);
  const [busy, setBusy] = useState<Busy | null>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  /** 一覧に描かれたらフォーカスを置くテーブル（貼り付けたテーブル）。フレームを待つだけでは、まだ描かれていないことがある */
  const [focusTableItem, setFocusTableItem] = useState<string | null>(null);
  useEffect(() => {
    if (focusTableItem === null) return;
    const item = document.querySelector<HTMLElement>(`.table-item[data-table-id="${focusTableItem}"]`);
    if (!item) return;
    item.focus();
    setFocusTableItem(null);
  });
  /**
   * ブックを切り替えている途中（確認から新しいブックを表示するまで）。テーブルの id（t1 など）は
   * ブックをまたいで重なるので、この間の表への入力が切り替え先のブックに入らないよう受け付けない
   */
  const switching = useRef(false);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [error, setError] = useState<string | { save: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** 使えない操作をしようとしたとき、理由を下の欄に出す（ショートカットキー・押せないボタン・右クリックのメニュー） */
  const saveAttempt = useRef(0);
  const [saveBlocked, setSaveBlocked] = useState<{ reason: string; attempt: number } | null>(null);
  const showReason = useCallback((name: string, reason: string) => {
    if (reason === msg.engineCommon.nothingToSave || name === msg.commands.save || name === msg.commands.saveAs) {
      setNotice(null);
      setSaveBlocked({ reason, attempt: ++saveAttempt.current });
    } else {
      setNotice(msg.app.labeled(name, reason));
    }
  }, []);
  const [loadSeconds, setLoadSeconds] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [menu, setMenu] = useState<{ kind: ContextMenuKind; x: number; y: number } | null>(null);
  /** 集計行の集計を選ぶメニュー（列の id と、出す位置） */
  const [summaryMenu, setSummaryMenu] = useState<{ columnId: string; x: number; y: number } | null>(null);
  /** 集計の一覧に並べる、それぞれを選んだら出る値（一覧はすぐ出し、値は計算でき次第入れる） */
  const [summaryPreview, setSummaryPreview] = useState<SummaryPreview | null>(null);
  /** 左サイドパネルで右クリックしたテーブルのメニュー */
  const [tableMenu, setTableMenu] = useState<{ tableId: string; x: number; y: number } | null>(null);
  /** 左サイドパネルで名前を変えているテーブル */
  const [renamingId, setRenamingId] = useState<string | null>(null);
  /** 見出しの上で名前を変えている列 */
  const [renamingColumn, setRenamingColumn] = useState<string | null>(null);
  /** 列名の変更を始める（グリッドの操作から呼ぶので、いつも最新の関数を指す） */
  const startColumnRename = useRef<(col: number) => void>(() => {});
  /** 選んだセルの続きを、最後の行まで入れる（右下のつまみのダブルクリックと ⌘D） */
  const fillDown = useRef<(tableId: string, range: CellRange) => Promise<void>>(async () => {});
  /** 最後の行で Enter を押したとき（App の state を見るので、描くたびに入れ替える） */
  const append = useRef<GridActions["append"]>(undefined);
  const summaryClicked = useRef<(col: number) => void>(() => {});
  /** セルで数式を打つときの候補に出す定数（いつも最新のブックの定数） */
  const constantsRef = useRef<WorkbookInfo["constants"]>([]);
  constantsRef.current = workbook.constants;
  /** 数式の候補に出すテーブル（LOOKUP・EXISTS で使う 商品[単価] のため） */
  const formulaTables = useMemo<TableHint[]>(() => workbook.tables.map((t) => ({ name: t.name, columns: t.columns.map((c) => c.name) })), [workbook.tables]);
  const formulaTablesRef = useRef<TableHint[]>([]);
  formulaTablesRef.current = formulaTables;
  /** 見出しの「グループ化」のボタン（その列だけを切り替える） */
  const filterClicked = useRef<(col: number) => void>(() => {});
  const typeIconClicked = useRef<(col: number) => void>(() => {});
  const columnEdgeDoubleClicked = useRef<(columnIds: string[]) => void>(() => {});
  /** 見出しのドラッグで列を移す */
  const columnsDropped = useRef<(start: number, count: number, to: number) => void>(() => {});
  const [ribbonTab, setRibbonTab] = useState<RibbonTab>("actions");
  /** リボンを隠しているか（タブの行だけを出す）。ブラウザに覚えさせる */
  const [ribbonCollapsed, setRibbonCollapsed] = useState(() => loadRibbonCollapsed());
  const toggleRibbon = useCallback(() => setRibbonCollapsed((c) => !c), []);
  useEffect(() => saveRibbonCollapsed(ribbonCollapsed), [ribbonCollapsed]);
  // 左パネル（テーブルと定数の一覧）を閉じているか。ブックには入れず、ブラウザに覚える（ディスカッション #109）
  const [activeBands, setActiveBands] = useState(loadActiveBands);
  useEffect(() => saveActiveBands(activeBands), [activeBands]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => loadSidebarCollapsed());
  useEffect(() => saveSidebarCollapsed(sidebarCollapsed), [sidebarCollapsed]);
  const toggleSidebar = useCallback(() => setSidebarCollapsed((c) => !c), []);
  /** クイックアクセスツールバーに足す・外すメニュー */
  const [quickMenu, setQuickMenu] = useState<{ id: string; x: number; y: number; from: "ribbon" | "quick" } | null>(null);
  /** ヘルプの画面（「Bluut について」「ショートカットキー」） */
  const [help, setHelp] = useState<HelpPage | null>(null);
  /** ヘルプを閉じる。セルに入力中なら、読んだあとすぐ続きを打てるよう入力欄に戻す（窓が閉じて、開く前のボタンにフォーカスを戻したあとに） */
  const closeHelp = () => {
    setHelp(null);
    requestAnimationFrame(() => {
      if (grid.current?.isEditing && !workbookBlocked()) grid.current.focus();
    });
  };
  /** 複数の列で並べ替える窓を開いているか */
  const [sortDialog, setSortDialog] = useState(false);
  const [validationColumnId, setValidationColumnId] = useState<string | null>(null);
  const [duplicateDialog, setDuplicateDialog] = useState(false);
  const [functionsOpen, setFunctionsOpen] = useState(false);
  const [macroPanel, setMacroPanel] = useState<{ scripts: BookScripts; offline: boolean } | null>(null);
  const [macroBusy, setMacroBusy] = useState(false);
  const macroBook = useRef(0);
  useEffect(() => {
    if (macroPanel && !macroPanel.offline &&
        JSON.stringify(macroPanel.scripts.macros) !== JSON.stringify(workbook.scripts?.macros ?? [])) {
      setMacroPanel({ ...macroPanel, offline: true });
    }
  }, [workbook.scripts, macroPanel]);
  const [checkMenu, setCheckMenu] = useState<(ColumnPopover & { tableId: string }) | null>(null);
  const checkColumn = useRef<(col: number) => void>(() => {});
  const closeCheck = useCallback(() => {
    setCheckMenu(null);
    grid.current?.focus();
  }, []);
  /** 履歴の窓：「履歴に残す」か「履歴」の一覧（ディスカッション #107） */
  const [snapshotDialog, setSnapshotDialog] = useState<"add" | "list" | null>(null);
  /** 表の表示倍率（1 = 100%） */
  const [zoom, setZoom] = useState(1);
  /** 固定する設定だが、表に入りきらないので固定していない列の数 */
  /** 行と列を入れ替えて表示しているか（読み取りのみ）。テーブルごとには覚えず、ブックを開き直すと元の表示に戻る */
  const [transposed, setTransposed] = useState(false);
  /** テーマ（ライト・ダーク） */
  const [colorScheme, setColorScheme] = useState<ColorScheme>(loadColorScheme);
  /** 開いているブック（名前は、開いたファイルか、保存したファイルの名前。新しいブックは名前が付いていない） */
  const [book, setBook] = useState<BookInfo>({ name: "", named: false });
  /** 名前のないブックをダウンロードする前に、名前を聞いているところ（null は名前を付けずにやめた） */
  const [nameAsk, setNameAsk] = useState<{ resolve: (name: string | null) => void } | null>(null);
  /** 「ダウンロード」のメニューを開く（ショートカットキーから。リボンのファイルのタブに切り替えてから開く） */
  const [downloadOpen, setDownloadOpen] = useState(false);
  /** 操作を探す画面（コマンドパレット） */
  const [paletteOpen, setPaletteOpen] = useState(false);
  /** 検索の欄（開いていなければ null）。replace は開いたときに置換の欄も開くか */
  const [findBar, setFindBar] = useState<{ replace: boolean } | null>(null);
  /** 開いている絞り込みの欄（どの列か、どこに出すか） */
  const [filterOpen, setFilterOpen] = useState<ColumnPopover | null>(null);
  /** 開いている型のメニュー（列ヘッダーのデータ型アイコンを押したとき） */
  const [typeMenu, setTypeMenu] = useState<ColumnPopover | null>(null);
  const findRef = useRef<FindBarHandle>(null);
  /** 列の設定を開いたときに、パネルへフォーカスを移す（キーボードで開いたとき）。数が変わるたびに移す */
  const [panelFocus, setPanelFocus] = useState(0);
  /** 数が変わったら、列の設定で今の列の数式の欄を出す */
  const [formulaRequest, setFormulaRequest] = useState(0);
  /** 変わったら、列の設定で列 columnId の集計の式の欄を出してフォーカスを移す */
  const [summaryFormulaRequest, setSummaryFormulaRequest] = useState<{ columnId: string; n: number } | null>(null);
  /** 保存していない変更があるときの確認 */
  const [unsavedAsk, setUnsavedAsk] = useState<{ resolve: (choice: UnsavedChoice) => void } | null>(null);
  /** 「開く」で使う（専用ファイル・Excel・CSV・TSV） */
  const openFileInput = useRef<HTMLInputElement>(null);
  /**
   * ファイルの出し入れ（ブラウザごとの違いはこの中）。Chrome・Edge は手元のファイルに直接保存し、
   * Safari・Firefox は、Bluut 形式（.bluut）のファイルをダウンロードする（ほかの形式も「ダウンロード」で作る）
   */
  const [access] = useState(() => browserFileAccess(() => openFileInput.current?.click()));
  const FILE_SAVE = access.canWriteInPlace;
  const timing = useRef<LoadTiming | null>(null);
  const grid = useRef<GridView | null>(null);
  /** 列の設定の数式の欄で打っているあいだ、表の列を押したら列名を入れる */
  const setColumnPicker = useCallback((picker: ((col: number) => boolean) | null) => {
    if (grid.current) grid.current.columnPicker = picker;
  }, []);

  const tables = workbook.tables;
  const activeTable = tables.find((t) => t.id === activeId) ?? null;
  /** 今のテーブルの値を変えられない理由（行と列を入れ替えた表示・読み取り専用のテーブル）。変えられるなら null */
  const lockMessage = transposed ? transposedMessage() : activeTable?.readOnly ? readOnlyMessage(activeTable.name) : null;
  const lockRef = useRef(lockMessage);
  lockRef.current = lockMessage;

  /**
   * ブックのすべてが空なら保存しない（保存のボタンも使えなくしてある。⌘S のときに理由を出す）。
   * エンジンの返事を受け取った時点で入れ直す（入力の確定のすぐあとの ⌘S で、描き直す前の古い値を見ないように）
   */
  const blankRef = useRef(workbook.blank);
  blankRef.current = workbook.blank;

  /** 操作の結果のワークブックを画面に反映する */
  const apply = useCallback((next: WorkbookInfo, activate?: string) => {
    blankRef.current = next.blank;
    tablesRef.current = next.tables;
    setWorkbook(next);
    setActiveId((current) => {
      const wanted = activate ?? current;
      return next.tables.some((t) => t.id === wanted) ? wanted : (next.tables[0]?.id ?? null);
    });
  }, []);

  useEffect(() => {
    let active = true;
    const client = new EngineClient((table, columns) => {
      const view = grid.current;
      if (!active || !view) return;
      // 描画前に見出しと値の実寸を測り、保存にも同じ幅を使う。
      const widths = columns.map(({ index, texts }) => {
        const column = table.columns[index]!;
        column.width = view.fitWidth(column, texts);
        return { columnId: column.id, width: column.width };
      });
      void client.request({ type: "setEditedWidths", tableId: table.id, revision: table.revision, widths }).catch((e) => {
        if (active) setError(message(e));
      });
    }, (error) => {
      if (active) setStatus({ kind: "failed", message: error.message });
    });
    setEngine(client);
    const off = client.onEvent((event) => {
      if (event.type === "saveStatus") {
        saveStatusRef.current = event.status;
        setSave(event.status);
      }
    });
    (async () => {
      await client.request({ type: "ping" });
      // エンジンのエラーなどの文言も、画面と同じ言語にする
      if (locale !== "ja") await client.request({ type: "setLocale", locale });
      const opened = await client.request({ type: "open" });
      if (!active) return;
      apply(opened.workbook, opened.activeTableId ?? undefined);
      setBook(opened.book);
      setStatus({ kind: "ready" });
      // 起動したら、すぐ1つ目のセルに打てるようにする（ほかを押していなければ）
      requestAnimationFrame(() => {
        const idle = document.activeElement === document.body || document.activeElement === null;
        if (idle && !workbookBlocked()) grid.current?.focus();
      });
    })().catch((e: unknown) => {
      if (active) setStatus({ kind: "failed", message: message(e) });
    });
    return () => {
      active = false;
      off();
      client.terminate();
    };
  }, [apply]);

  const fail = useCallback((e: unknown) => setError(message(e)), []);

  // ---- 元に戻す／やり直し ----

  // リボン以外からも呼ばれるため、フォーカスの位置によらずここで止める
  const changeHistory = useCallback(async (type: "undo" | "redo") => {
    if (!engine) return;
    if (transposed) return setNotice(transposedMessage());
    if (switching.current) return setError(switchingMessage());
    try {
      const r = await engine.request({ type });
      apply(r.workbook);
      const describe = type === "undo" ? msg.app.undone : msg.app.redone;
      setNotice(r.label ? describe(r.label) : null);
    } catch (e) {
      fail(e);
    }
  }, [engine, transposed, apply, fail]);
  const undo = useCallback(() => changeHistory("undo"), [changeHistory]);
  const redo = useCallback(() => changeHistory("redo"), [changeHistory]);

  // ---- 保存（自動では保存しない） ----

  /** 10万字を超えるセルがあるとき、切り詰めて開く（貼り付ける）か聞く。message はどの列の何件か */
  const askTruncate = useCallback(
    (title: string, message: string, confirmLabel: string) =>
      new Promise<boolean>((resolve) =>
        setConfirm({
          title,
          message: (
            <>
              <p>{msg.app.sentenceEnd(message)}</p>
              <p>{msg.app.truncateNote(MAX_TEXT_LENGTH.toLocaleString("ja-JP"))}</p>
            </>
          ),
          confirmLabel,
          onConfirm: () => resolve(true),
          onCancel: () => resolve(false),
        }),
      ),
    [],
  );

  /** はい・いいえを聞く */
  const askConfirm = useCallback(
    (request: { title: string; message: ReactNode; confirmLabel: string; danger?: boolean }) =>
      new Promise<boolean>((resolve) => setConfirm({ ...request, onConfirm: () => resolve(true), onCancel: () => resolve(false) })),
    [],
  );

  const bookRef = useRef(book);
  bookRef.current = book;
  const hasScriptsRef = useRef(!!workbook.hasScripts);
  hasScriptsRef.current = !!workbook.hasScripts;
  const snapshotCountRef = useRef(workbook.snapshots.length);
  snapshotCountRef.current = workbook.snapshots.length;

  const engineRef = useRef(engine);
  engineRef.current = engine;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const tablesRef = useRef(tables);
  tablesRef.current = tables;
  /** 外で変わったファイルを読み直したとき、表が描けたあとで戻す表示（開いていた表・スクロールの位置・選んだセル） */
  const keptView = useRef<{ tableId: string; scroll: { x: number; y: number }; selection: Selection; transposed: boolean } | null>(null);
  // GridHost が新しい表を受け取ったあと（子の effect が先に動く）に戻す。行や列が減っていれば、選ぶ範囲は収まるように縮める
  useEffect(() => {
    const kept = keptView.current;
    if (!kept || !grid.current || activeTable?.id !== kept.tableId) return;
    keptView.current = null;
    grid.current.select(kept.selection);
    grid.current.scrollTo(kept.scroll.x, kept.scroll.y);
  }, [activeTable]);
  /**
   * 保存・読み込みの入口（app/web/src/app/files/bookFiles.ts）。手順はそちらが持ち、ここは画面とのやり取りの関数を渡すだけ。
   * 保存は裏で行い、保存中も入力を続けられる。ヘッダーには「保存中…」と出し、表の真ん中には何も出さない（2026-12-09 に開発者が決めた）
   */
  const [files] = useState(
    () =>
      new BookFiles(access, {
        saveStatus: () => saveStatusRef.current,
        engine: () => engineRef.current,
        book: () => bookRef.current,
        setBook: (b) => {
          bookRef.current = b;
          setBook(b);
        },
        applyWorkbook: apply,
        isBlank: () => blankRef.current,
        tables: () => tablesRef.current,
        showReason,
        commitEdit: async () => !grid.current || (await grid.current.commitEdit()),
        confirm: ({ paragraphs, ...rest }) =>
          new Promise<boolean>((resolve) =>
            setConfirm({
              ...rest,
              message: (
                <>
                  {paragraphs.map((p, i) => (
                    <p key={i}>{p}</p>
                  ))}
                </>
              ),
              onConfirm: () => resolve(true),
              onCancel: () => resolve(false),
            }),
          ),
        askBookName: async () => {
          const name = await new Promise<string | null>((resolve) => setNameAsk({ resolve }));
          setNameAsk(null);
          return name;
        },
        headerProgress: (label, cancel) => headerProgressRef.current(label, cancel),
        notice: (text) => setNotice(text),
        error: (text) => setError(text),
        saveError: (text) => {
          // バックグラウンド保存中に別の操作で出たエラーは残す。
          if (text === null) setError(current => typeof current === "string" ? current : null);
          else setError({ save: text });
        },
        fail: (e) => setError(message(e)),
        openDownloadMenu: () => {
          setRibbonTab("file");
          setDownloadOpen(true);
        },
        activeTableId: () => activeIdRef.current,
        hasUnsaved: () => hasUnsavedRef.current,
        askUnsaved: () => new Promise<UnsavedChoice>((resolve) => setUnsavedAsk({ resolve })),
        isBusy: () => busyRef.current !== null,
        setBusy: (b) => {
          busyRef.current = b;
          setBusy(b);
        },
        setSwitching: (on) => {
          switching.current = on;
        },
        askTruncate: (title, text, label) => askTruncate(title, text, label),
        fitWidth: (meta, texts) => grid.current?.fitWidth(meta, texts) ?? meta.width,
        showBook: (opened, keepView) => showBookRef.current(opened, keepView),
        isEditing: () => !!grid.current?.isEditing || textPanel.current?.hasDraft() === true ||
          !!document.activeElement?.matches(".column-name-input, .column-name-field"),
        isInteracting: () => !!grid.current?.isEditing || workbookBlocked(),
        measureLoad: (tableId, startedAt) => {
          timing.current = { tableId, startedAt };
          setLoadSeconds(null);
        },
        focusGrid: () => grid.current?.focus(),
        snapshotCount: () => snapshotCountRef.current,
        hasScripts: () => hasScriptsRef.current,
      }),
  );
  const filesState = useSyncExternalStore(files.subscribe, files.getState);
  const fileTarget = filesState.target;
  const downloaded = filesState.downloaded;
  const savingInBackground = filesState.saving;
  // インストールしたアプリで .bluut をダブルクリックしたときのファイルは、エンジンの準備ができてから受け取る（それまではブラウザが預かる）
  // 紹介ページの「アプリで開く」（?sample=）は、エンジンの準備ができてから1回だけ開く。?sample= はアドレスから消す
  const sampleRead = useRef(false);
  useEffect(() => {
    if (status.kind !== "ready") return;
    files.listenLaunch();
    if (sampleRead.current) return;
    sampleRead.current = true;
    const sample = readSampleParam(location.href);
    if (sample.cleaned !== null) history.replaceState(history.state, "", sample.cleaned);
    if (sample.path) void files.openSample(sample.path, location.href);
  }, [status.kind, files]);
  // 開いている .bluut が外（マクロなど）で書き換えられたら読み直す（Chrome・Edge）
  useEffect(() => {
    if (status.kind === "ready") return files.watchOutside();
  }, [status.kind, files]);
  const saveNow = files.save;
  const saveToFile = files.download;

  // テーマ
  useLayoutEffect(() => {
    applyColorSchemeToPage(colorScheme);
    grid.current?.redraw();
  }, [colorScheme]);
  /** テーマのスイッチ：ライトとダークを切り替える */
  // ---- 表示言語 ----

  /** 今の言語（変えると画面を描き直す。文言そのものは src/shared/i18n の msg が持つ） */
  const [uiLocale, setUiLocale] = useState<Locale>(locale);
  /** 言語を変える。選んだあとは言語の一覧からフォーカスを外し、表に戻す（ほかのリボンの操作と同じ。2026-12-10 に開発者が決めた） */
  const changeLocale = async (next: Locale) => {
    if (next === uiLocale) return grid.current?.focus();
    try {
      await setLocale(next);
      await engine?.request({ type: "setLocale", locale: next });
    } catch (e) {
      fail(e);
      return;
    } finally {
      grid.current?.focus();
    }
    saveLocale(next);
    applyLocaleToPage(next);
    grid.current?.applyLabels();
    setUiLocale(next);
  };

  const toggleColorScheme = () => {
    const next: ColorScheme = colorScheme === "dark" ? "light" : "dark";
    setColorScheme(next);
    saveColorScheme(next);
  };

  // ⌘S / Ctrl+S で保存（ブラウザの「ページを保存」は出さない）。セルの入力中でも使える
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "s") return;
      e.preventDefault();
      // ダイアログ（名前の入力など）が出ているあいだは保存しない
      if (workbookBlocked()) return;
      void saveNow();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [saveNow]);

  // 閉じる前の確認は、内容の変更だけで出す。見た目の設定だけの変更（viewUnsaved）では出さない
  const hasUnsaved = save === "unsaved";
  // 見た目の設定は、次の保存で .bluut に入るときだけ「未保存」と見せる。
  // Chrome・Edge では開いた・保存したファイルが .bluut のとき、Safari・Firefox では保存がいつも .bluut のダウンロードなので、保存したことがあるとき
  const viewKept = FILE_SAVE ? fileTarget?.format === "bluut" : fileTarget !== null || downloaded;
  const shownSave: SaveStatus = save === "viewUnsaved" ? (viewKept ? "unsaved" : "saved") : save;
  const hasUnsavedRef = useRef(hasUnsaved);
  hasUnsavedRef.current = hasUnsaved;
  /** 「保存しない」を選んで画面を読み込み直すときは、ブラウザの確認を出さない */
  const leaving = useRef(false);

  const confirmDiscard = files.confirmDiscard;

  const answerUnsaved = (choice: UnsavedChoice) => {
    unsavedAsk?.resolve(choice);
    setUnsavedAsk(null);
  };

  // 保存していない変更があるまま（裏で保存している途中も）閉じようとしたら、ブラウザの確認を出す（文言は変えられない）
  useEffect(() => {
    if (!hasUnsaved && !savingInBackground && status.kind !== "failed") return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (leaving.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsaved, savingInBackground, status.kind]);

  // ⌘R / Ctrl+R / F5 で読み込み直すときは、ブラウザの確認の代わりに保存するかを聞く
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const reload = e.key === "F5" || ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "r");
      if (!reload) return;
      if (functionsOpen || macroPanel) {
        e.preventDefault();
        return;
      }
      if (!hasUnsavedRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      if (unsavedAsk) return;
      void confirmDiscard().then((ok) => {
        if (!ok) return;
        leaving.current = true;
        location.reload();
      });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [confirmDiscard, unsavedAsk, functionsOpen, macroPanel]);

  // ---- ブック ----

  /**
   * 別のブックに切り替えたあと、画面を新しいブックに合わせる。
   * keepView（外で変わったファイルの読み直し）なら、開いていた表（名前で探す）・スクロールの位置・選んだセルを、表が描けたあとで戻す
   */
  const showBook = useCallback(
    (next: { workbook: WorkbookInfo; activeTableId: string | null; book: BookInfo }, keepView = false) => {
      macroBook.current++;
      setMacroPanel((panel) => panel && { ...panel, offline: true });
      let activate = next.activeTableId ?? undefined;
      keptView.current = null;
      if (keepView && grid.current) {
        const name = tablesRef.current.find((t) => t.id === activeIdRef.current)?.name;
        const same = next.workbook.tables.find((t) => t.name === name);
        if (same) {
          activate = same.id;
          keptView.current = { tableId: same.id, scroll: grid.current.scrollPosition, selection: grid.current.selection, transposed };
        }
      }
      // テーブルの id（t1 など）はブックをまたいで重なるので、前の表の表示を先に捨てる
      grid.current?.setTable(null);
      setStartBook(false);
      setMenu(null);
      setTableMenu(null);
      setRenamingId(null);
      setPanelOpen(false);
      setSelection(single(0, 0));
      setError(null);
      setNotice(null);
      setSaveBlocked(null);
      apply(next.workbook, activate);
      setBook(next.book);
      setTransposed(keptView.current?.transposed ?? false);
      // ブックを開いたら、すぐ1つ目のセルに打てるようにする（ダイアログが閉じてフォーカスを戻したあとに）。
      // そのあいだに別のダイアログ（操作を探すなど）や入力欄（検索の欄など）を開いていたら、そちらの入力を奪わない
      requestAnimationFrame(() => {
        if (!workbookBlocked() && !typingElsewhere()) grid.current?.focus();
      });
    },
    [apply, transposed],
  );
  const showBookRef = useRef(showBook);
  showBookRef.current = showBook;

  /**
   * 「新規」：新しいタブで新しいブックを開く（今のブックはそのまま残す。2026-12-09 に開発者が決めた）。
   * URL を開けば、いつも新しいブックで始まるので、同じページを開くだけでよい
   */
  const newBook = useCallback(() => {
    window.open(location.origin + location.pathname + location.search, "_blank", "noopener");
  }, []);

  useEffect(() => {
    // 名前のないブック（新しいブック）は、アプリの名前だけ
    document.title = book.named ? `${book.name} - Bluut` : "Bluut";
  }, [book.name, book.named]);

  // ⌘O / Ctrl+O で「開く」：ファイルを選ぶ画面を出す（ブラウザの「ファイルを開く」は出さない）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "o") return;
      e.preventDefault();
      if (workbookBlocked() || status.kind !== "ready" || busy) return;
      void files.chooseToOpen();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [status.kind, busy]);

  // 入力欄の外（ボタンなど）にフォーカスがあるときの Ctrl/⌘+Z
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.isComposing || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable]") || workbookBlocked()) return;
      const k = e.key.toLowerCase();
      if (k === "z") {
        e.preventDefault();
        void (e.shiftKey ? redo() : undo());
      } else if (k === "y" && e.ctrlKey) {
        e.preventDefault();
        void redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  // ショートカットキー。⌘S・⌘O・⌘Z と、セルのコピー・貼り付けは、それぞれの場所で受け取る
  useEffect(() => {
    const handledElsewhere = new Set(["open", "save", "undo", "redo", "cut", "copy", "paste"]);
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (matchesShortcut(e, SHORTCUTS.commandPalette)) {
        e.preventDefault();
        e.stopPropagation();
        if (!workbookBlocked()) setPaletteOpen(true);
        return;
      }
      const insert = matchesInsertShortcut(e);
      const axis = grid.current?.isEditing ? undefined : grid.current?.selection.axis;
      const command = insert
        ? commandsRef.current.find((c) => c.id === (axis === "column" ? "addColumnsLeft" : "addRowsAbove"))
        : commandsRef.current.find((c) => c.shortcut && !handledElsewhere.has(c.id) && matchesShortcut(e, SHORTCUTS[c.shortcut]));
      if (!command) return;
      // 絞り込み欄では選択中のセルではなく、欄を開いた列を並べ替える。
      if ((command.id === "sortAscending" || command.id === "sortDescending" || command.id === "sortMulti") &&
          e.target instanceof Element && e.target.closest(".filter-popover")) return;
      // ブラウザの同じキーの動き（拡大・縮小など）は止める
      e.preventDefault();
      e.stopPropagation();
      // ダイアログや、名前などの入力欄（セルの入力は除く）を使っているあいだは行わない
      if (workbookBlocked()) return;
      const target = e.target as HTMLElement | null;
      // 検索の欄の中では、検索・置換のショートカット（置換の段の開け閉めなど）だけを行う
      if (target?.closest(".find-bar")) {
        if (!FIND_COMMANDS.has(command.id)) return;
      } else if (target?.closest(".text-panel")) {
        // セルの値の入力中は、パネルの開閉と値の展開だけを許可する
        if (command.id !== "textPanel" && command.id !== "columnSettings" && command.id !== "togglePanelCollapsed") return;
      } else if (target?.closest("input, select, textarea:not(.cell-editor), [contenteditable]")) return;
      // 最初のセルの入力中や確定の直後は、描画済みのブックがまだ空のことがある。
      const checkBlank = command.id === "saveAs" || command.id === "download";
      if (command.disabledReason && !(checkBlank && command.disabledReason === msg.engineCommon.nothingToSave)) {
        showReason(command.label, command.disabledReason);
        return;
      }
      void (async () => {
        // 今日の日付・今の日時は、入力中なら確定せずに文字を差し込む
        const inserts = command.id === "insertToday" || command.id === "insertNow";
        // 入力中のセルは先に確定する（型に合わなければ入力欄に理由が出て、操作はしない）
        if (grid.current && !(inserts && grid.current.isEditing) && !(await grid.current.commitEdit())) return;
        if (checkBlank && blankRef.current) {
          showReason(command.label, msg.engineCommon.nothingToSave);
          return;
        }
        await commandsRef.current.find((c) => c.id === command.id)?.run();
      })();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // ---- グリッドからの操作 ----

  const gridActions = useMemo<GridActions>(() => {
    const need = () => {
      if (!engine) throw new Error(msg.app.engineNotStarted);
      return engine;
    };
    /** ブックの切り替え中なら、表を変える操作を断って理由を出す */
    const blocked = () => {
      if (switching.current) setError(switchingMessage());
      return switching.current;
    };
    const confirmClipboard = async (title: string, cells: number) => {
      const accepted = await askConfirm({
        title,
        message: msg.app.largeClipboard(nf.format(cells), nf.format(CLIPBOARD_CONFIRM_CELLS)),
        confirmLabel: title,
      });
      grid.current?.focus();
      return accepted && engineRef.current === engine && !blocked();
    };
    return {
      fetchRows: async (tableId, start, count) => {
        return need().request({ type: "getRows", tableId, start, count });
      },
      getEditText: async (tableId, row, columnId) =>
        (await need().request({ type: "getEditText", tableId, row, columnId })).text,
      setCell: async (tableId, row, columnId, input, addChoice) => {
        if (switching.current) return { ok: false, message: switchingMessage() };
        const r = await need().request({ type: "setCell", tableId, row, columnId, input, addChoice });
        if (!r.ok) return r;
        apply(r.workbook);
        if (r.typeNotice) setNotice(r.typeNotice);
        return { ok: true, display: r.display, table: r.workbook.tables.find((t) => t.id === tableId) ?? null };
      },
      clearCells: (tableId, range) => {
        if (blocked()) return;
        need()
          .request({ type: "clearCells", tableId, range })
          .then((r) => apply(r.workbook), fail);
      },
      copyCells: async (tableId, range, cut, transposed) => {
        const bookId = macroBook.current;
        const revision = tablesRef.current.find(t => t.id === tableId)?.revision;
        const sameSource = () => engineRef.current === engine && bookId === macroBook.current &&
          revision !== undefined && tablesRef.current.find(t => t.id === tableId)?.revision === revision;
        const cells = (range.rowEnd - range.rowStart) * (range.colEnd - range.colStart);
        const confirmed = cells > CLIPBOARD_CONFIRM_CELLS;
        if (confirmed && !(await confirmClipboard(cut ? msg.commands.cut : msg.commands.copy, cells))) return;
        // 行と列を入れ替えた表示では、見えているとおりの並びでコピーする
        if (cut && !sameSource()) return;
        const copied = need().request({ type: "copyCells", tableId, range, confirmed });
        const text = copied.then((r) => (transposed ? transposeTsv(r.text) : r.text));
        writeClipboard(text)
          .then(async () => {
            if (cut && blocked()) return;
            let cleared = false;
            if (cut && sameSource() && !grid.current?.isEditing && !textPanel.current?.hasDraft()) {
              const { cutVersion } = await copied;
              const result = await need().request({ type: "clearCells", tableId, range, cutVersion });
              if (!result.skipped) {
                apply(result.workbook);
                cleared = true;
              }
            }
            setNotice((cleared ? msg.app.cutCells : msg.app.copiedCells)(nf.format(cells)));
          })
          .catch((e: unknown) => setError(msg.app.clipboardWriteFailed(message(e))));
      },
      pasteCells: async (tableId, row, col, values, onPaste) => {
        if (blocked()) return;
        const cells = values.length * values.reduce((width, line) => Math.max(width, line.length), 0);
        const confirmed = cells > CLIPBOARD_CONFIRM_CELLS;
        if (confirmed && !(await confirmClipboard(msg.commands.paste, cells))) return;
        need()
          .request({ type: "pasteCells", tableId, row, col, values, confirmed })
          .then((r) => {
            onPaste();
            apply(r.workbook);
            const notes: string[] = [];
            if (r.rowsAdded > 0) notes.push(msg.app.rowsAdded(nf.format(r.rowsAdded)));
            if (r.columnsAdded > 0) notes.push(msg.app.columnsAdded(nf.format(r.columnsAdded)));
            if (r.typeNotice) notes.push(r.typeNotice);
            const errors: string[] = [];
            if (r.rejected > 0) errors.push(msg.app.pasteRejected(nf.format(r.rejected), r.firstError ?? ""));
            if (r.tooLong > 0) errors.push(tooLongMessage(r.tooLong, r.firstTooLong, "paste"));
            if (errors.length > 0) setError(errors.join(msg.handler.sentenceSeparator));
            setNotice([msg.app.pasted(nf.format(r.applied)), ...notes].reduce((a, b) => msg.app.sentences(a, b)));
          }, fail);
      },
      resizeColumn: (tableId, columnId, width) => {
        if (blocked()) return;
        need()
          .request({ type: "updateColumn", tableId, columnId, changes: { width } })
          .then((r) => (r.ok ? apply(r.workbook) : setError(r.message)), fail);
      },
      fitColumns: (columnIds) => columnEdgeDoubleClicked.current(columnIds),
      undo: () => void undo(),
      redo: () => void redo(),
      selectionChanged: (s) => setSelection(s),
      headerClicked: () => {
        headerPicked.current = true;
        requestAnimationFrame(() => (headerPicked.current = false));
        // 読み取り専用のテーブルでは列の設定（値を変えるパネル）を開かない
        if (!lockRef.current) setPanelOpen(true);
      },
      headerDoubleClicked: (col) => startColumnRename.current(col),
      filterClicked: (col) => filterClicked.current(col),
      typeIconClicked: (col) => typeIconClicked.current(col),
      summaryClicked: (col) => summaryClicked.current(col),
      formulaConstants: () => constantsRef.current,
      formulaTables: () => formulaTablesRef.current,
      moveColumns: (_tableId, start, count, to) => columnsDropped.current(start, count, to),
      checkColumn: (col) => checkColumn.current(col),
      contextMenu: (kind, x, y) => setMenu({ kind, x, y }),
      zoomChanged: (z) => setZoom(z),
      readOnlyBlocked: () => setNotice(lockRef.current ?? transposedMessage()),
      formulaBlocked: (name) => setNotice(formulaCellMessage(name)),
      fillDown: (tableId, range) => void fillDown.current(tableId, range),
      append: (tableId, type, at) => append.current?.(tableId, type, at),
      editInTextPanel: (draft) => {
        setPanelOpen(true);
        if (draft) setTextDraft((d) => ({ ...draft, n: (d?.n ?? 0) + 1 }));
        else setTextPanelFocus((n) => n + 1);
      },
    };
  }, [engine, apply, fail, undo, redo, setPanelOpen, setSidePanel, askConfirm]);

  // ---- 表の操作（ツールバー・列の設定） ----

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
    [],
  );

  /** 操作（actions/）に渡す材料。描き直すたびに作り直す */
  const ctx = actionContext({ engine, grid, switching, busy, tables, activeTable, lockMessage, selection, apply, fail, setError, setNotice, setConfirm, setPanelOpen });
  const { range, activeCol } = ctx;

  /**
   * 値を変えるメニュー（型・列名の入力）を閉じる。右パネルを閉じずに変更できない理由を出す
   */
  const closeEditingPanels = () => {
    setMenu(null);
    setTypeMenu(null);
    setRenamingColumn(null);
  };

  const sorting = sortDuplicateActions(ctx, { setSortDialog });
  const { sortByKeys, countDuplicates, removeDuplicates, sortDialogInitial } = sorting;
  const countColumns = useCallback(async (signal: AbortSignal) => {
    if (!engine || !activeTable) return {};
    return (await engine.request({ type: "duplicateCounts", tableId: activeTable.id }, undefined, undefined, signal)).counts;
  }, [engine, activeTable]);
  const rowColumns = rowColumnActions(ctx, { askConfirm, setFormulaRequest });
  const { insertColumns, openFormulaEditor } = rowColumns;
  const filtering = filterActions(ctx, { filterOpen, setFilterOpen, setBusy });
  const { closeFilter, setFilter, clearFilter, reapplyFilter } = filtering;
  const columnOps = columnActions(ctx, { setFilter, typeMenu, setTypeMenu, setRenamingColumn });
  const fitting = fitColumnActions(ctx, { askConfirm, setBusy });
  const { panelOps, allHideRepeats, frozenHere, closeTypeMenu, finishColumnRename, tabColumnRename } = columnOps;
  const summaryOps = summaryActions(ctx, {
    panelOps,
    headerPicked,
    summaryPreview,
    setSummaryMenu,
    setSummaryPreview,
    setSummaryFormulaRequest,
  });
  const { addConstant, openConstant, constantOps } = constantActions(ctx, { setSidePanel: openSidePanel, setConstantId, setConstantFocus });
  const tableListOps = tableActions(ctx, {
    activeId,
    pickedTables,
    suppressTableClick,
    askTruncate,
    closeEditingPanels,
    setBusy,
    setFocusTableItem,
    setPickedTables,
    setRenamingId,
    setSelection,
    setTableDrop,
  });
  const { toggleReadOnly } = tableListOps;

  // 表（GridView）からの知らせは gridActions が ref を通して呼ぶ。いつも今の値で作った操作になるよう、描き直すたびに入れ直す
  filterClicked.current = filtering.clickFilter;
  const checkedColumn = checkMenu?.tableId === activeTable?.id
    ? activeTable?.columns.find((column) => column.id === checkMenu?.columnId) : undefined;
  checkColumn.current = (col) => {
    if (!activeTable || busy) return;
    const column = activeTable.columns[col];
    if (!column) return setNotice(msg.check.columnNotFound);
    grid.current?.revealColumn(col);
    const rect = grid.current?.headerScreenRect(col);
    if (rect) setCheckMenu({ tableId: activeTable.id, columnId: column.id, anchor: { left: rect.left, top: rect.bottom + 2 } });
  };
  typeIconClicked.current = columnOps.clickTypeIcon;
  columnEdgeDoubleClicked.current = (columnIds) => void fitting.fitColumns(columnIds);
  summaryClicked.current = (col: number) => summaryOps.openSummaryMenu(col);
  startColumnRename.current = columnOps.startColumnRename;
  columnsDropped.current = rowColumns.dropColumns;
  fillDown.current = rowColumns.fillDown;
  append.current = rowColumns.append;

  const menuItems = gridMenu(ctx, { rowColumns, filtering, columnOps, fitting, openValidation: setValidationColumnId });
  const validationColumn = validationColumnId && activeTable?.columns.find((column) => column.id === validationColumnId);

  const openedConstant = sidePanel === "constant" ? workbook.constants.find((c) => c.id === constantId) : undefined;
  // 元に戻すなどで開いている定数がなくなったら、定数の設定を閉じて列の設定に戻す
  useEffect(() => {
    if (sidePanel === "constant" && !openedConstant) leaveConstant();
  }, [sidePanel, openedConstant, leaveConstant]);

  const loadFilterValues = useCallback(
    (tableId: string, columnId: string) => () => engine!.request({ type: "filterValues", tableId, columnId }),
    [engine],
  );

  // 名前の入力中に読み取り専用にしたら、変えずに閉じる
  useEffect(() => {
    if (renamingId !== null && tables.find((t) => t.id === renamingId)?.readOnly) setRenamingId(null);
  }, [renamingId, tables]);

  // テーブルが消えたり（元に戻すなどで）入れ替わったりしたら、なくなったものを選びから外す
  useEffect(() => {
    setPickedTables((p) => {
      if (!p) return p;
      const ids = p.ids.filter((id) => tables.some((t) => t.id === id));
      if (ids.length === p.ids.length) return p;
      return ids.length === 0 ? null : { ids, anchor: ids.includes(p.anchor) ? p.anchor : ids[0]! };
    });
  }, [tables]);

  // ---- 計測 ----

  const onFrame = useCallback((info: FrameInfo, table: TableInfo | null) => {
    if (debug && window.__bluut) {
      window.__bluut.lastFrame = info;
      window.__bluut.frames = (window.__bluut.frames ?? 0) + 1;
    }
    const t = timing.current;
    if (!t || !table || table.id !== t.tableId || info.missingCells > 0) return;
    timing.current = null;
    setLoadSeconds((performance.now() - t.startedAt) / 1000);
  }, []);

  const closeTableMenu = useCallback(() => setTableMenu(null), []);

  const closeMenu = useCallback(() => {
    setMenu(null);
    grid.current?.focus();
  }, []);

  const onReady = useCallback((g: GridView | null) => {
    grid.current = g;
    if (debug) window.__bluut = { grid: g };
  }, []);
  /** 検索の欄が使う表（いつも同じ関数にして、検索欄の effect を余計に動かさない） */
  const getGrid = useCallback(() => grid.current, []);

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    // 手元のファイルに保存できるなら、ファイルの場所も受け取る。「開く」から選んだときと同じく、新しいブックとして開く（開けないファイルは理由を出して断る）
    void files.openDropped(event.dataTransfer);
  };

  const progress = busy && busy.total > 0 ? Math.floor((busy.loaded / busy.total) * 100) : null;

  const ready = engine !== null && status.kind === "ready";
  // 別ウィンドウから更新を頼まれた場合も、入力途中の値や保存中の処理を保護する。
  useLayoutEffect(() => {
    if (!window.bluutUpdates) return;
    window.bluutCanRestart = () =>
      ready && !engine.failed && !engine.hasPendingRequests && !switching.current && !busyRef.current &&
      !files.isSaving && !headerTask && !workbookBlocked() && !macroPanel && !functionsOpen &&
      !grid.current?.isEditing && !textPanel.current?.hasDraft() &&
      !document.activeElement?.matches("input, select, textarea:not(.cell-editor), [contenteditable]") &&
      saveStatusRef.current !== "unsaved" && !(saveStatusRef.current === "viewUnsaved" && viewKept);
    return () => { delete window.bluutCanRestart; };
  });
  const loadingReason = ready && busy === null ? null : msg.commands.reasons.loading;
  const constantLimitReason = workbook.constants.length >= MAX_CONSTANTS ? msg.workbook.constantLimit(MAX_CONSTANTS) : null;

  // ---- すべての操作（コマンドパレットとショートカットキー） ----

  const showTable = (tableId: string) => {
    setActiveId(tableId);
    setSelection(single(0, 0));
    grid.current?.focus();
  };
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
  /** 右パネルを開閉する。閉じるときは、全文の書きかけを先に確定する（確定できなければ閉じない） */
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
  /** 検索の欄を開く。replace（置換のショートカット）なら、開いている欄の置換の段を開け閉めする */
  const openFind = (replace: boolean) => {
    if (!findBar) setFindBar({ replace });
    else if (replace) findRef.current?.toggleReplace();
    else findRef.current?.focus(false);
  };
  // 読み取り専用のテーブルに切り替えたら（ほかで読み取り専用にしても）、値を変えるパネルやメニューを閉じる
  const activeReadOnly = activeTable?.readOnly === true;
  useEffect(() => {
    if (activeReadOnly) closeEditingPanels();
  }, [activeId, activeReadOnly]);
  /** 行と列を入れ替えた表示にする・やめる。入れ替えるときは、値を変えるパネルやメニューを閉じる */
  const toggleTranspose = () => {
    const next = !transposed;
    if (next) {
      setMenu(null);
      setFilterOpen(null);
      closeEditingPanels();
    }
    setTransposed(next);
    setNotice(next ? msg.app.transposedOn : msg.app.transposedOff);
    grid.current?.focus();
  };
  const closeFind = () => {
    setFindBar(null);
    grid.current?.focus();
  };
  const scriptActions: ScriptActions | null = engine && {
    onApply: async (scripts, expectedMacros) => {
      const result = await engine.request({ type: "setScripts", scripts, ...(expectedMacros && { expectedMacros }) });
      if (!result.ok) throw new Error(result.message);
      if (expectedMacros) setMacroPanel({ scripts, offline: false });
      apply(result.workbook);
    },
    onRun: async (target, lines, pause, expectedMacros) => {
      const channel = lines.length ? new MessageChannel() : undefined;
      if (channel) {
        channel.port1.onmessage = async (event: MessageEvent<MacroPause>) => {
          channel.port1.postMessage(await pause(event.data));
        };
      }
      try {
        const result = await engine.request({ type: "runMacro", ...target, ...(expectedMacros && { expectedMacros }),
          ...(channel && { debug: { lines, port: channel.port2 } }) });
        if (!result.ok) return { log: result.log ?? "", error: result.message };
        apply(result.workbook);
        return { log: result.log };
      } finally {
        channel?.port1.close();
      }
    },
  };

  const prepareMacro = async () => {
    const bookId = macroBook.current;
    const available = () => bookId === macroBook.current && !switching.current && !busyRef.current && !workbookBlocked();
    if (!available() || (grid.current && !(await grid.current.commitEdit())) || !(await commitTextPanel()) || !available()) {
      throw new Error(debugMessages().busy);
    }
  };

  const commands = createCommands({
    ctx,
    sorting,
    rowColumns,
    filtering,
    columnOps,
    fitting,
    summaryOps,
    tableListOps,
    addConstant,
    constantLimitReason,
    fillDown: (tableId, cells) => fillDown.current(tableId, cells),
    startColumnRename: (col) => startColumnRename.current(col),
    book: { files, workbook, ready, save: shownSave, startBook, fileTarget, downloaded, FILE_SAVE, newBook, undo, redo },
    view: {
      activeId,
      showTable,
      zoom,
      transposed,
      toggleTranspose,
      colorScheme,
      toggleColorScheme,
      // 閉じているあいだは、見えていないので「開いていない」として、ボタンの押した印と名前を決める
      panelOpen: panelOpen && !panelCollapsed,
      toggleColumnSettings,
      focusTextPanel,
      ribbonCollapsed,
      toggleRibbon,
      sidebarCollapsed,
      toggleSidebar,
      toggleActiveBands: () => setActiveBands((on) => !on),
      panelCollapsed,
      togglePanelCollapsed: () => void togglePanelCollapsed(),
      setRibbonTab,
      findBar,
      find: () => findRef.current,
      openFind,
      setDownloadOpen,
      setDuplicateDialog,
      openDataCheck: (col) => checkColumn.current(col),
      openScripts: async (mode) => {
        if (grid.current && !(await grid.current.commitEdit())) return;
        if (!(await commitTextPanel()) || switching.current || busyRef.current) return;
        if (mode === "functions") setFunctionsOpen(true);
        else if (macroPanel) document.querySelector<HTMLTextAreaElement>(".macro-panel textarea")?.focus();
        else setMacroPanel({ scripts: workbook.scripts ?? { functions: "", macros: [] }, offline: false });
      },
      setSnapshotDialog,
      setHelp,
      setPaletteOpen,
    },
  });
  const commandById = new Map(commands.map((c) => [c.id, c]));
  const cmd = (id: string): Command => commandById.get(id)!;
  useColumnChecks(ctx, ready && !cmd("dataCheck").disabledReason);

  const ribbonItems = createRibbonItems(cmd, { ctx, workbook, FILE_SAVE, panelOpen: panelOpen && !panelCollapsed, sidebarCollapsed, activeBands, transposed, allHideRepeats, frozenHere, toggleColumnSettings, insertColumns });
  // 登録できるボタンと、開き直したときに復元できるボタンの定義を共通にする
  const [quickAccess, setQuickAccess] = useState(() => loadQuickAccess((id) => Object.hasOwn(ribbonItems, id)));
  const { moveQuick, quickMenuItems } = quickAccessMenu({ quickAccess, setQuickAccess, setError });
  const openQuickMenu: QuickAccessMenuOpener = (id, x, y, from) => setQuickMenu({ id, x, y, from });
  const saveReason = cmd("save").disabledReason;
  useEffect(() => {
    if (!saveBlocked) return;
    if (saveBlocked.reason !== saveReason) {
      setSaveBlocked(null);
      return;
    }
    const timer = window.setTimeout(() => setSaveBlocked(null), 3500);
    return () => window.clearTimeout(timer);
  }, [saveBlocked, saveReason]);
  const commandsRef = useRef(commands);
  commandsRef.current = commands;

  return (
    <ShowReason value={showReason}>
    <div className={macroPanel ? "app split" : "app"} inert={macroBusy}>
      <header className="app-header">
        <TopBar
          book={book}
          ready={status.kind === "ready"}
          save={shownSave}
          saveBlocked={saveBlocked}
          canWriteInPlace={FILE_SAVE}
          fileTarget={fileTarget}
          downloaded={downloaded}
          savingInBackground={savingInBackground}
          headerTask={headerTask}
          colorScheme={colorScheme}
          localeChoices={localeChoices}
          uiLocale={uiLocale}
          onPalette={() => setPaletteOpen(true)}
          onToggleColorScheme={toggleColorScheme}
          onLocale={(l) => void changeLocale(l)}
          focusGrid={() => grid.current?.focus()}
        />
        <Ribbon
          tab={ribbonTab}
          onTab={setRibbonTab}
          collapsed={ribbonCollapsed}
          peekRequested={downloadOpen}
          onToggleCollapsed={toggleRibbon}
          onContextMenu={(e) => ribbonContextMenu(e, openQuickMenu, "ribbon")}
        >
          <RibbonContent
            tab={ribbonTab}
            items={ribbonItems}
            onMenu={openQuickMenu}
            canWriteInPlace={FILE_SAVE}
            download={
              !FILE_SAVE && (
                <DownloadMenu
                  icon={<DownloadIcon size={22} />}
                  title={`${formatShortcut(SHORTCUTS.download)} / ${formatShortcut(SHORTCUTS.saveAs)}`}
                  disabledReason={cmd("download").disabledReason ?? null}
                  bookName={book.named ? book.name : null}
                  tableName={activeTable?.name ?? null}
                  openNow={downloadOpen}
                  onOpened={() => setDownloadOpen(false)}
                  onChoose={(format) => void (format === "bluut" ? saveNow() : saveToFile(format))}
                />
              )
            }
          />
        </Ribbon>
        <QuickAccessBar ids={quickAccess} items={ribbonItems} onMenu={openQuickMenu} onMove={moveQuick} />
      </header>
      <div className="workspace">
        <aside className={sidebarCollapsed ? "sidebar collapsed" : "sidebar"} aria-label={msg.app.tablesList}>
          <PanelToggle side="left" open={!sidebarCollapsed} onToggle={toggleSidebar} />
          <input
            ref={openFileInput}
            type="file"
            accept=".bluut,.xlsx,.xlsm,.xls,.csv,.tsv,.txt,text/csv,text/tab-separated-values"
            hidden
            data-testid="open-file-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void files.open({ file, handle: null });
            }}
          />
          <TableList
            tables={tables}
            activeId={activeId}
            createReason={loadingReason ?? tableListOps.tableLimitReason}
            renamingId={renamingId}
            pickedTables={pickedTables}
            tableDrop={tableDrop}
            suppressTableClick={suppressTableClick}
            ops={tableListOps}
            onOpen={(id) => {
              setActiveId(id);
              setSelection(single(0, 0));
            }}
            setRenamingId={setRenamingId}
            setPickedTables={setPickedTables}
            setTableMenu={setTableMenu}
            setFocusTableItem={setFocusTableItem}
          />
          <ConstantList
            constants={workbook.constants}
            openedId={openedConstant?.id ?? null}
            createReason={cmd("newConstant").disabledReason ?? null}
            onAdd={() => void cmd("newConstant").run()}
            onOpen={openConstant}
          />
        </aside>
        <main
          className={`main${dragging ? " dragging" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
        >
          <div className="table-body">
            <div className="grid-area">
              <GridHost table={activeTable} activeBands={activeBands} transposed={transposed} actions={gridActions} onFrame={onFrame} onReady={onReady} />
              {findBar && activeTable && engine && (
                <FindBar
                  key="find"
                  engine={engine}
                  table={activeTable}
                  grid={getGrid}
                  initialReplace={findBar.replace}
                  readOnly={lockMessage}
                  handleRef={findRef}
                  commitEdit={() => grid.current?.commitEdit() ?? Promise.resolve(true)}
                  onReplaced={(r, all) => {
                    apply(r.workbook);
                    const errors: string[] = [];
                    if (r.rejected > 0) errors.push(msg.app.replaceRejected(nf.format(r.rejected), r.firstError ?? ""));
                    if (r.tooLong > 0) errors.push(tooLongMessage(r.tooLong, r.firstTooLong, "replace"));
                    if (errors.length > 0) setError(errors.join(msg.handler.sentenceSeparator));
                    if (all) setNotice(r.applied > 0 ? msg.app.replaced(nf.format(r.applied)) : msg.app.nothingReplaced);
                    else if (r.applied > 0) setNotice(msg.app.replacedOne);
                  }}
                  onError={setError}
                  confirm={setConfirm}
                  onClose={closeFind}
                />
              )}
              {typeMenu && activeTable && panelOps && (() => {
                const column = activeTable.columns.find((c) => c.id === typeMenu.columnId);
                if (!column) return null;
                return (
                  <TypeMenu
                    key={`${activeTable.id}/${column.id}`}
                    column={column}
                    undecided={activeTable.undecided.includes(column.id)}
                    anchor={typeMenu.anchor}
                    ops={panelOps}
                    onClose={closeTypeMenu}
                    onFormula={() => {
                      const col = activeTable.columns.indexOf(column);
                      if (col >= 0) openFormulaEditor(col);
                    }}
                  />
                );
              })()}
              {filterOpen && activeTable && engine && (() => {
                const column = activeTable.columns.find((c) => c.id === filterOpen.columnId);
                if (!column) return null;
                return (
                  <FilterPopover
                    key={`${activeTable.id}/${column.id}`}
                    column={column}
                    current={activeTable.filter?.conditions.find((f) => f.columnId === column.id)?.condition ?? null}
                    anchor={filterOpen.anchor}
                    loadValues={loadFilterValues(activeTable.id, column.id)}
                    apply={(condition) => setFilter(column.id, condition)}
                    sortBlocked={lockMessage}
                    onSort={(direction) => {
                      closeFilter();
                      if (direction === "multi") sorting.openSortDialog();
                      else void sortByKeys([{ columnId: column.id, direction }]);
                    }}
                    onClose={closeFilter}
                  />
                );
              })()}
              {!activeTable && !busy && status.kind !== "connecting" && (
                <p className="empty-message">{msg.app.emptyBook}</p>
              )}
              {busy && (
                <div className="loading" role="status" aria-label={msg.app.loadingStatus}>
                  <div>
                    {busy.label}
                    {progress !== null && ` ${progress}%`}
                  </div>
                  {progress !== null && <progress max={100} value={progress} aria-label={msg.app.loadingProgress} />}
                  {busy.cancel && <button type="button" className="btn" onClick={busy.cancel}>{msg.filter.cancel}</button>}
                </div>
              )}
            </div>
            {panelCollapsed ? (
              <aside className="side-strip" aria-label={msg.app.panelStrip}>
                <PanelToggle side="right" open={false} onToggle={togglePanelCollapsed} />
              </aside>
            ) : (
              <RightPanel
                constant={sidePanel === "constant"}
                onBack={leaveConstant}
                onCollapse={() => void togglePanelCollapsed()}
                width={panelWidth}
                onResize={setPanelWidth}
              >
                {panelOpen && lockMessage !== null && (
                  <p className="panel-note right-panel-locked" data-testid="panel-locked">
                    {lockMessage}
                  </p>
                )}
                {openedConstant && constantOps && (
                  <ConstantPanel constant={openedConstant} ops={constantOps} focusRequest={constantFocus} onLeave={() => grid.current?.focus()} />
                )}
                {panelOpen && lockMessage === null && activeTable && panelOps && (
                  <ColumnPanel
                    table={activeTable}
                    colIndex={activeCol}
                    ops={panelOps}
                    focusRequest={panelFocus}
                    formulaRequest={formulaRequest}
                    summaryFormulaRequest={summaryFormulaRequest}
                    onFormulaGuide={() => setHelp("formula")}
                    onColumnPicker={setColumnPicker}
                    constants={workbook.constants}
                    tables={formulaTables}
                    onLeave={() => grid.current?.focus()}
                  />
                )}
                {panelOpen && activeTable && engine && (
                  <TextPanel
                    ref={textPanel}
                    locked={lockMessage !== null}
                    table={activeTable}
                    row={Math.min(selection.anchor.row, activeTable.rowCount)}
                    col={activeCol}
                    loadText={loadCellText}
                    save={saveCellText}
                    draft={textDraft}
                    focusRequest={textPanelFocus}
                    onDone={() => grid.current?.focus()}
                  />
                )}
              </RightPanel>
            )}
          </div>
        </main>
      </div>
      <StatusBar
        status={status}
        activeTable={activeTable}
        tableName={sidebarCollapsed ? (activeTable?.name ?? null) : null}
        range={range}
        error={typeof error === "string" ? error : error?.save ?? null}
        notice={notice}
        loadSeconds={loadSeconds}
        zoom={zoom}
        onClearFilter={() => void clearFilter()}
        onReapplyFilter={() => void reapplyFilter()}
        onUnlock={(table) => void toggleReadOnly(table)}
        onCloseError={() => setError(null)}
        onZoom={(z) => grid.current?.setZoom(z)}
      />

      {confirm && <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />}
      {unsavedAsk && (
        <UnsavedDialog
          bookName={book.named ? book.name : null}
          onSave={() => answerUnsaved("save")}
          onDiscard={() => answerUnsaved("discard")}
          onCancel={() => answerUnsaved("cancel")}
        />
      )}
      {nameAsk && <BookNameDialog onDownload={(name) => nameAsk.resolve(name)} onCancel={() => nameAsk.resolve(null)} />}
      {validationColumn && activeTable && engine && panelOps && !lockMessage && (
        <ValidationDialog
          column={validationColumn}
          onPreview={(validation) => engine.request({ type: "previewValidation", tableId: activeTable.id, columnId: validationColumn.id, validation })}
          onSave={(validation) => panelOps.update(validationColumn.id, { validation })}
          onClose={() => setValidationColumnId(null)}
        />
      )}
      {duplicateDialog && activeTable && (
        <DuplicateDialog
          columns={activeTable.columns.filter((c) => c.formula === undefined)}
          filtered={!!activeTable.filter}
          count={countDuplicates}
          countColumns={countColumns}
          onRemove={(ids) => void removeDuplicates(ids)}
          onClose={() => setDuplicateDialog(false)}
        />
      )}
      {functionsOpen && scriptActions && (
        <ScriptsDialog mode="functions" scripts={workbook.scripts} {...scriptActions} onClose={() => setFunctionsOpen(false)} />
      )}
      {checkMenu && checkedColumn && activeTable && engine && (
        <DataCheckMenu
          key={JSON.stringify([activeTable.id, activeTable.revision, checkedColumn.id])}
          anchor={checkMenu.anchor}
          column={checkedColumn}
          check={async (signal) => {
            try {
              return await engine.request({ type: "dataCheck", tableId: activeTable.id, columnId: checkedColumn.id }, undefined, undefined, signal);
            } catch (e) {
              return { message: message(e) };
            }
          }}
          onTrim={lockMessage ? null : (columnId) =>
            void ctx.tableOp(engine.request({ type: "trimEdgeSpace", tableId: activeTable.id, columnId }))
          }
          onFilter={(columnId, condition) =>
            void setFilter(columnId, condition, (table) => {
              if (engineRef.current !== engine) return;
              grid.current?.setDataCheckMarks({
                tableId: table.id, revision: table.revision, columnId,
                error: condition.kind === "formulaErrors" || condition.kind === "validationErrors",
              });
            }).then((reason) => {
              if (reason) setError(reason);
            })
          }
          onClose={closeCheck}
        />
      )}
      {snapshotDialog === "add" && engine && (
        <AddSnapshotDialog
          add={async (memo, signal, progress) => {
            if (grid.current && !(await grid.current.commitEdit())) return msg.app.invalidEditSave;
            try {
              const r = await engine.request({ type: "addSnapshot", memo, appVersion: __APP_BUILD__.version }, progress, undefined, signal);
              if (!r.ok) return r.message;
              apply(r.workbook);
              const added = r.workbook.snapshots.reduce((n, s) => Math.max(n, s.number), 0);
              setNotice(msg.snapshotDialog.added(added));
              return null;
            } catch (e) {
              return signal.aborted ? null : message(e);
            }
          }}
          onClose={() => setSnapshotDialog(null)}
        />
      )}
      {snapshotDialog === "list" && engine && (
        <SnapshotsDialog
          snapshots={workbook.snapshots}
          bytes={workbook.snapshotBytes}
          ops={{
            setMemo: async (number, memo) => {
              try {
                const r = await engine.request({ type: "setSnapshotMemo", snapshotNumber: number, memo });
                if (!r.ok) return r.message;
                apply(r.workbook);
                return null;
              } catch (e) {
                return message(e);
              }
            },
            saveAs: (number) => void files.saveSnapshotAs(number),
            remove: (number) =>
              void engine.request({ type: "deleteSnapshot", snapshotNumber: number }).then((r) => {
                if (!r.ok) return setError(r.message);
                apply(r.workbook);
                setNotice(snapshotRemoved(number));
              }, fail),
          }}
          onClose={() => setSnapshotDialog(null)}
        />
      )}
      {sortDialog && activeTable && (
        <SortDialog
          columns={activeTable.columns}
          initial={sortDialogInitial()}
          onSort={(keys) => void sortByKeys(keys)}
          onClose={() => setSortDialog(false)}
        />
      )}
      {help === "about" && <AboutDialog onClose={closeHelp} />}
      {help === "version" && <VersionDialog onClose={closeHelp} />}
      {help === "shortcuts" && <ShortcutsDialog onClose={closeHelp} />}
      {help === "formula" && <FormulaGuideDialog onClose={closeHelp} />}
      {paletteOpen && (
        <CommandPalette
          commands={commands.filter((c) => c.id !== "commandPalette")}
          onClose={() => {
            setPaletteOpen(false);
            grid.current?.focus();
          }}
        />
      )}
      {renamingColumn && activeTable && (renamingColumn === NEW_COLUMN || activeTable.columns.some((c) => c.id === renamingColumn)) && (
        <ColumnNameEditor
          // 右端の空の列は、列を足すたびに別の入力欄にする（空の名前から始める）
          key={renamingColumn === NEW_COLUMN ? `${NEW_COLUMN}${activeTable.columns.length}` : renamingColumn}
          name={renamingColumn === NEW_COLUMN ? "" : activeTable.columns.find((c) => c.id === renamingColumn)!.name}
          locate={() => {
            const col = renamingColumn === NEW_COLUMN ? activeTable.columns.length : activeTable.columns.findIndex((c) => c.id === renamingColumn);
            return col < 0 ? null : (grid.current?.columnNameRect(col) ?? null);
          }}
          onDone={(name, backToGrid) => void finishColumnRename(renamingColumn, name, backToGrid)}
          onTab={(name, back) => tabColumnRename(renamingColumn, name, back)}
        />
      )}
      {menu && activeTable && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          label={menu.kind === "row" ? msg.app.rowMenu : menu.kind === "column" ? msg.app.columnMenu : msg.app.cellMenu}
          items={menuItems(menu.kind)}
          onClose={closeMenu}
        />
      )}
      {summaryMenu && (
        <ContextMenu
          x={summaryMenu.x}
          y={summaryMenu.y}
          label={msg.app.summaryMenu}
          items={summaryOps.summaryMenuItems(summaryMenu.columnId)}
          onClose={() => {
            setSummaryMenu(null);
            grid.current?.focus();
          }}
        />
      )}
      {quickMenu && (
        <ContextMenu
          x={quickMenu.x}
          y={quickMenu.y}
          label={msg.app.quickAccessMenu}
          items={quickMenuItems(quickMenu)}
          onClose={() => setQuickMenu(null)}
        />
      )}
      {tableMenu && (
        <ContextMenu
          x={tableMenu.x}
          y={tableMenu.y}
          label={msg.app.tableMenu}
          items={tableMenuItems(tableMenu.tableId, { tables, tableListOps })}
          onClose={closeTableMenu}
        />
      )}
    </div>
    {macroPanel && scriptActions && (
      <ScriptsDialog mode="macros" scripts={macroPanel.scripts} offline={macroPanel.offline}
        {...scriptActions} prepare={prepareMacro} onBusy={setMacroBusy}
        onClose={() => { setMacroPanel(null); grid.current?.focus(); }} />
    )}
    </ShowReason>
  );
}
