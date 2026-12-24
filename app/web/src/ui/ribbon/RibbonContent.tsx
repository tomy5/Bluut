// リボンのタブごとの構成（どのまとまりに、どのボタンを並べるか）。ボタンの定義は ribbonItems.ts

import type { ReactNode } from "react";
import { HistoryIcon } from "../components/icons";
import { RibbonDropdown } from "../menus/RibbonDropdown";
import { msg } from "../../shared/i18n";
import { RibbonGroup, type RibbonTab } from "./Ribbon";
import { RibbonCommand, type RibbonItem } from "./RibbonButtons";

export function RibbonContent({
  tab,
  items,
  canWriteInPlace,
  savedFilters,
  samples,
  download,
}: {
  tab: RibbonTab;
  items: Record<string, RibbonItem>;
  /** 手元のファイルに直接保存できるか（できれば「名前を付けて保存」、できなければ「ダウンロード」を置く） */
  canWriteInPlace: boolean;
  /** 「ダウンロード」のメニュー（手元のファイルに直接保存できないときだけ） */
  download: ReactNode;
  savedFilters: ReactNode;
  samples: ReactNode;
}) {
  const R = (id: string) => <RibbonCommand key={id} item={items[id]!} />;
  return (
    <>
      {tab === "file" && (
        <>
          <RibbonGroup label={msg.ribbon.groups.book}>
            {R("newBook")}
            {R("open")}
            {R("importFiles")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.save}>
            {R("save")}
            {canWriteInPlace && R("saveAs")}
            {download}
            <RibbonDropdown icon={<HistoryIcon size={22} />} label={msg.ribbon.groups.history}
              menuLabel={msg.ribbon.groups.history} disabledReason={null}>
              {close => ["addSnapshot", "snapshots", "copyWithoutHistory"].map(id => {
                const item = items[id]!;
                return <RibbonCommand key={id} closeMenu={close}
                  item={id === "snapshots" ? { ...item, label: msg.ribbon.showHistory } : item} />;
              })}
            </RibbonDropdown>
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.samples}>
            {samples}
          </RibbonGroup>
        </>
      )}
      {tab === "actions" && (
        <>
          <RibbonGroup label={msg.ribbon.groups.find}>
            {R("find")}
          </RibbonGroup>
          <RibbonGroup label={msg.commands.groups.filter}>
            {R("advancedFilter")}
            {savedFilters}
          </RibbonGroup>
          <RibbonGroup label={msg.grid.summaryRow}>
            {R("createGroup")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.row}>
            {R("removeDuplicates")}
            {R("promoteHeaders")}
          </RibbonGroup>
        </>
      )}
      {tab === "view" && (
        <>
          <RibbonGroup label={msg.numberFormat}>
            {R("thousands")}
            {R("percent")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.column}>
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
