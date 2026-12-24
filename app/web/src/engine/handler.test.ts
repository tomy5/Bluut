import { Workbook } from "./workbook";
import { vi, afterEach, describe, expect, it } from "vitest";
import { createEngine, type EngineOptions } from "./handler";
import { importCsv, previewCsv } from "./io/csv/csvLoader";
import { meta, testTable } from "../../tests/unit/engine/tableFixtures";
import { writeXlsx } from "./io/excel/xlsx";
import { readXlsx } from "./io/excel/xlsxReader";
import { writeBluut } from "./io/bluut/codec";
import { ZipReader, writeZip } from "./io/zip";
import { defaultContext } from "./types/values";
import { LOCALES, msg, setLocale, type Locale } from "../shared/i18n";
import {
  ENGINE_PROTOCOL_VERSION,
  nothingToSave,
  type EngineEvent,
  type EngineMessage,
  type EngineRequest,
  type EngineRequestBody,
  type EngineResultMap,
  type WorkbookInfo,
} from "../shared/protocol";

function setup(options: EngineOptions = {}) {
  const engine = createEngine(options);
  const emitted: EngineMessage[] = [];
  let id = 1;
  async function send<T extends EngineRequestBody["type"]>(
    body: Extract<EngineRequestBody, { type: T }>,
  ): Promise<EngineResultMap[T]> {
    const message = await engine.handle({ ...body, id: id++ }, (m) => emitted.push(m));
    if (message.kind !== "result") throw new Error(message.kind === "error" ? message.error : message.kind);
    return message.result as EngineResultMap[T];
  }
  const raw = (body: EngineRequestBody) => engine.handle({ ...body, id: 99 }, (m) => emitted.push(m));
  return { engine, send, raw, emitted };
}

/** revision は表の情報を取得するたびに採番される。ほかの項目はすべて比較する。 */
function expectUnchanged(before: WorkbookInfo, after: WorkbookInfo) {
  expect(after.tables).toHaveLength(before.tables.length);
  const tables = before.tables.map((table, i) => {
    const revision = after.tables[i]!.revision;
    expect(revision).toBeGreaterThan(table.revision);
    return { ...table, revision };
  });
  expect(after).toEqual({ ...before, tables });
}

const csv = (text: string) => new Blob([text]);

/** CSV を新しいブックとして開く */
async function importSales(send: ReturnType<typeof setup>["send"], text = "支店,金額\n東京,1200\n大阪,300\n", fileName = "売上.csv") {
  const result = await send({ type: "openCsv", file: csv(text), fileName });
  if (!result.ok) throw new Error(result.message);
  return { result, tableId: result.activeTableId! };
}

/** 開いているブックの最初のテーブルに値を1つ入れる（空のブックは保存できないので） */
async function fillOne(send: ReturnType<typeof setup>["send"], result: { activeTableId: string | null }) {
  await send({ type: "setCell", tableId: result.activeTableId!, row: 0, columnId: "c1", input: "1" });
}

it("参照列を削除した保存条件を呼び出しても、現在の絞り込みを壊さない", async () => {
  const { send, engine } = setup();
  const { tableId } = await importSales(send);
  const groups = [[{ columnId: "c2", condition: { kind: "gt" as const, value: "500" } }]];
  const savedFilters = [{ name: "高額", filters: [], groups }];
  await send({ type: "setSavedFilters", tableId, savedFilters });
  await send({ type: "deleteColumns", tableId, columnIds: ["c2"] });
  await send({ type: "setFilter", tableId, columnId: "c1", condition: { kind: "equals", text: "大阪" } });
  const table = engine.workbook.table(tableId);
  expect(table.savedFilters).toEqual(savedFilters);
  expect(await send({ type: "applyFilter", tableId, filters: [], groups })).toMatchObject({
    ok: false, message: msg.check.columnNotFound,
  });
  expect(table.viewCount()).toBe(1);
  expect(table.filters[0]?.columnId).toBe("c1");
});

describe("グループ別集計", () => {
  const spec = (sourceId: string) => ({
    sourceId, keys: ["c1"], metrics: [{ kind: "sum" as const, columnId: "c2", name: "合計" }],
  });

  it.each([[1, true], [2, false]] as const)("保存で空行（位置 %i）を除くとき、対象が変わる集計だけ開き直しても要更新になる", async (at, stale) => {
    const { send, engine } = setup();
    const { tableId } = await importSales(send, "支店,金額\n東京,10\n大阪,30");
    await send({ type: "addRows", tableId, at });
    const { tableId: targetId } = await send({ type: "applyGroup", spec: spec(tableId) });
    const result = () => engine.workbook.table(targetId);
    const saved = await send({ type: "fileContent", format: "bluut" });
    if (!saved.ok) throw new Error(saved.message);
    expect(result().groupStale).toBe(false);
    expect(engine.workbook.table(tableId).rowCount).toBe(3);
    await send({ type: "fileSaved", revision: saved.revision, name: "支店" });
    expect(await send({ type: "openFile", file: saved.file, fileName: "支店.bluut" })).toMatchObject({ ok: true });
    expect(engine.workbook.table(tableId).rowCount).toBe(2);
    expect(result().groupStale).toBe(stale);
    await send({ type: "applyGroup", targetId, spec: spec(tableId) });
    expect(result().rowCount).toBe(2);
    expect(result().groupStale).toBe(false);
  });

  it("集計の作成・更新で結果列だけを測り、保存済みの集計表は測り直さない", async () => {
    const { send, raw } = setup();
    const { tableId } = await importSales(send, "支店,金額\n東京,10\n大阪,30\n東京,5");
    const plan = spec(tableId);
    const created = await raw({ type: "applyGroup", spec: plan });
    const fit = { fitSamples: [{ tableIndex: 1, columns: [{ index: 0 }, { index: 1 }] }] };
    expect(created).toMatchObject(fit);
    if (created.kind !== "result" || !("tableId" in created.result)) throw new Error("集計失敗");
    const targetId = created.result.tableId;
    expect(await raw({ type: "applyGroup", spec: plan, targetId })).toMatchObject(fit);
    const saved = await send({ type: "saveFile" });
    if (!saved.ok) throw new Error(saved.message);
    expect(await raw({ type: "openFile", file: saved.file, fileName: "集計.bluut" })).not.toHaveProperty("fitSamples");
  });

  it("集計表だけを複数列で並べ替え、絞り込みと編集保護を保って取り消し・やり直しできる", async () => {
    const { send, engine } = setup();
    const { tableId } = await importSales(send, "支店,金額\nB,20\nC,5\nA,20\nD,30");
    const { tableId: id } = await send({ type: "applyGroup", spec: spec(tableId) });
    const result = engine.workbook.table(id);
    const source = engine.workbook.table(tableId);
    const visible = () => Array.from({ length: result.viewCount() }, (_, i) => result.columns[0]!.data.value(result.viewSlot(i)));
    await send({ type: "setFilter", tableId: id, columnId: "c2", condition: { kind: "range", min: "20", max: "" } });
    await send({ type: "sortRows", tableId: id, keys: [{ columnId: "c2", direction: "desc" }, { columnId: "c1", direction: "asc" }] });
    expect(visible()).toEqual(["D", "A", "B"]);
    await send({ type: "undo" });
    expect(visible()).toEqual(["B", "A", "D"]);
    await send({ type: "redo" });
    expect(visible()).toEqual(["D", "A", "B"]);
    expect(result.groupStale).toBe(false);
    expect(source.filtered).toBe(false);
    expect(Array.from(source.order.slice(0, 4))).toEqual([0, 1, 2, 3]);
    expect(await send({ type: "setCell", tableId: id, row: 0, columnId: "c2", input: "99" })).toEqual({ ok: false, message: msg.group.locked });
    await send({ type: "applyGroup", targetId: id, spec: spec(tableId) });
    expect(engine.workbook.table(id).viewCount()).toBe(4);
    await send({ type: "undo" });
    expect(engine.workbook.table(id)).toBe(result);
    expect(visible()).toEqual(["D", "A", "B"]);
  });

  it("明細はページをまたいでも重複せず、元表の変更後は更新まで明細を出さない", async () => {
    const { send, engine } = setup();
    const { tableId } = await importSales(send, "支店,金額\n" + "東京,1\n大阪,2\n".repeat(51));
    const { tableId: id } = await send({ type: "applyGroup", spec: spec(tableId) });
    const before = engine.workbook.info();
    const details = (start: number) => send({ type: "groupDetails", tableId: id, row: 0, start });
    const page = await details(0);
    if (!page.ok || page.next === null) throw new Error("明細がありません");
    expect(page.rows).toHaveLength(50);
    expect(page.rows[49]?.number).toBe(99);
    expect(await details(page.next)).toMatchObject({ ok: true, rows: [{ number: 101 }], next: null });
    expectUnchanged(before, engine.workbook.info());
    await send({ type: "setCell", tableId, row: 0, columnId: "c2", input: "10" });
    expect(await details(0)).toEqual({ ok: false, message: msg.group.refreshDetails });
  });

  it("プレビューでは表を増やさず、編集・更新を順に戻しても値と更新表示が一致する", async () => {
    const { send, engine } = setup();
    const { tableId } = await importSales(send, "支店,金額,メモ\n東京,10,x\n大阪,30,y\n東京,5,z");
    const plan = spec(tableId);
    expect(await send({ type: "previewGroup", spec: plan })).toEqual({
      ok: true, headers: ["支店", "合計"], rows: [["東京", "15"], ["大阪", "30"]], count: 2, errors: 0,
    });
    expect(engine.workbook.tables).toHaveLength(1);
    const { tableId: targetId } = await send({ type: "applyGroup", spec: plan });
    const check = (value: string, stale: boolean) => {
      const t = engine.workbook.table(targetId);
      expect(t.groupStale).toBe(stale);
      expect(t.readRows(0, 1)[1]).toEqual([value]);
    };
    await send({ type: "setCell", tableId, row: 0, columnId: "c3", input: "etc" });
    check("15", false);
    expect(await send({ type: "setCell", tableId: targetId, row: 0, columnId: "c2", input: "999" })).toMatchObject({ ok: false });
    await send({ type: "setCell", tableId, row: 0, columnId: "c2", input: "20" });
    check("15", true);
    await send({ type: "applyGroup", targetId, spec: plan });
    check("25", false);
    await send({ type: "undo" });
    check("15", true);
    await send({ type: "undo" });
    check("15", false);
    await send({ type: "redo" });
    check("15", true);
    await send({ type: "redo" });
    check("25", false);
    const exported = await send({ type: "exportCsv", tableId: targetId });
    if (!exported.ok) throw new Error(exported.message);
    expect(await exported.file.text()).toContain("東京,25");
  });

  it("絞り込んだ表は再読込後に要更新。元表を削除しても値が残り、変換後だけ編集できる", async () => {
    const { send, engine } = setup();
    const { tableId } = await importSales(send);
    await send({ type: "setFilter", tableId, columnId: "c1", condition: { kind: "values", values: ["大阪"], empty: false } });
    const { tableId: targetId } = await send({ type: "applyGroup", spec: spec(tableId) });
    const saved = await send({ type: "saveFile" });
    if (!saved.ok) throw new Error(saved.message);
    await send({ type: "openFile", file: saved.file, fileName: "地域.bluut" });
    const result = engine.workbook.table(targetId);
    expect(result.readRows(0, 5)).toEqual([["大阪"], ["300"]]);
    expect(result.groupStale && result.groupFiltered).toBe(true);
    await expect(send({ type: "setReadOnly", tableId: targetId, on: false })).rejects.toThrow(msg.group.locked);
    await send({ type: "deleteTable", tableIds: [tableId] });
    await expect(send({ type: "applyGroup", targetId, spec: spec(tableId) })).rejects.toThrow(msg.group.missing);
    await send({ type: "detachGroup", tableId: targetId });
    expect(await send({ type: "setCell", tableId: targetId, row: 0, columnId: "c2", input: "400" })).toMatchObject({ ok: true });
    await send({ type: "undo" });
    await send({ type: "undo" });
    expect(result.readOnly).toBe(true);
    expect(result.readRows(0, 1)[1]).toEqual(["300"]);
  });
});

describe("createEngine", () => {
  it("複数のCSVを取り込むときも、時差変換と末尾の0の通知はそれぞれのファイルに対応する", async () => {
    const { send } = setup();
    const files = [
      new File(["時刻\n2024-01-05T09:00:00Z\n"], "clock.csv"),
      new File(["番号\n1.10\n1.9\n"], "version.csv"),
    ];
    const result = await send({ type: "importFiles", files, afterTableId: null, inferChoices: true });
    if (!result.ok) throw new Error(result.message);
    expect(result.notice?.split("\n")).toEqual([
      expect.stringMatching(/^clock\.csv: .*「時刻」の1件.*時差/),
      expect.stringMatching(/^version\.csv: .*「番号」.*元の表記/),
    ]);
  });

  it("時差付きの日時だけを列ごとに数え、同じ瞬間は同じ現地時刻に変換する", async () => {
    const { send } = setup();
    const { result, tableId } = await importSales(send,
      "開始,終了,現地\n2024-01-05T09:00:00Z,2024-01-05T07:00:00-02:00,2024-01-05 09:00:00\n" +
      "2024-01-05T18:00:00+09:00,2024-01-05 09:00:00,2024-01-05 18:00:00\n");
    expect(result.notice).toContain("「開始」の2件");
    expect(result.notice).toContain("「終了」の1件");
    expect(result.notice).toContain("時差");
    expect(result.notice).not.toContain("「現地」");
    const read = (row: number) => send({ type: "getEditText", tableId, row, columnId: "c1" });
    expect(await read(0)).toEqual(await read(1));
    expect((await importSales(send, "日時\n2024-01-05T09:00:00\n")).result.notice).toBeNull();
  });

  it("Excelの文字列から変換した時差付きの日時も知らせる", async () => {
    const { send } = setup();
    const { file } = await writeXlsx([testTable("t1", "表", [[meta("c1", "コード", "text"), ["2024-01-05T09:00:00Z","2024-01-05 12:00:00"]]])]);
    const opened = await send({ type: "openExcel", file, fileName: "test.xlsx" });
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.notice).toContain("「コード」の1件");
  });

  it("Excelの文字列から変換した番号も知らせる", async () => {
    const { send } = setup();
    const { file } = await writeXlsx([testTable("t1", "表", [[meta("c1", "コード", "text"), ["1.10","1.9"]]])]);
    const opened = await send({ type: "openExcel", file, fileName: "test.xlsx" });
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.notice).toContain("「コード」");
  });

  it("末尾の0がある小数の桁数が混在するときだけ元の表記の消失を通知する", async () => {
    const { send } = setup();
    const { result } = await importSales(send, "版,固定,数量\n1.10,1.50,1.23\n1.20,2.00,2.5\n1.9,3.00,3.456\n");
    expect(result.workbook.tables[0]!.columns[0]!.type).toBe("number");
    expect(result.notice).toContain("「版」");
    expect(result.notice).toContain("元の表記");
    expect(result.notice).not.toMatch(/固定|数量/);
  });

  it("小数の桁数を全行で判定し、テキストに戻した列は除く", async () => {
    const { send } = setup();
    const { result } = await importSales(send, "番号,混在,一定\n" + "1.50,1.20,1.50\n".repeat(1000) + "2.5,1.9,2.00\n3.0,abc,\n");
    expect(result.notice).toContain("「番号」");
    expect(result.notice).not.toContain("一定");
    expect(result.notice?.match(/「混在」/g)).toHaveLength(1);
    expect((await importSales(send, "数量\n1.50\n2.00\n")).result.notice).toBeNull();
  });

  it("書き出しの数式エラーは絞り込みで隠れた行を含め、同じ行の複数エラーは1行として数える", async () => {
    const { send } = setup();
    const { tableId } = await importSales(send, "a,z\n-2.5,0\n-7,3\n");
    for (const [i, formula] of ["[a]/[z]", "1/[z]"].entries()) {
      const added = await send({ type: "addColumns", tableId, at: 2 + i });
      expect(await send({ type: "setFormula", tableId, columnId: added.columnIds[0]!, formula })).toMatchObject({ ok: true });
    }
    await send({ type: "duplicateTable", tableId });
    const filtered = await send({ type: "setFilter", tableId, columnId: "c2", condition: { kind: "range", min: "1", max: "" } });
    expect(filtered).toMatchObject({ ok: true });
    expect(await send({ type: "exportErrorRows", tableId })).toEqual({ count: 1 });
    expect(await send({ type: "exportErrorRows" })).toEqual({ count: 2 });
  });

  it("貼り付けで変わらない計算列の点を残し、同じ件数でもエラーの行が移れば引き継がない", async () => {
    const { send } = setup();
    const { tableId } = await importSales(send, "支店,数量,金額\n東京,0,10\n大阪,1,20\n");
    const added = await send({ type: "addColumns", tableId, at: 3 });
    const columnId = added.columnIds[0]!;
    expect(await send({ type: "setFormula", tableId, columnId, formula: "1 / [数量]" })).toMatchObject({ ok: true });
    const check = () => send({ type: "dataCheckStatus", tableId });
    expect((await check()).columns[3]).toContain("formula");
    const paste = async (col: number, values: string[][]) =>
      (await send({ type: "pasteCells", tableId, row: 0, col, values })).workbook.tables[0]!.cachedChecks;
    expect((await paste(2, [["11"], ["22"]]))?.issues[3]).toContain("formula");
    expect((await paste(1, [["1"], ["0"]]))?.issues[3]).toBeUndefined();
    expect((await check()).columns[3]).toContain("formula");
  });

  it("コピー後に編集した表や別ブックの同じ座標を切り取りで消さない", async () => {
    const { send } = setup();
    const { tableId } = await importSales(send);
    const range = { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 };
    const copy = () => send({ type: "copyCells", tableId, range });
    const clear = (cutVersion: number) => send({ type: "clearCells", tableId, range, cutVersion });
    const before = await copy();
    await send({ type: "setCell", tableId, row: 0, columnId: "c1", input: "名古屋" });
    expect((await clear(before.cutVersion)).skipped).toBe(true);
    const edited = await copy();
    expect(edited.text).toBe("名古屋");
    expect((await importSales(send)).tableId).toBe(tableId);
    expect((await clear(edited.cutVersion)).skipped).toBe(true);
    const current = await copy();
    expect(current.text).toBe("東京");
    await clear(current.cutVersion);
    expect((await send({ type: "getEditText", tableId, row: 0, columnId: "c1" })).text).toBe("");
  });

  it("同じIDの表を別のブックで開いても、列の診断を引き継がない", async () => {
    const { send } = setup();
    const { tableId } = await importSales(send, '列名\n"空白 "\n');
    const request = { type: "dataCheckStatus", tableId } as const;
    expect(await send(request)).toEqual({ status: "warning", columns: { 0: ["edgeSpace"] } });
    expect((await importSales(send, "列名\n空白\n")).tableId).toBe(tableId);
    expect(await send(request)).toEqual({ status: "normal", columns: {} });
  });

  it("重複した値のある列を取得し、別のブックの同じIDの表と区別する", async () => {
    const { send } = setup();
    const { tableId } = await importSales(send, "支店,金額\n東京,1\n東京,2\n");
    const request = { type: "duplicateColumns", tableId } as const;
    expect(await send(request)).toEqual({ status: "done", columns: [0] });
    expect((await importSales(send)).tableId).toBe(tableId);
    expect(await send(request)).toEqual({ status: "done", columns: [] });
  });

  it("指定した列の表示行だけを診断し、存在しない列では全列診断に切り替えない", async () => {
    const { send, raw, emitted } = setup();
    const { tableId } = await importSales(send, "支店,金額\n東京,100\n大阪,100\n東京,200\n");
    await send({ type: "setFilter", tableId, columnId: "c1", condition: { kind: "values", values: ["東京"], empty: false } });
    emitted.length = 0;
    expect(await send({ type: "dataCheck", tableId, columnId: "c2" })).toMatchObject({
      status: "done", rows: 2, filtered: true, columns: [{ columnId: "c2", duplicated: 0 }],
    });
    expect(emitted.at(-1)).toMatchObject({ kind: "progress", loaded: 1, total: 1 });
    expect(await raw({ type: "dataCheck", tableId, columnId: "gone" })).toMatchObject({ kind: "error", error: msg.check.columnNotFound });
    expect(await send({ type: "dataCheck", tableId })).toMatchObject({
      status: "done", columns: [{ columnId: "c1", duplicated: 2 }, { columnId: "c2", duplicated: 0 }],
    });
  });

  it("重複削除の件数を数えている途中で閉じても、次の集計は中止しない", async () => {
    const { engine, send } = setup();
    const t = testTable("d", "重複", [[meta("a", "支店", "text"), Array(50000).fill("A")]]);
    engine.workbook.tables.push(t);
    const request = { type: "countDuplicates" as const, tableId: t.id, columnIds: ["a"] };
    const controller = new AbortController();
    const pending = engine.handle({ ...request, id: 100 }, () => {}, controller.signal);
    controller.abort();
    expect(await pending).toMatchObject({ kind: "error", cancelled: true });
    expect(await send({ ...request })).toEqual({
      ok: true, duplicates: 49999, remaining: 1,
      examples: [
        { kept: 0, removed: 1, values: ["A"] },
        { kept: 0, removed: 2, values: ["A"] },
        { kept: 0, removed: 3, values: ["A"] },
      ],
    });
  });

  it("重複の例は非表示行を含む並びと選択した列の順を使い、実際に消す行と一致する", async () => {
    const { engine, send } = setup();
    const t = testTable("d", "支店", [
      [meta("a", "支店", "text"), ["東京", "大阪", "東京", null, null, null]],
      [meta("b", "金額", "number"), [100, 200, 100, null, null, null]],
      [meta("c", "番号", "number"), [1, 2, 3, 4, null, null]],
    ]);
    t.setOrder(Uint32Array.of(2, 3, 4, 0, 1, 5));
    t.setFilter([{ columnId: "c", condition: { kind: "values", values: ["1"], empty: false } }], Uint8Array.of(1, 0, 0, 0, 0, 0));
    engine.workbook.tables.push(t);
    const before = engine.workbook.info();
    const target = { tableId: t.id, columnIds: ["b", "a"] };
    expect(await send({ type: "countDuplicates", ...target })).toEqual({
      ok: true, duplicates: 2, remaining: 4,
      examples: [
        { kept: 0, removed: 3, values: ["100", "東京"] },
        { kept: 2, removed: 5, values: ["", ""] },
      ],
    });
    expectUnchanged(before, engine.workbook.info());
    expect(await send({ type: "removeDuplicates", ...target })).toMatchObject({ ok: true, removed: 2 });
    expect(t.order.slice(0, t.rowCount)).toEqual(Uint32Array.of(2, 3, 4, 1));
    expect(await send({ type: "countDuplicates", ...target })).toEqual({ ok: true, duplicates: 0, remaining: 4, examples: [] });
  });

  it("重複の判定は全選択列で行い、例だけ先頭2列と短い文字に絞る", async () => {
    const { engine, send } = setup();
    const prefix = "a".repeat(47);
    const t = testTable("d", "商品", [
      [meta("a", "商品名", "text"), Array(3).fill(prefix + "😀商品")],
      [meta("b", "個数", "number"), [0, 0, 0]],
      [meta("c", "分類", "text"), ["A", "B", "B"]],
    ]);
    engine.workbook.tables.push(t);
    expect(await send({ type: "countDuplicates", tableId: t.id, columnIds: ["a", "b", "c"] })).toEqual({
      ok: true, duplicates: 1, remaining: 2, examples: [{ kept: 1, removed: 2, values: [prefix + "…", "0"] }],
    });
  });

  it("各入力列を単独で指定した削除件数と一括取得の件数が一致する", async () => {
    const { send, engine } = setup();
    const t = testTable("d", "重複", [
      [meta("a", "支店", "text"), ["A", "A", "A", "a", null, null, null]],
      [meta("b", "合計", "number", { formula: "1" }), [1, 1, 1, 1, 1, null, null]],
      [meta("c", "金額", "number"), [-0, 0, 3, 4, null, null, null]],
    ]);
    // 完全な空行と計算列だけ値のある行を区別するため、計算済みの表をそのまま使う。
    engine.workbook.tables.push(t);
    t.setFilter([{ columnId: "a", condition: { kind: "notEmpty" } }], Uint8Array.of(1, 1, 1, 1, 0, 0, 0));
    await send({ type: "duplicateColumns", tableId: t.id });
    const request = { type: "duplicateCounts", tableId: t.id } as const;
    const { counts } = await send(request);
    expect(counts).toEqual({ a: 3, c: 2 });
    for (const id of ["a", "c"]) {
      expect(counts[id]).toBe(engine.workbook.countDuplicates(t.id, [id]).duplicates);
    }
    t.columns[2]!.data.set(6, 9);
    expect(await send(request)).toEqual({ counts: { a: 2, c: 1 } });
  });

  it("ping にプロトコルのバージョンを返す", async () => {
    const { send } = setup();
    expect(await send({ type: "ping" })).toEqual({ protocolVersion: ENGINE_PROTOCOL_VERSION });
  });

  it("CSV を新しいブックとして開く。型は値から推測し、確かめる画面は出さない", async () => {
    const { send, emitted } = setup();
    await send({ type: "open" });
    const { result, tableId } = await importSales(send);
    expect(result.book).toEqual({ name: "売上", named: true });
    expect(result.notice).toBeNull();
    const table = result.workbook.tables.find((t) => t.id === tableId)!;
    expect([table.name, table.columns.map((c) => c.type)]).toEqual(["売上", ["text", "number"]]);
    // 起動したときの空の表は残らない。開いただけなので、元に戻す対象にしない
    expect(result.workbook.tables).toHaveLength(1);
    expect(result.workbook.undoLabel).toBeNull();
    expect(emitted.some((m) => m.kind === "progress")).toBe(true);
    expect(await send({ type: "getRows", tableId, start: 1, count: 5 })).toEqual({
      start: 1,
      columns: [["大阪"], ["300"]],
    });
  });

  it.each([["csv", ","], ["tsv", "\t"]])("%s の選択肢の判定理由には全行の空欄以外の件数と種類数を残す", async (ext, separator) => {
    const { send, engine } = setup();
    await send({ type: "open" });
    const rows = Array.from({ length: 1000 }, (_, i) => [i, i % 2 ? "東京" : "大阪"]);
    rows[1]![1] = "";
    rows.push([1000, "京都"]);
    const input = [["番号", "支店"], ...rows].map((row) => row.join(separator)).join("\n");
    const { result, tableId } = await importSales(send, input, "支店." + ext);
    const [number, branch] = result.workbook.tables[0]!.columns;
    expect(number!.choiceInference).toBeUndefined();
    expect(branch!.options).toHaveLength(3);
    const inference = { count: 1000, distinct: 3 };
    expect(branch!.choiceInference).toEqual(inference);
    const zip = await ZipReader.open(await writeBluut(engine.workbook));
    expect(new TextDecoder().decode(await zip.read("manifest.json"))).not.toContain("choiceInference");

    const request = { type: "changeType", tableId, columnId: branch!.id } as const;
    const text = await send({ ...request, columnType: "text" });
    expect(text.workbook.tables[0]!.columns[1]!.choiceInference).toBeUndefined();
    const choice = await send({ ...request, columnType: "choice" });
    expect(choice.workbook.tables[0]!.columns[1]!.choiceInference).toBeUndefined();
    await send({ type: "undo" });
    expect((await send({ type: "undo" })).workbook.tables[0]!.columns[1]!.choiceInference).toEqual(inference);
  });

  it.each([["csv", ","], ["tsv", "\t"]])("%s の1,001行目で選択肢の条件を外れた列は元の文字を保つ", async (ext, separator) => {
    const { send } = setup();
    const headers = ["種類数", "長さ", "改行", "先頭の空白", "末尾の空白"];
    const last = ["支店21", "あ".repeat(31), "東\n京", " 東京", "東京　"];
    const rows = Array.from({ length: 1000 }, (_, i) => headers.map(() => `支店${i % 20 + 1}`));
    const input = [headers, ...rows, last.map((value) => `"${value}"`)].map((row) => row.join(separator)).join("\n");
    const { result, tableId } = await importSales(send, input, "支店." + ext);
    for (const column of result.workbook.tables[0]!.columns) {
      expect(column.type).toBe("text");
      expect(column.choiceInference).toBeUndefined();
    }
    const { columns } = await send({ type: "getRows", tableId, start: 999, count: 2 });
    expect(columns).toEqual(last.map((value) => ["支店20", value]));
  });

  it("推測した型に合わない値が後ろの行にあれば、値を消さないようテキストの列にして知らせる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    // 型は先頭の 1,000 行から推測する。その後ろに数として読めない値を置く
    const rows = Array.from({ length: 1200 }, (_, i) => `${i + 1},${i === 1100 ? "なし" : i * 10}`).join("\n");
    const { result, tableId } = await importSales(send, `番号,金額\n${rows}\n`, "在庫.csv");
    expect(result.workbook.tables[0]!.columns.map((c) => c.type)).toEqual(["number", "text"]);
    expect(result.notice).toBe(
      "数値として読めない値が1件ある「金額」は、値を消さないようテキストの列にしました。型は列名の左のアイコンから変えられます",
    );
    expect(await send({ type: "getRows", tableId, start: 1100, count: 1 })).toEqual({ start: 1100, columns: [["1101"], ["なし"]] });
  });

  it("桁が多い数（ほかのツールの計算結果など）は、数値の列のまま有効数字15桁（通貨は小数10桁）に丸めて読み、列と件数を知らせる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { result, tableId } = await importSales(send, "品名,割合,金額\nA,0.30000000000000004,€1.123456789012\nB,0.25,€2\nC,0.12345678915,€3\n", "割合.csv");
    expect(result.workbook.tables[0]!.columns.map((c) => c.type)).toEqual(["text", "number", "currency"]);
    expect(result.notice).toBe(
      "「割合」の1件、「金額」の1件は桁が多いため、丸めて読みました。数値は有効数字15桁、通貨は小数10桁まで持てます",
    );
    expect(await send({ type: "getEditText", tableId, row: 0, columnId: "c2" })).toEqual({ text: "0.3" });
    expect(await send({ type: "getEditText", tableId, row: 2, columnId: "c2" })).toEqual({ text: "0.12345678915" });
    expect(await send({ type: "getEditText", tableId, row: 0, columnId: "c3" })).toEqual({ text: "1.123456789" });
  });

  it("年のない日付（12/5）は、開いた年で値が変わらないよう日付にせずテキストで読み、列と直し方を知らせる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { result, tableId } = await importSales(send, "品名,納品日,受付\nA,12/5,2026/12/5 9:00\nB,1/10,12/6 10:00\n", "納品.csv");
    expect(result.workbook.tables[0]!.columns.map((c) => c.type)).toEqual(["text", "text", "text"]);
    expect(result.notice).toBe(
      "「納品日」、「受付」の列には 12/5 のような年のない日付があるため、テキストのまま読みました。年が分からず、月/日と日/月のどちらで読むかも国によって違うためです。日付にするには、列の型を「日付」に変えてください。今年の月/日として読みます",
    );
    expect(await send({ type: "getEditText", tableId, row: 0, columnId: "c2" })).toEqual({ text: "12/5" });
    // 年の付いた日付だけなら、今までどおり日付
    const dated = await importSales(send, "品名,納品日\nA,2026/12/5\n", "年あり.csv");
    expect(dated.result.workbook.tables[0]!.columns.map((c) => c.type)).toEqual(["text", "date"]);
    expect(dated.result.notice).toBeNull();
  });

  it("「¥」「$」の列は円・米ドルとして読み、ほかの通貨なら列の設定で変えるよう知らせる（「円」「€」なら知らせない）", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { result } = await importSales(send, "品名,単価,送料,手数料,税\nA,¥1200,$3,1200円,€5\nB,¥980,$12.50,980円,€2\n", "通貨.csv");
    expect(result.workbook.tables[0]!.columns.map((c) => c.type)).toEqual(["text", "currency", "currency", "currency", "currency"]);
    expect(result.notice).toBe(
      "「単価」の列は、円 ¥ として読みました。「¥」はほかの国の通貨にも使われるため、記号だけでは決まりません。ほかの通貨なら、列の設定の「通貨」で変えてください。" +
        "「送料」の列は、米ドル $ として読みました。「$」はほかの国の通貨にも使われるため、記号だけでは決まりません。ほかの通貨なら、列の設定の「通貨」で変えてください",
    );
  });

  it("CSV の後半に列と違う通貨の値があれば、通貨を変換せず、列をテキストとして読み直して知らせる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    // 型の推定は先頭の行（円）で決まり、1001行目の「€20」は本読み込みで見つかる
    const { result, tableId } = await importSales(send, "金額\n" + "10円\n".repeat(1000) + "€20\n", "通貨が混ざる.csv");
    expect(result.workbook.tables[0]!.columns.map((c) => c.type)).toEqual(["text"]);
    expect(await send({ type: "getRows", tableId, start: 1000, count: 1 })).toEqual({ start: 1000, columns: [["€20"]] });
    expect(result.notice).toBe("通貨として読めない値が1件ある「金額」は、値を消さないようテキストの列にしました。型は列名の左のアイコンから変えられます");
    // 「¥」と「円」と記号のない数は、同じ円として今までどおり読む
    const same = await importSales(send, "金額\n" + "10円\n".repeat(1000) + "¥20\n30\n", "円だけ.csv");
    expect(same.result.workbook.tables[0]!.columns.map((c) => [c.type, c.format.currency])).toEqual([["currency", "JPY"]]);
    expect(same.result.notice).toBeNull();
  });

  it("型に合わない入力は、エラーではなく理由つきの結果で返す", async () => {
    const { send } = setup();
    await importSales(send);
    expect(await send({ type: "setCell", tableId: "t1", row: 0, columnId: "c2", input: "千" })).toEqual({
      ok: false,
      message: "数値として読めません：「千」",
    });
    const ok = await send({ type: "setCell", tableId: "t1", row: 0, columnId: "c2", input: "1000" });
    expect(ok.ok && [ok.workbook.undoLabel, ok.display]).toEqual(["セルの編集", "1000"]);
    expect((await send({ type: "undo" })).label).toBe("セルの編集");
  });

  it("CSV に10万字を超えるセルがあれば開かずに件数を返し、頼まれたら10万字に切り詰めて開いて知らせる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const long = "あ".repeat(100_003);
    // 金額の列は先頭の行から数値と推測し、後ろの長い値でテキストの列に読み直す（そのときも数える）
    const text = `メモ,金額\n${long},100\n短い,200\n${long},${long}\n`;
    const first = await send({ type: "openCsv", file: csv(text), fileName: "長文.csv" });
    expect(first).toEqual({ ok: false, needTruncate: true, message: "「メモ」の2件、「金額」の1件が、1セルに入る100,000字を超えています" });
    const opened = await send({ type: "openCsv", file: csv(text), fileName: "長文.csv", truncateLongText: true });
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.notice).toContain("「メモ」の2件、「金額」の1件は100,000字を超えていたため、100,000字に切り詰めて読みました");
    const rows = await send({ type: "getRows", tableId: opened.activeTableId!, start: 0, count: 3 });
    expect(rows.columns[0]!.map((v) => v.length)).toEqual([100_000, 2, 100_000]);

    // 一覧への貼り付け（テキスト）も同じ
    const paste = { type: "pasteTable", afterTableId: null, html: "", text: `メモ\t金額\n${long}\t1\n` } as const;
    expect(await send(paste)).toMatchObject({ ok: false, needTruncate: true, message: "「メモ」の1件が、1セルに入る100,000字を超えています" });
    expect(await send({ ...paste, truncateLongText: true })).toMatchObject({ ok: true });
  });

  it("読み込みのエラーや、ないテーブルは日本語のメッセージで返す", async () => {
    const { send, raw } = setup();
    await send({ type: "open" });
    expect(await send({ type: "openCsv", file: csv('a\n"abc\n'), fileName: "x.csv" })).toEqual({
      ok: false,
      message: "「x.csv」を開けませんでした。1行目：引用符 \" が閉じられていません",
    });
    expect(await send({ type: "openCsv", file: csv(""), fileName: "空.csv" })).toEqual({
      ok: false,
      message: "「空.csv」を開けませんでした。CSVファイルが空です",
    });
    expect(await raw({ type: "getRows", tableId: "t9", start: 0, count: 1 })).toEqual({
      id: 99,
      kind: "error",
      error: "テーブルが見つかりません",
    });
  });
});

describe("自動復旧", () => {
  const recoveryMeta = { name: "作業中", rows: 2, time: 123, generation: "initial" };

  it("通常保存の直後に始まる復旧記録は同じ列を再処理せず、以降の編集は反映する", async () => {
    const { send, engine } = recoveryEngine();
    const { tableId } = await importSales(send, "支店,金額\n東京,10\n大阪,30");
    const digest = vi.spyOn(crypto.subtle, "digest");
    try {
      expect(await send({ type: "fileContent", format: "bluut" })).toMatchObject({ ok: true });
      expect(digest).toHaveBeenCalled();
      digest.mockClear();
      expect(await send({ type: "recordRecovery", key: "draft", meta: recoveryMeta })).toEqual({ ok: true });
      expect(digest).not.toHaveBeenCalled();
      await send({ type: "setCell", tableId, row: 0, columnId: "c2", input: "55" });
      expect(await send({ type: "recordRecovery", key: "draft", meta: recoveryMeta })).toEqual({ ok: true });
      expect(await send({ type: "restoreRecovery", key: "draft", previous: false })).toMatchObject({ ok: true });
      expect(engine.workbook.table(tableId).readRows(0, 2)[1]).toEqual(["55", "30"]);
    } finally {
      digest.mockRestore();
    }
  });

  function recoveryEngine() {
    const events: EngineEvent[] = [];
    let version: Awaited<ReturnType<NonNullable<EngineOptions["recovery"]>["readRecovery"]>>;
    const store: NonNullable<EngineOptions["recovery"]> = {
      writeRecovery: async (_key, meta, manifest, parts) => { version = { meta, manifest, parts: new Map(parts) }; },
      readRecovery: async () => version,
    };
    return { ...setup({ recovery: store, onEvent: e => events.push(e) }), store, events };
  }

  it("復旧時は非表示行を巻き込む選択だけ入力起点の1セルに縮める", async () => {
    const { send, store } = recoveryEngine();
    const { tableId } = await importSales(send, "支店\n大阪\n東京\n名古屋\n東京\n東京\n");
    await send({ type: "setFilter", tableId, columnId: "c1", condition: { kind: "equals", text: "東京" } });
    const point = (row: number) => ({ row, col: 0 });
    const record = async (from: number, to: number) => {
      const selection = { anchor: point(from), focus: point(to) };
      const view = { tableId, transposed: false, scroll: { x: 0, y: 0 }, selection };
      expect(await send({ type: "recordRecovery", key: "draft", meta: { ...recoveryMeta, view } })).toEqual({ ok: true });
      return (await store.readRecovery("draft", false)).meta.view?.selection;
    };
    expect(await record(1, 0)).toEqual({ anchor: point(3), focus: point(3) });
    expect(await record(1, 2)).toEqual({ anchor: point(3), focus: point(4) });
  });

  it("大きな文字列列を遅れて符号化しても、復旧するのは記録開始時の値だけ", async () => {
    const { send, engine } = recoveryEngine();
    const rows = 40_000;
    const table = testTable("t1", "明細", [
      [meta("c1", "品番", "text"), Array.from({ length: rows }, (_, i) => "品番" + i)],
      [meta("c2", "金額", "number"), Array(rows).fill(10)],
    ]);
    engine.workbook.loadTables([table]);
    const recording = send({ type: "recordRecovery", key: "draft", meta: { ...recoveryMeta, rows } });
    for (const column of table.columns) column.data.set(rows - 1, null);
    expect(await recording).toEqual({ ok: true });
    expect(await send({ type: "restoreRecovery", key: "draft", previous: false })).toMatchObject({ ok: true });
    expect(engine.workbook.table("t1").readRows(rows - 1, 1)).toEqual([["品番39999"], ["10"]]);
  });

  it("空行・空列・空の表と履歴も含め、圧縮中の編集と混ぜずに未保存のコピーを開く", async () => {
    const { send, events, store } = recoveryEngine();
    const { tableId } = await importSales(send, "金額\n10\n");
    await send({ type: "addSnapshot", memo: "元の値", appVersion: "1" });
    await send({ type: "setCell", tableId, row: 0, columnId: "c1", input: "20" });
    await send({ type: "addRows", tableId, at: 1 });
    await send({ type: "addColumns", tableId, at: 1 });
    await send({ type: "createTable" });
    const recording = send({ type: "recordRecovery", key: "draft", meta: recoveryMeta });
    await send({ type: "setCell", tableId, row: 0, columnId: "c1", input: "30" });
    await send({ type: "setSnapshotMemo", snapshotNumber: 1, memo: "別名" });
    expect(await recording).toEqual({ ok: true });
    const read = vi.spyOn(store, "readRecovery");
    const restored = await send({ type: "restoreRecovery", key: "draft", previous: true });
    expect(read).toHaveBeenCalledWith("draft", true);
    expect(restored).toMatchObject({ ok: true, meta: recoveryMeta, workbook: { snapshots: [{ memo: "元の値" }] } });
    if (!restored.ok) return;
    expect(restored.workbook.tables.map(t => [t.rowCount, t.columns.length])).toEqual([[2, 2], [1, 1]]);
    expect(await send({ type: "getEditText", tableId, row: 0, columnId: "c1" })).toEqual({ text: "20" });
    expect(events.slice(-2)).toEqual([{ type: "saveStatus", status: "unsaved" }, { type: "recoveryChange", reset: true, dirty: true }]);
    await send({ type: "setCell", tableId, row: 0, columnId: "c1", input: "50" });
    await send({ type: "undo" });
    expect(events.at(-1)).toEqual({ type: "recoveryChange", reset: false, dirty: true });
    expect(await send({ type: "snapshotFile", snapshotNumber: 1 })).toMatchObject({ ok: true });
  });

  it("復旧処理の失敗は開いている表や通常保存を妨げない", async () => {
    const { send, store, events } = recoveryEngine();
    const { tableId } = await importSales(send, "金額\n10\n");
    await send({ type: "setColumnWidths", tableId, widths: [{ columnId: "c1", width: 200 }] });
    expect(events.at(-1)).toEqual({ type: "recoveryChange", reset: false, dirty: true });
    const prepared = await send({ type: "fileContent", format: "bluut" });
    if (!prepared.ok) throw new Error(prepared.message);
    store.writeRecovery = async () => { throw new Error("quota"); };
    store.readRecovery = async () => ({ meta: recoveryMeta, manifest: Uint8Array.of(0), parts: new Map() });
    expect(await send({ type: "recordRecovery", key: "draft", meta: recoveryMeta })).toEqual({ ok: false });
    expect(await send({ type: "restoreRecovery", key: "draft", previous: false })).toEqual({ ok: false });
    expect(await send({ type: "getEditText", tableId, row: 0, columnId: "c1" })).toEqual({ text: "10" });
    expect(await send({ type: "fileSaved", name: "売上", revision: prepared.revision })).toMatchObject({ saved: true });
    expect(events.at(-1)).toEqual({ type: "recoveryChange", reset: false, dirty: false });
  });
});

describe("ブックと保存", () => {
  it("起動するといつも新しいブックを開き、自動では保存しない", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    const opened = await send({ type: "open" });
    // 新しいブックには名前が付いていない（ヘッダーに名前を出さない）
    expect(opened.book).toEqual({ name: "Book", named: false });
    expect(opened.workbook.tables.map((t) => [t.name, t.rowCount])).toEqual([["テーブル1", 1]]);
    expect(opened.activeTableId).toBe(opened.workbook.tables[0]!.id);
    // 起動したときの空の表は、保存していない変更に数えない
    expect(events).toEqual([{ type: "saveStatus", status: "saved" }]);
    const { tableId } = await importSales(send);
    await send({ type: "setCell", tableId, row: 1, columnId: "c1", input: "名古屋" });
    await send({ type: "setCell", tableId, row: 0, columnId: "c1", input: "札幌" });
    // CSV を開いただけでは変更に数えない。変更しても、知らせは「未保存」の1回だけ
    expect(events.slice(1)).toEqual([
      { type: "saveStatus", status: "saved" },
      { type: "saveStatus", status: "unsaved" },
    ]);
    // 新しいブックにすると、また名前のない「Book」
    expect((await send({ type: "newBook" })).book).toEqual({ name: "Book", named: false });
  });

  it("ダウンロードの前に名前を付けると、その名前のファイルにし、名前の付いたブックにする。空の名前では変えない", async () => {
    const { send } = setup();
    await send({ type: "open" });
    await send({ type: "newBook" });
    expect((await send({ type: "setBookName", name: "   " })).book).toEqual({ name: "Book", named: false });
    expect((await send({ type: "setBookName", name: " 12月/見積 " })).book).toEqual({ name: "12月/見積", named: true });
    const tableId = (await send({ type: "open" })).workbook.tables[0]!.id;
    await send({ type: "setCell", tableId, row: 0, columnId: "c1", input: "札幌" });
    const saved = await send({ type: "fileContent", format: "bluut" });
    if (!saved.ok) throw new Error(saved.message);
    expect(saved.fileName).toBe("12月_見積.bluut");
    expect((await send({ type: "newBook" })).book.named).toBe(false);
  });

  it("専用ファイルに書き出し、新しいブックとして開く。開いただけでは保存していない変更にしない", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    await importSales(send, undefined, "12月/売上?.csv");
    const saved = await send({ type: "saveFile" });
    if (!saved.ok) throw new Error(saved.message);
    expect(saved.fileName).toBe("12月_売上_.bluut");

    await send({ type: "newBook" });
    events.length = 0;
    const opened = await send({ type: "openFile", file: saved.file, fileName: "12月の売上.bluut" });
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.book).toEqual({ name: "12月の売上", named: true });
    expect(opened.workbook.tables.map((t) => [t.name, t.rowCount])).toEqual([["12月/売上?", 2]]);
    expect(opened.workbook.undoLabel).toBeNull();
    expect(events).toEqual([{ type: "saveStatus", status: "saved" }]);
    expect(await send({ type: "getRows", tableId: opened.activeTableId!, start: 0, count: 2 })).toEqual({
      start: 0,
      columns: [
        ["東京", "大阪"],
        ["1200", "300"],
      ],
    });

    // 開けないファイルなら、今のブックのまま理由を返す
    expect(await send({ type: "openFile", file: csv("a,b\n"), fileName: "x.bluut" })).toMatchObject({
      ok: false,
      message: expect.stringContaining("「x.bluut」を開けませんでした。Bluut のファイルとして読めません"),
    });
  });

  it("複数ファイルを選択表直後に追加し、初期幅を含めて一度に取り消し・やり直しできる", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    const { file } = await writeXlsx(["売上", "商品"].map((name, i) =>
      testTable("t" + i, name, [[meta("c1", "数量", "number"), [i + 1]]]),
    ));
    const files = [new File(["金額\n200"], "売上.csv"), new File([file], "表.xlsx"), new File(["A\tB\n1\t2"], "明細.tsv")];
    const result = await send({ type: "importFiles", files, afterTableId: tableId, inferChoices: true });
    if (!result.ok) throw new Error(result.message);
    expect(result.workbook.tables.map((t) => t.name)).toEqual(["売上", "売上 (2)", "売上 (3)", "商品", "明細"]);
    expect(result.widthSamples.map((s) => s.length)).toEqual([1, 1, 1, 2]);
    expect(new Set([tableId, ...result.tableIds]).size).toBe(5);
    await send({ type: "setImportWidths", tables: [{ tableId: result.tableIds[0]!, widths: [{ columnId: "c1", width: 237 }] }] });
    expect(events.at(-1)).toEqual({ type: "saveStatus", status: "unsaved" });
    expect((await send({ type: "undo" })).workbook.tables.map((t) => t.id)).toEqual([tableId]);
    expect(events.at(-1)).toEqual({ type: "saveStatus", status: "saved" });
    const redone = (await send({ type: "redo" })).workbook.tables;
    expect(redone.map((t) => t.id)).toEqual([tableId, ...result.tableIds]);
    expect(redone[1]!.columns[0]!.width).toBe(237);
    const extra = await send({ type: "importFiles", files: [new File(["値\n9"], "追加.txt")], afterTableId: tableId, inferChoices: false });
    if (!extra.ok) throw new Error(extra.message);
    expect(extra.workbook.tables.map((t) => t.id)).toEqual([tableId, ...extra.tableIds, ...result.tableIds]);
  });

  it("途中の破損、上限超過や切り詰め確認待ちでは表も履歴も変更しない", async () => {
    const { send, engine } = setup();
    await send({ type: "open" });
    const { tableId, result } = await importSales(send);
    const good = new File(["A\n1"], "先頭.csv");
    const insert = (files: File[]) => send({ type: "importFiles", files, afterTableId: tableId, inferChoices: true });
    expect(await insert([good, new File(["broken"], "破損.xlsx")])).toMatchObject({ ok: false, message: expect.stringContaining("破損.xlsx") });
    expect(await insert([good, new File([""], "別.bluut")])).toEqual({ ok: false, message: msg.app.cannotImport("別.bluut") });
    expect(await insert(Array(100).fill(good))).toEqual({ ok: false, message: msg.workbook.tableLimit(100) });
    const long = (name: string) => new File(["値\n" + "x".repeat(100001)], name);
    expect(await insert([good, long("甲.csv"), long("乙.csv")])).toMatchObject({ ok: false, needTruncate: true, message: expect.stringMatching(/甲.csv[\s\S]*乙.csv/) });
    expectUnchanged(result.workbook, engine.workbook.info());
  });

  it.each(["openCsv", "importFiles", "addSnapshot", "copyTable", "pasteTable", "exportCsv"] as const)(
    "%s の進捗通知で中断しても、編集中のブックと履歴を保持する",
    async (type) => {
      const { engine, send } = setup();
      await send({ type: "open" });
      const { tableId } = await importSales(send);
      const edited = await send({ type: "setCell", tableId, row: 0, columnId: "c2", input: "1250" });
      if (!edited.ok) throw new Error(edited.message);
      const text = "商品,個数\n鉛筆,3\n消しゴム,5\n";
      const requests = {
        importFiles: { type: "importFiles", files: [new File([text], "在庫.csv")], afterTableId: tableId, inferChoices: true },
        openCsv: { type: "openCsv", file: csv(text), fileName: "在庫.csv" },
        addSnapshot: { type: "addSnapshot", memo: "編集後", appVersion: "1.0.0" },
        copyTable: { type: "copyTable", tableId },
        pasteTable: { type: "pasteTable", afterTableId: tableId, html: "", text },
        exportCsv: { type: "exportCsv", tableId },
      } satisfies Record<typeof type, EngineRequestBody>;
      const controller = new AbortController();
      const result = await engine.handle({ ...requests[type], id: 99 }, (m) => {
        if (m.kind === "progress" && m.loaded > 0) controller.abort();
      }, controller.signal);
      expect(controller.signal.aborted).toBe(true);
      expect(result).toMatchObject({ kind: "error", cancelled: true });
      expectUnchanged(edited.workbook, engine.workbook.info());
      const rows = () => send({ type: "getRows", tableId, start: 0, count: 2 });
      expect((await rows()).columns).toEqual([["東京", "大阪"], ["1250", "300"]]);
      await send({ type: "undo" });
      expect((await rows()).columns).toEqual([["東京", "大阪"], ["1200", "300"]]);
    },
  );

  it("開いているテーブルを CSV にする。ファイル名はテーブル名から作り、進み具合を知らせる", async () => {
    const { send, emitted } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send, "支店,金額\n東京,\"1,200\"\n大阪,300\n");
    await send({ type: "renameTable", tableId, name: "12月/売上" });
    emitted.length = 0;
    const r = await send({ type: "exportCsv", tableId });
    if (!r.ok) throw new Error(r.message);
    expect(r.fileName).toBe("12月_売上.csv");
    expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(await r.file.arrayBuffer())).toBe("\uFEFF支店,金額\r\n東京,1200\r\n大阪,300\r\n");
    expect(emitted.filter((m) => m.kind === "progress").at(-1)).toMatchObject({ loaded: 2, total: 2 });
    // 見つからないテーブルなら、理由を返す
    expect(await send({ type: "exportCsv", tableId: "t99" })).toMatchObject({ ok: false, message: expect.stringContaining("テーブルが見つかりません") });
  });

  it("空のテーブルを作り、右端の空の列への入力で列が増え、型の知らせが返る", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const created = await send({ type: "createTable" });
    expect(created.workbook.tables.map((t) => t.name)).toEqual(["テーブル1", "テーブル2"]);
    const r = await send({ type: "setCell", tableId: created.tableId, row: 0, columnId: null, input: "¥1,000" });
    expect(r).toMatchObject({ ok: true, display: "¥1,000", typeNotice: "「列2」を通貨の列にしました。型は列名の左のアイコンから変えられます" });
  });
});

it("Excel の101テーブルをすべて開き、追加だけを制限する", async () => {
  const { send } = setup();
  await send({ type: "open" });
  const tables = Array.from({ length: 101 }, (_, i) =>
    testTable(`t${i + 1}`, `表${i + 1}`, [[meta("c1", "値", "number"), [i + 1]]]),
  );
  const { file } = await writeXlsx(tables);
  const result = await send({ type: "openExcel", file, fileName: "一覧.xlsx" });
  if (!result.ok) throw new Error(result.message);
  expect(result.workbook.tables).toHaveLength(101);
  expect(result.workbook.tables[100]?.name).toBe("表101");
  await expect(send({ type: "createTable" })).rejects.toThrow(msg.workbook.tableLimit(100));
  expect(await send({ type: "pasteTable", afterTableId: null, html: "", text: "列名\n1" }))
    .toMatchObject({ ok: false, message: msg.workbook.tableLimit(100) });
});

describe("ブックのコードと履歴", () => {
  const tax = { functions: "export function TAX(n: number): number { return n / 10; }", macros: [] };
  const empty = { functions: "", macros: [] };
  const macro = { name: "確認", source: 'export default function (book: Book): void { console.log("確認済み"); }' };

  it("エディタからマクロを反映してもユーザー定義関数を保持し、古いマクロの反映や実行を拒否する", async () => {
    const { send } = setup();
    await send({ type: "open" });
    expect(await send({ type: "setScripts", scripts: tax })).toMatchObject({ ok: true });
    const scripts = { functions: "", macros: [macro] };
    expect(await send({ type: "setScripts", scripts, expectedMacros: [] })).toMatchObject({
      ok: true, workbook: { scripts: { ...tax, macros: [macro] } },
    });
    const changed = { ...macro, source: macro.source.replace("確認済み", "変更済み") };
    expect(await send({ type: "setScripts", scripts: { ...tax, macros: [changed] } })).toMatchObject({ ok: true });
    expect(await send({ type: "setScripts", scripts: empty, expectedMacros: [macro] })).toMatchObject({ ok: false });
    expect(await send({ type: "runMacro", mode: "workbook", name: macro.name, expectedMacros: [macro] })).toMatchObject({ ok: false });
    expect(await send({ type: "runMacro", mode: "workbook", name: macro.name, expectedMacros: [changed] })).toMatchObject({ ok: true, log: "変更済み" });
  });

  it("本実行の成功だけを1件記録し、途中の失敗や変更なしでは以前の履歴を保つ", async () => {
    const { send } = setup();
    const { tableId } = await importSales(send);
    const run = (actions: string) => send({ type: "runMacro", mode: "workbook",
      source: `function main(book: Book): void {
        const column = book.table("売上").column("金額");
        ${actions}
      }`,
    });
    const read = () => send({ type: "getEditText", tableId, row: 0, columnId: "c2" });
    await send({ type: "setCell", tableId, row: 0, columnId: "c2", input: "1000" });
    expect(await run("column.setValues([500, 600]); column.setValues([1]);")).toMatchObject({ ok: false });
    expect(await read()).toEqual({ text: "1000" });
    expect(await run("column.setValues([1000, 300]);")).toMatchObject({ ok: true, workbook: { undoLabel: "セルの編集" } });
    expect(await run("column.setValues([500, 600]); column.setValues([700, 800]);")).toMatchObject({ ok: true });
    expect(await read()).toEqual({ text: "700" });
    expect((await send({ type: "undo" })).label).toBe("マクロ");
    expect(await read()).toEqual({ text: "1000" });
    expect((await send({ type: "undo" })).label).toBe("セルの編集");
    expect(await read()).toEqual({ text: "1200" });
  });

  it("テスト実行で書き込んだ結果はログだけに残り、実行前の操作も元に戻せる", async () => {
    const { send } = setup();
    await importSales(send);
    const edit = await send({ type: "setCell", tableId: "t1", row: 0, columnId: "c2", input: "1000" });
    if (!edit.ok) throw new Error(edit.message);
    const source = `function main(book: Book): void {
      const column = book.table("売上").column("金額");
      column.setValues([500, 600]);
      console.log(column.values()[0]);
    }`;
    const result = await send({ type: "runMacro", source, mode: "test" });
    if (!result.ok) throw new Error(result.message);
    expect(result.log).toBe("500");
    expectUnchanged(edit.workbook, result.workbook);
    expect((await send({ type: "undo" })).label).toBe("セルの編集");
  });

  it("下書きは実行時だけ使い、古い別窓や不正なコードからは実行しない", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const scripts = { functions: "", macros: [macro] };
    expect(await send({ type: "setScripts", scripts })).toMatchObject({ ok: true });
    const source = 'function main(book: Book): void { console.log("下書き"); }';
    expect(await send({ type: "runMacro", mode: "workbook", source, expectedMacros: [] })).toMatchObject({ ok: false });
    expect(await send({ type: "runMacro", mode: "workbook", source: "   " })).toMatchObject({ ok: false });
    expect(await send({ type: "runMacro", mode: "workbook", source: "function main(" })).toMatchObject({ ok: false });
    expect(await send({ type: "runMacro", mode: "workbook", source, expectedMacros: [macro] })).toMatchObject({
      ok: true, log: "下書き", workbook: { scripts },
    });
    expect(await send({ type: "runMacro", mode: "workbook", name: macro.name })).toMatchObject({ ok: true, log: "確認済み" });
  });

  it("コードだけのブックでも履歴なしのコピーを開き直し、マクロを実行できる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const scripts = { ...tax, macros: [macro] };
    expect(await send({ type: "setScripts", scripts })).toMatchObject({ ok: true, workbook: { blank: false } });
    expect(await send({ type: "addSnapshot", memo: "コードのみ", appVersion: "1.0.0" })).toMatchObject({ ok: true });
    const copy = await send({ type: "copyWithoutHistory" });
    if (!copy.ok) throw new Error(copy.message);
    const other = setup();
    const opened = await other.send({ type: "openFile", file: copy.file, fileName: copy.fileName });
    expect(opened).toMatchObject({ ok: true, workbook: { scripts, snapshots: [], blank: false } });
    expect(await other.send({ type: "runMacro", mode: "workbook", name: macro.name })).toMatchObject({ ok: true, log: "確認済み" });
  });

  it("過去の時点だけにあるコードも専用形式で保持し、その時点を取り出したときだけ使える", async () => {
    const { send } = setup();
    await importSales(send);
    const scripts = { functions: "", macros: [macro] };
    expect(await send({ type: "setScripts", scripts })).toMatchObject({ ok: true });
    const point = await send({ type: "addSnapshot", memo: "削除前", appVersion: "1.0.0" });
    if (!point.ok) throw new Error(point.message);
    const snapshotNumber = point.workbook.snapshots[0]!.number;
    expect(await send({ type: "setScripts", scripts: empty })).toMatchObject({ ok: true });
    const saved = await send({ type: "saveFile" });
    if (!saved.ok) throw new Error(saved.message);
    const opened = await send({ type: "openFile", file: saved.file, fileName: saved.fileName });
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.workbook.scripts).toBeUndefined();
    expect(opened.workbook.hasScripts).toBe(true);
    expect(await send({ type: "runMacro", mode: "workbook", name: macro.name })).toMatchObject({ ok: false });
    for (const format of ["csv", "tsv", "xlsx"] as const) {
      expect(await send({ type: "fileContent", format })).toMatchObject({ ok: false, message: expect.stringContaining("Bluut") });
    }
    const past = await send({ type: "snapshotFile", snapshotNumber });
    if (!past.ok) throw new Error(past.message);
    const copy = await send({ type: "copyWithoutHistory" });
    if (!copy.ok) throw new Error(copy.message);
    const current = await send({ type: "openFile", file: copy.file, fileName: copy.fileName });
    if (!current.ok) throw new Error(current.message);
    expect(current.workbook.hasScripts).toBeFalsy();
    expect(await send({ type: "fileContent", format: "csv" })).toMatchObject({ ok: true });
    expect(await send({ type: "openFile", file: past.file, fileName: past.fileName })).toMatchObject({
      ok: true, workbook: { scripts, snapshots: [] },
    });
    expect(await send({ type: "runMacro", mode: "workbook", name: macro.name })).toMatchObject({ ok: true, log: "確認済み" });
  });

  it("計算列が使う関数の削除を拒み、定義の変更を元に戻すとコードと計算結果が一緒に戻る", async () => {
    const { send } = setup();
    const { tableId } = await importSales(send, "金額,税\n120,0\n");
    const value = async () => (await send({ type: "getRows", tableId, start: 0, count: 1 })).columns[1]![0];
    expect(await send({ type: "setScripts", scripts: tax })).toMatchObject({ ok: true });
    expect(await send({ type: "setFormula", tableId, columnId: "c2", formula: "TAX([金額])" })).toMatchObject({ ok: true });
    expect(await value()).toBe("12");
    const changed = { functions: "export function TAX(n: number): number { return n / 20; }", macros: [] };
    expect(await send({ type: "setScripts", scripts: changed })).toMatchObject({ ok: true });
    expect(await value()).toBe("6");
    expect(await send({ type: "setScripts", scripts: empty })).toMatchObject({ ok: false });
    expect(await value()).toBe("6");
    expect((await send({ type: "undo" })).workbook.scripts).toEqual(tax);
    expect(await value()).toBe("12");
    expect((await send({ type: "redo" })).workbook.scripts).toEqual(changed);
    expect(await value()).toBe("6");
  });
});

describe("検索と置換", () => {
  const text = "支店,金額,メモ\n東京,1200,Tokyo\n大阪,300,\n東京,1200.5,東京駅\n";

  it("find：行の順・列の順に、見つけたセルを返す。正規表現の書き間違いは理由を返す", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send, text);
    const r = await send({ type: "find", tableId, query: { query: "東京", regex: false } });
    expect(r.status).toBe("done");
    if (r.status !== "done") return;
    expect(Array.from(r.rows, (row, i) => [row, r.cols[i]])).toEqual([[0, 0], [2, 0], [2, 2]]);
    expect([r.total, r.capped]).toEqual([3, false]);
    expect(await send({ type: "find", tableId, query: { query: "(東京", regex: true } })).toMatchObject({
      status: "error",
      message: expect.stringMatching(/^正規表現の書き方に誤りがあります/),
    });
    expect(await send({ type: "find", tableId, query: { query: "(.+)+", regex: true } })).toMatchObject({ status: "error" });
  });

  it("新しい find が来たら、前の検索はやめる。cancelFind でもやめる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send, text);
    const [first, second] = await Promise.all([
      send({ type: "find", tableId, query: { query: "東京", regex: false } }),
      send({ type: "find", tableId, query: { query: "大阪", regex: false } }),
    ]);
    expect(first).toEqual({ status: "stopped" });
    expect(second.status).toBe("done");
    const [third] = await Promise.all([send({ type: "find", tableId, query: { query: "東京", regex: false } }), send({ type: "cancelFind" })]);
    expect(third).toEqual({ status: "stopped" });
  });

  it("探している途中で表が変わったら、やめる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send, text);
    const [found] = await Promise.all([
      send({ type: "find", tableId, query: { query: "東京", regex: false } }),
      send({ type: "setCell", tableId, row: 1, columnId: "c1", input: "東京" }),
    ]);
    expect(found).toEqual({ status: "stopped" });
  });

  it("ブックから読み込んだ空文字と null は ^$ でも検索・置換しない", async () => {
    const { send } = setup();
    const table = testTable("t1", "表", [[meta("c1", "文字", "text"), ["", null, "abc"]]]);
    const file = await writeBluut({ tables: [table] });
    const opened = await send({ type: "openFile", file, fileName: "空文字.bluut" });
    if (!opened.ok) throw new Error(opened.message);
    const tableId = opened.activeTableId!;
    const query = { query: "^$", regex: true };
    const rows = () => send({ type: "getRows", tableId, start: 0, count: 3 });
    const before = await rows();
    expect(await send({ type: "find", tableId, query })).toMatchObject({ status: "done", total: 0 });
    expect(await send({ type: "replaceAll", tableId, query, replacement: "X" })).toMatchObject({ ok: true, applied: 0 });
    for (const row of [0, 1]) {
      expect(await send({ type: "replaceCell", tableId, row, col: 0, query, replacement: "X" }))
        .toEqual({ ok: false, message: msg.handler.notFoundInCell });
    }
    expect(await rows()).toEqual(before);
  });

  it("数値の全角大文字の指数を単一置換と一括置換で同じように扱う", async () => {
    const { send } = setup();
    const table = testTable("t1", "表", [[meta("c1", "値", "number"), [1e16, 1e16, 1e15]]]);
    const file = await writeBluut({ tables: [table] });
    const opened = await send({ type: "openFile", file, fileName: "指数.bluut" });
    if (!opened.ok) throw new Error(opened.message);
    const tableId = opened.activeTableId!;
    const query = { query: "１Ｅ１６", regex: false, matchMode: "exact" } as const;
    expect(await send({ type: "find", tableId, query })).toMatchObject({ status: "done", total: 2 });
    expect(await send({ type: "replaceCell", tableId, row: 0, col: 0, query, replacement: "7" })).toMatchObject({ ok: true, applied: 1 });
    expect(await send({ type: "replaceAll", tableId, query, replacement: "8" })).toMatchObject({ ok: true, applied: 1 });
    const value = async (row: number) => (await send({ type: "getEditText", tableId, row, columnId: "c1" })).text;
    expect(await Promise.all([value(0), value(1), value(2)])).toEqual(["7", "8", "1e15"]);
  });

  it("replaceCell：1つのセルを置き換える。型に合わなければ書かずに数える", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send, text);
    const query = { query: "東京", regex: false };
    const r = await send({ type: "replaceCell", tableId, row: 2, col: 2, query, replacement: "大阪" });
    expect(r).toMatchObject({ ok: true, applied: 1, rejected: 0 });
    expect((await send({ type: "getRows", tableId, start: 2, count: 1 })).columns[2]).toEqual(["大阪駅"]);
    expect(r.ok && r.workbook.undoLabel).toBe("置換");
    expect(await send({ type: "replaceCell", tableId, row: 1, col: 0, query, replacement: "x" })).toEqual({
      ok: false,
      message: "このセルには探す文字が見つかりません",
    });
    const bad = await send({ type: "replaceCell", tableId, row: 0, col: 1, query: { query: "12", regex: false }, replacement: "千二" });
    expect(bad).toMatchObject({ ok: true, applied: 0, rejected: 1 });
  });

  it("一括置換の確認は実行と同じ型検査を行い、変更例を3件まで返し、表と履歴を変えない", async () => {
    const { send, engine } = setup();
    const { tableId } = await importSales(send, "金額,備考\n100,100枚\n120,120枚\n140,140枚\n160,160枚\n");
    const request = { tableId, query: { query: "^(1)", regex: true }, replacement: "約$1" };
    const before = engine.workbook.info();
    const rows = () => send({ type: "getRows", tableId, start: 0, count: 4 });
    const original = await rows();
    const preview = await send({ type: "previewReplaceAll", ...request });
    expect(preview).toMatchObject({
      ok: true, applied: 4, rejected: 4, tooLong: 0,
      examples: ["100枚", "120枚", "140枚"].map((value, row) => ({ row, col: 1, before: value, after: "約" + value })),
    });
    expect(preview).not.toHaveProperty("workbook");
    expectUnchanged(before, engine.workbook.info());
    expect(await rows()).toEqual(original);
    expect(await send({ type: "replaceAll", ...request })).toMatchObject({ ok: true, applied: 4, rejected: 4 });
    expect((await rows()).columns[1]).toEqual(["約100枚", "約120枚", "約140枚", "約160枚"]);
    await send({ type: "undo" });
    expect(await rows()).toEqual(original);
  });

  it("型変換で元の値に戻るときは変更しない。長文は変わる部分を抜粋し、消去は空欄で示す", async () => {
    const { send } = setup();
    const { tableId } = await importSales(send, "数,文\n1," + "😀".repeat(60) + "東京\n2,東京\n");
    const same = { tableId, query: { query: "1", regex: false }, replacement: "01" };
    expect(await send({ type: "previewReplaceAll", ...same })).toMatchObject({ ok: true, applied: 0, examples: [] });
    expect(await send({ type: "replaceAll", ...same })).toMatchObject({ ok: true, applied: 0, workbook: { undoLabel: null } });
    const preview = await send({ type: "previewReplaceAll", tableId, query: { query: "東京", regex: false }, replacement: "" });
    expect(preview).toMatchObject({ ok: true, applied: 2, examples: [
      { row: 0, col: 1, before: "…" + "😀".repeat(8) + "東京", after: "…" + "😀".repeat(8) },
      { row: 1, col: 1, before: "東京", after: "" },
    ] });
  });

  it("replaceAll：全部を置き換え、1回の「元に戻す」で全部戻る", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send, text);
    const r = await send({ type: "replaceAll", tableId, query: { query: "^(東)京$", regex: true }, replacement: "$1北" });
    expect(r).toMatchObject({ ok: true, applied: 2, rejected: 0, firstError: null });
    expect((await send({ type: "getRows", tableId, start: 0, count: 3 })).columns[0]).toEqual(["東北", "大阪", "東北"]);
    await send({ type: "undo" });
    expect((await send({ type: "getRows", tableId, start: 0, count: 3 })).columns[0]).toEqual(["東京", "大阪", "東京"]);
  });
});

describe("絞り込み", () => {
  // 東京・大阪・東京・名古屋・東京
  const text = "支店,金額\n東京,100\n大阪,200\n東京,300\n名古屋,400\n東京,500\n";

  async function filtered() {
    const s = setup();
    await s.send({ type: "open" });
    const { tableId } = await importSales(s.send, text);
    const r = await s.send({ type: "setFilter", tableId, columnId: "c1", condition: { kind: "values", values: ["東京"], empty: false } });
    if (!r.ok) throw new Error(r.message);
    return { ...s, tableId, info: r.workbook.tables[0]! };
  }
  const rows = async (send: ReturnType<typeof setup>["send"], tableId: string) => (await send({ type: "getRows", tableId, start: 0, count: 100 })).columns;

  it("条件に合う行だけを見せ、行数と元の行番号を返す。元に戻す記録にも、保存していない変更にもしない", async () => {
    const { send, tableId, info } = await filtered();
    expect(info.rowCount).toBe(3);
    expect(info.filter).toEqual({ conditions: [{ columnId: "c1", condition: { kind: "values", values: ["東京"], empty: false } }], totalRows: 5, stale: 0, outdated: false, version: 1 });
    const got = await send({ type: "getRows", tableId, start: 0, count: 10 });
    expect(got).toEqual({ start: 0, columns: [["東京", "東京", "東京"], ["100", "300", "500"]], rowNumbers: [1, 3, 5] });
    const wb = (await send({ type: "clearFilter", tableId })).workbook;
    expect([wb.tables[0]!.rowCount, wb.tables[0]!.filter, wb.undoLabel]).toEqual([5, undefined, null]);
  });

  it("絞り込み中の置換例には、表に表示される元の行番号を使う", async () => {
    const { send, tableId } = await filtered();
    const preview = await send({ type: "previewReplaceAll", tableId, query: { query: "00", regex: false }, replacement: "23" });
    expect(preview).toMatchObject({ ok: true, applied: 3, examples: [
      { row: 0, col: 1, before: "100", after: "123" },
      { row: 2, col: 1, before: "300", after: "323" },
      { row: 4, col: 1, before: "500", after: "523" },
    ] });
  });

  it.each(["setFilter", "replaceAll", "previewReplaceAll"] as const)("%s の進捗通知で中断しても、条件・表示行・値・履歴が変わらない", async (type) => {
    const { engine, send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send, `支店,金額\n大阪,200\n${"東京,100\n".repeat(20_000)}`);
    const initial = await send({ type: "setFilter", tableId, columnId: "c1", condition: { kind: "values", values: ["東京"], empty: false } });
    if (!initial.ok) throw new Error(initial.message);
    const request: EngineRequest = type === "setFilter"
      ? { id: 99, type, tableId, columnId: "c1", condition: { kind: "values", values: ["大阪"], empty: false } }
      : { id: 99, type, tableId, query: { query: "東京", regex: false }, replacement: "京都" };
    const controller = new AbortController();
    const result = await engine.handle(request, (m) => {
      if (m.kind === "progress" && m.loaded > 0 && m.loaded < m.total) controller.abort();
    }, controller.signal);
    expect(controller.signal.aborted).toBe(true);
    expect(result).toMatchObject({ kind: "result", result: { ok: false, cancelled: true } });
    expectUnchanged(initial.workbook, engine.workbook.info());
    expect(await send({ type: "getRows", tableId, start: 0, count: 1 })).toEqual({ start: 0, columns: [["東京"], ["100"]], rowNumbers: [2] });
    await send({ type: "clearFilter", tableId });
    const all = await send({ type: "copyCells", tableId, range: { rowStart: 0, rowEnd: 20_001, colStart: 0, colEnd: 1 } });
    expect(all.text).toBe("大阪" + "\n東京".repeat(20_000));
  });

  it("入力・貼り付け・消去・コピー・行の削除は見えている行にだけ効き、隠れた行は変えない", async () => {
    const { send, tableId } = await filtered();
    await send({ type: "setCell", tableId, row: 1, columnId: "c2", input: "301" });
    await send({ type: "pasteCells", tableId, row: 0, col: 1, values: [["1"], ["2"], ["3"]] });
    expect((await send({ type: "copyCells", tableId, range: { rowStart: 0, rowEnd: 3, colStart: 1, colEnd: 2 } })).text).toBe("1\n2\n3");
    await send({ type: "deleteRows", tableId, start: 1, end: 2 });
    await send({ type: "clearFilter", tableId });
    expect(await rows(send, tableId)).toEqual([
      ["東京", "大阪", "名古屋", "東京"],
      ["1", "200", "400", "3"],
    ]);
    // 元に戻すと、消した行が元の場所に戻る
    await send({ type: "undo" });
    expect((await rows(send, tableId))[1]).toEqual(["1", "200", "2", "400", "3"]);
  });

  it("下の空の行への入力と行の追加は、条件に合わなくても見せ、条件に合わない行の数を返す。絞り込み直すと隠す", async () => {
    const { send, tableId } = await filtered();
    const set = await send({ type: "setCell", tableId, row: 3, columnId: "c1", input: "福岡" });
    if (!set.ok) throw new Error(set.message);
    expect([set.workbook.tables[0]!.rowCount, set.workbook.tables[0]!.filter?.stale]).toEqual([4, 1]);
    // 見えている 1 行目の前に足すと、表全体でもその行の前に入る
    await send({ type: "addRows", tableId, at: 1 });
    // 値を直して条件に合わなくなった行も、見せたまま数える
    const edited = await send({ type: "setCell", tableId, row: 0, columnId: "c1", input: "札幌" });
    if (!edited.ok) throw new Error(edited.message);
    expect(edited.workbook.tables[0]!.filter?.stale).toBe(3);
    expect((await rows(send, tableId))[0]).toEqual(["札幌", "", "東京", "東京", "福岡"]);
    const again = (await send({ type: "reapplyFilter", tableId })).workbook.tables[0]!;
    expect([again.rowCount, again.filter?.stale]).toEqual([2, 0]);
    await send({ type: "clearFilter", tableId });
    expect((await rows(send, tableId))[0]).toEqual(["札幌", "大阪", "", "東京", "名古屋", "東京", "福岡"]);
  });

  it("検索と置換は見えている行だけ。書き出しはすべての行", async () => {
    const { send, tableId } = await filtered();
    const found = await send({ type: "find", tableId, query: { query: "00", regex: false } });
    expect(found.status === "done" && Array.from(found.rows)).toEqual([0, 1, 2]);
    await send({ type: "replaceAll", tableId, query: { query: "東京", regex: false }, replacement: "江戸" });
    const file = await send({ type: "exportCsv", tableId });
    if (!file.ok) throw new Error(file.message);
    expect((await file.file.text()).replace(/^﻿/, "")).toBe("支店,金額\r\n江戸,100\r\n大阪,200\r\n江戸,300\r\n名古屋,400\r\n江戸,500\r\n");
  });

  it("並べ替えても絞り込みは残る。セルの値で絞り込める。条件の誤りは理由を返す", async () => {
    const { send, tableId } = await filtered();
    await send({ type: "sortRows", tableId, keys: [{ columnId: "c2", direction: "desc" }] });
    expect(await send({ type: "getRows", tableId, start: 0, count: 10 })).toMatchObject({ columns: [["東京", "東京", "東京"], ["500", "300", "100"]], rowNumbers: [1, 3, 5] });
    const byCell = await send({ type: "filterByCell", tableId, row: 1, columnId: "c2" });
    expect(byCell.ok && byCell.workbook.tables[0]!.rowCount).toBe(1);
    expect(await send({ type: "setFilter", tableId, columnId: "c2", condition: { kind: "range", min: "たくさん", max: "" } })).toMatchObject({
      ok: false,
      message: expect.stringContaining("「以上」の値が正しくありません"),
    });
    // 列の条件を消すと、ほかの列の条件だけで絞り込み直す
    const cleared = await send({ type: "setFilter", tableId, columnId: "c2", condition: null });
    expect(cleared.ok && cleared.workbook.tables[0]!.rowCount).toBe(3);
    expect(await send({ type: "filterValues", tableId, columnId: "c1" })).toEqual({
      ok: true,
      values: [
        { value: "東京", count: 3 },
        { value: "大阪", count: 1 },
        { value: "名古屋", count: 1 },
      ],
      empty: 0,
    });
  });
});

describe("空のテーブル・行・列と保存", () => {
  it("空の行・列・テーブルを足すだけなら「未保存」にしない。値を入れると「未保存」、元に戻すと「保存済み」に戻る", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    events.length = 0;
    await send({ type: "addRows", tableId, at: 1 });
    await send({ type: "addColumns", tableId, at: 0 });
    await send({ type: "createTable" });
    expect(events).toEqual([]);
    await send({ type: "setCell", tableId, row: 0, columnId: "c2", input: "5" });
    await send({ type: "undo" });
    expect(events).toEqual([
      { type: "saveStatus", status: "unsaved" },
      { type: "saveStatus", status: "saved" },
    ]);
  });

  it("値を入れてから空の行を100回より多く足しても、「保存済み」の知らせを出さない", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    events.length = 0;
    await send({ type: "setCell", tableId, row: 0, columnId: "c2", input: "5" });
    for (let i = 0; i < 101; i++) await send({ type: "addRows", tableId, at: 2 });
    expect(events).toEqual([{ type: "saveStatus", status: "unsaved" }]);
  });

  it("ブックのすべてが空なら、保存もダウンロードもしない", async () => {
    const { send } = setup();
    const opened = await send({ type: "open" });
    expect(opened.workbook.blank).toBe(true);
    const nothing = { ok: false, message: nothingToSave() };
    expect(await send({ type: "saveFile" })).toEqual(nothing);
    expect(await send({ type: "exportXlsx" })).toEqual(nothing);
    expect(await send({ type: "exportCsv", tableId: opened.activeTableId! })).toEqual({ ok: false, message: "このテーブルは空なので、書き出すものがありません" });
  });

  it("計算列が値を入れる行を足したら「未保存」にする。元に戻すと「保存済み」、やり直すと「未保存」。計算列が空のままなら数えない", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    const { tableId } = await importSales(send, "A,B,C\n1,2,3\n", "数.csv");
    expect(await send({ type: "setFormula", tableId, columnId: "c2", formula: "1+2" })).toMatchObject({ ok: true });
    expect(await send({ type: "setFormula", tableId, columnId: "c3", formula: "[A]*2" })).toMatchObject({ ok: true });
    const saved = await send({ type: "fileContent", format: "bluut" });
    if (!saved.ok) throw new Error(saved.message);
    expect(await send({ type: "fileSaved", revision: saved.revision, name: "数" })).toMatchObject({ saved: true });
    events.length = 0;
    await send({ type: "addRows", tableId, at: 1 });
    expect(events).toEqual([{ type: "saveStatus", status: "unsaved" }]);
    await send({ type: "undo" });
    await send({ type: "redo" });
    expect(events.slice(1)).toEqual([
      { type: "saveStatus", status: "saved" },
      { type: "saveStatus", status: "unsaved" },
    ]);

    // 計算列が入力の列から決まるだけなら、足した行は空のままなので数えない
    await send({ type: "setFormula", tableId, columnId: "c2", formula: null });
    const again = await send({ type: "fileContent", format: "bluut" });
    if (!again.ok) throw new Error(again.message);
    await send({ type: "fileSaved", revision: again.revision, name: "数" });
    events.length = 0;
    await send({ type: "addRows", tableId, at: 2 });
    expect(events).toEqual([]);
  });

  it("集計の式だけが残ったブックも保存でき、開き直すと式が残る。式を外せば空に戻る", async () => {
    const { send } = setup();
    const opened = await send({ type: "open" });
    const tableId = opened.activeTableId!;
    expect(await send({ type: "setSummaryFormula", tableId, columnId: "c1", formula: "1+2" })).toMatchObject({ ok: true });
    const file = await send({ type: "fileContent", format: "bluut" });
    if (!file.ok) throw new Error(file.message);
    const back = await send({ type: "openFile", file: file.file, fileName: "式.bluut" });
    if (!back.ok) throw new Error(back.message);
    expect(back.workbook.blank).toBe(false);
    expect(back.workbook.tables[0]!.columns[0]!.summaryFormula).toBe("1+2");
    const reopened = back.activeTableId!;
    const columnId = back.workbook.tables[0]!.columns[0]!.id;
    expect(await send({ type: "setSummaryFormula", tableId: reopened, columnId, formula: null })).toMatchObject({ ok: true });
    expect(await send({ type: "fileContent", format: "bluut" })).toEqual({ ok: false, message: nothingToSave() });
  });

  it("末尾に入力して行が増えても、空値が増えただけの列は測り直さない", async () => {
    const { send, raw } = setup();
    const { tableId } = await importSales(send);
    const edit = await raw({ type: "setCell", tableId, columnId: "c1", row: 2, input: "名古屋" });
    expect(edit).toMatchObject({ kind: "result", fitSamples: [{ tableIndex: 0, columns: [{ index: 0 }] }] });
  });

  it("値と見出しを変更した列だけを再計測し、古い測定結果で手動の幅を上書きしない", async () => {
    const { send, raw, engine } = setup();
    const { tableId } = await importSales(send);
    const columnId = "c1";
    const edit = await raw({ type: "setCell", tableId, columnId, row: 0, input: "名古屋" });
    if (edit.kind !== "result" || !("workbook" in edit.result) || !edit.result.workbook) throw new Error("編集失敗");
    expect(edit.fitSamples).toEqual([{ tableIndex: 0, columns: [{ index: 0, texts: ["名古屋", "大阪"] }] }]);
    const widths = [{ columnId, width: 150 }];
    await send({ type: "setEditedWidths", tableId, revision: edit.result.workbook.tables[0]!.revision, widths });
    expect(engine.workbook.table(tableId).columns[0]!.meta.width).toBe(150);

    const rename = await raw({ type: "updateColumn", tableId, columnId, changes: { name: "長い見出し" } });
    if (rename.kind !== "result" || !("workbook" in rename.result) || !rename.result.workbook) throw new Error("変更失敗");
    expect(rename.fitSamples).toEqual(edit.fitSamples);
    await send({ type: "updateColumn", tableId, columnId, changes: { width: 220 } });
    await send({ type: "setEditedWidths", tableId, revision: rename.result.workbook.tables[0]!.revision, widths });
    const next = await raw({ type: "setCell", tableId, columnId, row: 0, input: "東京" });
    expect(next).toMatchObject({ kind: "result", result: { ok: true } });
    expect(next).not.toHaveProperty("fitSamples");
    expect(engine.workbook.table(tableId).columns[0]!.meta.width).toBe(220);
  });

  it("読み込み時の列幅は初期値とし、手動で幅を変えた時点で未保存にする", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    const { tableId, result } = await importSales(send);
    expect(result.widthSamples[0]![0]).toContain("東京");
    events.length = 0;
    const { workbook } = await send({ type: "setImportWidths", tables: [{ tableId, widths: [{ columnId: "c1", width: 200 }] }] });
    expect(workbook.tables[0]!.columns[0]!.width).toBe(200);
    expect(events).toEqual([]);
    await send({ type: "setColumnWidths", tableId, widths: [{ columnId: "c1", width: 160 }] });
    expect(events).toEqual([{ type: "saveStatus", status: "viewUnsaved" }]);
  });

  it("見た目の設定だけを変えたら viewUnsaved。同じ値に変えても知らせない。データを変えれば unsaved、保存すれば saved", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    events.length = 0;
    await send({ type: "setStripes", tableId, rows: false });
    await send({ type: "setFrozen", tableId, count: 0 });
    expect(events).toEqual([]);
    await send({ type: "setStripes", tableId, rows: true });
    await send({ type: "setColumnWidths", tableId, widths: [{ columnId: "c1", width: 200 }] });
    await send({ type: "updateColumn", tableId, columnId: "c2", changes: { hideRepeats: true } });
    await send({ type: "setFrozen", tableId, count: 1 });
    expect(events).toEqual([{ type: "saveStatus", status: "viewUnsaved" }]);
    // 元の設定に戻しても、変えたことは残る（行を足して消したときと同じ割り切り）
    await send({ type: "setStripes", tableId, rows: false });
    await send({ type: "setCell", tableId, row: 0, columnId: "c2", input: "5" });
    await send({ type: "undo" });
    expect(events.slice(1)).toEqual([
      { type: "saveStatus", status: "unsaved" },
      { type: "saveStatus", status: "viewUnsaved" },
    ]);
    const file = await send({ type: "fileContent", format: "bluut" });
    if (!file.ok) throw new Error(file.message);
    expect(await send({ type: "fileSaved", revision: file.revision, name: "売上" })).toMatchObject({ saved: true });
    expect(events.at(-1)).toEqual({ type: "saveStatus", status: "saved" });
  });

  it("ダウンロードするファイルには空のテーブル・行・列を入れない。ブックの内容は変えない", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    await send({ type: "addRows", tableId, at: 1 });
    await send({ type: "addColumns", tableId, at: 1 });
    const blankId = (await send({ type: "createTable" })).tableId;
    const csvFile = await send({ type: "exportCsv", tableId });
    if (!csvFile.ok) throw new Error(csvFile.message);
    expect((await csvFile.file.text()).replace(/^\uFEFF/, "")).toBe("支店,金額\r\n東京,1200\r\n大阪,300\r\n");
    expect(await send({ type: "exportCsv", tableId: blankId })).toMatchObject({ ok: false });
    const file = await send({ type: "saveFile" });
    if (!file.ok) throw new Error(file.message);
    const opened = await send({ type: "openFile", file: file.file, fileName: "売上.bluut" });
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.workbook.tables.map((t) => [t.name, t.rowCount, t.columns.length])).toEqual([["売上", 2, 2]]);
  });

  it.each(["bluut", "xlsx", "csv", "tsv"] as const)("%s 保存後は空列だけでも詰め、見出し・集計式・固定範囲を保つ", async (format) => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    await send({ type: "addColumns", tableId, at: 1 });
    const named = await send({ type: "addColumns", tableId, at: 3 });
    await send({ type: "updateColumn", tableId, columnId: named.columnIds[0]!, changes: { name: "備考" } });
    const formula = await send({ type: "addColumns", tableId, at: 4 });
    await send({ type: "setSummaryFormula", tableId, columnId: formula.columnIds[0]!, formula: "1+2" });
    await send({ type: "addColumns", tableId, at: 5 });
    const before = await send({ type: "setFrozen", tableId, count: 2 });
    const file = await send({ type: "fileContent", format });
    if (!file.ok) throw new Error(file.message);
    const done = await send({ type: "fileSaved", revision: file.revision, name: "売上" });
    expect(done.saved).toBe(true);
    const table = done.workbook!.tables[0]!;
    expect(table.columns.map((c) => c.id)).toEqual(["c1", "c2", named.columnIds[0], formula.columnIds[0]]);
    expect(table.columns[2]!.name).toBe("備考");
    expect(table.columns[3]!.summaryFormula).toBe("1+2");
    expect(table.frozenColumns).toBe(1);
    const restored = (await send({ type: "undo" })).workbook.tables[0]!;
    expect(restored.columns).toEqual(before.workbook.tables[0]!.columns);
    expect(restored.frozenColumns).toBe(2);
    expect((await send({ type: "redo" })).workbook.tables[0]!.columns).toEqual(table.columns);
  });

  it.each(["bluut", "xlsx", "csv", "tsv"] as const)("空行を保存する場合は %s の先頭・途中・末尾の行を保持する", async (format) => {
    const { send } = setup();
    await send({ type: "setKeepBlankRows", enabled: true });
    await send({ type: "open" });
    const { tableId } = await importSales(send, "支店,金額\n東京,0\n大阪,300\n");
    for (const at of [0, 2, 4]) await send({ type: "addRows", tableId, at });
    const file = await send({ type: "fileContent", format });
    if (!file.ok) throw new Error(file.message);
    expect((await send({ type: "fileSaved", revision: file.revision, name: "売上" })).saved).toBe(true);
    const expected = [["", "東京", "", "大阪", ""], ["", "0", "", "300", ""]];
    expect((await send({ type: "getRows", tableId, start: 0, count: 10 })).columns).toEqual(expected);
    const source = { file: file.file, fileName: file.fileName };
    const opened = format === "bluut" ? await send({ type: "openFile", ...source })
      : format === "xlsx" ? await send({ type: "openExcel", ...source })
      : await send({ type: "openCsv", ...source });
    if (!opened.ok) throw new Error(opened.message);
    expect((await send({ type: "getRows", tableId: opened.activeTableId!, start: 0, count: 10 })).columns).toEqual(expected);
  });

  it("Excel のテーブルを取り込むときは設定に従って空行を残す", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    await send({ type: "addRows", tableId, at: 1 });
    await send({ type: "setKeepBlankRows", enabled: true });
    const file = await send({ type: "fileContent", format: "xlsx" });
    if (!file.ok) throw new Error(file.message);
    const files = [new File([file.file], file.fileName)];
    for (const enabled of [true, false]) {
      await send({ type: "setKeepBlankRows", enabled });
      const result = await send({ type: "importFiles", files, afterTableId: null, inferChoices: true });
      if (!result.ok) throw new Error(result.message);
      const rows = await send({ type: "getRows", tableId: result.tableIds[0]!, start: 0, count: 10 });
      expect(rows.columns[0]).toEqual(enabled ? ["東京", "", "大阪"] : ["東京", "大阪"]);
    }
  });

  it("書き込み中に空行の保存を有効にしたら、出力に含まれなかった行を画面に残して未保存とする", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    await send({ type: "addRows", tableId, at: 1 });
    const file = await send({ type: "fileContent", format: "bluut" });
    if (!file.ok) throw new Error(file.message);
    await send({ type: "setKeepBlankRows", enabled: true });
    expect((await send({ type: "fileSaved", revision: file.revision, name: "売上" })).saved).toBe(false);
    expect((await send({ type: "getRows", tableId, start: 0, count: 10 })).columns[0]).toEqual(["東京", "", "大阪"]);
  });

  it("空行の設定を切り替えても、保存時点と取り消し・やり直しの差分を判定する", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: e => events.push(e) });
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    await send({ type: "addRows", tableId, at: 1 });
    expect(events.at(-1)).toMatchObject({ status: "saved" });
    await send({ type: "setKeepBlankRows", enabled: true });
    expect(events.at(-1)).toMatchObject({ status: "unsaved" });
    await send({ type: "undo" });
    expect(events.at(-1)).toMatchObject({ status: "saved" });
    await send({ type: "redo" });
    expect(events.at(-1)).toMatchObject({ status: "unsaved" });
    const file = await send({ type: "fileContent", format: "bluut" });
    if (!file.ok) throw new Error(file.message);
    await send({ type: "fileSaved", revision: file.revision, name: "売上" });
    await send({ type: "deleteRows", tableId, start: 1, end: 2 });
    expect(events.at(-1)).toMatchObject({ status: "unsaved" });
    await send({ type: "undo" });
    expect(events.at(-1)).toMatchObject({ status: "saved" });
  });

  it("保存成功を確認してから途中と末尾の空行だけを除き、1回で元に戻せる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send, "支店,金額\n東京,\n,0\n大阪,300\n");
    await send({ type: "addRows", tableId, at: 1 });
    await send({ type: "addRows", tableId, at: 4 });
    const file = await send({ type: "fileContent", format: "bluut" });
    if (!file.ok) throw new Error(file.message);
    expect((await send({ type: "getRows", tableId, start: 0, count: 10 })).columns[0]).toHaveLength(5);
    const result = await send({ type: "fileSaved", revision: file.revision, name: "売上" });
    expect(result.saved).toBe(true);
    expect(result.workbook?.tables[0]?.rowCount).toBe(3);
    expect((await send({ type: "getRows", tableId, start: 0, count: 10 })).columns).toEqual([["東京", "", "大阪"], ["", "0", "300"]]);
    expect((await send({ type: "undo" })).workbook.tables[0]!.rowCount).toBe(5);
    expect((await send({ type: "redo" })).workbook.tables[0]!.rowCount).toBe(3);
  });

  it("複数の表で空行を詰めても並び順を保ち、1回の取り消し・やり直しで両方の表を復元する", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    const { tableId: copy } = await send({ type: "duplicateTable", tableId });
    await send({ type: "sortRows", tableId, keys: [{ columnId: "c2", direction: "asc" }] });
    for (const at of [0, 2, 3]) await send({ type: "addRows", tableId, at });
    await send({ type: "addRows", tableId: copy, at: 2 });
    const branches = async (id: string) => (await send({ type: "getRows", tableId: id, start: 0, count: 10 })).columns[0];
    const file = await send({ type: "fileContent", format: "bluut" });
    if (!file.ok) throw new Error(file.message);
    await send({ type: "fileSaved", revision: file.revision, name: "売上" });
    expect(await branches(tableId)).toEqual(["大阪", "東京"]);
    expect(await branches(copy)).toEqual(["東京", "大阪"]);
    await send({ type: "undo" });
    expect(await branches(tableId)).toEqual(["", "大阪", "", "", "東京"]);
    expect(await branches(copy)).toEqual(["東京", "大阪", ""]);
    expect(events.at(-1)).toEqual({ type: "saveStatus", status: "saved" });
    await send({ type: "redo" });
    expect(await branches(tableId)).toEqual(["大阪", "東京"]);
    expect(await branches(copy)).toEqual(["東京", "大阪"]);
    expect(events.at(-1)).toEqual({ type: "saveStatus", status: "saved" });
  });

  it("書き込み中に先頭へ空行を挿入したら、保存時の空行の位置に移った値を消さない", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    await send({ type: "addRows", tableId, at: 1 });
    const file = await send({ type: "fileContent", format: "bluut" });
    if (!file.ok) throw new Error(file.message);
    await send({ type: "addRows", tableId, at: 0 });
    const done = await send({ type: "fileSaved", revision: file.revision, name: "売上" });
    expect(done.saved).toBe(true);
    expect((await send({ type: "getRows", tableId, start: 0, count: 10 })).columns[0]).toEqual(["", "東京", "", "大阪"]);
  });

  it.each(["未確定", "確定済み", "読み取り専用"] as const)("保存後も、%sの場合は画面の行・列を詰めない", async (kind) => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    await send({ type: "addRows", tableId, at: 1 });
    await send({ type: "addRows", tableId, at: 3 });
    await send({ type: "addColumns", tableId, at: 2 });
    if (kind === "読み取り専用") await send({ type: "setReadOnly", tableId, on: true });
    const file = await send({ type: "fileContent", format: "bluut" });
    if (!file.ok) throw new Error(file.message);
    if (kind === "確定済み") await send({ type: "setCell", tableId, row: 1, columnId: "c1", input: "名古屋" });
    const done = await send({ type: "fileSaved", revision: file.revision, name: "売上", keepBlanks: kind === "未確定" });
    expect(done.saved).toBe(kind !== "確定済み");
    expect(done.workbook).toBeUndefined();
    expect((await send({ type: "getRows", tableId, start: 0, count: 10 })).columns).toHaveLength(3);
    expect((await send({ type: "getRows", tableId, start: 0, count: 10 })).columns[0]).toEqual([
      "東京", kind === "確定済み" ? "名古屋" : "", "大阪", "",
    ]);
  });

  it.each(["bluut", "xlsx", "csv", "tsv"] as const)("手元に保存する %s では途中と末尾の空行を除き、0 と一部のセルが空の行を残す", async (format) => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send, "支店,金額\n東京,\n,0\n大阪,300\n");
    await send({ type: "addRows", tableId, at: 1 });
    await send({ type: "addRows", tableId, at: 4 });
    const saved = await send({ type: "fileContent", format });
    if (!saved.ok) throw new Error(saved.message);
    const expected = [["東京", "", "大阪"], ["", "0", "300"]];
    expect((await send({ type: "getRows", tableId, start: 0, count: 10 })).columns).toEqual([
      ["東京", "", "", "大阪", ""],
      ["", "", "0", "300", ""],
    ]);
    if (format === "csv" || format === "tsv") {
      const sep = format === "csv" ? "," : "\t";
      expect((await saved.file.text()).replace(/^\uFEFF/, "")).toBe(
        `支店${sep}金額\r\n東京${sep}\r\n${sep}0\r\n大阪${sep}300\r\n`,
      );
    }
    const file = { file: saved.file, fileName: saved.fileName };
    const opened = format === "bluut" ? await send({ type: "openFile", ...file })
      : format === "xlsx" ? await send({ type: "openExcel", ...file })
      : await send({ type: "openCsv", ...file });
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.workbook.tables[0]!.rowCount).toBe(3);
    expect((await send({ type: "getRows", tableId: opened.activeTableId!, start: 0, count: 10 })).columns).toEqual(expected);
  });
});

describe("テーブルのコピーと貼り付け", () => {
  it("copyTable でクリップボードの形にし、pasteTable で別のブックに貼る", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    const copied = await send({ type: "copyTable", tableId });
    if (!copied.ok) throw new Error(copied.message);
    expect(copied.rows).toBe(2);
    expect(copied.text).toBe("支店\t金額\n東京\t1200\n大阪\t300");
    const fresh = await send({ type: "newBook" });
    const pasted = await send({ type: "pasteTable", afterTableId: fresh.activeTableId, html: copied.html, text: copied.text });
    if (!pasted.ok) throw new Error(pasted.message);
    expect(pasted.workbook.tables.map((t) => [t.name, t.rowCount])).toEqual([["テーブル1", 1], ["売上", 2]]);
    expect(pasted.workbook.tables[1]!.columns.map((c) => c.type)).toEqual(["text", "number"]);
    expect(pasted.notice).toBeNull();
    expect(await send({ type: "getRows", tableId: pasted.tableId, start: 0, count: 2 })).toEqual({
      start: 0,
      columns: [
        ["東京", "大阪"],
        ["1200", "300"],
      ],
    });
  });

  it("新しい選択肢の配色は新規ブックでも保持し、設定の変更では既存の列を塗り直さない", async () => {
    const { send } = setup();
    await send({ type: "setAutoColors", enabled: false });
    const { activeTableId } = await send({ type: "newBook" });
    const paste = (col: number) => send({ type: "pasteCells", tableId: activeTableId!, row: 0, col,
      values: [["東京"], ["大阪"], ["東京"], ["大阪"]], inferChoices: true });
    await paste(0);
    await send({ type: "setAutoColors", enabled: true });
    const second = await paste(1);
    expect(second.workbook.tables[0]!.columns.map(c => c.options.map(o => o.color))).toEqual([["gray", "gray"], ["blue", "green"]]);
  });

  it("外部の表で判定を有効にすると選択肢になり、候補外の値も追加できる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const pasted = await send({ type: "pasteTable", afterTableId: null, html: "", text: "支店,売上\n東京,1\n大阪,2\n東京,3\n大阪,4", inferChoices: true });
    if (!pasted.ok) throw new Error(pasted.message);
    const { tableId } = pasted;
    const table = pasted.workbook.tables.find(t => t.id === tableId)!;
    expect(table.columns.map(c => c.type)).toEqual(["choice", "number"]);
    const added = await send({ type: "pasteCells", tableId, row: 4, col: 0, values: [["京都"]] });
    expect(added.rejected).toBe(0);
    expect((await send({ type: "getRows", tableId, start: 0, count: 5 })).columns[0]).toEqual(["東京", "大阪", "東京", "大阪", "京都"]);
  });

  it("外部の表を貼り付けたときは、同じ文字が続いても追加の値を制限しない", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const pasted = await send({ type: "pasteTable", afterTableId: null, html: "", text: "支店\t売上\n東京\t1\n大阪\t2\n東京\t3\n大阪\t4\n" });
    if (!pasted.ok) throw new Error(pasted.message);
    const table = pasted.workbook.tables.find((t) => t.id === pasted.tableId)!;
    expect(table.columns.map((c) => c.type)).toEqual(["text", "number"]);
    const added = await send({ type: "pasteCells", tableId: table.id, row: 4, col: 0, values: [["京都", "5"]] });
    expect(added).toMatchObject({ applied: 2, rejected: 0 });
  });

  it("Bluut のテーブルでないときは、テキストを表として読む（1行目は列名、型は値から）。空なら理由を返す", async () => {
    const { send } = setup();
    const opened = await send({ type: "open" });
    const pasted = await send({ type: "pasteTable", afterTableId: null, html: "<table><tr><td>x</td></tr></table>", text: "日付\t金額\n2026/12/07\t100\n" });
    if (!pasted.ok) throw new Error(pasted.message);
    const table = pasted.workbook.tables.find((t) => t.id === pasted.tableId)!;
    expect(table.name).toBe("テーブル2");
    expect(table.columns.map((c) => [c.name, c.type])).toEqual([
      ["日付", "date"],
      ["金額", "number"],
    ]);
    expect(await send({ type: "pasteTable", afterTableId: opened.activeTableId, html: "", text: " " })).toEqual({
      ok: false,
      message: "クリップボードに貼り付けられる表がありません",
    });
    expect(await send({ type: "pasteTable", afterTableId: null, html: '<table data-frogel="AAAA">', text: "" })).toMatchObject({ ok: false });
    expect(await send({ type: "copyTable", tableId: "t99" })).toMatchObject({ ok: false });
  });
});

describe("Excel 形式を開く", () => {
  it("書き出した .xlsx を新しいブックとして開く。シートごとにテーブルになり、型も戻る", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { result } = await importSales(send, "日付,支店,金額\n2026-11-01,東京,1200\n2026-11-02,大阪,300\n");
    await send({ type: "duplicateTable", tableId: result.activeTableId! });
    const exported = await send({ type: "exportXlsx" });
    if (!exported.ok) throw new Error(exported.message);
    const opened = await send({ type: "openExcel", file: exported.file, fileName: "売上表.xlsx" });
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.book).toEqual({ name: "売上表", named: true });
    expect(opened.workbook.tables.map((t) => [t.name, t.columns.map((c) => c.type)])).toEqual([
      ["売上", ["date", "text", "number"]],
      ["売上のコピー", ["date", "text", "number"]],
    ]);
    expect(opened.notice).toBeNull();
    expect(opened.workbook.undoLabel).toBeNull();
    const rows = await send({ type: "getRows", tableId: opened.activeTableId!, start: 0, count: 5 });
    expect(rows.columns).toEqual([
      ["2026-11-01", "2026-11-02"],
      ["東京", "大阪"],
      ["1200", "300"],
    ]);
  });

  it("開いたファイルの本文のフォントを知らせ、Excel 形式で書くときはいつも BIZ UDゴシックにする", async () => {
    const blob = csv("a\n1\n");
    const specs = (await previewCsv(blob, defaultContext())).columns.map((c) => ({ type: c.type, format: c.format, options: c.options }));
    const { table } = await importCsv(blob, specs, { id: "t1", name: "T", ctx: defaultContext() });
    const { file } = await writeXlsx([table], { font: { name: "Calibri", size: 10 } });
    const fontOf = async (b: Blob) => (await readXlsx(b)).font;

    const { send } = setup();
    await send({ type: "open" });
    expect(await send({ type: "openExcel", file, fileName: "元.xlsx" })).toMatchObject({ ok: true, font: "Calibri" });
    const saved = await send({ type: "fileContent", format: "xlsx" });
    if (!saved.ok) throw new Error(saved.message);
    expect(await fontOf(saved.file)).toEqual({ name: "BIZ UDゴシック", size: 11, family: 3, charset: 128 });
    const downloaded = await send({ type: "exportXlsx" });
    if (!downloaded.ok) throw new Error(downloaded.message);
    expect((await fontOf(downloaded.file))?.name).toBe("BIZ UDゴシック");
  });

  it("エラー値だけの行を読み飛ばしたら、空にしたセルの数に添えて行数を知らせる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const open = async (rows: string) => {
      const files: Record<string, string> = {
        "_rels/.rels": `<Relationships><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
        "xl/workbook.xml": `<workbook xmlns:r="${REL}"><sheets><sheet name="表" sheetId="1" r:id="rId1"/></sheets></workbook>`,
        "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
        "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row><c t="str"><v>a</v></c><c t="str"><v>b</v></c></row>${rows}</sheetData></worksheet>`,
      };
      const enc = new TextEncoder();
      const file = await writeZip(Object.entries(files).map(([name, xml]) => ({ name, data: enc.encode(xml) })));
      const opened = await send({ type: "openExcel", file, fileName: "表.xlsx" });
      if (!opened.ok) throw new Error(opened.message);
      return opened;
    };
    const error = '<c t="e"><v>#N/A</v></c>';
    const skipped = await open(`<row><c><v>1</v></c>${error}</row><row>${error}${error}</row><row><c><v>3</v></c><c><v>4</v></c></row>`);
    expect(skipped.workbook.tables[0]!.rowCount).toBe(2);
    expect(skipped.notice).toBe("#DIV/0! などのエラー値のセル3件は、空にしました。エラー値だけの行1行は、読み飛ばしました");
    const kept = await open(`<row><c><v>1</v></c>${error}</row>`);
    expect(kept.notice).toContain("#DIV/0! などのエラー値のセル1件は、空にしました");
    expect(kept.notice).not.toContain("読み飛ばしました");
  });

  it("Excel のファイルでなければ、理由を出して今のブックのまま", async () => {
    const { send } = setup();
    await send({ type: "open" });
    expect(await send({ type: "openExcel", file: csv("a,b\n1,2\n"), fileName: "x.xlsx" })).toEqual({
      ok: false,
      message: "「x.xlsx」を開けませんでした。.xlsx・.xls のどちらの形式でもないため、Excel のファイルではないようです",
    });
    expect(await send({ type: "openExcel", file: new Blob([new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])]), fileName: "壊れ.xlsx" })).toMatchObject({
      ok: false,
      message: expect.stringContaining("「壊れ.xlsx」を開けませんでした。"),
    });
  });
});

describe("手元のファイルに保存する", () => {
  it("形式ごとのファイルを作り、書けたら保存済みにしてブックの名前をファイルの名前にする", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    await send({ type: "setCell", tableId, row: 0, columnId: "c2", input: "1500" });
    expect(events.at(-1)).toEqual({ type: "saveStatus", status: "unsaved" });

    const csvFile = await send({ type: "fileContent", format: "csv" });
    if (!csvFile.ok) throw new Error(csvFile.message);
    // UTF-8（BOM 付き）。Blob.text() は BOM を外すので、先頭のバイトで確かめる
    expect(new Uint8Array(await csvFile.file.slice(0, 3).arrayBuffer())).toEqual(new Uint8Array([0xef, 0xbb, 0xbf]));
    expect(await csvFile.file.text()).toBe("支店,金額\r\n東京,1500\r\n大阪,300\r\n");
    const tsvFile = await send({ type: "fileContent", format: "tsv" });
    if (!tsvFile.ok) throw new Error(tsvFile.message);
    expect((await tsvFile.file.text()).replace(/^\uFEFF/, "")).toBe("支店\t金額\r\n東京\t1500\r\n大阪\t300\r\n");
    const xlsx = await send({ type: "fileContent", format: "xlsx" });
    if (!xlsx.ok) throw new Error(xlsx.message);
    expect(new Uint8Array(await xlsx.file.slice(0, 2).arrayBuffer())).toEqual(new Uint8Array([0x50, 0x4b]));
    const bluut = await send({ type: "fileContent", format: "bluut" });
    if (!bluut.ok) throw new Error(bluut.message);

    const done = await send({ type: "fileSaved", revision: bluut.revision, name: "四半期" });
    expect(done).toMatchObject({ ok: true, saved: true, book: { name: "四半期" } });
    expect(events.at(-1)).toEqual({ type: "saveStatus", status: "saved" });

    // 書き出したものは開き直せる
    const reopened = await send({ type: "openFile", file: bluut.file, fileName: "四半期.bluut" });
    if (!reopened.ok) throw new Error(reopened.message);
    expect(reopened.workbook.tables.map((t) => [t.name, t.rowCount])).toEqual([["売上", 2]]);
  });

  it("同じ内容を再生成しても古い保存完了や中止が新しい保存に作用しない", async () => {
    const { send } = setup();
    await importSales(send);
    const first = await send({ type: "fileContent", format: "bluut" });
    const next = await send({ type: "fileContent", format: "bluut" });
    if (!first.ok || !next.ok) throw new Error("保存データの生成に失敗");
    expect(await send({ type: "fileSaved", revision: first.revision, name: "旧" })).toMatchObject({ saved: false });
    await send({ type: "discardSave", revision: first.revision });
    expect(await send({ type: "fileSaved", revision: next.revision, name: "新" })).toMatchObject({ saved: true });
  });

  it("中止した保存の完了通知でブック名や保存状態を変えない", async () => {
    const { send } = setup();
    await importSales(send);
    const file = await send({ type: "fileContent", format: "bluut" });
    if (!file.ok) throw new Error(file.message);
    await send({ type: "discardSave", revision: file.revision });
    expect(await send({ type: "fileSaved", revision: file.revision, name: "旧" })).toMatchObject({ saved: false, book: { name: "売上" } });
  });

  it("書いているあいだに変わったら、保存済みにしない", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    await send({ type: "open" });
    const { tableId } = await importSales(send);
    const file = await send({ type: "fileContent", format: "bluut" });
    if (!file.ok) throw new Error(file.message);
    await send({ type: "setCell", tableId, row: 0, columnId: "c2", input: "9" });
    expect(await send({ type: "fileSaved", revision: file.revision, name: "売上" })).toMatchObject({ ok: true, saved: false });
    expect(events.at(-1)).toEqual({ type: "saveStatus", status: "unsaved" });
  });

  it("書いているあいだに元に戻したら、前に保存した内容に戻っても未保存にする。ファイルと同じ内容に戻れば保存済み", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    const status = () => events.at(-1);
    const tableId = (await send({ type: "open" })).activeTableId!;
    const input = (value: string) => send({ type: "setCell", tableId, row: 0, columnId: "c1", input: value });
    const content = async () => {
      const r = await send({ type: "fileContent", format: "bluut" });
      if (!r.ok) throw new Error(r.message);
      return r;
    };
    await input("42");
    const first = await content();
    expect(await send({ type: "fileSaved", revision: first.revision, name: "Book" })).toMatchObject({ saved: true });

    await input("43");
    const second = await content();
    await send({ type: "undo" });
    // まだ書けていないので、比べる元は前に保存した 42
    expect(status()).toEqual({ type: "saveStatus", status: "saved" });
    expect(await send({ type: "fileSaved", revision: second.revision, name: "Book" })).toMatchObject({ saved: false });
    expect(status()).toEqual({ type: "saveStatus", status: "unsaved" });
    await send({ type: "redo" });
    expect(status()).toEqual({ type: "saveStatus", status: "saved" });
  });

  it("書いているあいだに変えて元に戻したら、ファイルと同じ内容なので保存済みにする", async () => {
    const { send } = setup();
    const tableId = (await send({ type: "open" })).activeTableId!;
    await send({ type: "setCell", tableId, row: 0, columnId: "c1", input: "42" });
    const file = await send({ type: "fileContent", format: "bluut" });
    if (!file.ok) throw new Error(file.message);
    await send({ type: "setCell", tableId, row: 0, columnId: "c1", input: "43" });
    await send({ type: "undo" });
    expect(await send({ type: "fileSaved", revision: file.revision, name: "Book" })).toMatchObject({ saved: true });
  });

  it("書けなかったとき（fileSaved が来ない）は、前に保存した内容と比べ続ける", async () => {
    const events: EngineEvent[] = [];
    const { send } = setup({ onEvent: (e) => events.push(e) });
    const tableId = (await send({ type: "open" })).activeTableId!;
    await send({ type: "setCell", tableId, row: 0, columnId: "c1", input: "42" });
    const file = await send({ type: "fileContent", format: "bluut" });
    if (!file.ok) throw new Error(file.message);
    await send({ type: "fileSaved", revision: file.revision, name: "Book" });
    await send({ type: "setCell", tableId, row: 0, columnId: "c1", input: "43" });
    await send({ type: "fileContent", format: "bluut" });
    expect(events.at(-1)).toEqual({ type: "saveStatus", status: "unsaved" });
    await send({ type: "undo" });
    expect(events.at(-1)).toEqual({ type: "saveStatus", status: "saved" });
  });

  it("1,000列を超える CSV も、.bluut に保存して開き直せる", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const numbers = Array.from({ length: 1001 }, (_, i) => i + 1);
    await importSales(send, `${numbers.map((n) => `項目${n}`).join(",")}\n${numbers.join(",")}\n`);
    const file = await send({ type: "fileContent", format: "bluut" });
    if (!file.ok) throw new Error(file.message);
    const back = await send({ type: "openFile", file: file.file, fileName: "横長.bluut" });
    if (!back.ok) throw new Error(back.message);
    expect(back.workbook.tables[0]!.columns).toHaveLength(1001);
  });

  it("CSV・TSV にはテーブル1つだけ。空のブックは書かない", async () => {
    const { send } = setup();
    const opened = await send({ type: "open" });
    expect(await send({ type: "fileContent", format: "csv" })).toEqual({ ok: false, message: nothingToSave() });
    await fillOne(send, opened);
    const { tableId } = await importSales(send);
    await send({ type: "createTable" }).then((r) => send({ type: "setCell", tableId: r.tableId, row: 0, columnId: "c1", input: "1" }));
    expect(tableId).toBeTruthy();
    const r = await send({ type: "fileContent", format: "tsv" });
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining("TSV のファイルに入るのはテーブル1つだけですが、今は2つあります") });
    expect(r.ok ? "" : r.message).toContain("「名前を付けて保存」");
  });

  it("未編集の定数だけなら空のブック。保存時には一覧を変えずに未編集の定数を除く", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const first = await send({ type: "addConstant" });
    expect(first.workbook.blank).toBe(true);
    expect(await send({ type: "fileContent", format: "bluut" })).toEqual({ ok: false, message: nothingToSave() });
    await send({ type: "updateConstant", constantId: first.constantId, changes: { value: "0" } });
    await send({ type: "addConstant" });
    const point = await send({ type: "addSnapshot", memo: "確認", appVersion: "1.0.0" });
    if (!point.ok) throw new Error(point.message);
    expect(point.workbook.constants).toHaveLength(2);
    for (const result of [
      await send({ type: "fileContent", format: "bluut" }),
      await send({ type: "saveFile" }),
      await send({ type: "copyWithoutHistory" }),
      await send({ type: "snapshotFile", snapshotNumber: 1 }),
    ]) {
      if (!result.ok) throw new Error(result.message);
      const back = await setup().send({ type: "openFile", file: result.file, fileName: "定数.bluut" });
      if (!back.ok) throw new Error(back.message);
      expect(back.workbook.constants).toMatchObject([{ name: "定数1", value: "0" }]);
    }
  });

  it("定数だけのブックは、CSV・TSV にせず理由を返す", async () => {
    const { send } = setup();
    await send({ type: "open" });
    const { constantId } = await send({ type: "addConstant" });
    await send({ type: "updateConstant", constantId, changes: { name: "税率" } });
    for (const [format, label] of [["csv", "CSV"], ["tsv", "TSV"]] as const) {
      expect(await send({ type: "fileContent", format })).toEqual({ ok: false, message: msg.app.noTableFor(label) });
    }
    expect(await send({ type: "fileContent", format: "bluut" })).toMatchObject({ ok: true });
  });
});

describe("表示言語によらず、値・計算結果・並び順・日付の形が同じ", () => {
  afterEach(() => setLocale("ja"));

  /** 言葉を locale にして CSV を開き、計算列を足して並べ替え、見えている値と、書き出した CSV を返す */
  async function valuesIn(locale: Locale) {
    const { send } = setup();
    await send({ type: "open" });
    await send({ type: "setLocale", locale });
    const text = "名前,数,金額,日,日時\nZoë,1234.5,¥1200,2026/12/6,2026/12/6 9:30\nélan,-2,¥300,2026-01-02,2026-01-02 18:05\n東京,0.25,¥50,2025/3/4,2025/3/4 0:00\napple,1000000,¥7,2026/2/28,2026/2/28 23:59\n";
    const { result, tableId } = await importSales(send, text, "例.csv");
    const formulas = ["[金額] * [数]", "SUM([数])", '[名前] & "/" & [日]'];
    for (const [i, formula] of formulas.entries()) {
      const added = await send({ type: "addColumns", tableId, at: 5 + i });
      expect(await send({ type: "setFormula", tableId, columnId: added.columnIds[0]!, formula })).toMatchObject({ ok: true });
    }
    await send({ type: "sortRows", tableId, keys: [{ columnId: result.workbook.tables[0]!.columns[0]!.id, direction: "asc" }] });
    const rows = (await send({ type: "getRows", tableId, start: 0, count: 4 })).columns;
    const csvFile = await send({ type: "exportCsv", tableId });
    if (!csvFile.ok) throw new Error(csvFile.message);
    // 1行目の列名は、足した列の初めの名前（列6・Column6）が言葉で変わるので比べない
    const file = (await csvFile.file.text()).split("\r\n").slice(1);
    return { types: result.workbook.tables[0]!.columns.map((c) => c.type), rows, file };
  }

  it("CSV を開き、計算列を足して並べ替え、書き出しても、全言語で同じになる", async () => {
    const ja = await valuesIn("ja");
    expect(ja.types).toEqual(["text", "number", "currency", "date", "datetime"]);
    const apple = ja.rows[0]!.indexOf("apple");
    expect(ja.rows.slice(3, 5).map((column) => column[apple])).toEqual(["2026-02-28", "2026-02-28 23:59"]);
    expect(ja.rows[7]![apple]).toBe("apple/2026-02-28");
    for (const { id } of LOCALES) expect([id, await valuesIn(id)]).toEqual([id, ja]);
  });
});

it("取り込み結果の生成に失敗してもブックと保存状態を切り替えない", async () => {
  const { send, raw, emitted } = setup();
  const original = await send({ type: "open" });
  const failure = vi.spyOn(Workbook.prototype, "info").mockImplementationOnce(() => { throw new Error("metadata"); });
  emitted.length = 0;
  try {
    await raw({ type: "openCsv", file: csv("a,b\n1,2"), fileName: "next.csv" });
  } finally {
    failure.mockRestore();
  }
  const current = await send({ type: "open" });
  expect(current.book).toEqual(original.book);
  expectUnchanged(original.workbook, current.workbook);
  expect(emitted).not.toContainEqual(expect.objectContaining({ type: "saveStatus" }));
});

describe("CSV の文字コード", () => {
  it.each([
    ["gbk", [0xd6, 0xd0, 0xce, 0xc4], "中文"],
    ["euc-kr", [0xc7, 0xd1, 0xb1, 0xdb], "한글"],
    ["shift_jis", [0xf0, 0x40], "\ue000"],
  ] as const)("指定した %s で見出しとデータを読む", async (encoding, bytes, text) => {
    const { send } = setup();
    const file = new Blob([Uint8Array.from(bytes), "\n", Uint8Array.from(bytes)]);
    const opened = await send({ type: "openCsv", file, fileName: "names.csv", encoding });
    expect(opened).not.toHaveProperty("inferredShiftJis");
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.workbook.tables[0]!.columns[0]!.name).toBe(text);
    expect(await send({ type: "getEditText", tableId: opened.activeTableId!, row: 0, columnId: "c1" })).toEqual({ text });
  });

  it("型推定の範囲を過ぎてから Shift_JIS に切り替えた場合も通知する", async () => {
    const { send } = setup();
    const file = new Blob(["Name\n", "abcdefghij\n".repeat(6200), Uint8Array.of(0x93, 0x8c), "\n"]);
    expect(await send({ type: "openCsv", file, fileName: "late.csv" })).toMatchObject({ ok: true, inferredShiftJis: true });
    expect(await send({ type: "openCsv", file, fileName: "late.csv", encoding: "utf-8" })).toMatchObject({ ok: false, encodingError: true });
  });

  it("外字の有無にかかわらず Shift_JIS の推定結果を返す", async () => {
    const { send } = setup();
    for (const bytes of [[0xf0, 0x40], [77, 225, 108, 97, 103, 97]]) {
      const file = new Blob(["Name\n", Uint8Array.from(bytes), "\n"]);
      const opened = await send({ type: "openCsv", file, fileName: "names.csv" });
      expect(opened).toMatchObject({ ok: true, inferredShiftJis: true });
      if (opened.ok) expect(await send({ type: "getEditText", tableId: opened.activeTableId!, row: 0, columnId: "c1" }))
        .toEqual({ text: new TextDecoder("shift_jis").decode(Uint8Array.from(bytes)) });
    }
  });
});

it("一括取り込みはファイルごとに文字コードを確認し確定するまでブックを変更しない", async () => {
  const { send, engine } = setup();
  await send({ type: "open" });
  const request = { type: "importFiles", files: [
    new File(["n\n", Uint8Array.of(77,225,108,97,103,97)], "a.csv"),
    new File(["n\n", Uint8Array.of(0xf0,0x40)], "b.csv"),
  ], afterTableId: null, inferChoices: false } as const;
  const files = [...request.files];
  expect(await send({ ...request, files })).toMatchObject({ ok: false, encodingIndex: 0 });
  expect(await send({ ...request, files, encodings: ["windows-1252"] })).toMatchObject({ ok: false, encodingIndex: 1 });
  expect(engine.workbook.tables).toHaveLength(1);
  const r = await send({ ...request, files, encodings: ["windows-1252", "shift_jis"] });
  if (!r.ok) throw new Error(r.message);
  expect(r.tableIds.map(id => engine.workbook.table(id).readRows(0, 1)[0])).toEqual([["Málaga"], ["\ue000"]]);
});

describe("空欄を上の値で埋める", () => {
  it("選択内で列ごとに値を引き継ぎ、再実行しても1回で戻せる", async () => {
    const { send } = setup();
    const { tableId } = await importSales(send, "行,支店,個数,欄外\n1,京都,9,外\n2,,0,\n3,東京,,\n4,,,\n5,,3,\n6,大阪,,\n7,,,\n");
    const rows = () => send({ type: "getRows", tableId, start: 0, count: 7 });
    const before = await rows();
    const fill = { type: "fillBlanks", tableId, range: { rowStart: 1, rowEnd: 6, colStart: 1, colEnd: 3 } } as const;
    const { filled, workbook } = await send(fill);
    expect(filled).toBe(5);
    expect(workbook.tables[0]!.columns.map((c) => c.type)).toEqual(["number", "text", "number", "text"]);
    const after = await rows();
    expect(after.columns).toEqual([
      ["1", "2", "3", "4", "5", "6", "7"],
      ["京都", "", "東京", "東京", "東京", "大阪", ""],
      ["9", "0", "0", "0", "3", "3", ""],
      ["外", "", "", "", "", "", ""],
    ]);
    expect((await send(fill)).filled).toBe(0);
    expect((await send({ type: "undo" })).workbook.undoLabel).toBeNull();
    expect(await rows()).toEqual(before);
    await send({ type: "redo" });
    expect(await rows()).toEqual(after);
  });

  it("並べ替え後の表示順で埋め、非表示の行は参照も変更もしない", async () => {
    const { send } = setup();
    const { tableId } = await importSales(send, "順,区分,支店\n5,対象,\n3,除外,\n1,対象,東京\n4,除外,大阪\n2,対象,\n");
    await send({ type: "sortRows", tableId, keys: [{ columnId: "c1", direction: "asc" }] });
    const filter = { type: "setFilter", tableId, columnId: "c2" } as const;
    expect(await send({ ...filter, condition: { kind: "values", values: ["対象"], empty: false } })).toMatchObject({ ok: true });
    const range = { rowStart: 0, rowEnd: 3, colStart: 2, colEnd: 3 };
    expect((await send({ type: "fillBlanks", tableId, range })).filled).toBe(2);
    await send({ ...filter, condition: null });
    expect((await send({ type: "getRows", tableId, start: 0, count: 5 })).columns[2]).toEqual(["東京", "東京", "", "大阪", "東京"]);
  });

  it.each(["入力規則違反", "計算列"])("後の列に%sがあれば先の列も変更しない", async (reason) => {
    const { send, raw } = setup();
    const { tableId } = await importSales(send, "行,支店,個数\n1,東京,1\n2,,\n");
    const columnId = "c3";
    if (reason === "計算列") {
      expect(await send({ type: "setFormula", tableId, columnId, formula: "[行] * 2" })).toMatchObject({ ok: true });
    } else {
      const changes = { validation: { kind: "number", min: 5 } } as const;
      expect(await send({ type: "updateColumn", tableId, columnId, changes })).toMatchObject({ ok: true });
    }
    const rows = () => send({ type: "getRows", tableId, start: 0, count: 2 });
    const before = await rows();
    const range = { rowStart: 0, rowEnd: 2, colStart: 1, colEnd: 3 };
    expect(await raw({ type: "fillBlanks", tableId, range })).toMatchObject({ kind: "error" });
    expect(await rows()).toEqual(before);
  });
});
