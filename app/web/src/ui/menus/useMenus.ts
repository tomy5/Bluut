import { useCallback, useState, type RefObject } from "react";
import type { GridView } from "../../grid/GridView";
import type { ContextMenuKind } from "../../grid/gridTypes";
import type { ColumnPopover } from "../actions/filter";
import type { SummaryPreview } from "../actions/summary";

export function useMenus(grid: RefObject<GridView | null>) {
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
  const [rename, setRename] = useState<{ id: string; text: string | undefined } | null>(null);
  const setRenamingColumn = (id: string | null, text?: string) => setRename(id === null ? null : { id, text });
  /** クイックアクセスツールバーに足す・外すメニュー */
  const [quickMenu, setQuickMenu] = useState<{ id: string; x: number; y: number; from: "ribbon" | "quick" } | null>(null);
  const [checkMenu, setCheckMenu] = useState<(ColumnPopover & { tableId: string }) | null>(null);
  /** 開いている絞り込みの欄（どの列か、どこに出すか） */
  const [filterOpen, setFilterOpen] = useState<ColumnPopover | null>(null);
  /** 開いている型のメニュー（列ヘッダーのデータ型アイコンを押したとき） */
  const [typeMenu, setTypeMenu] = useState<ColumnPopover | null>(null);
  const closeCheck = useCallback(() => {
    setCheckMenu(null);
    grid.current?.focus();
  }, [grid]);
  /**
   * 値を変えるメニュー（型・列名の入力）を閉じる。右パネルを閉じずに変更できない理由を出す
   */
  const closeEditingPanels = () => {
    setMenu(null);
    setTypeMenu(null);
    setRenamingColumn(null);
  };

  const closeTableMenu = useCallback(() => setTableMenu(null), []);

  const closeMenu = useCallback(() => {
    setMenu(null);
    grid.current?.focus();
  }, [grid]);


  return {
    menu, setMenu, closeMenu, tableMenu, setTableMenu, closeTableMenu,
    summaryMenu, setSummaryMenu, summaryPreview, setSummaryPreview,
    renamingId, setRenamingId, renamingColumn: rename?.id ?? null, initialColumnName: rename?.text, setRenamingColumn,
    quickMenu, setQuickMenu, checkMenu, setCheckMenu, closeCheck,
    filterOpen, setFilterOpen, typeMenu, setTypeMenu, closeEditingPanels,
  };
}
