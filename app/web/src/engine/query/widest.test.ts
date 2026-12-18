import { describe, expect, it } from "vitest";
import { DEFAULT_FORMAT, type ColumnFormat, type ColumnMeta, type ColumnType } from "../../shared/schema";
import { createColumn } from "../store/column";
import { Table } from "../store/table";
import type { CellRaw } from "../types/values";
import { WIDEST_COUNT, roughWidth, widestTexts } from "./widest";

function tableOf(type: ColumnType, values: (CellRaw | null)[], format: Partial<ColumnFormat> = {}, options: ColumnMeta["options"] = []): Table {
  const t = new Table("t", "表");
  const data = createColumn(type);
  for (const v of values) data.push(v);
  t.columns.push({ meta: { id: "c1", name: "列", type, format: { ...DEFAULT_FORMAT, ...format }, options, width: 120 }, data });
  t.resetOrder(values.length);
  return t;
}

const widest = (...args: Parameters<typeof tableOf>) => {
  const t = tableOf(...args);
  return widestTexts(t, t.columns[0]!);
};

describe("widestTexts", () => {
  it("テキスト：文字数ではなく、見た目の幅が広い順に返す。空値は数えない", () => {
    expect(widest("text", ["abcdef", null, "あいうえお", "a"])).toEqual(["あいうえお", "abcdef", "a"]);
    expect(widest("text", [null, null])).toEqual([]);
    expect(roughWidth("あ")).toBeGreaterThan(roughWidth("a"));
  });

  it("テキスト：値が多くても、離れた行にある広い値を落とさない。違う値だけを決まった数まで返す", () => {
    const values: string[] = Array.from({ length: 5000 }, (_, i) => `値${i % 700}`);
    values[4321] = "いちばん広い値はここにあります";
    const found = widest("text", values);
    expect(found[0]).toBe("いちばん広い値はここにあります");
    expect(found).toHaveLength(WIDEST_COUNT);
    expect(new Set(found).size).toBe(WIDEST_COUNT);
    // 残りも、捨てた値より狭くはない（3桁の番号が付いた値だけが残る）
    expect(found.slice(1).every((t) => /^値\d{3}$/.test(t))).toBe(true);
  });

  it("テキスト：とても長い値は、幅を決めるのに足りる分だけ返す", () => {
    expect(widest("text", ["あ".repeat(100_000)])[0]!.length).toBeLessThan(1000);
  });

  it("数値：負の数と、小数の桁をそろえた見た目で比べる", () => {
    const found = widest("number", [5, -1234, 999, 1.25]);
    expect(found[0]).toBe("-1234.00");
    expect(found).toContain("999.00");
    expect(widest("number", [0, 1234567], { thousands: true })[0]).toBe("1,234,567");
  });

  it("数値：指数の形では、0 に近い値の長い指数も見る", () => {
    const found = widest("number", [5, 1.5e-120, 2e20], { exponent: true });
    expect(found.some((t) => t.includes("E-120"))).toBe(true);
  });

  it("選択肢：使っている選択肢だけを見る", () => {
    const options = [
      { id: 1, label: "東京", color: "blue" as const },
      { id: 2, label: "使っていない長い選択肢", color: "green" as const },
      { id: 3, label: "名古屋", color: "red" as const },
    ];
    expect(widest("choice", [1, 3, null], {}, options)).toEqual(["名古屋", "東京"]);
  });

  it("同じ列の再計測では、書き換えた値と、行の削除・復元を反映する", () => {
    const table = tableOf("text", ["短い", "更新前の値"]);
    const column = table.columns[0]!;
    const samples = () => widestTexts(table, column);
    expect(samples()).toEqual(["更新前の値", "短い"]);
    column.data.set(table.slot(1), "更新後の長い値");
    expect(samples()).toEqual(["更新後の長い値", "短い"]);
    const removed = table.removeRows([1]);
    expect(samples()).toEqual(["短い"]);
    table.restoreRows([1], removed);
    expect(samples()).toEqual(["更新後の長い値", "短い"]);
  });

  it("値が同じでも桁区切りを変更したら表示用の候補を更新する", () => {
    const table = tableOf("number", [1234567], { thousands: false });
    const column = table.columns[0]!;
    expect(widestTexts(table, column)).toEqual(["1234567"]);
    column.meta = { ...column.meta, format: { ...column.meta.format, thousands: true } };
    expect(widestTexts(table, column)).toEqual(["1,234,567"]);
  });

  it("選択肢の番号が同じでも名前を変更したら新しい名前で幅を比べる", () => {
    const table = tableOf("choice", [1, 2], {}, [
      { id: 1, label: "東京", color: "blue" },
      { id: 2, label: "名古屋", color: "green" },
    ]);
    const column = table.columns[0]!;
    expect(widestTexts(table, column)).toEqual(["名古屋", "東京"]);
    const options = column.meta.options.map((option) => option.id === 1 ? { ...option, label: "東京本店" } : option);
    column.meta = { ...column.meta, options };
    expect(widestTexts(table, column)).toEqual(["東京本店", "名古屋"]);
  });

  it("日付は表示の形で返し、真偽値はチェックの絵なので何も返さない", () => {
    expect(widest("date", [0])).toEqual(["1970-01-01"]);
    expect(widest("boolean", [1, 0])).toEqual([]);
  });
});
