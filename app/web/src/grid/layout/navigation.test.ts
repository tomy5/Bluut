import { expect, it } from "vitest";
import { gridKey, tabOrigin } from "./navigation";
import { move, single } from "./selection";

function key(key: string, modifiers: Partial<KeyboardEvent> = {}) {
  return { key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...modifiers };
}

it("通常表示の矢印は空の入力欄へ進み、修飾キーを押すとデータの端で止まる", () => {
  const next = (modifiers: Partial<KeyboardEvent>) => {
    const action = gridKey(key("ArrowRight", modifiers), false, 10);
    if (!action || typeof action === "string") throw new Error("移動を期待");
    return move(single(1, 3), action.dRow, action.dCol, action.extend, 5, action.toData ? 4 : 5);
  };
  expect(next({})).toEqual(single(1, 4));
  expect(next({ metaKey: true })).toEqual(single(1, 3));
  expect(next({ ctrlKey: true })).toEqual(single(1, 3));
});

it("行列を入れ替えると、画面上の右は元の次の行、下は元の次の列になる", () => {
  expect(gridKey(key("ArrowRight"), true, 6)).toEqual({ dRow: 1, dCol: 0, extend: false, toData: true });
  expect(gridKey(key("PageUp", { shiftKey: true }), true, 6)).toEqual({ dRow: 0, dCol: -6, extend: true, toData: true });
  expect(gridKey(key("Tab", { shiftKey: true }), true, 6)).toEqual({ dRow: -1, dCol: 0, extend: false, toData: true });
  expect(gridKey(key("Enter"), true, 6)).toEqual({ dRow: 0, dCol: 1, extend: false, toData: true });
});

it("修飾キー付きの操作と編集を始めるキーを区別する", () => {
  const redo = key("Z", { metaKey: true, shiftKey: true });
  expect(gridKey(redo, false, 1)).toBe("redo");
  expect(gridKey(redo, true, 1)).toBe("blocked");
  expect(gridKey(key("F2"), false, 1)).toBeNull();
  expect(gridKey(key("F2"), true, 1)).toBe("blocked");
  expect(gridKey(key("Tab", { ctrlKey: true }), false, 1)).toBeNull();
  expect(gridKey(key("Enter", { altKey: true }), false, 1)).toBe("consume");
});

it("Tab の到着セルが同じときだけ、開始列に戻る", () => {
  const run = { originCol: 0, at: { row: 1, col: 3 } };
  expect(tabOrigin(run, { row: 1, col: 3 })).toBe(0);
  expect(tabOrigin(run, { row: 2, col: 3 })).toBeNull();
  expect(tabOrigin(run, { row: 1, col: 4 })).toBeNull();
  expect(tabOrigin(null, run.at)).toBeNull();
});
