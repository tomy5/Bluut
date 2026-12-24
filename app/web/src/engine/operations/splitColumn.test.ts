import { expect, it } from "vitest";
import { meta, testTable } from "../../../tests/unit/engine/tableFixtures";
import { reopen, rowsOf } from "../../../tests/unit/engine/bluutFixtures";
import { createEngine } from "../handler";
import { writeBluut } from "../io/bluut/codec";
import { Workbook } from "../workbook";

function sample(raw: (string | null)[]) {
  const wb = new Workbook(() => ({ currentYear: 2026 }));
  wb.addTable(testTable("t1", "売上", [
    [meta("c1", "商品", "text"), raw],
    [meta("c2", "商品 1", "number"), raw.map((_, i) => i + 1)],
  ]));
  wb.history.clear();
  wb.markSaved();
  return wb;
}

it("元の列を変えず、連続区切り・末尾の空欄・先頭ゼロ・空白を保存し、Undo と Redo を各1回で行える", async () => {
  const wb = sample(["東||001||", "西||||002", " 03 ", null]);
  const before = rowsOf(wb, "t1");
  const preview = wb.previewSplitColumn("t1", "c1", "||");
  expect(preview.names).toEqual(["商品 1 (2)", "商品 2", "商品 3"]);
  expect(preview.examples).toEqual([["東", "001", ""], ["西", "", "002"], [" 03 "]]);
  expect(wb.info().undoLabel).toBeFalsy();
  wb.splitColumn("t1", "c1", "||");
  const after = [before[0], ["東", "西", " 03 ", ""], ["001", "", "", ""], ["", "002", "", ""], before[1]];
  expect(rowsOf(wb, "t1")).toEqual(after);
  const table = wb.table("t1");
  expect(table.columns.slice(1, 4).every(c => c.meta.type === "text" && !c.meta.autoType)).toBe(true);
  expect(table.columns[2]!.data.isNull(1)).toBe(true);
  expect(wb.undo()).toBe("列を分割");
  expect(rowsOf(wb, "t1")).toEqual(before);
  wb.redo();
  expect(rowsOf(wb, "t1")).toEqual(after);
  expect(rowsOf(await reopen(await writeBluut(wb)), "t1")).toEqual(after);
});

it("削除・並べ替え・絞り込み後も表示行だけを元のスロットに書く", () => {
  const wb = sample(["A-01", "B-02", "C-03", "D-04"]);
  wb.deleteRows("t1", 1, 2);
  wb.sortRows("t1", [{ columnId: "c2", direction: "desc" }]);
  const table = wb.table("t1");
  table.setFilter([{ columnId: "c1", condition: { kind: "notContains", text: "C" } }], Uint8Array.of(1, 0, 0, 1));
  wb.splitColumn("t1", "c1", "-");
  table.setFilter([], null);
  expect(rowsOf(wb, "t1")[2]).toEqual(["04", "", "01"]);
});

it("区切りなし、型違い、列数超過、読み取り専用は変更しない", () => {
  const wb = sample(["-".repeat(100_000)]);
  for (const separator of ["", "_", "-"]) expect(() => wb.splitColumn("t1", "c1", separator)).toThrow();
  expect(() => wb.splitColumn("t1", "c2", "-")).toThrow();
  wb.setReadOnly("t1", true);
  expect(() => wb.splitColumn("t1", "c1", "-")).toThrow(/読み取り専用/);
  expect(wb.table("t1").columns).toHaveLength(2);
  expect(wb.info().undoLabel).toBeFalsy();
});

it("選択肢は内部番号ではなく表示名を分割する", () => {
  const wb = new Workbook(() => ({ currentYear: 2026 }));
  wb.addTable(testTable("t1", "分類", [
    [meta("c1", "地域", "choice", { options: [{ id: 1, label: "東京 中央区", color: "gray" }] }), [1]],
  ]));
  wb.splitColumn("t1", "c1", " ");
  expect(rowsOf(wb, "t1")).toEqual([["東京 中央区"], ["東京"], ["中央区"]]);
});

it("1行だけに多数の区切りがあっても、追加分が2,000万セルを超えれば書き込まない", () => {
  const rows = new Array<string | null>(21_000).fill(null);
  rows[0] = "-".repeat(960);
  const wb = sample(rows);
  expect(() => wb.splitColumn("t1", "c1", "-")).toThrow(/追加するセルが多すぎます/);
  expect(wb.table("t1").columns).toHaveLength(2);
  expect(wb.info().undoLabel).toBeFalsy();
});

it("プレビューの後に元の値が変わったときは、確認前の条件で分割しない", async () => {
  const engine = createEngine();
  const file = new Blob(["商品,数量\n東-001,1\n西-002,2\n"]);
  await engine.handle({ id: 1, type: "openCsv", file, fileName: "商品.csv" }, () => {});
  const table = engine.workbook.tables[0]!;
  const target = { tableId: table.id, columnId: table.columns[0]!.meta.id, separator: "-" };
  const preview = await engine.handle({ id: 2, type: "previewSplitColumn", ...target }, () => {});
  if (preview.kind !== "result" || !("examples" in preview.result) || !("version" in preview.result)) throw new Error("preview");
  engine.workbook.setCell(table.id, 0, target.columnId, "北-100-200");
  const reply = await engine.handle({ id: 3, type: "splitColumn", ...target, version: preview.result.version }, () => {});
  expect(reply).toMatchObject({ kind: "error", error: "表が変わりました。もう一度開いてください。" });
  expect(table.columns).toHaveLength(2);
});
