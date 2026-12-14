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
  RIBBON_COLLAPSED_KEY,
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
    expect(loadQuickAccess(all, memory({ [QUICK_ACCESS_KEY]: JSON.stringify(many) }))).toEqual(many.slice(0, MAX_QUICK_ACCESS));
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

const broken = {
  getItem: () => { throw new Error("読めない"); },
  setItem: () => { throw new Error("書けない"); },
};

describe("リボンと左右のパネルの表示状態", () => {
  it.each([
    ["リボン", RIBBON_COLLAPSED_KEY, loadRibbonCollapsed, saveRibbonCollapsed, false],
    ["左パネル", SIDEBAR_COLLAPSED_KEY, loadSidebarCollapsed, saveSidebarCollapsed, false],
    ["右パネル", PANEL_COLLAPSED_KEY, loadPanelCollapsed, savePanelCollapsed, true],
  ] as const)("%s は開閉を覚え、設定を読めないときは初期状態を使う", (_, key, load, save, initial) => {
    const s = memory();
    expect(load(s)).toBe(initial);
    save(!initial, s);
    expect(s.data.get(key)).toBe(String(!initial));
    expect(load(s)).toBe(!initial);
    save(initial, s);
    expect(load(s)).toBe(initial);
    expect(load(broken)).toBe(initial);
    expect(() => save(!initial, broken)).not.toThrow();
  });

  it("右パネルの開閉で左パネルとリボンの表示状態が変わらない", () => {
    const s = memory();
    savePanelCollapsed(false, s);
    expect(loadSidebarCollapsed(s)).toBe(false);
    saveSidebarCollapsed(true, s);
    saveRibbonCollapsed(true, s);
    savePanelCollapsed(false, s);
    expect(loadSidebarCollapsed(s)).toBe(true);
    expect(loadRibbonCollapsed(s)).toBe(true);
    expect(loadPanelCollapsed(s)).toBe(false);
  });

  it("選んでいたタブは「列の設定」か「全文」だけを覚える。初めと、知らない値のときは「列の設定」", () => {
    const s = memory();
    expect(loadPanelTab(s)).toBe("column");
    savePanelTab("text", s);
    expect(s.data.get(PANEL_TAB_KEY)).toBe("text");
    expect(loadPanelTab(s)).toBe("text");
    s.data.set(PANEL_TAB_KEY, "constant");
    expect(loadPanelTab(s)).toBe("column");
    expect(loadPanelTab(broken)).toBe("column");
    expect(() => savePanelTab("text", broken)).not.toThrow();
  });
});
