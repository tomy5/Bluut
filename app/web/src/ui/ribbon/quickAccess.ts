// クイックアクセスツールバー（リボンの下に、よく使う操作のボタンを並べる）と、リボン・左パネルを隠すかどうか。
// どちらもブックごとではなくブラウザに覚えさせる（テーマと同じく localStorage）

import { readPreference } from "../preferences/readPreference";
import type { HealthDots } from "../../grid/gridTypes";
import { msg } from "../../shared/i18n";

/** localStorage のキー */
export const QUICK_ACCESS_KEY = "bluut.quickAccess";
export const RIBBON_COLLAPSED_KEY = "bluut.ribbonCollapsed";
const ACTIVE_BANDS_KEY = "bluut.activeBands";
export const SIDEBAR_COLLAPSED_KEY = "bluut.sidebarCollapsed";

/** 初めて開いたときに入れておくボタン（Excel と同じ） */
export const DEFAULT_QUICK_ACCESS: readonly string[] = ["save", "undo", "redo"];

/** 入れられるボタンの数（ヘッダーに収まるように） */
export const MAX_QUICK_ACCESS = 12;

export const quickAccessFull = (): string => msg.shell.quickAccessFull(MAX_QUICK_ACCESS);

/** 覚えている並びを読む。読めない・壊れているときは初めの並び。known にない操作（なくなった操作など）と重なりは外す */
export function loadQuickAccess(known: (id: string) => boolean, storage: Pick<Storage, "getItem"> | null = safeStorage()): string[] {
  let raw: unknown = null;
  try {
    const text = readPreference(storage, QUICK_ACCESS_KEY);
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
    return readPreference(storage, RIBBON_COLLAPSED_KEY) === "true";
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

export function loadActiveBands(): boolean {
  try {
    return safeStorage()?.getItem(ACTIVE_BANDS_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveActiveBands(enabled: boolean): void {
  try {
    safeStorage()?.setItem(ACTIVE_BANDS_KEY, String(enabled));
  } catch {
    // 保存できなくても現在の画面では切り替えられる
  }
}

/** 左パネルを閉じているか（ディスカッション #109）。読めなければ開いている */
export function loadSidebarCollapsed(storage: Pick<Storage, "getItem"> | null = safeStorage()): boolean {
  try {
    return readPreference(storage, SIDEBAR_COLLAPSED_KEY) === "true";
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

export type ChoiceDetection = { file: boolean; paste: boolean; colors: boolean };
const CHOICE_DETECTION_KEY = "bluut.choiceDetection";

export function loadChoiceDetection(storage: Pick<Storage, "getItem"> | null = safeStorage()): ChoiceDetection {
  try {
    const saved = JSON.parse(storage?.getItem(CHOICE_DETECTION_KEY) ?? "null");
    return { file: saved?.file !== false, paste: saved?.paste === true, colors: saved?.colors !== false };
  } catch {
    return { file: true, paste: false, colors: true };
  }
}

export function saveChoiceDetection(settings: ChoiceDetection): void {
  try {
    safeStorage()?.setItem(CHOICE_DETECTION_KEY, JSON.stringify(settings));
  } catch {
    // 保存できなくても現在の画面では設定を使う。
  }
}

const HEALTH_DOTS_KEY = "bluut.healthDots";

export function loadHealthDots(storage: Pick<Storage, "getItem"> | null = safeStorage()): HealthDots {
  try {
    const saved = JSON.parse(storage?.getItem(HEALTH_DOTS_KEY) ?? "null");
    return { duplicate: saved?.duplicate === true, empty: saved?.empty === true };
  } catch {
    return { duplicate: false, empty: false };
  }
}

export function saveHealthDots(dots: HealthDots): void {
  try {
    safeStorage()?.setItem(HEALTH_DOTS_KEY, JSON.stringify(dots));
  } catch {
    // 保存できない環境でも、この画面では表示を切り替える。
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
