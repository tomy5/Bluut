// クイックアクセスツールバー（リボンの下に、よく使う操作のボタンを並べる）と、リボン・左パネルを隠すかどうか。
// どちらもブックごとではなくブラウザに覚えさせる（テーマと同じく localStorage）

import { msg } from "../../shared/i18n";

/** localStorage のキー */
export const QUICK_ACCESS_KEY = "frogel.quickAccess";
export const RIBBON_COLLAPSED_KEY = "frogel.ribbonCollapsed";
export const SIDEBAR_COLLAPSED_KEY = "frogel.sidebarCollapsed";
export const PANEL_COLLAPSED_KEY = "frogel.panelCollapsed";
export const PANEL_TAB_KEY = "frogel.panelTab";

/** 初めて開いたときに入れておくボタン（Excel と同じ） */
export const DEFAULT_QUICK_ACCESS: readonly string[] = ["save", "undo", "redo"];

/** 入れられるボタンの数（上の帯に収まるように） */
export const MAX_QUICK_ACCESS = 12;

export const quickAccessFull = (): string => msg.shell.quickAccessFull(MAX_QUICK_ACCESS);

/** 覚えている並びを読む。読めない・壊れているときは初めの並び。known にない操作（なくなった操作など）と重なりは外す */
export function loadQuickAccess(known: (id: string) => boolean, storage: Pick<Storage, "getItem"> | null = safeStorage()): string[] {
  let raw: unknown = null;
  try {
    const text = storage?.getItem(QUICK_ACCESS_KEY);
    raw = text == null ? null : JSON.parse(text);
  } catch {
    raw = null;
  }
  const list = Array.isArray(raw) ? raw : DEFAULT_QUICK_ACCESS;
  const out: string[] = [];
  for (const id of list) {
    if (typeof id !== "string" || !known(id) || out.includes(id)) continue;
    out.push(id);
    if (out.length === MAX_QUICK_ACCESS) break;
  }
  return out;
}

export function saveQuickAccess(ids: readonly string[], storage: Pick<Storage, "setItem"> | null = safeStorage()): void {
  try {
    storage?.setItem(QUICK_ACCESS_KEY, JSON.stringify(ids));
  } catch {
    // 覚えられなくても、今の画面では使える
  }
}

/** 右端に足す。すでにあれば何もしない。いっぱいなら null（足せない） */
export function addQuickAccess(ids: readonly string[], id: string): string[] | null {
  if (ids.includes(id)) return [...ids];
  if (ids.length >= MAX_QUICK_ACCESS) return null;
  return [...ids, id];
}

export function removeQuickAccess(ids: readonly string[], id: string): string[] {
  return ids.filter((x) => x !== id);
}

/** id を to 番目（動かしたあとの位置）へ移す。範囲の外は端に寄せる */
export function moveQuickAccess(ids: readonly string[], id: string, to: number): string[] {
  const from = ids.indexOf(id);
  if (from < 0) return [...ids];
  const rest = ids.filter((x) => x !== id);
  const at = Math.max(0, Math.min(rest.length, to));
  rest.splice(at, 0, id);
  return rest;
}

export function loadRibbonCollapsed(storage: Pick<Storage, "getItem"> | null = safeStorage()): boolean {
  try {
    return storage?.getItem(RIBBON_COLLAPSED_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveRibbonCollapsed(collapsed: boolean, storage: Pick<Storage, "setItem"> | null = safeStorage()): void {
  try {
    storage?.setItem(RIBBON_COLLAPSED_KEY, String(collapsed));
  } catch {
    // 覚えられなくても、今の画面では使える
  }
}

/** 左パネルを閉じているか（ディスカッション #109）。読めなければ開いている */
export function loadSidebarCollapsed(storage: Pick<Storage, "getItem"> | null = safeStorage()): boolean {
  try {
    return storage?.getItem(SIDEBAR_COLLAPSED_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveSidebarCollapsed(collapsed: boolean, storage: Pick<Storage, "setItem"> | null = safeStorage()): void {
  try {
    storage?.setItem(SIDEBAR_COLLAPSED_KEY, String(collapsed));
  } catch {
    // 覚えられなくても、今の画面では使える
  }
}

/**
 * 右パネル（列の設定・全文・定数）を畳んでいるか（ディスカッション #109）。初めは畳んでおく（使わない人の表を狭くしないため）。
 * 開いたことを覚えていれば開く。読めなければ畳んでおく
 */
export function loadPanelCollapsed(storage: Pick<Storage, "getItem"> | null = safeStorage()): boolean {
  try {
    return storage?.getItem(PANEL_COLLAPSED_KEY) !== "false";
  } catch {
    return true;
  }
}

export function savePanelCollapsed(collapsed: boolean, storage: Pick<Storage, "setItem"> | null = safeStorage()): void {
  try {
    storage?.setItem(PANEL_COLLAPSED_KEY, String(collapsed));
  } catch {
    // 覚えられなくても、今の画面では使える
  }
}

/** 右パネルで選んでいたタブ。覚えるのは「列の設定」と「全文」だけ（定数のタブは、定数を開いているあいだだけ出すため） */
export type PanelTab = "column" | "text";

export function loadPanelTab(storage: Pick<Storage, "getItem"> | null = safeStorage()): PanelTab {
  try {
    return storage?.getItem(PANEL_TAB_KEY) === "text" ? "text" : "column";
  } catch {
    return "column";
  }
}

export function savePanelTab(tab: PanelTab, storage: Pick<Storage, "setItem"> | null = safeStorage()): void {
  try {
    storage?.setItem(PANEL_TAB_KEY, tab);
  } catch {
    // 覚えられなくても、今の画面では使える
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
