import { describe, expect, it } from "vitest";
import { meta, testTable } from "../../../tests/unit/engine/tableFixtures";
import { DEFAULT_FORMAT, type ColumnMeta } from "../../shared/schema";
import { MAX_FILTER_VALUES, type ColumnFilter, type FilterCondition } from "../../shared/protocol";
import { createColumn, TextColumn } from "../store/column";
import { filterFitsType, Table } from "../store/table";
import { daysFromYmd, defaultContext } from "../types/values";
import { LocalRunner } from "../search/runner";
import { SearchTimeoutError } from "../search/find";
import { filterRows, countRegexStale, relativeDays, conditionFromCell, countStale, filterValues, FilterError, matchRows, predicateForAll } from "./filter";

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

describe("詳細フィルター", () => {
  const ctx = defaultContext();
  const runner = () => new LocalRunner();

  it("文字幅・大文字小文字を区別せず、前方・後方・不一致を判定する", async () => {
    const t = sales();
    expect(await rowsMatching(t, [on("c1", { kind: "startsWith", text: "ａｐ" })])).toEqual([3]);
    expect(await rowsMatching(t, [on("c1", { kind: "endsWith", text: "a" })])).toEqual([0]);
    expect(await rowsMatching(t, [on("c1", { kind: "notEquals", text: "ＡＰＰＬＥ" })])).toEqual([0, 1, 2, 4]);
  });

  it("数値比較は空欄を除き、範囲外は境界を含めない", async () => {
    for (const [kind, rows] of [
      ["eq", [0]], ["ne", [1, 2, 4]], ["lt", [1, 4]], ["lte", [0, 1, 4]], ["gt", [2]], ["gte", [0, 2]],
    ] as const) expect(await rowsMatching(sales(), [on("c2", { kind, value: "1,200" })])).toEqual(rows);
    expect(await rowsMatching(sales(), [on("c2", { kind: "outside", min: "800", max: "1200" })])).toEqual([1, 2]);
    expect(() => predicateForAll(sales(), [on("c2", { kind: "ne", value: "" })], ctx)).toThrow(FilterError);
  });

  it("週は月曜開始、直近の期間は当日を含め、年越しや閏年も暦日で扱う", () => {
    const jan = new Date(2025, 0, 5, 23, 59);
    const d = daysFromYmd(2025, 1, 1)!;
    expect(relativeDays("today", jan)).toEqual([d + 4, d + 5]);
    expect(relativeDays("yesterday", jan)).toEqual([d + 3, d + 4]);
    expect(relativeDays("thisWeek", jan)).toEqual([d - 2, d + 5]);
    expect(relativeDays("lastWeek", jan)).toEqual([d - 9, d - 2]);
    expect(relativeDays("last7", jan)).toEqual([d - 2, d + 5]);
    expect(relativeDays("last30", jan)).toEqual([d - 25, d + 5]);
    expect(relativeDays("thisMonth", jan)).toEqual([d, d + 31]);
    expect(relativeDays("lastMonth", jan)).toEqual([d - 31, d]);
    expect(relativeDays("thisYear", jan)).toEqual([d, d + 365]);
    expect(relativeDays("lastYear", jan)).toEqual([d - 366, d]);
    for (const type of ["date", "datetime"] as const) {
      const start = (d + 4) * (type === "date" ? 1 : 86400000);
      const end = (d + 5) * (type === "date" ? 1 : 86400000);
      const t = testTable("t1", "日", [[meta("c1", "日", type), [start - 1, start, end - 1, end, null]]]);
      const pred = predicateForAll(t, [on("c1", { kind: "relative", period: "today" })], ctx, [], new Map(), jan);
      expect([0, 1, 2, 3, 4].filter(pred)).toEqual([1, 2]);
    }
  });

  it("通常条件と詳細条件を併用し、同一列の範囲と別の条件の和を取る", async () => {
    const t = sales();
    const groups = [[on("c2", { kind: "gt", value: "300" }), on("c2", { kind: "lt", value: "1200.5" })],
      [on("c1", { kind: "regex", text: "^み|APPLE$" })]];
    const shown = await filterRows(t, [on("c2", { kind: "notEmpty" })], groups, ctx, control, runner);
    expect(shown!.slice(0, 5)).toEqual(Uint8Array.of(1, 1, 0, 0, 1));
    t.setFilter([], shown, groups);
    t.touch(1);
    t.columns[0]!.data.set(1, "なし");
    expect(await countRegexStale(t, ctx, runner)).toBe(1);
  });

  it("詳細条件に該当した行の中で重複を調べる。詳細内の重複条件は拒否", async () => {
    const t = sales();
    const duplicates = [on("c3", { kind: "duplicated" })];
    const groups = [[on("c2", { kind: "gte", value: "800" })]];
    const shown = await filterRows(t, duplicates, groups, ctx, control, runner);
    expect(shown!.slice(0, 5)).toEqual(Uint8Array.of(1, 0, 0, 0, 1));
    await expect(filterRows(t, [], [duplicates], ctx, control, runner)).rejects.toThrow(FilterError);
  });

  it("辞書と非圧縮の両方で正規表現は表示順でなく格納位置に対応し、空欄を除く", async () => {
    const t = sales();
    const data = t.columns[0]!.data;
    if (!(data instanceof TextColumn)) throw new Error();
    t.order.set([4, 3, 2, 1, 0]);
    for (const encoding of ["dict", "plain"]) {
      if (encoding === "plain") data.loadPlain(0, ["りんごＡ", "みかん", "", "Apple", "りんご"]);
      expect(data.encoding).toBe(encoding);
      const f = [on("c1", { kind: "regex", text: "^$|a$" })];
      const shown = await filterRows(t, f, [], ctx, control, runner);
      expect(shown!.slice(0, 5)).toEqual(Uint8Array.of(1, 0, 0, 0, 0));
    }
  });

  it("正規表現の不正・時間超過・中止では適用しない", async () => {
    const t = sales();
    const conditions = [on("c1", { kind: "regex", text: "[" })];
    await expect(filterRows(t, conditions, [], ctx, control, runner)).rejects.toThrow(FilterError);
    const timeout = new LocalRunner();
    timeout.test = async () => { throw new SearchTimeoutError(); };
    await expect(filterRows(t, conditions, [], ctx, control, () => timeout)).rejects.toThrow(new SearchTimeoutError().message);
    expect(await filterRows(t, conditions, [], ctx, { ...control, shouldStop: () => true }, runner)).toBeNull();
    expect(t.filtered).toBe(false);
  });
});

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

  it.each(["date", "datetime"] as const)("%s はテキストの候補数上限を超えても一覧と範囲で絞り込める", async (type) => {
    const days = Array.from({ length: MAX_FILTER_VALUES + 1 }, (_, i) => type === "date" ? i : i * 86_400_000);
    const t = testTable("t1", "予定", [[meta("c1", "予定", type), [...days, null]]]);
    const result = filterValues(t, t.columns[0]!);
    expect(result).toMatchObject({ ok: true, empty: 1 });
    if (!result.ok) return;
    expect(result.values).toHaveLength(days.length);
    const values = result.values.map(({ value }) => value);
    expect(await rowsMatching(t, [on("c1", { kind: "values", values, empty: false })])).toHaveLength(days.length);
    expect(await rowsMatching(t, [on("c1", { kind: "range", min: "1970-01-01", max: "1970-01-02" })])).toEqual([0, 1]);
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

  it("重複する値：1件目も見せ、空のセルは見せない", async () => {
    const t = sales();
    expect(await rowsMatching(t, [on("c2", { kind: "duplicated" })])).toEqual([]);
    expect(await rowsMatching(t, [on("c4", { kind: "duplicated" })])).toEqual([0, 1, 3, 4]);
    expect(await rowsMatching(t, [on("c3", { kind: "duplicated" })])).toEqual([0, 1, 2, 4]);
  });

  it("重複する値：ほかの列の条件を通った行の中で比べる", async () => {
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
