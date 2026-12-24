// すべての操作の一覧。「操作を探す」・ショートカットキー・リボン・ヘッダーのもと。
// 名前・キー・使えない理由・することを1か所に書く。App が描き直すたびに作り直すので、使えない理由はいつも今の状態で決まる

import { ZOOM_MAX, ZOOM_MIN } from "../../grid/gridTypes";
import { locale, msg } from "../../shared/i18n";
import { nothingToSave as nothingToSaveMessage, type SaveStatus, type WorkbookInfo } from "../../shared/protocol";
import type { columnActions } from "../actions/columns";
import type { ActionContext, Setter } from "../actions/context";
import type { filterActions } from "../actions/filter";
import type { fitColumnActions } from "../actions/fitColumns";
import type { rowColumnActions } from "../actions/rowsColumns";
import type { sortDuplicateActions } from "../actions/sortDuplicates";
import type { summaryActions } from "../actions/summary";
import type { tableActions } from "../actions/tables";
import { many, transposedMessage } from "../appText";
import { GITHUB_URL, bugReportUrl } from "../bugReport";
import { colorSchemeLabel, type ColorScheme } from "../preferences/colorScheme";
import { GROUP_BLOCKED, READ_ONLY_BLOCKED, TRANSPOSED_BLOCKED } from "./commandRules";
import type { Command } from "./commandSearch";
import type { BookFiles, BookFilesState } from "../files/bookFiles";
import type { FindBarHandle } from "../search/FindBar";
import type { HelpPage } from "../dialogs/HelpDialogs";
import type { RibbonTab } from "../ribbon/Ribbon";
import { stepZoom } from "../layout/ZoomControl";

export type CommandInput = {
  ctx: ActionContext;
  /** 表の操作（actions/） */
  sorting: ReturnType<typeof sortDuplicateActions>;
  rowColumns: ReturnType<typeof rowColumnActions>;
  filtering: ReturnType<typeof filterActions>;
  columnOps: ReturnType<typeof columnActions>;
  fitting: ReturnType<typeof fitColumnActions>;
  summaryOps: ReturnType<typeof summaryActions>;
  addConstant: () => Promise<void>;
  constantLimitReason: string | null;
  tableListOps: ReturnType<typeof tableActions>;
  fillDown: ReturnType<typeof rowColumnActions>["fillDown"];
  startColumnRename: (col: number) => void;
  /** ブック：保存・開く・元に戻す */
  book: {
    files: BookFiles;
    chooseImport: () => void;
    workbook: WorkbookInfo;
    ready: boolean;
    save: SaveStatus;
    /** 起動したときの新しいブックのままか */
    startBook: boolean;
    fileTarget: BookFilesState["target"];
    downloaded: BookFilesState["downloaded"];
    /** 手元のファイルに直接保存できるか（Chrome・Edge） */
    FILE_SAVE: boolean;
    newBook: () => void;
    undo: () => Promise<void>;
    redo: () => Promise<void>;
  };
  /** 画面：見せ方・パネル・窓 */
  view: {
    activeId: string | null;
    showTable: (tableId: string) => void;
    zoom: number;
    transposed: boolean;
    toggleTranspose: () => void;
    colorScheme: ColorScheme;
    toggleColorScheme: () => void;
    panelOpen: boolean;
    toggleColumnSettings: (focusPanel: boolean) => void;
    focusTextPanel: () => void;
    ribbonCollapsed: boolean;
    toggleRibbon: () => void;
    sidebarCollapsed: boolean;
    toggleSidebar: () => void;
    toggleActiveBands: () => void;
    panelCollapsed: boolean;
    togglePanelCollapsed: () => void;
    setRibbonTab: Setter<RibbonTab>;
    findBar: { replace: boolean } | null;
    find: () => FindBarHandle | null;
    openFind: (replace: boolean) => void;
    setFileMenu: Setter<"samples" | "download" | null>;
    setDuplicateDialog: Setter<boolean>;
    advancedFilter: () => void;
    createGroup: () => void;
    openDataCheck: (col: number) => void;
    openScripts: (mode: "functions" | "macros") => Promise<void>;
    /** 履歴の窓：「履歴に残す」か「履歴」の一覧（ディスカッション #107） */
    setSnapshotDialog: Setter<"add" | "list" | null>;
    setHelp: Setter<HelpPage | null>;
    setPaletteOpen: Setter<boolean>;
  };
};

export function createCommands({ ctx, sorting, rowColumns, filtering, columnOps, fitting, summaryOps, tableListOps, addConstant, constantLimitReason, fillDown, startColumnRename, book, view }: CommandInput): Command[] {
  const { engine, grid, busy, tables, activeTable, lockMessage, selection, dataRange, activeCol, selectedRows, selectedCols, canDeleteRows, canDeleteColumns } = ctx;
  const { tableOp, selectedColumnIds } = ctx;
  const { sortRows, openSortDialog } = sorting;
  const { insertRows, deleteRows, insertColumns, deleteColumns, moveSelectedColumns, moveLeftReason, moveRightReason, insertNow, decodeUrls, pasteFromClipboard } = rowColumns;
  const { nothingToFilter, openFilter, filterByCell, clearFilter, reapplyFilter } = filtering;
  const { toggleNumberFormat, allHideRepeats, toggleHideRepeatsAll, frozenHere, toggleFrozen } = columnOps;
  const { openSummaryMenu } = summaryOps;
  const { createTable, moveTable, startTableRename, duplicateTable, toggleReadOnly, deleteTable } = tableListOps;
  const { files, workbook, ready, save, startBook, fileTarget, downloaded, FILE_SAVE, newBook, undo, redo } = book;
  const { save: saveNow, saveAs: saveAsNew, download: saveToFile } = files;
  const { activeId, showTable, zoom, transposed, toggleTranspose, colorScheme, toggleColorScheme, panelOpen, toggleColumnSettings, focusTextPanel } = view;
  const { sidebarCollapsed, toggleSidebar, panelCollapsed, togglePanelCollapsed } = view;
  const { ribbonCollapsed, toggleRibbon, setRibbonTab, findBar, find, openFind, setFileMenu, setDuplicateDialog, openDataCheck, setSnapshotDialog, setHelp, setPaletteOpen } = view;
  const tableIndex = tables.findIndex((t) => t.id === activeId);

  const noBook = !ready || busy !== null ? msg.commands.reasons.loading : null;
  const noTable = !activeTable ? msg.commands.reasons.noTable : busy !== null ? msg.commands.reasons.loading : null;
  /** ブックのすべてが空なら、保存もダウンロードもしない */
  const nothingToSave = workbook.blank ? nothingToSaveMessage() : null;
  /** まっさらなブック（起動したときの新しいブックで、何も変えておらず、保存したこともない）では「新規」を使えない（同じものがもう1つできるだけなので） */
  const freshBook = startBook && save === "saved" && fileTarget === null && !downloaded ? msg.app.freshBook : null;
  const G = msg.commands.groups;
  const C = msg.commands;
  const WHY = msg.commands.reasons;
  const allCommands: Command[] = [
    {
      id: "importFiles", group: G.book, label: C.importFiles, keywords: msg.app.dropTables + " csv tsv txt excel xlsx xlsm xls",
      disabledReason: noBook ?? tableListOps.tableLimitReason, run: book.chooseImport,
    },
    { id: "open", group: G.book, label: C.open, keywords: C.openKeywords, shortcut: "open", disabledReason: noBook, run: () => void files.chooseToOpen() },
    {
      id: "openSample", group: G.book, label: msg.ribbon.openSample, shortcut: "openSample", disabledReason: noBook,
      run: () => {
        setRibbonTab("file");
        setFileMenu("samples");
      },
    },
    { id: "newBook", group: G.book, label: C.newBook, keywords: C.newBookKeywords, shortcut: "newBook", disabledReason: noBook ?? freshBook, run: newBook },
    {
      id: "save",
      group: G.book,
      label: C.save,
      keywords: C.saveKeywords,
      shortcut: "save",
      disabledReason: noBook ?? nothingToSave,
      run: () => void saveNow(),
    },
    {
      id: "saveAs",
      group: G.book,
      label: C.saveAs,
      keywords: C.saveAsKeywords,
      shortcut: "saveAs",
      disabledReason: noBook ?? nothingToSave,
      run: () => void saveAsNew(),
    },
    {
      id: "download",
      group: G.book,
      label: C.download,
      keywords: C.downloadKeywords,
      shortcut: "download",
      disabledReason: noBook ?? nothingToSave,
      run: () => {
        setRibbonTab("file");
        setFileMenu("download");
      },
    },
    { id: "downloadBluut", group: G.book, label: C.downloadBluut, keywords: C.downloadBluutKeywords, disabledReason: noBook ?? nothingToSave, run: () => void saveNow() },
    { id: "downloadXlsx", group: G.book, label: C.downloadXlsx, keywords: C.downloadXlsxKeywords, disabledReason: noBook ?? nothingToSave, run: () => void saveToFile("xlsx") },
    { id: "downloadCsv", group: G.book, label: C.downloadCsv, keywords: C.downloadCsvKeywords, disabledReason: noTable ?? nothingToSave, run: () => void saveToFile("csv") },
    { id: "downloadTsv", group: G.book, label: C.downloadTsv, keywords: C.downloadTsvKeywords, disabledReason: noTable ?? nothingToSave, run: () => void saveToFile("tsv") },
    { id: "addSnapshot", shortcut: "addSnapshot", group: G.book, label: C.addSnapshot, keywords: C.addSnapshotKeywords, disabledReason: noBook ?? nothingToSave, run: () => setSnapshotDialog("add") },
    { id: "snapshots", shortcut: "snapshots", group: G.book, label: C.snapshots, keywords: C.snapshotsKeywords, disabledReason: noBook ?? (workbook.snapshots.length === 0 ? msg.snapshotDialog.empty : null), run: () => setSnapshotDialog("list") },
    {
      id: "copyWithoutHistory",
      shortcut: "copyWithoutHistory",
      group: G.book,
      label: C.copyWithoutHistory,
      keywords: C.copyWithoutHistoryKeywords,
      disabledReason: noBook ?? nothingToSave,
      run: () => void files.saveCopyWithoutHistory(),
    },
    {
      id: "undo",
      group: G.edit,
      label: workbook.undoLabel ? C.undoWith(workbook.undoLabel) : C.undo,
      keywords: C.undoKeywords,
      shortcut: "undo",
      disabledReason: busy !== null ? WHY.loading : workbook.undoLabel ? null : WHY.nothingToUndo,
      run: () => void undo(),
    },
    {
      id: "redo",
      group: G.edit,
      label: workbook.redoLabel ? C.redoWith(workbook.redoLabel) : C.redo,
      keywords: C.redoKeywords,
      shortcut: "redo",
      disabledReason: busy !== null ? WHY.loading : workbook.redoLabel ? null : WHY.nothingToRedo,
      run: () => void redo(),
    },
    { id: "cut", group: G.edit, label: C.cut, shortcut: "cut", disabledReason: noTable, run: () => grid.current?.copySelection(true) },
    { id: "copy", group: G.edit, label: C.copy, shortcut: "copy", disabledReason: noTable, run: () => grid.current?.copySelection(false) },
    { id: "paste", group: G.edit, label: C.paste, keywords: C.pasteKeywords, shortcut: "paste", disabledReason: noTable, run: pasteFromClipboard },
    {
      id: "decodeUrls",
      group: G.edit,
      label: C.decode,
      description: msg.commands.decodeDescription,
      keywords: C.decodeKeywords,
      disabledReason: noTable ?? ctx.decodeReason,
      run: () => void decodeUrls(),
    },
    {
      id: "insertToday",
      group: G.edit,
      label: C.insertToday,
      keywords: C.insertTodayKeywords,
      shortcut: "insertToday",
      disabledReason: noTable,
      run: () => void insertNow("date"),
    },
    {
      id: "insertNow",
      group: G.edit,
      label: C.insertNow,
      keywords: C.insertNowKeywords,
      shortcut: "insertNow",
      disabledReason: noTable,
      run: () => void insertNow("datetime"),
    },
    {
      id: "fillDown",
      group: G.edit,
      label: C.fillDown,
      keywords: C.fillDownKeywords,
      shortcut: "fillDown",
      disabledReason: noTable ?? (selectedRows > 0 && selectedCols > 0 ? null : WHY.fillSelect),
      run: () => (activeTable && dataRange ? fillDown(activeTable.id, dataRange) : undefined),
    },
    {
      id: "fillBlanks",
      group: G.edit,
      label: C.fillBlanks,
      keywords: C.fillBlanksKeywords,
      disabledReason: noTable ?? ctx.fillBlanksReason,
      run: () => void rowColumns.fillBlanks(),
    },
    { id: "addRows", group: G.row, label: C.addRows, keywords: C.addRowsKeywords, shortcut: "addRows", disabledReason: noTable, run: () => void insertRows(false) },
    { id: "addRowsAbove", group: G.row, label: C.addRowsAbove, keywords: C.addRowsKeywords, shortcut: "addRowsAbove", disabledReason: noTable, run: () => void insertRows(true) },
    {
      id: "deleteRows",
      group: G.row,
      label: msg.commands.deleteRows(many(selectedRows)),
      keywords: C.deleteRowsKeywords,
      shortcut: "deleteRows",
      disabledReason: noTable ?? (canDeleteRows ? null : WHY.deleteRowsSelect),
      run: deleteRows,
    },
    {
      id: "promoteHeaders",
      group: G.row,
      label: C.promoteHeaders,
      shortcut: "promoteHeaders",
      disabledReason: noTable ?? (activeTable?.filter ? C.cannotPromoteHeaders : activeTable?.hasValues ? null : WHY.noRowValues),
      run: rowColumns.promoteHeaders,
    },
    {
      id: "advancedFilter", group: G.filter, label: msg.advancedFilter.title, keywords: C.filterKeywords,
      disabledReason: noTable ?? (!activeTable?.columns.length ? WHY.filterSelectColumn : null),
      run: view.advancedFilter,
    },
    {
      id: "createGroup",
      group: msg.grid.summaryRow,
      label: msg.group.create,
      disabledReason: noTable ?? tableListOps.tableLimitReason ?? (activeTable?.group ? msg.group.locked : activeTable?.dataRows ? null : WHY.noRowValues),
      run: view.createGroup,
    },
    {
      id: "removeDuplicates",
      group: G.row,
      label: C.removeDuplicates,
      keywords: C.removeDuplicatesKeywords,
      shortcut: "removeDuplicates",
      disabledReason: noTable ?? (activeTable?.hasValues ? null : WHY.noRowValues),
      run: () => setDuplicateDialog(true),
    },
    {
      id: "customFunctions",
      group: msg.scripts.group,
      label: msg.scripts.functions,
      keywords: msg.scripts.functionKeywords,
      shortcut: "customFunctions",
      disabledReason: noBook,
      run: () => view.openScripts("functions"),
    },
    {
      id: "macros",
      group: msg.scripts.group,
      label: msg.scripts.macros,
      keywords: msg.scripts.macroKeywords,
      shortcut: "macros",
      disabledReason: noBook,
      run: () => view.openScripts("macros"),
    },
    {
      id: "dataCheck",
      group: G.row,
      label: C.dataCheck,
      keywords: C.dataCheckKeywords,
      shortcut: "dataCheck",
      disabledReason: noTable ?? (activeTable?.dataRows ? null : WHY.noRowValues),
      run: () => openDataCheck(activeCol),
    },
    { id: "addColumns", group: G.column, label: C.addColumns, keywords: C.addColumnsKeywords, shortcut: "addColumns", disabledReason: noTable, run: () => void insertColumns(false) },
    { id: "addColumnsLeft", group: G.column, label: C.addColumnsLeft, keywords: C.addColumnsKeywords, shortcut: "addColumnsLeft", disabledReason: noTable, run: () => void insertColumns(true) },
    {
      id: "deleteColumns",
      group: G.column,
      label: msg.commands.deleteColumns(many(selectedCols)),
      keywords: C.deleteColumnsKeywords,
      shortcut: "deleteColumns",
      disabledReason: noTable ?? (canDeleteColumns ? null : WHY.deleteColumnsSelect),
      run: () => deleteColumns(selectedColumnIds()),
    },
    {
      id: "moveColumnsLeft",
      group: G.column,
      label: C.moveColumnsLeft(many(selectedCols)),
      keywords: C.moveColumnsKeywords,
      shortcut: "moveColumnsLeft",
      disabledReason: noTable ?? moveLeftReason,
      run: () => moveSelectedColumns(-1),
    },
    {
      id: "moveColumnsRight",
      group: G.column,
      label: C.moveColumnsRight(many(selectedCols)),
      keywords: C.moveColumnsKeywords,
      shortcut: "moveColumnsRight",
      disabledReason: noTable ?? moveRightReason,
      run: () => moveSelectedColumns(1),
    },
    {
      id: "renameColumn",
      group: G.column,
      label: C.renameColumn,
      keywords: C.renameColumnKeywords,
      disabledReason: noTable ?? (activeCol >= (activeTable?.columns.length ?? 0) ? WHY.renameSelect : null),
      run: () => startColumnRename(activeCol),
    },
    {
      id: "thousands",
      shortcut: "thousands",
      group: G.column,
      label: activeTable?.columns[activeCol]?.format.thousands && activeTable?.columns[activeCol]?.type === "number" ? C.thousandsOff : C.thousandsOn,
      keywords: C.thousandsKeywords,
      disabledReason:
        noTable ??
        (activeTable?.columns[activeCol]?.type !== "number"
          ? WHY.thousandsNumberOnly
          : null),
      run: () => void toggleNumberFormat("thousands"),
    },
    {
      id: "percent",
      shortcut: "percent",
      group: G.column,
      label: activeTable?.columns[activeCol]?.format.percent && activeTable?.columns[activeCol]?.type === "number" ? C.percentOff : C.percentOn,
      keywords: C.percentKeywords,
      disabledReason:
        noTable ??
        (activeTable?.columns[activeCol]?.type !== "number"
          ? WHY.percentNumberOnly
          : null),
      run: () => void toggleNumberFormat("percent"),
    },
    {
      id: "hideRepeatsAll",
      shortcut: "hideRepeatsAll",
      group: G.column,
      label: allHideRepeats ? C.showRepeatsAll : C.hideRepeatsAll,
      keywords: C.hideRepeatsAllKeywords,
      disabledReason: noTable,
      run: () => void toggleHideRepeatsAll(),
    },
    ...(["asc", "desc"] as const).map((direction) => ({
      id: direction === "asc" ? "sortAscending" : "sortDescending",
      group: G.sort,
      label: direction === "asc" ? C.sortAscending : C.sortDescending,
      keywords:
        direction === "asc" ? C.sortAscendingKeywords : C.sortDescendingKeywords,
      shortcut: direction === "asc" ? ("sortAscending" as const) : ("sortDescending" as const),
      disabledReason:
        noTable ??
        (activeCol >= (activeTable?.columns.length ?? 0) ? WHY.sortSelect : null),
      run: () => void sortRows(direction),
    })),
    {
      id: "sortMulti",
      group: G.sort,
      label: C.sortMulti,
      keywords: C.sortMultiKeywords,
      shortcut: "sortMulti",
      disabledReason: noTable ?? ((activeTable?.columns.length ?? 0) === 0 ? WHY.noColumnsToSort : null),
      run: () => openSortDialog(),
    },
    {
      id: "filter",
      group: G.filter,
      label: C.filter,
      keywords: C.filterKeywords,
      shortcut: "filter",
      disabledReason: noTable ?? (activeCol >= (activeTable?.columns.length ?? 0) ? nothingToFilter : null),
      run: () => openFilter(),
    },
    {
      id: "filterByCell",
      group: G.filter,
      label: C.filterByCell,
      keywords: C.filterByCellKeywords,
      disabledReason:
        noTable ??
        (activeCol >= (activeTable?.columns.length ?? 0) || selection.anchor.row >= (activeTable?.rowCount ?? 0)
          ? WHY.filterSelectCell
          : null),
      run: () => void filterByCell(),
    },
    {
      id: "clearFilter",
      group: G.filter,
      label: C.clearFilter,
      keywords: C.clearFilterKeywords,
      disabledReason: noTable ?? (activeTable?.filter ? null : WHY.notFiltered),
      run: () => void clearFilter(),
    },
    {
      id: "reapplyFilter",
      group: G.filter,
      label: C.reapplyFilter,
      keywords: C.reapplyFilterKeywords,
      disabledReason: noTable ?? (activeTable?.filter ? null : WHY.notFiltered),
      run: () => void reapplyFilter(),
    },
    {
      id: "find",
      group: G.find,
      label: C.find,
      keywords: C.findKeywords,
      shortcut: "find",
      disabledReason: noTable,
      run: () => openFind(false),
    },
    {
      id: "replace",
      group: G.find,
      label: C.replace,
      keywords: C.replaceKeywords,
      shortcut: "replace",
      disabledReason: noTable,
      run: () => openFind(true),
    },
    {
      id: "findNext",
      group: G.find,
      label: C.findNext,
      shortcut: "findNext",
      disabledReason: noTable,
      run: () => (findBar ? find()?.step(1) : openFind(false)),
    },
    {
      id: "findPrevious",
      group: G.find,
      label: C.findPrevious,
      shortcut: "findPrevious",
      disabledReason: noTable,
      run: () => (findBar ? find()?.step(-1) : openFind(false)),
    },
    {
      id: "columnSettings",
      group: G.column,
      label: panelOpen ? C.closeColumnSettings : C.columnSettings,
      keywords: C.columnSettingsKeywords,
      shortcut: "columnSettings",
      disabledReason: noTable,
      run: () => toggleColumnSettings(true),
    },
    {
      id: "fitColumns",
      shortcut: "fitColumns",
      group: G.column,
      label: C.fitColumns,
      keywords: C.fitColumnsKeywords,
      disabledReason: noTable ?? ctx.fitReason,
      run: fitting.fitSelectedColumns,
    },
    {
      id: "freezeColumns",
      shortcut: "freezeColumns",
      group: G.column,
      label: frozenHere ? C.unfreezeColumns : C.freezeColumns,
      keywords: C.freezeColumnsKeywords,
      disabledReason: noTable ?? (activeTable && !activeTable.columns[activeCol] ? WHY.freezeSelect : null),
      run: () => void toggleFrozen(),
    },
    { id: "newConstant", group: msg.app.constants, label: msg.app.newConstant, shortcut: "newConstant", disabledReason: noBook ?? constantLimitReason, run: addConstant },
    { id: "newTable", group: G.table, label: C.newTable, keywords: C.newTableKeywords, shortcut: "newTable", disabledReason: noBook ?? tableListOps.tableLimitReason, run: () => void createTable() },
    {
      id: "previousTable",
      group: G.table,
      label: C.previousTable,
      keywords: C.previousTableKeywords,
      shortcut: "previousTable",
      disabledReason: tableIndex <= 0 ? WHY.noPreviousTable : null,
      run: () => showTable(tables[tableIndex - 1]!.id),
    },
    {
      id: "nextTable",
      group: G.table,
      label: C.nextTable,
      keywords: C.nextTableKeywords,
      shortcut: "nextTable",
      disabledReason: tableIndex < 0 || tableIndex >= tables.length - 1 ? WHY.noNextTable : null,
      run: () => showTable(tables[tableIndex + 1]!.id),
    },
    {
      id: "moveTableUp",
      group: G.table,
      label: C.moveTableUp,
      keywords: C.moveTableUpKeywords,
      shortcut: "moveTableUp",
      disabledReason: noTable ?? (tableIndex <= 0 ? WHY.topTable : null),
      run: () => {
        if (activeId) void moveTable(activeId, tableIndex - 1);
      },
    },
    {
      id: "moveTableDown",
      group: G.table,
      label: C.moveTableDown,
      keywords: C.moveTableDownKeywords,
      shortcut: "moveTableDown",
      disabledReason: noTable ?? (tableIndex >= tables.length - 1 ? WHY.bottomTable : null),
      run: () => {
        if (activeId) void moveTable(activeId, tableIndex + 1);
      },
    },
    { id: "renameTable", group: G.table, label: C.renameTable, keywords: C.renameTableKeywords, disabledReason: noTable ?? (activeTable?.group ? msg.group.locked : null), run: () => startTableRename(activeId) },
    { id: "duplicateTable", group: G.table, label: C.duplicateTable, keywords: C.duplicateTableKeywords, disabledReason: noTable ?? tableListOps.tableLimitReason, run: () => activeId && void duplicateTable(activeId) },
    {
      id: "readOnly",
      group: G.table,
      label: activeTable?.readOnly ? C.readOnlyOff : C.readOnlyOn,
      keywords: C.readOnlyKeywords,
      disabledReason: noTable ?? (activeTable?.group ? msg.group.locked : null),
      run: () => void toggleReadOnly(activeTable),
    },
    { id: "deleteTable", group: G.table, label: C.deleteTable, keywords: C.deleteTableKeywords, disabledReason: noTable, run: () => deleteTable(activeTable) },
    ...tables.map(
      (t): Command => ({
        id: `table-${t.id}`,
        group: G.table,
        label: C.openTable(t.name),
        keywords: C.openTableKeywords,
        disabledReason: t.id === activeId ? WHY.alreadyOpen : null,
        run: () => showTable(t.id),
      }),
    ),
    { id: "about", group: G.help, label: C.about, keywords: C.aboutKeywords, run: () => setHelp("about") },
    { id: "version", group: G.help, label: C.version, keywords: C.versionKeywords, run: () => setHelp("version") },
    {
      id: "github",
      group: G.help,
      label: C.github,
      keywords: C.githubKeywords,
      run: () => void window.open(GITHUB_URL, "_blank", "noopener"),
    },
    {
      id: "reportBug",
      group: G.help,
      label: C.reportBug,
      keywords: C.reportBugKeywords,
      run: () => void window.open(bugReportUrl({ build: __APP_BUILD__, userAgent: navigator.userAgent, locale }), "_blank", "noopener"),
    },
    { id: "formulaGuide", group: G.help, label: C.formulaGuide, keywords: C.formulaGuideKeywords, run: () => setHelp("formula") },
    { id: "shortcutList", group: G.help, label: C.shortcutList, keywords: C.shortcutListKeywords, run: () => setHelp("shortcuts") },
    { id: "commandPalette", group: G.help, label: C.commandPalette, shortcut: "commandPalette", run: () => setPaletteOpen(true) },
    { id: "activeBands", group: G.view, label: msg.ribbon.activeBands, shortcut: "activeBands", run: view.toggleActiveBands },
    { id: "zoomIn", group: G.view, label: C.zoomIn, shortcut: "zoomIn", disabledReason: zoom >= ZOOM_MAX ? WHY.maxZoom : null, run: () => grid.current?.setZoom(stepZoom(zoom, 1)) },
    { id: "zoomOut", group: G.view, label: C.zoomOut, shortcut: "zoomOut", disabledReason: zoom <= ZOOM_MIN ? WHY.minZoom : null, run: () => grid.current?.setZoom(stepZoom(zoom, -1)) },
    { id: "zoomReset", group: G.view, label: C.zoomReset, shortcut: "zoomReset", run: () => grid.current?.setZoom(1) },
    {
      id: "colorScheme",
      group: G.view,
      label: msg.shell.themeSwitchTo(colorSchemeLabel(colorScheme === "dark" ? "light" : "dark")),
      shortcut: "toggleTheme",
      keywords: C.colorSchemeKeywords,
      disabledReason: null,
      run: toggleColorScheme,
    },
    {
      id: "textPanel",
      group: G.view,
      label: C.textPanelOpen,
      keywords: C.textPanelKeywords,
      shortcut: "textPanel",
      disabledReason: noTable,
      run: focusTextPanel,
    },
    {
      id: "toggleSidebar",
      group: G.view,
      label: sidebarCollapsed ? msg.app.sidebarOpen : msg.app.sidebarClose,
      keywords: C.sidebarKeywords,
      shortcut: "toggleSidebar",
      disabledReason: null,
      run: toggleSidebar,
    },
    {
      id: "togglePanelCollapsed",
      group: G.view,
      label: panelCollapsed ? msg.app.panelExpand : msg.app.panelCollapse,
      keywords: C.panelCollapseKeywords,
      shortcut: "togglePanelCollapsed",
      disabledReason: null,
      run: togglePanelCollapsed,
    },
    {
      id: "toggleRibbon",
      group: G.view,
      label: ribbonCollapsed ? C.ribbonShow : C.ribbonHide,
      keywords: C.ribbonKeywords,
      shortcut: "toggleRibbon",
      disabledReason: null,
      run: toggleRibbon,
    },
    {
      id: "transpose",
      group: G.view,
      label: transposed ? C.transposeOff : C.transposeOn,
      keywords: C.transposeKeywords,
      shortcut: "transpose",
      disabledReason: noTable,
      run: toggleTranspose,
    },
    ...(["rows", "columns"] as const).map((kind): Command => {
      const on = kind === "rows" ? !!activeTable?.rowStripes : !!activeTable?.columnStripes;
      const id = kind === "rows" ? "rowStripes" : "columnStripes";
      return {
        id,
        shortcut: id,
        group: G.view,
        label: kind === "rows" ? (on ? C.rowStripesOff : C.rowStripesOn) : on ? C.columnStripesOff : C.columnStripesOn,
        keywords: kind === "rows" ? C.rowStripesKeywords : C.columnStripesKeywords,
        disabledReason: noTable,
        run: () => {
          if (engine && activeTable) void tableOp(engine.request({ type: "setStripes", tableId: activeTable.id, [kind]: !on }));
        },
      };
    }),
    {
      id: "chooseSummary",
      group: G.view,
      label: C.chooseSummary,
      keywords: C.chooseSummaryKeywords,
      disabledReason: noTable ?? (activeTable && !activeTable.columns[activeCol] ? WHY.summarySelect : null),
      run: () => openSummaryMenu(),
    },
  ];
  // 行と列を入れ替えた表示のあいだは、値などを変える操作を止める（ほかの理由で使えないときは、その理由のまま）
  // 読み取り専用のテーブルでも、値・行・列を変える操作を止める
  const blocked = activeTable?.group ? GROUP_BLOCKED : READ_ONLY_BLOCKED;
  const viewCommands = transposed
    ? allCommands.map((c) => (TRANSPOSED_BLOCKED.has(c.id) && !c.disabledReason ? { ...c, disabledReason: transposedMessage() } : c))
    : activeTable?.readOnly
      ? allCommands.map((c) => (blocked.has(c.id) && !c.disabledReason ? { ...c, disabledReason: lockMessage } : c))
      : allCommands;
  // 手元のファイルに保存できるブラウザでは、形式は「名前を付けて保存」で選ぶので、ダウンロードは置かない
  return FILE_SAVE ? viewCommands.filter((c) => !c.id.startsWith("download")) : viewCommands;
}
