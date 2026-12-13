import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnMeta, type ColumnType } from "../../shared/schema";
import type { ColumnFilter } from "../../shared/protocol";
import { createColumn, DICT_MIN_SIZE_TO_GIVE_UP, TextColumn } from "../store/column";
import { Table } from "../store/table";
import { defaultContext } from "../types/values";
import { checkTable, hasEdgeSpace, markDuplicates, visibleSlots } from "./dataCheck";
import { matchRows, predicateForAll } from "./filter";

function meta(id: string, name: string, type: ColumnType, extra: Partial<ColumnMeta> = {}): ColumnMeta {
  return { id, name, type, format: { ...DEFAULT_FORMAT }, options: [], width: 120, ...extra };
}

function table(specs: [ColumnMeta, (number | string | null)[]][]): Table {
  const t = new Table("t1", "表");
  for (const [m, values] of specs) {
    const data = createColumn(m.type);
    values.forEach((v) => data.push(v));
    t.columns.push({ meta: m, data });
  }
  t.nextColumnId = specs.length + 1;
  t.resetOrder(specs[0]![1].length);
  return t;
}

const control = { shouldStop: () => false, pause: () => Promise.resolve() };

const marked = (marks: Uint8Array, n: number) => Array.from({ length: n }, (_, i) => marks[i]);

describe("前後の空白", () => {
  it("先頭か末尾の空白・全角の空白・タブ・改行を見つけ、途中の空白は見つけない", () => {
    expect([" a", "a ", "　a", "a\t", "a\n", " "].map(hasEdgeSpace)).toEqual([true, true, true, true, true, true]);
    expect(["a b", "ab", ""].map(hasEdgeSpace)).toEqual([false, false, false]);
  });
});

describe("同じ値がある行", () => {
  it("辞書の列：1件目も含めて印を付け、空のセルには付けない。大文字と小文字、前後の空白を区別する", () => {
    const t = table([[meta("c1", "コード", "text"), ["A", "a", "A", null, null, "A ", "B"]]]);
    expect((t.columns[0]!.data as TextColumn).encoding).toBe("dict");
    const marks = markDuplicates(t.columns[0]!, visibleSlots(t), t.slotCount);
    expect(marked(marks, 7)).toEqual([1, 0, 1, 0, 0, 0, 0]);
  });

  it("辞書をやめた列でも、同じに数える", () => {
    const n = DICT_MIN_SIZE_TO_GIVE_UP * 3;
    const values = Array.from({ length: n }, (_, i) => (i === 1 ? "コード0" : i === 2 ? null : `コード${i}`));
    const t = table([[meta("c1", "コード", "text"), values]]);
    expect((t.columns[0]!.data as TextColumn).encoding).toBe("plain");
    const marks = markDuplicates(t.columns[0]!, visibleSlots(t), t.slotCount);
    expect(marked(marks, 4)).toEqual([1, 1, 0, 0]);
    expect(marks.reduce((a, b) => a + b, 0)).toBe(2);
  });

  it("数値・日付・真偽値は値で比べる", () => {
    const t = table([
      [meta("c1", "金額", "number"), [1, 2, 1, null, 2.5, 0]],
      [meta("c2", "日付", "date"), [20_428, 20_429, 20_430, 20_428, null, null]],
      [meta("c3", "済", "boolean"), [1, 0, 1, null, 1, 0]],
    ]);
    const slots = visibleSlots(t);
    expect(marked(markDuplicates(t.columns[0]!, slots, t.slotCount), 6)).toEqual([1, 0, 1, 0, 0, 0]);
    expect(marked(markDuplicates(t.columns[1]!, slots, t.slotCount), 6)).toEqual([1, 0, 0, 1, 0, 0]);
    expect(marked(markDuplicates(t.columns[2]!, slots, t.slotCount), 6)).toEqual([1, 1, 1, 0, 1, 1]);
  });

  it("渡した行の中だけで比べる", () => {
    const t = table([[meta("c1", "コード", "text"), ["A", "A", "B", "B"]]]);
    const marks = markDuplicates(t.columns[0]!, [0, 2, 3], t.slotCount);
    expect(marked(marks, 4)).toEqual([0, 0, 1, 1]);
  });
});

describe("健康診断の数", () => {
  it("列ごとに、空・前後の空白・同じ値がある行・計算できない行を数え、対象でない欄は null にする", async () => {
    const t = table([
      [meta("c1", "コード", "text"), ["A", " A", "A", null, "B"]],
      [meta("c2", "金額", "number"), [1, 1, null, null, 3]],
      [meta("c3", "倍", "number", { formula: "[金額]*2" }), [2, 2, null, null, 6]],
    ]);
    const at = new Uint32Array(t.slotCount);
    at[2] = 1;
    at[3] = 1;
    t.columns[2]!.errors = { at, messages: ["", "計算できません"], count: 2 };
    const columns = await checkTable(t, control);
    expect(columns).toEqual([
      { columnId: "c1", empty: 1, edgeSpace: 1, duplicated: 2, errors: null, filtered: false },
      { columnId: "c2", empty: 2, edgeSpace: null, duplicated: 2, errors: null, filtered: false },
      { columnId: "c3", empty: 2, edgeSpace: null, duplicated: 2, errors: 2, filtered: false },
    ]);
  });

  it("絞り込み中は見えている行だけを数え、絞り込んでいる列に印を付ける", async () => {
    const t = table([
      [meta("c1", "コード", "text"), ["A", "A", "B", "B", "C"]],
      [meta("c2", "地域", "text"), ["東", "東", "東", "西", "西"]],
    ]);
    const filters: ColumnFilter[] = [{ columnId: "c2", condition: { kind: "equals", text: "東" } }];
    t.setFilter(filters, await matchRows(t, predicateForAll(t, filters, defaultContext()), control));
    const columns = await checkTable(t, control);
    expect(columns?.map((c) => [c.columnId, c.duplicated, c.filtered])).toEqual([
      ["c1", 2, false],
      ["c2", 3, true],
    ]);
  });

  it("進み具合は調べ終えた列の数。やめる知らせが来たら null を返す", async () => {
    const t = table([
      [meta("c1", "a", "text"), ["x"]],
      [meta("c2", "b", "text"), ["y"]],
      [meta("c3", "c", "text"), ["z"]],
    ]);
    const seen: number[] = [];
    let stop = false;
    const result = await checkTable(t, {
      shouldStop: () => stop,
      pause: () => Promise.resolve(),
      onProgress: (done) => {
        seen.push(done);
        if (done === 1) stop = true;
      },
    });
    expect(result).toBeNull();
    expect(seen).toEqual([0, 1]);
  });
});
