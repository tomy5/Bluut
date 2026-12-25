import { readPreference } from "./readPreference";
import type { HealthDots } from "../../grid/gridTypes";

/** localStorage のキー */
export const RIBBON_COLLAPSED_KEY = "bluut.ribbonCollapsed";
const KEEP_BLANK_ROWS_KEY = "bluut.keepBlankRows";
const ACTIVE_BANDS_KEY = "bluut.activeBands";
export const SIDEBAR_COLLAPSED_KEY = "bluut.sidebarCollapsed";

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

export function loadKeepBlankRows(): boolean {
  try {
    return safeStorage()?.getItem(KEEP_BLANK_ROWS_KEY) === "true";
  } catch {
    return false;
  }
}

export function saveKeepBlankRows(enabled: boolean): void {
  try {
    safeStorage()?.setItem(KEEP_BLANK_ROWS_KEY, String(enabled));
  } catch {
    // 設定を記録できない場合も現在の画面では有効にする。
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

/** 左サイドパネルを閉じているか。読めなければ開いている */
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
