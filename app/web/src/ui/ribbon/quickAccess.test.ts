import { describe, expect, it } from "vitest";
import {
  DEFAULT_QUICK_ACCESS,
  MAX_QUICK_ACCESS,
  QUICK_ACCESS_KEY,
  addQuickAccess,
  loadChoiceDetection,
  loadHealthDots,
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
} from "./quickAccess";

it("健康診断の表示設定が壊れていても、明示的に有効な点だけを表示する", () => {
  expect(loadHealthDots({ getItem: () => "{" })).toEqual({ duplicate: false, empty: false });
  expect(loadHealthDots({ getItem: () => '{"duplicate":"false","empty":true}' })).toEqual({ duplicate: false, empty: true });
});

it("自動配色の設定がない場合は既存の判定設定を保ち、配色だけオンにする", () => {
  expect(loadChoiceDetection({ getItem: () => '{"file":false,"paste":true}' })).toEqual({ file: false, paste: true, colors: true });
});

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

describe("リボンと左サイドパネルの表示状態", () => {
  it.each([
    ["リボン", RIBBON_COLLAPSED_KEY, loadRibbonCollapsed, saveRibbonCollapsed, false],
    ["左パネル", SIDEBAR_COLLAPSED_KEY, loadSidebarCollapsed, saveSidebarCollapsed, false],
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

  it("左サイドパネルとリボンの開閉を個別に記憶する", () => {
    const s = memory();
    saveSidebarCollapsed(true, s);
    expect(loadRibbonCollapsed(s)).toBe(false);
    saveRibbonCollapsed(true, s);
    saveSidebarCollapsed(false, s);
    expect(loadSidebarCollapsed(s)).toBe(false);
    expect(loadRibbonCollapsed(s)).toBe(true);
  });
});
