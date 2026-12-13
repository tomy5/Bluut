import { describe, expect, it } from "vitest";
import {
  DEFAULT_QUICK_ACCESS,
  MAX_QUICK_ACCESS,
  QUICK_ACCESS_KEY,
  addQuickAccess,
  loadQuickAccess,
  loadRibbonCollapsed,
  moveQuickAccess,
  removeQuickAccess,
  saveQuickAccess,
  saveRibbonCollapsed,
  loadSidebarCollapsed,
  saveSidebarCollapsed,
  SIDEBAR_COLLAPSED_KEY,
  loadPanelCollapsed,
  savePanelCollapsed,
  loadPanelTab,
  savePanelTab,
  PANEL_TAB_KEY,
  PANEL_COLLAPSED_KEY,
} from "./quickAccess";

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

const all = () => true;

describe("loadQuickAccess", () => {
  it("覚えていなければ、保存・元に戻す・やり直す", () => {
    expect(loadQuickAccess(all, memory())).toEqual([...DEFAULT_QUICK_ACCESS]);
    expect(DEFAULT_QUICK_ACCESS).toEqual(["save", "undo", "redo"]);
  });

  it("覚えた並びを読む。空にしたものは空のまま", () => {
    expect(loadQuickAccess(all, memory({ [QUICK_ACCESS_KEY]: '["copy","save"]' }))).toEqual(["copy", "save"]);
    expect(loadQuickAccess(all, memory({ [QUICK_ACCESS_KEY]: "[]" }))).toEqual([]);
  });

  it("壊れた値・知らない操作・重なり・上限を超えた分は外す", () => {
    expect(loadQuickAccess(all, memory({ [QUICK_ACCESS_KEY]: "{壊れた" }))).toEqual([...DEFAULT_QUICK_ACCESS]);
    expect(loadQuickAccess(all, memory({ [QUICK_ACCESS_KEY]: '{"a":1}' }))).toEqual([...DEFAULT_QUICK_ACCESS]);
    expect(loadQuickAccess((id) => id !== "gone", memory({ [QUICK_ACCESS_KEY]: '["gone","copy",1,"copy"]' }))).toEqual(["copy"]);
    const many = Array.from({ length: 20 }, (_, i) => `c${i}`);
    expect(loadQuickAccess(all, memory({ [QUICK_ACCESS_KEY]: JSON.stringify(many) }))).toHaveLength(MAX_QUICK_ACCESS);
  });

  it("書いたものを読み戻せる", () => {
    const s = memory();
    saveQuickAccess(["find", "copy"], s);
    expect(loadQuickAccess(all, s)).toEqual(["find", "copy"]);
  });
});

describe("足す・外す・移す", () => {
  it("足すと右端に入り、すでにあれば変わらない。いっぱいなら足せない", () => {
    expect(addQuickAccess(["save"], "copy")).toEqual(["save", "copy"]);
    expect(addQuickAccess(["save", "copy"], "save")).toEqual(["save", "copy"]);
    const full = Array.from({ length: MAX_QUICK_ACCESS }, (_, i) => `c${i}`);
    expect(addQuickAccess(full, "save")).toBeNull();
  });

  it("外す", () => {
    expect(removeQuickAccess(["save", "undo", "redo"], "undo")).toEqual(["save", "redo"]);
    expect(removeQuickAccess(["save"], "copy")).toEqual(["save"]);
  });

  it("移す。範囲の外は端に寄せる", () => {
    expect(moveQuickAccess(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"]);
    expect(moveQuickAccess(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    expect(moveQuickAccess(["a", "b", "c"], "b", 0)).toEqual(["b", "a", "c"]);
    expect(moveQuickAccess(["a", "b", "c"], "b", 99)).toEqual(["a", "c", "b"]);
    expect(moveQuickAccess(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveQuickAccess(["a", "b"], "x", 0)).toEqual(["a", "b"]);
  });
});

describe("リボンを隠すか", () => {
  it("覚えていなければ隠さない。書いたものを読み戻せる", () => {
    const s = memory();
    expect(loadRibbonCollapsed(s)).toBe(false);
    saveRibbonCollapsed(true, s);
    expect(loadRibbonCollapsed(s)).toBe(true);
    saveRibbonCollapsed(false, s);
    expect(loadRibbonCollapsed(s)).toBe(false);
  });
});

describe("左パネルを閉じるか", () => {
  it("初めは開いている。閉じたことを覚え、開けば戻る。覚えられない・読めないときは開いている", () => {
    const s = memory();
    expect(loadSidebarCollapsed(s)).toBe(false);
    saveSidebarCollapsed(true, s);
    expect(s.data.get(SIDEBAR_COLLAPSED_KEY)).toBe("true");
    expect(loadSidebarCollapsed(s)).toBe(true);
    saveSidebarCollapsed(false, s);
    expect(loadSidebarCollapsed(s)).toBe(false);
    const broken = { getItem: () => { throw new Error("読めない"); }, setItem: () => { throw new Error("書けない"); } };
    expect(loadSidebarCollapsed(broken)).toBe(false);
    expect(() => saveSidebarCollapsed(true, broken)).not.toThrow();
  });
});

describe("右パネルを畳むか", () => {
  it("初めは畳んでおく。開いたことを左パネルとは別のキーに覚える。読めなければ畳んでおく", () => {
    const s = memory();
    expect(loadPanelCollapsed(s)).toBe(true);
    savePanelCollapsed(false, s);
    expect(s.data.get(PANEL_COLLAPSED_KEY)).toBe("false");
    expect(loadPanelCollapsed(s)).toBe(false);
    expect(loadSidebarCollapsed(s)).toBe(false);
    savePanelCollapsed(true, s);
    expect(loadPanelCollapsed(s)).toBe(true);
    const broken = { getItem: () => { throw new Error("読めない"); }, setItem: () => { throw new Error("書けない"); } };
    expect(loadPanelCollapsed(broken)).toBe(true);
  });

  it("選んでいたタブは「列の設定」か「全文」だけを覚える。初めと、知らない値のときは「列の設定」", () => {
    const s = memory();
    expect(loadPanelTab(s)).toBe("column");
    savePanelTab("text", s);
    expect(s.data.get(PANEL_TAB_KEY)).toBe("text");
    expect(loadPanelTab(s)).toBe("text");
    s.data.set(PANEL_TAB_KEY, "constant");
    expect(loadPanelTab(s)).toBe("column");
    const broken = { getItem: () => { throw new Error("読めない"); }, setItem: () => { throw new Error("書けない"); } };
    expect(loadPanelTab(broken)).toBe("column");
    expect(() => savePanelTab("text", broken)).not.toThrow();
  });
});
