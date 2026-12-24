// リボンのボタンの定義（どの操作に、どのアイコン・短い名前・押された見た目を付けるか）。

import { msg } from "../../shared/i18n";
import type { WorkbookInfo } from "../../shared/protocol";
import type { ActionContext } from "../actions/context";
import type { Command } from "../commands/commandSearch";
import {
  BugIcon,
  CommandPaletteIcon,
  GitHubIcon,
  ColumnStripesIcon,
  FilterIcon,
  FormulaGuideIcon,
  HideRepeatsAllIcon,
  InfoIcon,
  KeyboardIcon,
  NewBookIcon,
  ImportIcon,
  GroupTableIcon,
  OpenIcon,
  PercentIcon,
  RedoIcon,
  RemoveDuplicatesIcon,
  PromoteHeadersIcon,
  CustomFunctionsIcon,
  MacrosIcon,
  HistoryIcon,
  SnapshotIcon,
  CopyWithoutHistoryIcon,
  ActiveBandsIcon,
  RowStripesIcon,
  SaveAsIcon,
  SaveIcon,
  SearchIcon,
  ThousandsIcon,
  TransposeIcon,
  UndoIcon,
  VersionIcon,
} from "../components/icons";
import type { RibbonItem } from "./RibbonButtons";

export function createRibbonItems(
  cmd: (id: string) => Command,
  {
    ctx,
    workbook,
    FILE_SAVE,
    activeBands,
    transposed,
    allHideRepeats,
  }: {
    ctx: ActionContext;
    workbook: WorkbookInfo;
    FILE_SAVE: boolean;
    activeBands: boolean;
    transposed: boolean;
    allHideRepeats: boolean;
  },
): Record<string, RibbonItem> {
  const { activeTable, activeCol } = ctx;
  return {
    newBook: { command: cmd("newBook"), icon: NewBookIcon },
    importFiles: { command: cmd("importFiles"), icon: ImportIcon },
    open: { command: cmd("open"), icon: OpenIcon },
    save: {
      command: cmd("save"),
      icon: SaveIcon,
      title: FILE_SAVE ? (workbook.hasScripts ? msg.scripts.saveFormat : msg.ribbon.saveTitle) : msg.ribbon.downloadBluutTitle,
    },
    saveAs: {
      command: cmd("saveAs"),
      icon: SaveAsIcon,
      title: FILE_SAVE ? msg.ribbon.saveAsTitle : msg.ribbon.downloadTitle,
    },
    undo: { command: cmd("undo"), icon: UndoIcon },
    redo: { command: cmd("redo"), icon: RedoIcon },
    find: { command: cmd("find"), icon: SearchIcon, title: msg.ribbon.findTitle },
    removeDuplicates: {
      command: cmd("removeDuplicates"),
      icon: RemoveDuplicatesIcon,
      label: msg.ribbon.removeDuplicates,
      title: msg.ribbon.removeDuplicatesTitle,
    },
    customFunctions: { command: cmd("customFunctions"), icon: CustomFunctionsIcon, title: msg.scripts.functionTitle },
    macros: { command: cmd("macros"), icon: MacrosIcon, title: msg.scripts.macroTitle },
    advancedFilter: { command: cmd("advancedFilter"), icon: FilterIcon },
    createGroup: { command: cmd("createGroup"), icon: GroupTableIcon },
    promoteHeaders: { command: cmd("promoteHeaders"), icon: PromoteHeadersIcon },
    addSnapshot: { command: cmd("addSnapshot"), icon: SnapshotIcon, label: msg.ribbon.addSnapshot, title: msg.ribbon.addSnapshotTitle },
    snapshots: { command: cmd("snapshots"), icon: HistoryIcon, label: msg.ribbon.snapshots, title: msg.ribbon.snapshotsTitle },
    copyWithoutHistory: { command: cmd("copyWithoutHistory"), icon: CopyWithoutHistoryIcon, label: msg.ribbon.copyWithoutHistory, title: msg.ribbon.copyWithoutHistoryTitle },
    thousands: {
      command: cmd("thousands"),
      icon: ThousandsIcon,
      label: msg.ribbon.thousands,
      title: msg.ribbon.thousandsTitle,
      pressed: activeTable?.columns[activeCol]?.type === "number" && !!activeTable.columns[activeCol]!.format.thousands,
    },
    percent: {
      command: cmd("percent"),
      icon: PercentIcon,
      label: msg.ribbon.percent,
      title: msg.ribbon.percentTitle,
      pressed: activeTable?.columns[activeCol]?.type === "number" && !!activeTable.columns[activeCol]!.format.percent,
    },
    hideRepeatsAll: {
      command: cmd("hideRepeatsAll"),
      icon: HideRepeatsAllIcon,
      label: msg.ribbon.hideRepeatsAll,
      title: msg.ribbon.hideRepeatsAllTitle,
      pressed: allHideRepeats,
    },
    transpose: {
      command: cmd("transpose"),
      icon: TransposeIcon,
      label: msg.ribbon.transpose,
      title: msg.ribbon.transposeTitle,
      pressed: transposed,
    },
    activeBands: { command: cmd("activeBands"), icon: ActiveBandsIcon, pressed: activeBands },
    rowStripes: { command: cmd("rowStripes"), icon: RowStripesIcon, label: msg.ribbon.rowStripes, pressed: !!activeTable?.rowStripes },
    columnStripes: { command: cmd("columnStripes"), icon: ColumnStripesIcon, label: msg.ribbon.columnStripes, pressed: !!activeTable?.columnStripes },
    about: { command: cmd("about"), icon: InfoIcon },
    version: { command: cmd("version"), icon: VersionIcon },
    shortcutList: { command: cmd("shortcutList"), icon: KeyboardIcon, label: msg.ribbon.shortcutList },
    formulaGuide: { command: cmd("formulaGuide"), icon: FormulaGuideIcon },
    commandPalette: { command: cmd("commandPalette"), icon: CommandPaletteIcon, title: msg.ribbon.commandPaletteTitle },
    github: { command: cmd("github"), icon: GitHubIcon, title: msg.ribbon.githubTitle, label: "GitHub" },
    reportBug: { command: cmd("reportBug"), icon: BugIcon, title: msg.ribbon.reportBugTitle },
  };
}
