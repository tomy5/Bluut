import { describe, expect, it } from "vitest";
import { meta, testTable } from "../../../tests/unit/engine/table";
import { DEFAULT_FORMAT, type ColumnMeta } from "../../shared/schema";
import { MAX_FILTER_VALUES, type ColumnFilter, type FilterCondition } from "../../shared/protocol";
import { createColumn } from "../store/column";
import { filterFitsType, Table } from "../store/table";
import { daysFromYmd, defaultContext } from "../types/values";
import { conditionFromCell, countStale, filterValues, FilterError, matchRows, predicateForAll } from "./filter";

/** 商品（文字）・金額（通貨）・状態（選択肢）・済（真偽値）・日付の5列、5行 */
function sales(): Table {
  const options = [
    { id: 1, label: "未着手", color: "gray" as const },
    { id: 2, label: "完了", color: "green" as const },
    { id: 3, label: "保留", color: "red" as const },
  ];
  return testTable("t1", "売上", [
    [meta("c1", "商品", "text"), ["りんごＡ", "みかん", null, "Apple", "りんご"]],
    [meta("c2", "金額", "currency"), [1200, 300, 1200.5, null, 800]],
    [meta("c3", "状態", "choice", { options }), [1, 2, 2, null, 1]],
    [meta("c4", "済", "boolean"), [1, 0, null, 1, 0]],
    [meta("c5", "日付", "date"), [20_428, null, null, 20_429, 20_430]],
  ]);
}

const control = { shouldStop: () => false, pause: () => Promise.resolve() };

/** 条件に合う行（表示順の位置） */
async function rowsMatching(t: Table, filters: ColumnFilter[]): Promise<number[]> {
  const shown = (await matchRows(t, predicateForAll(t, filters, defaultContext()), control))!;
  return Array.from({ length: t.rowCount }, (_, r) => r).filter((r) => shown[t.order[r]!] === 1);
}

const on = (columnId: string, condition: FilterCondition): ColumnFilter => ({ columnId, condition });

describe("絞り込みの条件", () => {
  it("テキストの含む・含まない・等しいは、大文字・小文字と全角・半角を区別しない。含まないは空のセルも見せる", async () => {
    const t = sales();
    expect(await rowsMatching(t, [on("c1", { kind: "contains", text: "りんごa" })])).toEqual([0]);
    expect(await rowsMatching(t, [on("c1", { kind: "contains", text: "りんご" })])).toEqual([0, 4]);
    expect(await rowsMatching(t, [on("c1", { kind: "notContains", text: "りんご" })])).toEqual([1, 2, 3]);
    expect(await rowsMatching(t, [on("c1", { kind: "equals", text: "APPLE" })])).toEqual([3]);
    // 正規表現の記号は、そのままの文字として探す
    expect(await rowsMatching(t, [on("c1", { kind: "contains", text: "." })])).toEqual([]);
  });

  it("範囲は元の値の大小で比べ、片方だけでもよい。空のセルは見せない。読めない値は理由を返す", async () => {
    const t = sales();
    expect(await rowsMatching(t, [on("c2", { kind: "range", min: "800", max: "1,200" })])).toEqual([0, 4]);
    expect(await rowsMatching(t, [on("c2", { kind: "range", min: "¥1,000", max: "" })])).toEqual([0, 2]);
    expect(await rowsMatching(t, [on("c5", { kind: "range", min: "", max: "2025-12-07" })])).toEqual([0, 3]);
    expect(() => predicateForAll(t, [on("c2", { kind: "range", min: "たくさん", max: "" })], defaultContext())).toThrow(FilterError);
    expect(() => predicateForAll(t, [on("c2", { kind: "range", min: "", max: "" })], defaultContext())).toThrow("「以上」か「以下」");
    expect(() => predicateForAll(t, [on("c2", { kind: "range", min: "900", max: "100" })], defaultContext())).toThrow("より大きく");
  });

  it("値の一覧は、テキスト・選択肢・真偽値で使え、空のセルも選べる", async () => {
    const t = sales();
    expect(await rowsMatching(t, [on("c3", { kind: "values", values: ["完了"], empty: true })])).toEqual([1, 2, 3]);
    expect(await rowsMatching(t, [on("c4", { kind: "values", values: ["TRUE"], empty: false })])).toEqual([0, 3]);
    // 値の一覧はそのままの値で比べる（全角の Ａ は別の値）
    expect(await rowsMatching(t, [on("c1", { kind: "values", values: ["りんごA", "みかん"], empty: false })])).toEqual([1]);
    expect(() => predicateForAll(t, [on("c3", { kind: "values", values: [], empty: false })], defaultContext())).toThrow("1つ以上");
  });

  it("日付は年月だけを表示していても日別に数え、古い順に並べる。重複と空欄を選べる", async () => {
    const leap = daysFromYmd(2024, 2, 29);
    const t = testTable("t1", "予定", [
      [meta("c1", "日付", "date", { format: { ...DEFAULT_FORMAT, datePattern: "yyyy-MM" } }),
        [leap, daysFromYmd(2025, 2, 28), null, daysFromYmd(2024, 2, 28), leap]],
    ]);
    expect(filterValues(t, t.columns[0]!)).toEqual({
      ok: true,
      values: [
        { value: "2024-02-28", count: 1 },
        { value: "2024-02-29", count: 2 },
        { value: "2025-02-28", count: 1 },
      ],
      empty: 1,
    });
    expect(await rowsMatching(t, [on("c1", { kind: "values", values: ["2024-02-29"], empty: true })])).toEqual([0, 2, 4]);
    expect(await rowsMatching(t, [on("c1", { kind: "values", values: ["2024-02-28", "2025-02-28"], empty: false })])).toEqual([1, 3]);
  });

  it("日時は時刻が違っても同じ日でまとめ、日付の境界と空欄を区別する", async () => {
    // 1970-01-01 の前日最後の1ミリ秒、当日の午前0時・正午・最後の1ミリ秒、翌日午前0時。
    const t = testTable("t1", "受付", [
      [meta("c1", "日時", "datetime"), [-1, 0, 43_200_000, 86_399_999, 86_400_000, null]],
    ]);
    expect(filterValues(t, t.columns[0]!)).toEqual({
      ok: true,
      values: [
        { value: "1969-12-31", count: 1 },
        { value: "1970-01-01", count: 3 },
        { value: "1970-01-02", count: 1 },
      ],
      empty: 1,
    });
    expect(await rowsMatching(t, [on("c1", { kind: "values", values: ["1970-01-01"], empty: false })])).toEqual([1, 2, 3]);
    expect(await rowsMatching(t, [on("c1", { kind: "values", values: ["1969-12-31"], empty: true })])).toEqual([0, 5]);
    // 「この値で絞り込む」は選択した時刻まで一致する行だけを残す。
    expect(await rowsMatching(t, [on("c1", conditionFromCell(t, t.columns[0]!, 3))])).toEqual([3]);
    expect(filterFitsType("values", "time")).toBe(false);
  });

  it("日時の候補数の上限は時刻の種類ではなく日数で数える", () => {
    const times = Array.from({ length: MAX_FILTER_VALUES + 1 }, (_, i) => i);
    const t = testTable("t1", "受付", [[meta("c1", "日時", "datetime"), times]]);
    expect(filterValues(t, t.columns[0]!)).toEqual({ ok: true, values: [{ value: "1970-01-01", count: times.length }], empty: 0 });
  });

  it("日付の種類数が上限ちょうどなら空欄や重複を含めて一覧を出し、上限を超えても範囲で絞り込める", async () => {
    const dates = Array.from({ length: MAX_FILTER_VALUES }, (_, i) => i);
    const table = (last: number) => testTable("t1", "予定", [[meta("c1", "日付", "date"), [...dates, null, last]]]);
    const full = table(0);
    expect(filterValues(full, full.columns[0]!)).toMatchObject({ ok: true, empty: 1 });
    const over = table(MAX_FILTER_VALUES);
    expect(filterValues(over, over.columns[0]!)).toEqual({ ok: false });
    expect(await rowsMatching(over, [on("c1", { kind: "range", min: "1970-01-01", max: "1970-01-02" })])).toEqual([0, 1]);
  });

  it("空のセル・空でないセルはすべての型で使え、型に合わない条件は理由を返す", async () => {
    const t = sales();
    expect(await rowsMatching(t, [on("c5", { kind: "empty" })])).toEqual([1, 2]);
    expect(await rowsMatching(t, [on("c2", { kind: "notEmpty" })])).toEqual([0, 1, 2, 4]);
    expect(() => predicateForAll(t, [on("c2", { kind: "contains", text: "1" })], defaultContext())).toThrow("通貨の列なので");
  });

  it("複数の列の条件は、すべて満たす行だけを見せる", async () => {
    const t = sales();
    const filters = [on("c3", { kind: "values", values: ["未着手", "完了"], empty: false }), on("c2", { kind: "range", min: "1000", max: "" })];
    expect(await rowsMatching(t, filters)).toEqual([0, 2]);
  });

  it("値の一覧は多い順に数え、選択肢は選択肢の並び（使っていない選択肢も 0 行）。違う値が多すぎれば出さない", () => {
    const t = sales();
    expect(filterValues(t, t.columns[2]!)).toEqual({
      ok: true,
      values: [
        { value: "未着手", count: 2 },
        { value: "完了", count: 2 },
        { value: "保留", count: 0 },
      ],
      empty: 1,
    });
    expect(filterValues(t, t.columns[3]!)).toEqual({ ok: true, values: [{ value: "TRUE", count: 2 }, { value: "FALSE", count: 2 }], empty: 1 });
    expect(filterValues(t, t.columns[1]!)).toEqual({ ok: false });
    const many = new Table("t2", "多い");
    const data = createColumn("text");
    for (let i = 0; i < 1001; i++) data.push(`値${i}`);
    many.columns.push({ meta: meta("c1", "値", "text"), data });
    many.resetOrder(1001);
    expect(filterValues(many, many.columns[0]!)).toEqual({ ok: false });
  });

  it("セルの値と同じ行の条件：一覧で選べる型は値、数値・日付は同じ値の範囲、空のセルは「空のセル」", () => {
    const t = sales();
    expect(conditionFromCell(t, t.columns[0]!, 1)).toEqual({ kind: "values", values: ["みかん"], empty: false });
    expect(conditionFromCell(t, t.columns[1]!, 2)).toEqual({ kind: "range", min: "1200.5", max: "1200.5" });
    expect(conditionFromCell(t, t.columns[4]!, 0)).toEqual({ kind: "range", min: "2025-12-06", max: "2025-12-06" });
    expect(conditionFromCell(t, t.columns[0]!, 2)).toEqual({ kind: "empty" });
  });
});

describe("健康診断の条件", () => {
  /** コード・地域の2列。コードは A・A・B・B・C、地域は東・西・東・東・東 */
  function codes(): Table {
    const t = new Table("t1", "コード");
    const specs: [ColumnMeta, string[]][] = [
      [meta("c1", "コード", "text"), ["A", "A", "B", "B", "C"]],
      [meta("c2", "地域", "text"), ["東", "西", "東", "東", "東"]],
    ];
    for (const [m, values] of specs) {
      const data = createColumn(m.type);
      values.forEach((v) => data.push(v));
      t.columns.push({ meta: m, data });
    }
    t.nextColumnId = 3;
    t.resetOrder(5);
    return t;
  }

  it("前後に空白がある：テキストの列で、先頭か末尾が空白の値だけ。空のセルは見せない", async () => {
    const t = new Table("t1", "空白");
    const data = createColumn("text");
    for (const v of [" a", "a", "a ", null, "a b", "\u3000a"]) data.push(v);
    t.columns.push({ meta: meta("c1", "名前", "text"), data });
    t.resetOrder(6);
    expect(await rowsMatching(t, [on("c1", { kind: "edgeSpace" })])).toEqual([0, 2, 5]);
  });

  it("ほかの行にも同じ値がある：1件目も見せ、空のセルは見せない", async () => {
    const t = sales();
    expect(await rowsMatching(t, [on("c2", { kind: "duplicated" })])).toEqual([]);
    expect(await rowsMatching(t, [on("c4", { kind: "duplicated" })])).toEqual([0, 1, 3, 4]);
    expect(await rowsMatching(t, [on("c3", { kind: "duplicated" })])).toEqual([0, 1, 2, 4]);
  });

  it("ほかの行にも同じ値がある：ほかの列の条件を通った行の中で比べる", async () => {
    const t = codes();
    expect(await rowsMatching(t, [on("c1", { kind: "duplicated" })])).toEqual([0, 1, 2, 3]);
    // 東だけにすると、A は1行しか残らないので重複でない
    expect(await rowsMatching(t, [on("c2", { kind: "equals", text: "東" }), on("c1", { kind: "duplicated" })])).toEqual([2, 3]);
  });

  it("前後に空白があるは、テキストの列でだけ選べる。同じ値があるは、どの型でも選べる", () => {
    expect(filterFitsType("edgeSpace", "text")).toBe(true);
    expect(filterFitsType("edgeSpace", "number")).toBe(false);
    expect((["text", "number", "date", "choice", "boolean"] as const).every((ty) => filterFitsType("duplicated", ty))).toBe(true);
  });
});

describe("見えている行", () => {
  it("表示中の行が空でも、隠れた行の FALSE はテーブルの値として扱う", async () => {
    const t = testTable("t1", "確認", [[meta("c1", "済", "boolean"), [null, 0]]]);
    const filters = [on("c1", { kind: "empty" })];
    t.setFilter(filters, await matchRows(t, predicateForAll(t, filters, defaultContext()), control));
    expect(t.info()).toMatchObject({ rowCount: 1, dataRows: 0, hasValues: true });
    t.columns[0]!.data.set(1, null);
    expect(t.info()).toMatchObject({ dataRows: 0, hasValues: false });
  });

  it("絞り込むと、見えている行の番号から表示順の位置・スロット・元の行番号を引ける。足した行は見せ、直した行は数える", async () => {
    const t = sales();
    const filters = [on("c1", { kind: "contains", text: "りんご" })];
    t.setFilter(filters, await matchRows(t, predicateForAll(t, filters, defaultContext()), control));
    expect(t.viewCount()).toBe(2);
    expect([t.viewPosition(1), t.viewSlot(1)]).toEqual([4, 4]);
    expect(t.rowNumbers(0, 5)).toEqual([1, 5]);
    expect(t.readRows(0, 5)[0]).toEqual(["りんごＡ", "りんご"]);
    // 足した行（空）は、条件に合わなくても見せる
    const slot = t.allocateSlots(1);
    t.insertRows(t.rowCount, [slot]);
    expect(t.viewCount()).toBe(3);
    expect(countStale(t, defaultContext())).toBe(1);
    // 直して条件に合えば、数えない
    t.columns[0]!.data.set(slot, "青りんご");
    expect(countStale(t, defaultContext())).toBe(0);
    t.touch(0);
    t.columns[0]!.data.set(0, "ぶどう");
    expect(countStale(t, defaultContext())).toBe(1);
    // 絞り込みをやめると、すべての行
    t.setFilter([], null);
    expect([t.filtered, t.viewCount(), t.rowNumbers(0, 5)]).toEqual([false, 6, undefined]);
  });

  it("条件の列を消すと条件を外し、絞り込み直すよう知らせる（見せる行はそのまま）", async () => {
    const t = sales();
    const filters = [on("c1", { kind: "contains", text: "りんご" })];
    t.setFilter(filters, await matchRows(t, predicateForAll(t, filters, defaultContext()), control));
    t.columns.splice(0, 1);
    const info = t.info();
    expect(info.filter).toMatchObject({ conditions: [], outdated: true, totalRows: 5 });
    expect(info.rowCount).toBe(2);
  });
});
