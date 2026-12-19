import { describe, expect, it, vi } from "vitest";
import { meta, testTable } from "../../../tests/unit/engine/tableFixtures";
import type { Table } from "../store/table";
import { duplicateColumns, duplicateCounts, duplicatePositions } from "./duplicates";

/** 支店（文字）・金額（数値）・状態（選択肢の番号）の3列 */
function table(rows: [string | null, number | null, number | null][]): Table {
  return testTable("t1", "売上", [
    [meta("c1", "支店", "text"), rows.map((r) => r[0])],
    [meta("c2", "金額", "number"), rows.map((r) => r[1])],
    [meta("c3", "状態", "choice"), rows.map((r) => r[2])],
  ]);
}

const find = (t: Table, ids: string[]) =>
  duplicatePositions(
    t.order,
    t.rowCount,
    ids.map((id) => {
      const c = t.columns[t.columnIndex(id)]!;
      return { type: c.meta.type, data: c.data };
    }),
    (position) => t.isBlankRow(position),
  );

describe("重複している行を探す", () => {
  it("値の重ならない列があれば、ほかの列が同じでも重複はない。列を渡す順によらず同じ結果になる", () => {
    const t = table([
      ["東京", 1, 1],
      ["東京", 2, 1],
      ["東京", 3, 1],
    ]);
    expect(find(t, ["c1", "c2", "c3"])).toEqual([]);
    expect(find(t, ["c3", "c1", "c2"])).toEqual([]);
    expect(find(t, ["c1", "c3"])).toEqual([1, 2]);
    expect(find(t, ["c3", "c1"])).toEqual([1, 2]);
  });

  it("比べる列の値がすべて同じ行のうち、上の行を残し、下の行を重複とする", () => {
    const t = table([
      ["東京", 100, 1],
      ["大阪", 100, 1],
      ["東京", 100, 1],
      ["東京", 200, 1],
      ["東京", 100, 1],
    ]);
    expect(find(t, ["c1", "c2", "c3"])).toEqual([2, 4]);
    // 支店だけで比べれば、2つ目からの東京がすべて重複
    expect(find(t, ["c1"])).toEqual([2, 3, 4]);
    // 金額と状態で比べる
    expect(find(t, ["c2", "c3"])).toEqual([1, 2, 4]);
  });

  it("文字は見たとおりに比べる（大文字と小文字・前後の空白を区別する）。空のセルどうしは同じ", () => {
    const t = table([
      ["Tokyo", null, null],
      ["tokyo", null, null],
      ["Tokyo ", null, null],
      ["Tokyo", null, null],
      [null, 5, null],
      [null, 5, null],
    ]);
    expect(find(t, ["c1", "c2"])).toEqual([3, 5]);
  });

  it("完全な空行は先頭だけ残す。比べていない列に値がある行は空行として消さない", () => {
    const t = table([
      ["東京", 1, null],
      [null, null, 2],
      [null, null, null],
      [null, null, 2],
      [null, null, null],
    ]);
    expect(find(t, ["c1", "c2"])).toEqual([4]);
    expect(find(t, ["c1", "c2", "c3"])).toEqual([3, 4]);
  });

  it("今の並び（表示順）で一番上の行を残す", () => {
    const t = table([
      ["東京", 100, 1],
      ["東京", 100, 1],
      ["大阪", 300, 2],
    ]);
    // 表示順を 3行目・2行目・1行目にする：表示順の位置 0 が大阪、1 が2行目、2 が1行目
    t.setOrder(Uint32Array.from([2, 1, 0]));
    expect(find(t, ["c1", "c2", "c3"])).toEqual([2]);
  });

  it("-0 と 0 は同じ値", () => {
    const t = table([
      ["a", 0, null],
      ["a", -0, null],
    ]);
    expect(find(t, ["c1", "c2"])).toEqual([1]);
  });

  it("行がない・比べる列がないときは、重複なし", () => {
    expect(find(table([]), ["c1"])).toEqual([]);
    expect(find(table([["a", 1, 1]]), [])).toEqual([]);
  });
});

describe("列見出しの重複判定", () => {
  const control = { shouldStop: () => false, pause: async () => {} };

  it("絞り込みで隠れた行と計算列も含め、空セルや表記の異なる文字は重複にしない", async () => {
    const t = testTable("t", "売上", [
      [meta("a", "支店", "text"), ["A", "a", "A "]],
      [meta("show", "表示", "number"), [1, null, null]],
      [meta("b", "合計", "number", { formula: "1" }), [1, 1, 1]],
      [meta("c", "状態", "choice"), [0, null, 0]],
      [meta("d", "メモ", "text"), [null, null, null]],
    ]);
    t.setFilter([{ columnId: "show", condition: { kind: "notEmpty" } }], Uint8Array.of(1, 0, 0));
    expect(await duplicateColumns(t, control)).toEqual({ status: "done", columns: [2, 3] });
  });

  it("セルの編集、行の削除と復元に合わせて判定を更新する", async () => {
    const t = table([["A", 1, null], ["B", 1, null]]);
    expect(await duplicateColumns(t, control)).toEqual({ status: "done", columns: [1] });
    t.columns[0]!.data.set(1, "A");
    expect(await duplicateColumns(t, control)).toEqual({ status: "done", columns: [0, 1] });
    const slots = t.removeRows([0]);
    expect(await duplicateColumns(t, control)).toEqual({ status: "done", columns: [] });
    t.restoreRows([0], slots);
    expect(await duplicateColumns(t, control)).toEqual({ status: "done", columns: [0, 1] });
    expect(await duplicateColumns(t, { ...control, shouldStop: () => true })).toEqual({ status: "stopped" });
  });
});

it("重複件数の集計を途中で止めても一部の結果を返さず、再開時に全件を数える", async () => {
  const t = table([["A", 1, null], ["A", 1, null], ["A", 1, null]]);
  const clock = vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValue(10);
  let stopped = false;
  try {
    expect(await duplicateCounts(t, { shouldStop: () => stopped, pause: async () => { stopped = true; } })).toBeNull();
  } finally {
    clock.mockRestore();
  }
  expect(await duplicateCounts(t, { shouldStop: () => false, pause: async () => {} })).toEqual({ c1: 2, c2: 2, c3: 0 });
});
