// リボンのタブごとの中身（どのまとまりに、どのボタンを並べるか）。ボタンの定義は ribbonItems.ts

import type { ReactNode } from "react";
import { msg } from "../../shared/i18n";
import { RibbonGroup, type RibbonTab } from "./Ribbon";
import { RibbonCommand, type QuickAccessMenuOpener, type RibbonItem } from "./RibbonButtons";

export function RibbonContent({
  tab,
  items,
  onMenu,
  canWriteInPlace,
  download,
}: {
  tab: RibbonTab;
  items: Record<string, RibbonItem>;
  onMenu: QuickAccessMenuOpener;
  /** 手元のファイルに直接保存できるか（できれば「名前を付けて保存」、できなければ「ダウンロード」を置く） */
  canWriteInPlace: boolean;
  /** 「ダウンロード」のメニュー（手元のファイルに直接保存できないときだけ） */
  download: ReactNode;
}) {
  const R = (id: string) => <RibbonCommand key={id} id={id} item={items[id]!} onMenu={onMenu} />;
  return (
    <>
      {tab === "file" && (
        <>
          <RibbonGroup label={msg.ribbon.groups.book}>
            {R("newBook")}
            {R("open")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.save}>
            {R("save")}
            {canWriteInPlace && R("saveAs")}
            {download}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.history}>
            {R("addSnapshot")}
            {R("snapshots")}
            {R("copyWithoutHistory")}
          </RibbonGroup>
        </>
      )}
      {tab === "home" && (
        <>
          <RibbonGroup label={msg.ribbon.groups.edit}>
            {R("undo")}
            {R("redo")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.clipboard}>
            {R("paste")}
            {R("cut")}
            {R("copy")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.sortFilter}>
            {R("sortMulti")}
            {R("filter")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.find}>
            {R("find")}
          </RibbonGroup>
        </>
      )}
      {tab === "actions" && (
        <>
          <RibbonGroup label={msg.ribbon.groups.row}>
            {R("addRowsAbove")}
            {R("addRows")}
            {R("deleteRows")}
            {R("removeDuplicates")}
            {R("dataCheck")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.column}>
            {R("addColumnsLeft")}
            {R("addColumns")}
            {R("deleteColumns")}
          </RibbonGroup>
        </>
      )}
      {tab === "view" && (
        <>
          <RibbonGroup label={msg.ribbon.groups.numberFormat}>
            {R("thousands")}
            {R("percent")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.column}>
            {R("columnSettings")}
            {R("fitColumns")}
            {R("freezeColumns")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.grouping}>
            {R("hideRepeats")}
            {R("hideRepeatsAll")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.stripes}>
            {R("rowStripes")}
            {R("columnStripes")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.cells}>
            {R("activeBands")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.orientation}>
            {R("transpose")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.panels}>
            {R("sidebar")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.zoom}>
            {R("zoomIn")}
            {R("zoomOut")}
            {R("zoomReset")}
          </RibbonGroup>
        </>
      )}
      {tab === "developer" && (
        <RibbonGroup label={msg.scripts.group}>
          {R("customFunctions")}
          {R("macros")}
        </RibbonGroup>
      )}
      {tab === "help" && (
        <RibbonGroup label={msg.ribbon.groups.help}>
          {R("about")}
          {R("formulaGuide")}
          {R("shortcutList")}
          {R("commandPalette")}
          {R("github")}
          {R("reportBug")}
          {R("version")}
        </RibbonGroup>
      )}
    </>
  );
}
