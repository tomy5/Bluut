import { describe, expect, it } from "vitest";
import type { ColumnChanges, EngineRequestBody, EngineResultMap } from "../shared/protocol";
import { createEngine, type EngineOptions } from "./handler";
import { SearchTimeoutError } from "./search/find";
import { LocalRunner } from "./search/runner";
import { inspectColumn } from "./validation";
import { meta, testTable } from "../../tests/unit/engine/tableFixtures";

async function setup(options: EngineOptions = {}) {
  const engine = createEngine(options);
  let id = 0;
  const request = (body: EngineRequestBody) => engine.handle({ ...body, id: ++id }, () => {});
  async function send<T extends EngineRequestBody["type"]>(
    body: Extract<EngineRequestBody, { type: T }>,
  ): Promise<EngineResultMap[T]> {
    const reply = await request(body);
    if (reply.kind !== "result") throw new Error(reply.kind === "error" ? reply.error : reply.kind);
    return reply.result as EngineResultMap[T];
  }
  await send({ type: "open" });
  const file = new Blob(["品名,コード,個数\n鉛筆,旧番号,1\n消しゴム,A20,2\n"]);
  const book = await send({ type: "openCsv", file, fileName: "在庫.csv" });
  if (!book.ok) throw new Error(book.message);
  const { id: tableId, columns } = book.workbook.tables[0]!;
  const rule = (validation: NonNullable<ColumnChanges["validation"]> | null, col = 1) =>
    send({ type: "updateColumn", tableId, columnId: columns[col]!.id, changes: { validation } });
  const edit = (input: string, col = 1) =>
    send({ type: "setCell", tableId, row: 0, columnId: columns[col]!.id, input });
  const rows = () => send({ type: "getRows", tableId, start: 0, count: 3 });
  return { send, request, tableId, columns, rule, edit, rows };
}

const code = { kind: "regex", value: "A[0-9]{2}" } as const;

describe("健康診断から不可視文字を削除", () => {
  it("複数のセルの両端だけを削除し、列全体を一度で戻せる", async () => {
    const { send, tableId, columns, edit, rows } = await setup();
    const columnId = columns[1]!.id;
    await edit("　A B\nC\t");
    await send({ type: "setCell", tableId, columnId, row: 1, input: " B02　" });
    const before = await rows();
    await send({ type: "trimEdgeSpace", tableId, columnId });
    expect((await rows()).columns[1]).toEqual(["A B\nC", "B02"]);
    await send({ type: "undo" });
    expect(await rows()).toEqual(before);
    await send({ type: "redo" });
    expect((await rows()).columns[1]).toEqual(["A B\nC", "B02"]);
  });

  it("入力規則に違反する場合は変更せず、絞り込みで隠れた行は検査も変更もしない", async () => {
    const { send, request, tableId, columns, edit, rule, rows } = await setup();
    const columnId = columns[1]!.id;
    await edit(" A01 ");
    await send({ type: "setCell", tableId, columnId, row: 1, input: " B02 " });
    await rule(code);
    const trim = { type: "trimEdgeSpace", tableId, columnId } as const;
    expect(await request(trim)).toMatchObject({ kind: "error" });
    expect((await rows()).columns[1]).toEqual([" A01 ", " B02 "]);
    const filter = { type: "setFilter", tableId, columnId: columns[0]!.id } as const;
    await send({ ...filter, condition: { kind: "equals", text: "鉛筆" } });
    await send(trim);
    await send({ ...filter, condition: null });
    expect((await rows()).columns[1]).toEqual(["A01", " B02 "]);
  });
});

describe("列の入力規則", () => {
  it("設定前の値は保持し、正規表現は大文字小文字を区別して全体に照合する。空欄に戻せる", async () => {
    const { rule, edit, rows } = await setup();
    expect((await rule(code)).ok).toBe(true);
    for (const input of ["a01", "XA01", "A012", "/A01/"]) {
      expect(await edit(input)).toMatchObject({ ok: false, message: expect.any(String) });
    }
    expect((await rows()).columns[1]).toEqual(["旧番号", "A20"]);
    expect(await edit("A01")).toMatchObject({ ok: true, display: "A01" });
    expect(await edit("")).toMatchObject({ ok: true, display: "" });
  });

  it("検索の正規表現と同じ式でも入力規則では全角・半角を区別し、置換も一括で拒否する", async () => {
    const { send, tableId, rule, edit, rows } = await setup();
    await rule(code);
    expect((await edit("Ａ01")).ok).toBe(false);
    const before = await rows();
    const replace = { tableId, query: { query: "A20|鉛筆", regex: true }, replacement: "B01" };
    expect((await send({ type: "replaceCell", ...replace, row: 1, col: 1 })).ok).toBe(false);
    expect((await send({ type: "previewReplaceAll", ...replace })).ok).toBe(false);
    expect((await send({ type: "replaceAll", ...replace })).ok).toBe(false);
    expect(await rows()).toEqual(before);
  });

  it("連続入力とデコードの結果が規則から外れた場合は書き込まない", async () => {
    const { request, send, tableId, rule, edit, rows } = await setup();
    await edit("https://example.com/%E3%81%82");
    await rule({ kind: "contains", value: "%" });
    await rule({ kind: "number", min: 5 }, 2);
    const before = await rows();
    const range = { rowStart: 0, rowEnd: 1, colStart: 1, colEnd: 2 };
    expect(await request({ type: "decodeUrls", tableId, range })).toMatchObject({ kind: "error" });
    expect(await send({ type: "fillDown", tableId, range: { ...range, colStart: 2, colEnd: 3 }, overwrite: true })).toMatchObject({ ok: false });
    expect(await rows()).toEqual(before);
  });

  it("日付の挿入でも列の規則を守る", async () => {
    const { request, send, tableId, rule, rows, columns } = await setup();
    await send({ type: "changeType", tableId, columnId: columns[1]!.id, columnType: "date" });
    await rule({ kind: "startsWith", value: "2025-" });
    const before = await rows();
    const range = { rowStart: 0, rowEnd: 1, colStart: 1, colEnd: 2 };
    const now = { date: "2026-12-16", datetime: "2026-12-16 12:00:00", datetimeMs: "2026-12-16 12:00:00.000" };
    expect(await request({ type: "insertNow", tableId, range, kind: "date", now })).toMatchObject({ kind: "error" });
    expect(await rows()).toEqual(before);
    await rule(null);
    expect((await send({ type: "insertNow", tableId, range, kind: "date", now })).applied).toBe(1);
  });

  it("数値範囲がある列は解除するまでテキスト列や計算列に変更できない", async () => {
    const { request, send, tableId, columns, rule } = await setup();
    const columnId = columns[2]!.id;
    await rule({ kind: "number", min: 1 }, 2);
    expect(await request({ type: "changeType", tableId, columnId, columnType: "text" })).toMatchObject({ kind: "error" });
    expect(await send({ type: "setFormula", tableId, columnId, formula: "1+2" })).toMatchObject({ ok: false });
    await rule(null, 2);
    expect(await send({ type: "setFormula", tableId, columnId, formula: "1+2" })).toMatchObject({ ok: true });
  });

  it.each(["[", "(a+)+$"])("不正または危険な式 %s は設定できず、元の規則を維持する", async (value) => {
    const { rule, edit } = await setup();
    expect((await rule(code)).ok).toBe(true);
    expect(await rule({ kind: "regex", value })).toMatchObject({ ok: false, message: expect.any(String) });
    expect((await edit("B12")).ok).toBe(false);
    expect((await edit("A12")).ok).toBe(true);
  });

  it("規則の編集と解除はそれぞれ元に戻せて、違反した入力は履歴に残らない", async () => {
    const { rule, edit, send } = await setup();
    expect((await rule(code)).ok).toBe(true);
    expect((await rule({ kind: "startsWith", value: "B" })).ok).toBe(true);
    expect((await rule(null)).ok).toBe(true);
    await send({ type: "undo" });
    expect((await edit("A10")).ok).toBe(false);
    await send({ type: "undo" });
    expect((await edit("B10")).ok).toBe(false);
    await send({ type: "redo" });
    expect((await edit("A10")).ok).toBe(false);
    await send({ type: "redo" });
    expect((await edit("A10")).ok).toBe(true);
  });

  it("貼り付けの最後で規則に違反しても、前の行や他の列を上書きせず、行列も増やさない", async () => {
    const { request, send, tableId, rule, rows } = await setup();
    expect((await rule(code)).ok).toBe(true);
    const before = await rows();
    const values = [["ペン", "A10", "3", "赤"], ["紙", "A11", "4", "白"], ["筆", "B12", "5", "黒"]];
    expect(await request({ type: "pasteCells", tableId, row: 0, col: 0, values })).toMatchObject({
      kind: "error", error: expect.any(String),
    });
    expect(await rows()).toEqual(before);
    const result = await send({ type: "pasteCells", tableId, row: 0, col: 1, values: [["A12"], [""]] });
    expect(result.applied).toBe(2);
    expect((await rows()).columns[1]).toEqual(["A12", ""]);
  });

  it.each([
    ["startsWith", "AB.1", "XAB."],
    ["endsWith", "1AB.", "AB.1"],
    ["contains", "XAB.1", "XABC1"],
  ] as const)("文字列条件 %s は記号も文字通りに扱う", async (kind, valid, invalid) => {
    const { rule, edit } = await setup();
    expect((await rule({ kind, value: "AB." })).ok).toBe(true);
    expect((await edit(invalid)).ok).toBe(false);
    expect((await edit(valid)).ok).toBe(true);
  });

  it("文字数と数値の範囲は両端を含み、最大値より大きい最小値は設定できない", async () => {
    const { rule, edit } = await setup();
    expect((await rule({ kind: "length", min: 2, max: 3 })).ok).toBe(true);
    expect((await edit("あ")).ok).toBe(false);
    expect((await edit("あい")).ok).toBe(true);
    expect((await edit("あいう")).ok).toBe(true);
    expect((await edit("あいうえ")).ok).toBe(false);
    expect((await rule({ kind: "number", min: 5, max: 2 }, 2)).ok).toBe(false);
    expect((await rule({ kind: "number", min: 2, max: 5 }, 2)).ok).toBe(true);
    expect((await edit("0", 2)).ok).toBe(false);
    expect((await edit("2", 2)).ok).toBe(true);
    expect((await edit("5", 2)).ok).toBe(true);
    expect((await edit("6", 2)).ok).toBe(false);
  });
});

describe("既存データの入力規則違反", () => {
  it("正規表現の検査を完了できなければ違反なしと扱わず、規則を解除すると未検査の印も消える", async () => {
    const { rule, rows } = await setup({ createRegexRunner: () => ({
      test: async () => { throw new SearchTimeoutError(); },
      replace: async () => [],
    }) });
    const result = await rule(code);
    if (!result.ok) throw new Error(result.message);
    expect(result.workbook.tables[0]!.validationIncomplete).toBe(true);
    expect((await rows()).columns[1]).toEqual(["旧番号", "A20"]);
    const cleared = await rule(null);
    if (!cleared.ok) throw new Error(cleared.message);
    expect(cleared.workbook.tables[0]!.validationIncomplete).toBeUndefined();
  });

  it("適用前の検査は現在の規則も値も変更せず、取り消し履歴にも残らない", async () => {
    const { send, tableId, columns, rule, rows, edit } = await setup();
    await rule(code);
    const before = await rows();
    const preview = { type: "previewValidation", tableId, columnId: columns[1]!.id } as const;
    expect(await send({ ...preview, validation: { kind: "regex", value: "B[0-9]{2}" } })).toEqual({ ok: true, count: 2 });
    expect(await send({ ...preview, validation: { kind: "regex", value: "[" } })).toMatchObject({ ok: false });
    expect(await rows()).toEqual(before);
    expect((await edit("B12")).ok).toBe(false);
    await send({ type: "undo" });
    expect((await edit("B12")).ok).toBe(true);
  });

  it("辞書列の正規表現は違反を行ごとに数え、空欄と削除した行には印を付けない", async () => {
    const pattern = ["A01", "B12", null, "a01", "  "];
    const values = Array.from({ length: 10_000 }, (_, i) => pattern[i % pattern.length] ?? null);
    const table = testTable("t1", "在庫", [[meta("c1", "コード", "text", { validation: code }), values]]);
    const column = table.columns[0]!;
    const runner = new LocalRunner();
    const inspect = () => inspectColumn(table, column, column.meta, () => runner);
    const expected = Uint8Array.from(values, (value) => value === "B12" || value === "a01" ? 1 : 0);
    const before = await inspect();
    expect(before.count).toBe(4_000);
    expect(before.marks).toEqual(expected);

    // 途中の行を削除しても、残った行の印は元のスロットに対応する。
    table.removeRows([1, 2, 9_998]);
    expected[1] = expected[9_998] = 0;
    const after = await inspect();
    expect(after.count).toBe(3_998);
    expect(after.marks).toEqual(expected);
  });

  it("規則の設定・変更・解除と値の訂正・取り消しに合わせて、違反セルを更新する", async () => {
    const { columns, rule, rows, edit, send } = await setup();
    const id = columns[1]!.id;
    const marks = async () => Array.from((await rows()).violations?.find((v) => v.col === 1)?.marks ?? [0, 0]);
    const applied = await rule(code);
    if (!applied.ok) throw new Error(applied.message);
    expect(applied.workbook.tables[0]!.violations?.[id]).toBe(1);
    expect(await marks()).toEqual([1, 0]);
    expect((await rows()).columns[1]).toEqual(["旧番号", "A20"]);
    expect((await edit("A12")).ok).toBe(true);
    expect(await marks()).toEqual([0, 0]);
    await send({ type: "undo" });
    expect(await marks()).toEqual([1, 0]);
    expect((await rule({ kind: "startsWith", value: "旧" })).ok).toBe(true);
    expect(await marks()).toEqual([0, 1]);
    expect((await rule(null)).ok).toBe(true);
    expect(await marks()).toEqual([0, 0]);
    await send({ type: "undo" });
    expect(await marks()).toEqual([0, 1]);
  });

  it("健康診断は表示行だけ、保存用の件数は全行を数える。違反で絞り込んでも空欄は含まない", async () => {
    const { columns, tableId, rule, rows, send, edit } = await setup();
    const columnId = columns[1]!.id;
    expect((await edit("")).ok).toBe(true);
    const filter = await send({ type: "setFilter", tableId, columnId: columns[0]!.id, condition: { kind: "equals", text: "鉛筆" } });
    expect(filter.ok).toBe(true);
    const applied = await rule({ kind: "length", min: 4 });
    if (!applied.ok) throw new Error(applied.message);
    expect(applied.workbook.tables[0]!.violations?.[columnId]).toBe(1);
    const check = async () => {
      const result = await send({ type: "dataCheck", tableId });
      if (result.status !== "done") throw new Error(result.status);
      return result.columns.find((c) => c.columnId === columnId)!;
    };
    expect(await check()).toMatchObject({ violations: 0, empty: 1 });
    await send({ type: "clearFilter", tableId });
    expect(await check()).toMatchObject({ violations: 1, empty: 1 });
    const isolated = await send({ type: "setFilter", tableId, columnId, condition: { kind: "validationErrors" } });
    expect(isolated.ok).toBe(true);
    expect((await rows()).columns[1]).toEqual(["A20"]);
    expect((await rows()).violations?.find((v) => v.col === 1)?.marks).toEqual(Uint8Array.of(1));
    await rule(null);
    expect((await rows()).columns[1]).toEqual(["", "A20"]);
  });
});
