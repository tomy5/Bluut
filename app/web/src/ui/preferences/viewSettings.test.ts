import { describe, expect, it } from "vitest";
import {
  loadChoiceDetection,
  loadHealthDots,
  loadRibbonCollapsed,
  saveRibbonCollapsed,
  loadSidebarCollapsed,
  saveSidebarCollapsed,
  RIBBON_COLLAPSED_KEY,
  SIDEBAR_COLLAPSED_KEY,
} from "./viewSettings";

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

const broken = {
  getItem: () => { throw new Error("読めない"); },
  setItem: () => { throw new Error("書けない"); },
};

describe("リボンと左サイドパネルの表示状態", () => {
  it.each([
    ["リボン", RIBBON_COLLAPSED_KEY, loadRibbonCollapsed, saveRibbonCollapsed, false],
    ["左サイドパネル", SIDEBAR_COLLAPSED_KEY, loadSidebarCollapsed, saveSidebarCollapsed, false],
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
