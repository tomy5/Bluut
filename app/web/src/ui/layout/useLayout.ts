import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from "react";
import type { GridView } from "../../grid/GridView";
import { loadPalette, savePalette, type Palette } from "../preferences/palettes";
import { applyColorSchemeToPage, loadColorScheme, saveColorScheme, type ColorScheme } from "../preferences/colorScheme";
import { loadKeepBlankRows, saveKeepBlankRows, loadChoiceDetection, saveChoiceDetection, loadHealthDots, saveHealthDots, loadActiveBands, saveActiveBands, loadRibbonCollapsed, loadSidebarCollapsed, saveRibbonCollapsed, saveSidebarCollapsed } from "../preferences/viewSettings";
import type { RibbonTab } from "../ribbon/Ribbon";

export function useLayout(grid: RefObject<GridView | null>) {
  const [ribbonTab, setRibbonTab] = useState<RibbonTab>("actions");
  /** リボンを隠しているか（タブの行だけを出す）。ブラウザに覚えさせる */
  const [ribbonCollapsed, setRibbonCollapsed] = useState(() => loadRibbonCollapsed());
  const toggleRibbon = useCallback(() => setRibbonCollapsed((c) => !c), []);
  useEffect(() => saveRibbonCollapsed(ribbonCollapsed), [ribbonCollapsed]);
  const [keepBlankRows, setKeepBlankRows] = useState(loadKeepBlankRows);
  useEffect(() => saveKeepBlankRows(keepBlankRows), [keepBlankRows]);
  const [choiceDetection, setChoiceDetection] = useState(loadChoiceDetection);
  useEffect(() => saveChoiceDetection(choiceDetection), [choiceDetection]);
  const [healthDots, setHealthDots] = useState(loadHealthDots);
  useEffect(() => saveHealthDots(healthDots), [healthDots]);
  const [activeBands, setActiveBands] = useState(loadActiveBands);
  useEffect(() => saveActiveBands(activeBands), [activeBands]);
  // 狭い画面で自動的に閉じても通常幅での開閉設定は上書きしない。
  const [narrow] = useState(() => window.matchMedia("(max-width: 600px)"));
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => narrow.matches || loadSidebarCollapsed());
  useEffect(() => {
    const resize = () => setSidebarCollapsed(narrow.matches || loadSidebarCollapsed());
    narrow.addEventListener("change", resize);
    return () => narrow.removeEventListener("change", resize);
  }, [narrow]);
  useEffect(() => {
    if (!narrow.matches) saveSidebarCollapsed(sidebarCollapsed);
  }, [narrow, sidebarCollapsed]);
  const toggleSidebar = useCallback(() => setSidebarCollapsed((c) => !c), []);
  /** 表の表示倍率（1 = 100%） */
  const [zoom, setZoom] = useState(1);
  /** テーマ（ライト・ダーク） */
  const [colorScheme, setColorScheme] = useState<ColorScheme>(loadColorScheme);
  const [palette, setPalette] = useState(loadPalette);
  const choosePalette = (next: Palette) => {
    setPalette(next);
    savePalette(next);
  };
  useLayoutEffect(() => {
    applyColorSchemeToPage(colorScheme, palette);
    grid.current?.redraw();
  }, [colorScheme, palette, grid]);
  const toggleColorScheme = () => {
    const next: ColorScheme = colorScheme === "dark" ? "light" : "dark";
    setColorScheme(next);
    saveColorScheme(next);
  };

  return {
    ribbonTab, setRibbonTab, ribbonCollapsed, toggleRibbon,
    keepBlankRows, setKeepBlankRows, choiceDetection, setChoiceDetection, healthDots, setHealthDots, activeBands, setActiveBands, sidebarCollapsed, toggleSidebar,
    zoom, setZoom, colorScheme, toggleColorScheme, palette, choosePalette,
  };
}
