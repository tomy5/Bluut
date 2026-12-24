import { describe, expect, it } from "vitest";
import { History, HISTORY_BYTES, HISTORY_LIMIT } from "./history";

function counter() {
  const state = { value: 0 };
  const add = (n: number) => ({
    label: `+${n}`,
    undo: () => (state.value -= n),
    redo: () => (state.value += n),
  });
  return { state, add };
}

describe("History", () => {
  it("戻すとやり直すを順にたどる", () => {
    const h = new History();
    const { state, add } = counter();
    for (const n of [1, 2, 3]) {
      state.value += n;
      h.push(add(n));
    }
    expect(h.undoLabel).toBe("+3");
    h.undo();
    h.undo();
    expect(state.value).toBe(1);
    expect(h.redoLabel).toBe("+2");
    h.redo();
    expect(state.value).toBe(3);
  });

  it("新しい操作をすると、やり直しの記録は消える", () => {
    const h = new History();
    const { state, add } = counter();
    state.value += 1;
    h.push(add(1));
    h.undo();
    state.value += 5;
    h.push(add(5));
    expect(h.redoLabel).toBeNull();
    expect(h.redo()).toBeNull();
    expect(state.value).toBe(5);
  });

  it(`記録は ${HISTORY_LIMIT} 件まで`, () => {
    const h = new History();
    const { add } = counter();
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) h.push(add(1));
    expect(h.capacityDrop).toBeUndefined();
    let n = 0;
    while (h.undo()) n++;
    expect(n).toBe(HISTORY_LIMIT);
  });

  it("256 MiB までは残し、超えたら古い順に複数件を外して保存の印を保つ", () => {
    const h = new History();
    const { add } = counter();
    expect(HISTORY_BYTES).toBe(256 * 1024 * 1024);
    h.push({ ...add(1), bytes: 20 });
    const saved = h.contentMark();
    h.push({ ...add(0), neutral: true, bytes: 20 });
    h.push({ ...add(3), bytes: HISTORY_BYTES - 40 });
    expect(h.capacityDrop).toBeUndefined();
    h.push({ ...add(4), bytes: 21 });
    expect(h.capacityDrop).toBe(2);
    expect(h.undo()?.label).toBe("+4");
    expect(h.capacityDrop).toBeUndefined();
    expect(h.undo()?.label).toBe("+3");
    expect(h.undo()).toBeNull();
    expect(h.contentMark()).toBe(saved);
    h.redo();
    h.push({ ...add(5), bytes: 40 });
    expect(h.redo()).toBeNull();
    expect(h.capacityDrop).toBeUndefined();
    expect(h.undo()?.label).toBe("+5");
    expect(h.undo()?.label).toBe("+3");
  });

  it("1件で上限を超えてもその操作を戻せて、やり直せる", () => {
    const h = new History();
    const { add } = counter();
    h.push(add(1));
    h.push({ ...add(2), bytes: HISTORY_BYTES + 1 });
    expect(h.capacityDrop).toBe(1);
    expect(h.undo()?.label).toBe("+2");
    expect(h.undo()).toBeNull();
    expect(h.redo()?.label).toBe("+2");
    h.push(add(3));
    expect(h.capacityDrop).toBe(1);
    h.clear();
    expect(h.capacityDrop).toBeUndefined();
    expect(h.contentMark()).toBe(0);
  });

  it("記録がなければ何もしない", () => {
    const h = new History();
    expect(h.undo()).toBeNull();
    expect(h.undoLabel).toBeNull();
  });

  it("データを変更しない操作では識別子は変わらず、元に戻してやり直すと同じ識別子になる", () => {
    const h = new History();
    const { add } = counter();
    expect(h.contentMark()).toBe(0);
    h.push(add(1));
    const saved = h.contentMark();
    expect(saved).not.toBe(0);
    h.push({ ...add(2), neutral: true });
    expect(h.contentMark()).toBe(saved);
    h.push(add(3));
    expect(h.contentMark()).not.toBe(saved);
    h.undo();
    expect(h.contentMark()).toBe(saved);
    h.redo();
    expect(h.contentMark()).not.toBe(saved);
    // 戻したあとに別の操作をすると、同じ数でも別の印になる
    h.undo();
    h.undo();
    h.undo();
    expect(h.contentMark()).toBe(0);
    h.push(add(1));
    expect(h.contentMark()).not.toBe(saved);
  });

  it("空行を保存するときだけ、履歴の上限を超えた空行の増減も保存判定に含める", () => {
    const h = new History();
    const { add } = counter();
    h.push({ ...add(0), neutral: true, changesRows: true });
    const rows = h.contentMark(true);
    expect(rows).not.toBe(0);
    for (let i = 0; i < HISTORY_LIMIT; i++) h.push({ ...add(0), neutral: true });
    while (h.undo());
    expect(h.contentMark()).toBe(0);
    expect(h.contentMark(true)).toBe(rows);
    h.clear();
    expect(h.contentMark(true)).toBe(0);
  });

  it("履歴の上限を超えて破棄した操作も、データを変更した場合だけ識別子に反映される", () => {
    const h = new History();
    const { add } = counter();
    const neutral = () => ({ ...add(0), neutral: true });
    h.push(add(1));
    const edited = h.contentMark();
    // 記録の上限の前・ちょうど・後のどこでも、入れた値の印のまま
    for (let i = 1; i <= HISTORY_LIMIT * 2 + 1; i++) {
      h.push(neutral());
      expect(h.contentMark()).toBe(edited);
    }
    while (h.undo());
    expect(h.contentMark()).toBe(edited);
    while (h.redo());
    expect(h.contentMark()).toBe(edited);
    h.clear();
    expect(h.contentMark()).toBe(0);
  });

  it("上限を超えて編集してからすべて戻しても、捨てた操作の印が残る。戻したあとに別の操作をしても、前の印とは重ならない", () => {
    const h = new History();
    const { add } = counter();
    const marks = [h.contentMark()];
    for (let i = 0; i < HISTORY_LIMIT + 1; i++) {
      h.push(add(1));
      marks.push(h.contentMark());
    }
    while (h.undo());
    // 最初の1つは戻せないので、1つ目の操作のあとの状態
    expect(h.contentMark()).toBe(marks[1]);
    h.redo();
    expect(h.contentMark()).toBe(marks[2]);
    h.undo();
    h.push(add(5));
    expect(marks).not.toContain(h.contentMark());
  });
});
