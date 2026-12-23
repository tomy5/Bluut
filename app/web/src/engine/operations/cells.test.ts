import { describe, expect, it } from "vitest";
import { meta, testTable } from "../../../tests/unit/engine/tableFixtures";
import { CellChanges } from "./cells";

describe("CellChanges", () => {
  const original = [[10, 20, null, 40, 50, 60], ["A", "B", "C", "D", "E", "F"]];
  function setup() {
    const table = testTable("t1", "商品", [
      [meta("c1", "数量", "number"), original[0]!],
      [meta("c2", "名前", "text"), original[1]!],
    ]);
    const changes = new CellChanges(table);
    const values = () => table.columns.map(({ data }) => Array.from({ length: table.rowCount }, (_, i) => data.value(i)));
    return { changes, values, qty: table.columns[0]!.data, name: table.columns[1]!.data };
  }

  it("複数列の差分で値の前後の文字列と不連続な行番号を数える", () => {
    const { changes, qty, name } = setup();
    changes.record(qty, 0, 5);
    changes.record(name, 0, "ABC");
    changes.record(name, 2, null);
    expect(changes.bytes).toBe(3 * 32 + 2 * 8 + ("AABCC".length * 2));
  });

  it("矩形の一部だけを飛ばして同じセルも再編集したとき、列ごとに元の順で復元する", () => {
    const { changes, values, qty, name } = setup();
    for (let i = 0; i < 6; i++) {
      changes.record(qty, i, i);
      if (i !== 2) changes.record(name, i, String(i));
    }
    changes.record(name, 0, "end");
    expect(changes.size).toBe(12);
    const edited = [[0, 1, 2, 3, 4, 5], ["end", "1", "C", "3", "4", "5"]];
    expect(values()).toEqual(edited);
    changes.undo();
    expect(values()).toEqual(original);
    changes.redo();
    expect(values()).toEqual(edited);
  });

  it("列の途中から連続して値を変更し、空欄を含めて戻し、やり直せる", () => {
    const { changes, values, qty } = setup();
    changes.record(qty, 1, null);
    changes.record(qty, 2, 30);
    changes.record(qty, 3, 0);
    const edited = [[10, null, 30, 0, 50, 60], original[1]];
    expect(changes.size).toBe(3);
    expect(values()).toEqual(edited);
    changes.undo();
    expect(values()).toEqual(original);
    changes.redo();
    expect(values()).toEqual(edited);
  });

  it("連続した変更の後で行を飛ばし、前の行に戻っても対象外の行は変わらない", () => {
    const { changes, values, qty } = setup();
    changes.record(qty, 1, 21);
    changes.record(qty, 2, 31);
    changes.record(qty, 5, 61);
    changes.record(qty, 0, 11);
    const edited = [[11, 21, 31, 40, 50, 61], original[1]];
    expect(values()).toEqual(edited);
    changes.undo();
    expect(values()).toEqual(original);
    changes.redo();
    expect(values()).toEqual(edited);
  });

  it("行番号が連続していても列の切替を区別し、同じセルへの複数回の変更を逆順に戻し、順にやり直す", () => {
    const { changes, values, qty, name } = setup();
    changes.record(qty, 1, 21);
    changes.record(qty, 2, 31);
    changes.record(name, 3, "仮");
    changes.record(name, 4, null);
    changes.record(qty, 1, 22);
    changes.record(name, 3, "確定");
    const edited = [[10, 22, 31, 40, 50, 60], ["A", "B", "C", "確定", null, "F"]];
    expect(changes.size).toBe(6);
    expect(values()).toEqual(edited);
    changes.undo();
    expect(values()).toEqual(original);
    changes.redo();
    expect(values()).toEqual(edited);
  });
});
