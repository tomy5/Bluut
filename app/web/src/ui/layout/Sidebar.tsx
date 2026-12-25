// 左サイドパネル（テーブルと、名前付きの定数）

import { useState, type ReactNode, type RefObject } from "react";
import { msg } from "../../shared/i18n";
import type { TableInfo, WorkbookInfo } from "../../shared/protocol";
import type { Setter } from "../actions/context";
import type { PickedTables, tableActions } from "../actions/tables";
import { PanelResizer } from "../components/PanelResizer";
import { ActionButton } from "../components/ActionButton";
import { ConstantIcon, GroupRefreshIcon, GroupTableIcon, LockIcon, PlusIcon, TableIcon } from "../components/icons";
import { TableNameEditor } from "../components/NameEditors";
import { IS_MAC, shortcutTip } from "../commands/shortcuts";

export function Sidebar({ collapsed, children }: { collapsed: boolean; children: ReactNode }) {
  const [width, setWidth] = useState(240);
  return (
    <>
      <aside className={collapsed ? "sidebar collapsed" : "sidebar"} aria-label={msg.app.tablesList}
        style={collapsed ? undefined : { flexBasis: width }}>
        {children}
      </aside>
      {!collapsed && <PanelResizer side="left" width={width} onResize={setWidth} />}
    </>
  );
}

/** テーブルの一覧。押して開く・複数選ぶ・ドラッグで並べ替える・名前を変える・コピーと貼り付け・消す */
export function TableList({
  onImport,
  tables,
  activeId,
  createReason,
  renamingId,
  pickedTables,
  tableDrop,
  suppressTableClick,
  ops,
  onOpen,
  setRenamingId,
  setPickedTables,
  setTableMenu,
  setFocusTableItem,
}: {
  onImport: (files: File[]) => void;
  tables: TableInfo[];
  activeId: string | null;
  /** 新しく足せない理由。足せるなら null */
  createReason: string | null;
  renamingId: string | null;
  pickedTables: PickedTables | null;
  /** ドラッグしているテーブルと、入るすき間 */
  tableDrop: { tableId: string; gap: number | null } | null;
  /** ドラッグのあとの click で、テーブルを切り替えない */
  suppressTableClick: RefObject<boolean>;
  ops: ReturnType<typeof tableActions>;
  onOpen: (tableId: string) => void;
  setRenamingId: Setter<string | null>;
  setPickedTables: Setter<PickedTables | null>;
  setTableMenu: Setter<{ tableId: string; x: number; y: number } | null>;
  setFocusTableItem: Setter<string | null>;
}) {
  const [dropping, setDropping] = useState(false);
  const { createTable, startTableDrag, startTableRename, renameTable, copyTableToClipboard, pasteTableFromClipboard, deleteTables, pickedTableList, pickTableRange } = ops;
  return (
    <div
      className="table-section"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = createReason ? "none" : "copy";
        setDropping(!createReason);
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setDropping(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDropping(false);
        if (!createReason) onImport(Array.from(e.dataTransfer.files));
      }}
    >
      {dropping && <div className="table-import-hint">{msg.app.dropTables}</div>}
      <div className="sidebar-heading">
        <h2><TableIcon />{msg.app.tables}</h2>
        <ActionButton
          name={msg.commands.newTable}
          reason={createReason}
          className="btn icon add-table"
          aria-label={msg.commands.newTable}
          title={shortcutTip("newTable")}
          aria-description={createReason ?? undefined}
          onClick={() => void createTable()}
        >
          <PlusIcon size={14} />
        </ActionButton>
      </div>
      <nav
        className="table-list"
        aria-label={msg.app.tables}
        onPaste={(e) => {
          // 一覧のテーブルにフォーカスがあるときの ⌘V：テーブルとして貼る（表の中の ⌘V はセルに貼る）
          const item = (e.target as HTMLElement).closest<HTMLElement>(".table-item");
          if (!item) return;
          e.preventDefault();
          pasteTableFromClipboard(item.dataset.tableId ?? activeId, e.clipboardData.getData("text/html"), e.clipboardData.getData("text/plain"));
        }}
      >
        {tables.length === 0 ? (
          <p className="sidebar-empty">{msg.app.noTables}</p>
        ) : (
          tables.map((t, i) =>
            t.id === renamingId ? (
              <TableNameEditor
                key={t.id}
                name={t.name}
                active={t.id === activeId}
                onDone={(name, returnFocus) => {
                  setRenamingId(null);
                  if (returnFocus) setFocusTableItem(t.id);
                  if (name !== null) void renameTable(t.id, name);
                }}
              />
            ) : (
              <button
                key={t.id}
                type="button"
                data-table-id={t.id}
                className={`table-item${t.id === activeId ? " active" : ""}${pickedTables?.ids.includes(t.id) ? " picked" : ""}${tableDrop?.tableId === t.id ? " dragging" : ""}${
                  tableDrop?.gap === i ? " drop-before" : ""
                }${tableDrop?.gap === tables.length && i === tables.length - 1 ? " drop-after" : ""}`}
                aria-current={t.id === activeId ? "page" : undefined}
                aria-keyshortcuts="F2"
                onPointerDown={(e) => {
                  if (e.shiftKey || e.metaKey || e.ctrlKey) return;
                  startTableDrag(e, t.id);
                }}
                onClick={(e) => {
                  if (suppressTableClick.current) return;
                  // Safari・Mac の Firefox はボタンをクリックしてもフォーカスを置かないので、自分で置く（続けて Delete・Backspace・↑↓ を使えるように）
                  e.currentTarget.focus();
                  // Shift＋クリック：起点から続けて選ぶ。⌘（Ctrl）＋クリック：1つずつ足す・外す。開いているテーブルは変えない
                  if (e.shiftKey) {
                    pickTableRange(pickedTables?.anchor ?? activeId ?? t.id, t.id);
                    return;
                  }
                  if (e.metaKey || e.ctrlKey) {
                    const ids = pickedTables?.ids ?? (activeId ? [activeId] : []);
                    const next = ids.includes(t.id) ? ids.filter((id) => id !== t.id) : [...ids, t.id];
                    setPickedTables(next.length === 0 ? null : { ids: next, anchor: t.id });
                    return;
                  }
                  setPickedTables(null);
                  onOpen(t.id);
                }}
                onDoubleClick={() => startTableRename(t.id)}
                // 名前は幅に入りきらないと省略されるので、全文を先に出す
                title={`${t.name}\n${msg.app.tableItemHint(IS_MAC ? "⌘" : "Ctrl", IS_MAC)}`}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setTableMenu({ tableId: t.id, x: e.clientX, y: e.clientY });
                }}
                onKeyDown={(e) => {
                  const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
                  if (plain && !e.shiftKey && e.key === "F2" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    startTableRename(t.id);
                    return;
                  }
                  // ↑↓：上下のテーブルを開く。Shift+↑↓：選ぶ範囲を広げる・縮める（開いているテーブルは変えない）
                  if (plain && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                    e.preventDefault();
                    const next = tables[i + (e.key === "ArrowUp" ? -1 : 1)];
                    if (!next) return;
                    if (e.shiftKey) {
                      pickTableRange(pickedTables?.anchor ?? t.id, next.id);
                    } else {
                      setPickedTables(null);
                      onOpen(next.id);
                    }
                    setFocusTableItem(next.id);
                    return;
                  }
                  // Delete・Backspace：選んでいるテーブルを（確かめてから）消す
                  if (plain && !e.shiftKey && (e.key === "Delete" || e.key === "Backspace")) {
                    e.preventDefault();
                    deleteTables(pickedTableList(t.id));
                    return;
                  }
                  if (e.key === "Escape" && pickedTables) {
                    e.preventDefault();
                    setPickedTables(null);
                    return;
                  }
                  // ⌘C：テーブルをまるごとコピーする
                  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "c") {
                    e.preventDefault();
                    copyTableToClipboard(t);
                    return;
                  }
                  // キーボードでも開ける（メニューキー、Shift+F10）
                  if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
                  e.preventDefault();
                  const box = e.currentTarget.getBoundingClientRect();
                  setTableMenu({ tableId: t.id, x: box.left + 16, y: box.bottom });
                }}
              >
                <span className="table-name">{t.name}</span>
                {t.group ? (
                  <span className="table-lock" title={t.groupStale ? msg.group.stale : msg.grid.summaryRow} data-testid={t.groupStale ? "group-stale" : "group-current"}>
                    {t.groupStale ? <GroupRefreshIcon size={16} /> : <GroupTableIcon size={15} />}
                  </span>
                ) : t.readOnly && (
                  <span className="table-lock" title={msg.app.readOnlyLock} aria-label={msg.app.readOnly} data-testid="table-lock">
                    <LockIcon size={12} />
                  </span>
                )}
              </button>
            ),
          )
        )}
      </nav>
    </div>
  );
}

/** 定数の一覧。押すと右に設定を開く */
export function ConstantList({
  constants,
  openedId,
  createReason,
  onAdd,
  onOpen,
}: {
  constants: WorkbookInfo["constants"];
  /** 設定を開いている定数 */
  openedId: string | null;
  /** 新しく足せない理由。足せるなら null */
  createReason: string | null;
  onAdd: () => void;
  onOpen: (constantId: string) => void;
}) {
  return (
    <section className="constant-list" aria-label={msg.app.constants}>
      <div className="sidebar-heading">
        <h2><ConstantIcon />{msg.app.constants}</h2>
        <ActionButton
          name={msg.app.newConstant}
          reason={createReason}
          className="btn icon add-constant"
          aria-label={msg.app.newConstant}
          title={shortcutTip("newConstant")}
          aria-description={createReason ?? msg.app.newConstantTitle}
          onClick={onAdd}
        >
          <PlusIcon size={14} />
        </ActionButton>
      </div>
      {constants.map((c) => (
        <button
          key={c.id}
          type="button"
          data-constant-id={c.id}
          className={`constant-item${openedId === c.id ? " active" : ""}`}
          title={[c.display ? msg.app.labeled(c.name, c.display) : c.name, msg.app.constantHint(c.name), c.memo].filter(Boolean).join("\n")}
          onClick={() => onOpen(c.id)}
        >
          <span className="constant-name">{c.name}</span>
          {c.display && <span className="constant-value">{c.display}</span>}
        </button>
      ))}
    </section>
  );
}
