// 右クリックのメニューの項目（表・クイックアクセスツールバー・左サイドパネルのテーブル一覧）。App が描き直すたびに作り直す

import type { GridMenu } from "../../grid/gridTypes";
import { msg } from "../../shared/i18n";
import type { TableInfo } from "../../shared/protocol";
import type { ActionContext, Setter } from "../actions/context";
import type { columnActions } from "../actions/columns";
import type { filterActions } from "../actions/filter";
import type { fitColumnActions } from "../actions/fitColumns";
import type { rowColumnActions } from "../actions/rowsColumns";
import type { tableActions } from "../actions/tables";
import { many } from "../appText";
import type { MenuItem } from "./ContextMenu";
import { addQuickAccess, moveQuickAccess, quickAccessFull, removeQuickAccess, saveQuickAccess } from "../ribbon/quickAccess";
import { INSERT_SHORTCUT, SHORTCUTS, formatShortcut } from "../commands/shortcuts";

/** 表の右クリックのメニュー（行の番号・列ヘッダー・セル） */
export function gridMenu(
  ctx: ActionContext,
  {
    rowColumns,
    filtering,
    columnOps,
    fitting,
    openValidation,
  }: {
    rowColumns: ReturnType<typeof rowColumnActions>;
    filtering: ReturnType<typeof filterActions>;
    columnOps: ReturnType<typeof columnActions>;
    fitting: ReturnType<typeof fitColumnActions>;
    openValidation: (columnId: string) => void;
  },
) {
  const { activeTable, lockMessage, selection, activeCol, selectedRows, selectedCols, canDeleteRows, canDeleteColumns, selectedColumnIds } = ctx;
  const { insertRows, deleteRows, insertColumns, deleteColumns, decodeUrls } = rowColumns;
  const { filterByCell, clearFilter } = filtering;
  const { toggleHideRepeats } = columnOps;

  /** 右クリックのメニュー。値を変えられないテーブルでは、見る・選ぶ・見た目を変える項目のほかは選べなくし、理由を付ける */
  const menuItems = (menu: GridMenu, showDecode: boolean): MenuItem[] => {
    const items = allMenuItems(menu, showDecode);
    if (!lockMessage) return items;
    const allowed = new Set([msg.commands.filterByCell, msg.app.clearFilterMenu, msg.commands.hideRepeats, msg.commands.showRepeats, msg.commands.freezeColumns, msg.commands.unfreezeColumns, ...(ctx.activeTable?.readOnly ? [msg.commands.fitColumns] : [])]);
    return items.map((item) => (item.kind === "item" && !allowed.has(item.label) ? { ...item, reason: item.reason ?? lockMessage } : item));
  };
  const allMenuItems = (menu: GridMenu, showDecode: boolean): MenuItem[] => {
    const { kind } = menu;
    const rowItems: MenuItem[] = [
      { kind: "item", label: msg.app.insertRowAbove, shortcut: INSERT_SHORTCUT, onSelect: () => void insertRows(true) },
      { kind: "item", label: msg.app.insertRowBelow, shortcut: formatShortcut(SHORTCUTS.addRows), onSelect: () => void insertRows(false) },
    ];
    const columnItems: MenuItem[] = [
      { kind: "item", label: msg.app.insertColumnLeft, shortcut: kind === "column" ? INSERT_SHORTCUT : formatShortcut(SHORTCUTS.addColumnsLeft), onSelect: () => void insertColumns(true) },
      { kind: "item", label: msg.app.insertColumnRight, shortcut: formatShortcut(SHORTCUTS.addColumns), onSelect: () => void insertColumns(false) },
    ];
    const WHY = msg.commands.reasons;
    /** 今の列が、右端のいつも空いている列か */
    const column = activeTable?.columns[activeCol];
    const onEmptyColumn = !column;
    const deleteRowItem: MenuItem = {
      kind: "item",
      label: msg.commands.deleteRows(many(selectedRows)),
      shortcut: formatShortcut(SHORTCUTS.deleteRows),
      danger: true,
      reason: canDeleteRows ? null : WHY.deleteRowsSelect,
      onSelect: deleteRows,
    };
    const deleteColumnItem: MenuItem = {
      kind: "item",
      label: msg.commands.deleteColumns(many(selectedCols)),
      shortcut: formatShortcut(SHORTCUTS.deleteColumns),
      danger: true,
      reason: canDeleteColumns ? null : WHY.deleteColumnsSelect,
      onSelect: () => deleteColumns(selectedColumnIds()),
    };
    const fillItems: MenuItem[] = selectedRows >= 2 && selectedCols > 0
      ? [{ kind: "item", label: msg.commands.fillBlanks, reason: ctx.fillBlanksReason, onSelect: () => void rowColumns.fillBlanks() }]
      : [];
    const decodeItem: MenuItem = { kind: "item", label: msg.commands.decode, title: msg.commands.decodeDescription, reason: ctx.decodeReason, onSelect: () => void decodeUrls() };
    const filterOffItems: MenuItem[] = activeTable?.filter
      ? [{ kind: "item", label: msg.app.clearFilterMenu, onSelect: () => void clearFilter() }]
      : [];
    switch (kind) {
      case "row":
        return [...rowItems, { kind: "separator" }, deleteRowItem];
      case "column": {
        const frozen = activeTable?.frozenColumns ?? 0;
        const freezeItems: MenuItem[] = [];
        if (menu.col + 1 !== frozen) {
          freezeItems.push({
            kind: "item",
            label: msg.commands.freezeColumns,
            ...(menu.col === activeCol ? { shortcut: formatShortcut(SHORTCUTS.freezeColumns) } : {}),
            reason: activeTable?.columns[menu.col] ? null : WHY.freezeSelect,
            onSelect: () => void columnOps.setFrozen(menu.col + 1),
          });
        }
        if (frozen > 0) {
          freezeItems.push({
            kind: "item",
            label: msg.commands.unfreezeColumns,
            ...(columnOps.frozenHere ? { shortcut: formatShortcut(SHORTCUTS.freezeColumns) } : {}),
            onSelect: () => void columnOps.setFrozen(0),
          });
        }
        return [
          ...columnItems,
          { kind: "separator" },
          {
            kind: "item",
            label: column?.hideRepeats ? msg.commands.showRepeats : msg.commands.hideRepeats,
            reason: ctx.groupReason,
            onSelect: () => void toggleHideRepeats(),
          },
          { kind: "item", label: msg.commands.fitColumns, shortcut: formatShortcut(SHORTCUTS.fitColumns), reason: ctx.fitReason, onSelect: fitting.fitSelectedColumns },
          ...freezeItems,
          ...fillItems,
          ...(showDecode ? [decodeItem] : []),
          {
            kind: "item",
            label: msg.validation.menu,
            reason: !column || selectedCols !== 1 ? msg.validation.oneColumn : column.formula !== undefined ? msg.validation.formula : null,
            onSelect: () => column && openValidation(column.id),
          },
          { kind: "separator" },
          deleteColumnItem,
        ];
      }
      case "cell":
        return [
          { kind: "item", label: msg.commands.filterByCell, reason: onEmptyColumn || selection.anchor.row >= (activeTable?.rowCount ?? 0) ? WHY.filterSelectCell : null, onSelect: () => void filterByCell() },
          ...filterOffItems,
          ...fillItems,
          ...(showDecode ? [decodeItem] : []),
          { kind: "separator" },
          ...rowItems,
          ...columnItems,
          { kind: "separator" },
          deleteRowItem,
          deleteColumnItem,
        ];
    }
  };

  return menuItems;
}

/** クイックアクセスツールバーに足す・外す・並べ替える操作と、そのメニュー */
export function quickAccessMenu({
  quickAccess,
  setQuickAccess,
  setError,
}: {
  quickAccess: string[];
  setQuickAccess: Setter<string[]>;
  setError: (text: string | null) => void;
}) {
  const updateQuick = (next: string[]) => {
    setQuickAccess(next);
    saveQuickAccess(next);
  };
  const moveQuick = (id: string, to: number) => updateQuick(moveQuickAccess(quickAccess, id, to));
  const quickMenuItems = (m: { id: string; from: "ribbon" | "quick" }): MenuItem[] => {
    const index = quickAccess.indexOf(m.id);
    if (index < 0) {
      return [
        {
          kind: "item",
          label: msg.app.addToQuickAccess,
          onSelect: () => {
            const next = addQuickAccess(quickAccess, m.id);
            if (next) updateQuick(next);
            else setError(quickAccessFull());
          },
        },
      ];
    }
    const remove: MenuItem = { kind: "item", label: msg.app.removeFromQuickAccess, onSelect: () => updateQuick(removeQuickAccess(quickAccess, m.id)) };
    if (m.from === "ribbon") return [remove];
    return [
      { kind: "item", label: msg.app.moveLeft, reason: index === 0 ? msg.commands.reasons.leftmostButton : null, onSelect: () => moveQuick(m.id, index - 1) },
      { kind: "item", label: msg.app.moveRight, reason: index === quickAccess.length - 1 ? msg.commands.reasons.rightmostButton : null, onSelect: () => moveQuick(m.id, index + 1) },
      { kind: "separator" },
      remove,
    ];
  };

  return { moveQuick, quickMenuItems };
}

/** 左サイドパネルのテーブルのメニュー */
export function tableMenuItems(tableId: string, { tables, tableListOps, groupAction }: { tables: TableInfo[]; groupAction: (target: TableInfo, action: "refresh" | "edit" | "detach") => void; tableListOps: ReturnType<typeof tableActions> }): MenuItem[] {
  const { startTableRename, duplicateTable, toggleReadOnly, moveTable, pickedTableList, deleteTables } = tableListOps;
  const target = tables.find(t => t.id === tableId);
  const missing = tables.some(t => t.id === target?.group?.sourceId) ? null : msg.group.missing;
  const actions: MenuItem[] = target?.group ? [
    { kind: "item", label: msg.group.refresh, reason: missing, onSelect: () => groupAction(target, "refresh") },
    { kind: "item", label: msg.group.edit, reason: missing, onSelect: () => groupAction(target, "edit") },
    { kind: "item", label: msg.group.detach, onSelect: () => groupAction(target, "detach") },
  ] : [
    { kind: "item", label: msg.app.rename, onSelect: () => startTableRename(tableId) },
    {
      kind: "item",
      label: tables.find((t) => t.id === tableId)?.readOnly ? msg.commands.readOnlyOff : msg.commands.readOnlyOn,
      onSelect: () => void toggleReadOnly(tables.find((t) => t.id === tableId) ?? null),
    },
  ];
  return [
    ...actions,
    { kind: "item", label: msg.commands.duplicateTable, reason: tableListOps.tableLimitReason, onSelect: () => void duplicateTable(tableId) },
    { kind: "separator" },
    ...(() => {
      const index = tables.findIndex((t) => t.id === tableId);
      return [
        { kind: "item" as const, label: msg.app.moveUp, shortcut: formatShortcut(SHORTCUTS.moveTableUp), reason: index <= 0 ? msg.commands.reasons.topTable : null, onSelect: () => void moveTable(tableId, index - 1) },
        { kind: "item" as const, label: msg.app.moveDown, shortcut: formatShortcut(SHORTCUTS.moveTableDown), reason: index >= tables.length - 1 ? msg.commands.reasons.bottomTable : null, onSelect: () => void moveTable(tableId, index + 1) },
      ];
    })(),
    { kind: "separator" },
    {
      kind: "item",
      label: pickedTableList(tableId).length > 1 ? msg.commands.deleteTables(pickedTableList(tableId).length) : msg.commands.deleteTable,
      danger: true,
      onSelect: () => deleteTables(pickedTableList(tableId)),
    },
  ];
}
