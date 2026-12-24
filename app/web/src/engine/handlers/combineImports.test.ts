import { expect, it } from "vitest";
import { meta, testTable } from "../../../tests/unit/engine/tableFixtures";
import { DEFAULT_FORMAT, MAX_COLUMNS, MAX_TABLES } from "../../shared/schema";
import { readBluutInto, writeBluut } from "../io/bluut/codec";
import { writeXlsx } from "../io/excel/xlsx";
import { defaultContext } from "../types/values";
import { Workbook } from "../workbook";
import { combineImports } from "./combineImports";
import { importFiles } from "./imports";

const csv = (text: string, name = "商品.csv") => new File([text], name);
const append = (wb: Workbook, files: File[], source = false, textColumns: string[] = []) =>
  importFiles(wb, { type: "importFiles", afterTableId: null, files, combine: { source, textColumns }, inferChoices: false }, () => {});

it("列名の順とファイルの順を保ち、空の列では型を決めず、欠けた列だけを空にする", async () => {
  const wb = new Workbook(defaultContext);
  const files = [csv("番号,数量,ファイル名\n001,,甲"), csv("数量,番号,備考\n0,002,乙\n3,003,丙", "追加.csv")];
  const result = await append(wb, files, true);
  expect(result).toMatchObject({ ok: true, tableIds: ["t1"] });
  const table = wb.tables[0]!;
  expect(table.columns.map(c => c.meta.name)).toEqual(["番号", "数量", "ファイル名", "備考", "ファイル名 (2)"]);
  expect(table.columns[1]!.meta.type).toBe("number");
  const expected = [["001", null, "甲", null, "商品.csv"], ["002", 0, null, "乙", "追加.csv"], ["003", 3, null, "丙", "追加.csv"]];
  const rows = (book: Workbook) => [0, 1, 2].map(r => book.tables[0]!.columns.map(c => c.data.value(r)));
  expect(rows(wb)).toEqual(expected);
  wb.undo();
  expect(wb.tables).toHaveLength(0);
  wb.redo();
  expect(rows(wb)).toEqual(expected);
  const restored = new Workbook(defaultContext);
  await readBluutInto(restored, await writeBluut(wb));
  expect(rows(restored)).toEqual(expected);
});

it("通貨・型が違う列だけを確認し、同意の前は元の表・履歴・採番を変えない", async () => {
  const wb = new Workbook(defaultContext);
  const files = [csv("数量,単価,税\n10,¥120,2"), csv("数量,単価,税\n未定,$10,0")];
  const before = wb.info();
  const result = await append(wb, files);
  expect(result).toMatchObject({ ok: false, textColumns: ["数量", "単価"] });
  expect(wb.info()).toEqual(before);
  expect(wb.nextTableId).toBe(1);
  expect(await append(wb, files, false, ["数量", "単価"])).toMatchObject({ ok: true });
  const cols = wb.tables[0]!.columns;
  expect(cols.map(c => c.meta.type)).toEqual(["text", "text", "number"]);
  expect(cols.map(c => c.data.value(0))).toEqual(["10", "¥120", 2]);
  expect(cols.map(c => c.data.value(1))).toEqual(["未定", "$10", 0]);
});

it("別の番号の同じ選択肢をラベルで合わせ、時刻の精度を落とさない", async () => {
  const table = (id: string, labels: string[], fine: boolean) => testTable(id, id, [
    [meta("c1", "種別", "choice", { options: labels.map((label, i) => ({ id: i + 1, label, color: "gray" })) }), [1, 2]],
    [meta("c2", "時刻", "time", { format: { ...DEFAULT_FORMAT, timePattern: fine ? "HH:mm:ss.SSS" : "HH:mm" } }), [0, fine ? 123 : 0]],
  ]);
  const r = await combineImports([table("a", ["X", "Y"], false), table("b", ["Y", "Z"], true)],
    ["a", "b"], "明細", { source: false, textColumns: [] }, () => {});
  if (!r.ok) throw new Error(r.message);
  const choice = r.table.columns[0]!;
  expect(choice.meta.options.map(o => o.label)).toEqual(["X", "Y", "Z"]);
  expect([0, 1, 2, 3].map(i => choice.data.value(i))).toEqual([1, 2, 2, 3]);
  expect(r.table.columns[1]!.meta.format.timePattern).toBe("HH:mm:ss.SSS");
});

it("残り1表でも、Excelの複数シートとCSVを1表にまとめる", async () => {
  const wb = new Workbook(defaultContext);
  wb.loadTables(Array.from({ length: MAX_TABLES - 1 }, (_, i) => testTable("old" + i, "既存" + i, [])));
  const { file } = await writeXlsx(["東京", "大阪"].map((name, i) => testTable("t" + i, name, [[meta("c1", "数量", "number"), [i + 1]]])));
  expect(await append(wb, [new File([file], "表.xlsx"), csv("数量\n3")], true)).toMatchObject({ ok: true });
  const table = wb.tables.at(-1)!;
  expect(wb.tables).toHaveLength(MAX_TABLES);
  expect([0, 1, 2].map(r => table.columns.map(c => c.data.value(r)))).toEqual([[1, "表.xlsx"], [2, "表.xlsx"], [3, "商品.csv"]]);
});

it("出典を含めて列数上限を超える場合や途中の読み込みに失敗した場合は何も追加しない", async () => {
  const wb = new Workbook(defaultContext);
  const head = Array.from({ length: MAX_COLUMNS }, (_, i) => "項目" + i).join(",");
  expect(await append(wb, [csv(head + "\n1"), csv("項目0\n3")], true)).toMatchObject({ ok: false });
  expect(await append(wb, [csv("項目\n1"), csv("broken", "broken.xlsx")])).toMatchObject({ ok: false });
  expect(wb.tables).toEqual([]);
  expect(wb.nextTableId).toBe(1);
});

it("結合中の中断では部分的な表を追加しない", async () => {
  const wb = new Workbook(defaultContext);
  const controller = new AbortController();
  const files = [csv("値\n" + "1\n".repeat(40000)), csv("値\n" + "2\n".repeat(40000))];
  await expect(importFiles(wb, { type: "importFiles", files, afterTableId: null, inferChoices: false, combine: { source: true, textColumns: [] } },
    (done, total) => { if (total === 160000 && done > 0) controller.abort(); }, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(wb.tables).toEqual([]);
  expect(wb.nextTableId).toBe(1);
});

it("列の重なりが少なく、出典列を含む結合後の表が3,200万セルを超えるときは配列を作る前に止める", async () => {
  const wb = new Workbook(defaultContext);
  const wide = Array.from({ length: MAX_COLUMNS - 1 }, (_, i) => "項目" + i).join(",");
  const files = [csv(wide + "\n1"), csv("項目0\n" + "2\n".repeat(32000))];
  expect(await append(wb, files, true)).toMatchObject({ ok: false, message: expect.stringContaining("32,000,000") });
  expect(wb.tables).toEqual([]);
  expect(wb.nextTableId).toBe(1);
});
