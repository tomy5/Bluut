// リボンのタブごとの構成（どのまとまりに、どのボタンを並べるか）。ボタンの定義は ribbonItems.ts

import type { ReactNode } from "react";
import type { HealthDots } from "../../grid/gridTypes";
import type { ChoiceDetection } from "./quickAccess";
import { DetectChoicesIcon, HealthDotsIcon } from "../components/icons";
import { RibbonDropdown } from "../menus/RibbonDropdown";
import { msg } from "../../shared/i18n";
import { RibbonGroup, type RibbonTab } from "./Ribbon";
import { RibbonCommand, type QuickAccessMenuOpener, type RibbonItem } from "./RibbonButtons";

export function RibbonContent({
  tab,
  choiceDetection, onToggleDetection,
  recoveryEnabled, hasRecovery, onRecovery,
  healthDots, onToggleDot,
  items,
  onMenu,
  canWriteInPlace,
  savedFilters,
  samples,
  download,
}: {
  tab: RibbonTab;
  choiceDetection: ChoiceDetection;
  onToggleDetection: (key: keyof ChoiceDetection) => void;
  recoveryEnabled: boolean;
  hasRecovery: boolean;
  onRecovery: (action: "toggle" | "restore" | "delete") => void;
  healthDots: HealthDots;
  onToggleDot: (key: keyof HealthDots) => void;
  items: Record<string, RibbonItem>;
  onMenu: QuickAccessMenuOpener;
  /** 手元のファイルに直接保存できるか（できれば「名前を付けて保存」、できなければ「ダウンロード」を置く） */
  canWriteInPlace: boolean;
  /** 「ダウンロード」のメニュー（手元のファイルに直接保存できないときだけ） */
  download: ReactNode;
  savedFilters: ReactNode;
  samples: ReactNode;
}) {
  const R = (id: string) => <RibbonCommand key={id} id={id} item={items[id]!} onMenu={onMenu} />;
  return (
    <>
      {tab === "file" && (
        <>
          <RibbonGroup label={msg.ribbon.groups.book}>
            {R("newBook")}
            {R("open")}
            {R("importFiles")}
            <RibbonDropdown<keyof ChoiceDetection>
              icon={<DetectChoicesIcon size={22} />}
              label={msg.ribbon.detect}
              menuLabel={msg.ribbon.detect}
              disabledReason={null}
              options={[
                { value: "file", title: msg.ribbon.detectOnOpen, checked: choiceDetection.file },
                { value: "paste", title: msg.ribbon.detectOnPaste, checked: choiceDetection.paste },
                { value: "colors", title: msg.ribbon.autoChoiceColors, checked: choiceDetection.colors },
              ]}
              onChoose={onToggleDetection}
            />
            <RibbonDropdown
              icon={
                <svg className="icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 2 4 5v6c0 5 3 8.5 8 11 5-2.5 8-6 8-11V5Z" />
                  <path d="M9 10a3.5 3.5 0 1 1 0 4M9 7.5V10h2.5" />
                </svg>
              }
              label={msg.recovery.label}
              menuLabel={msg.recovery.label}
              disabledReason={null}
              options={[
                { value: "toggle", title: msg.recovery.toggle, checked: recoveryEnabled },
                { value: "restore", title: msg.recovery.restore, disabled: !hasRecovery },
                { value: "delete", title: msg.recovery.delete, disabled: !hasRecovery },
              ]}
              onChoose={onRecovery}
            />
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
          <RibbonGroup label={msg.ribbon.groups.samples}>
            {samples}
          </RibbonGroup>
        </>
      )}
      {tab === "actions" && (
        <>
          <RibbonGroup label={msg.ribbon.groups.edit}>
            {R("undo")}
            {R("redo")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.find}>
            {R("find")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.row}>
            {R("removeDuplicates")}
            {R("promoteHeaders")}
          </RibbonGroup>
          <RibbonGroup label={msg.commands.groups.filter}>
            {R("advancedFilter")}
            {savedFilters}
          </RibbonGroup>
          <RibbonGroup label={msg.grid.summaryRow}>
            {R("createGroup")}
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
            {R("fitColumns")}
            {R("freezeColumns")}
            {R("hideRepeatsAll")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.stripes}>
            {R("rowStripes")}
            {R("columnStripes")}
          </RibbonGroup>
          <RibbonGroup label={msg.ribbon.groups.cells}>
            {R("activeBands")}
            <RibbonDropdown<keyof HealthDots>
              icon={<HealthDotsIcon size={22} />}
              label={msg.dataCheck.name}
              menuLabel={msg.dataCheck.name}
              disabledReason={null}
              options={[
                { value: "duplicate", title: msg.filter.kinds.duplicated, checked: healthDots.duplicate },
                { value: "empty", title: msg.filter.kinds.empty, checked: healthDots.empty },
              ]}
              onChoose={onToggleDot}
            />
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
