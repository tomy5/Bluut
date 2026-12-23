import { beforeEach, describe, expect, it } from "vitest";
import { reopen } from "../../tests/unit/engine/bluutFixtures";
import { meta, testTable } from "../../tests/unit/engine/tableFixtures";
import { writeBluut } from "./io/bluut/codec";
import { makeConstant } from "./store/constant";
import type { Table } from "./store/table";
import { HISTORY_BYTES, HISTORY_LIMIT } from "./history";
import { EditError, Workbook } from "./workbook";

const ctx = () => ({ currentYear: 2026 });

/** 商品（文字）・金額（金額）・状態（選択肢）の3列のテーブル */
function sales(id = "t1"): Table {
  const options = [
    { id: 1, label: "未着手", color: "gray" as const },
    { id: 2, label: "完了", color: "green" as const },
  ];
  return testTable(id, "売上", [
    [meta("c1", "商品", "text"), ["りんご", "みかん", "ぶどう"]],
    [meta("c2", "金額", "currency"), [100, 200, null]],
    [meta("c3", "状態", "choice", { options }), [1, 2, 2]],
  ]);
}

const cells = (wb: Workbook) => {
  const t = wb.table("t1");
  return t.readRows(0, t.rowCount);
};

let wb: Workbook;
let changes: number;

beforeEach(() => {
  wb = new Workbook(ctx);
  changes = 0;
  wb.onChange = () => changes++;
  wb.addTable(sales());
  wb.history.clear();
});

describe("セルの入力", () => {
  it("型に合う値を入れ、元に戻せる", () => {
    wb.setCell("t1", 0, "c2", "1,500");
    expect(cells(wb)[1]![0]).toBe("¥1,500");
    expect(wb.info().undoLabel).toBe("セルの編集");
    expect(wb.undo()).toBe("セルの編集");
    expect(cells(wb)[1]![0]).toBe("¥100");
    wb.redo();
    expect(cells(wb)[1]![0]).toBe("¥1,500");
  });

  it("型に合わない値は日本語の理由つきで止める", () => {
    expect(() => wb.setCell("t1", 0, "c2", "百円")).toThrow("金額として読めません");
    expect(cells(wb)[1]![0]).toBe("¥100");
  });

  it("選択肢にない値は、許可があれば選択肢に足す", () => {
    try {
      wb.setCell("t1", 0, "c3", "保留");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(EditError);
      expect((e as EditError).notInChoices).toBe(true);
    }
    wb.setCell("t1", 0, "c3", "保留", true);
    expect(wb.tableInfo("t1").columns[2]!.options.map((o) => o.label)).toEqual(["未着手", "完了", "保留"]);
    expect(wb.tableInfo("t1").columns[2]!.options.map(o => o.color)).toEqual(["gray", "green", "orange"]);
    expect(cells(wb)[2]![0]).toBe("保留");
    wb.undo();
    expect(wb.tableInfo("t1").columns[2]!.options).toHaveLength(2);
    expect(cells(wb)[2]![0]).toBe("未着手");
  });

  it("空にした値は空値になり、編集用の文字列も空", () => {
    wb.setCell("t1", 1, "c2", "");
    expect(wb.getEditText("t1", 1, "c2")).toBe("");
    expect(wb.getEditText("t1", 0, "c2")).toBe("100");
  });

  it("変更を知らせる", () => {
    wb.setCell("t1", 0, "c2", "5");
    expect(changes).toBeGreaterThan(0);
  });
});

describe("テキストは1セル10万字まで", () => {
  const long = "あ".repeat(100_001);
  const exact = "あ".repeat(100_000);

  it("入力は確定せず、上限と今の文字数を理由にする。ちょうど10万字なら入る", () => {
    expect(() => wb.setCell("t1", 0, "c1", long)).toThrow("1セルに入るのは100,000字までです。今は100,001字です");
    expect(cells(wb)[0]![0]).toBe("りんご");
    wb.setCell("t1", 0, "c1", exact);
    expect(cells(wb)[0]![0]).toBe(exact);
  });

  it("貼り付けは、超えたセルだけ入れずに、型に合わないセルとは分けて数える", () => {
    const r = wb.pasteCells("t1", 0, 0, [
      [long, "高い"],
      ["メロン", "300"],
      [long, "400"],
    ]);
    expect(r).toMatchObject({ applied: 3, rejected: 1, tooLong: 2, firstTooLong: "1行目の「商品」：100,001字" });
    expect(cells(wb)[0]).toEqual(["りんご", "メロン", "ぶどう"]);
  });

  it("置換で10万字を超えるセルは置き換えずに数える", () => {
    wb.setCell("t1", 0, "c1", "あ".repeat(50_000));
    const r = wb.applyReplacements("t1", [{ col: 0, row: 0, text: long }, { col: 0, row: 1, text: "もも" }], "すべて置換");
    expect(r).toEqual({ applied: 1, rejected: 0, firstError: null, tooLong: 1, firstTooLong: "1行目の「商品」：100,001字" });
  });
});

describe("縞模様", () => {
  it("行・列の縞は見た目だけの設定で、元に戻す記録にも保存していない変更にもしない。テーブルのコピーは設定を引き継ぐ", () => {
    wb.markSaved();
    wb.setStripes("t1", { rows: true });
    expect(wb.tableInfo("t1")).toMatchObject({ rowStripes: true, columnStripes: false });
    wb.setStripes("t1", { columns: true });
    expect(wb.tableInfo("t1")).toMatchObject({ rowStripes: true, columnStripes: true });
    expect(wb.info().undoLabel).toBeNull();
    expect(wb.contentChanged()).toBe(false);
    const copy = wb.duplicateTable("t1");
    expect(wb.tableInfo(copy)).toMatchObject({ rowStripes: true, columnStripes: true });
    wb.setStripes("t1", { rows: false });
    expect(wb.tableInfo("t1")).toMatchObject({ rowStripes: false, columnStripes: true });
  });
});

describe("貼り付け", () => {
  it("見出しを含む100,001行×20列を貼り付け、1回で元に戻してやり直せる", () => {
    const book = new Workbook(ctx);
    const id = book.createTable();
    const table = book.table(id);
    const header = Array.from({ length: 20 }, (_, i) => "項目" + (i + 1));
    const last = Array.from({ length: 20 }, (_, i) => "末尾" + (i + 1));
    const values = new Array<string[]>(100_001).fill(Array<string>(20).fill("東京"));
    values[0] = header;
    values[100_000] = last;
    const check = () => {
      expect(table.rowCount).toBe(100_001);
      expect(table.columns).toHaveLength(20);
      expect(table.readRows(0, 1).flat()).toEqual(header);
      expect(table.readRows(100_000, 1).flat()).toEqual(last);
    };
    expect(book.pasteCells(id, 0, 0, values)).toMatchObject({ applied: 2_000_020, rejected: 0 });
    const copied = book.copyCells(id, { rowStart: 1, rowEnd: 100_001, colStart: 0, colEnd: 20 });
    expect(copied.endsWith(last.join("\t"))).toBe(true);
    check();
    book.undo();
    expect(table.rowCount).toBe(1);
    expect(table.columns).toHaveLength(1);
    expect(table.readRows(0, 1)).toEqual([[""]]);
    book.redo();
    check();
  });

  it("行の長さが不揃いでも最長行の幅で数え、250万セルを超えると表も履歴も変えない", () => {
    const before = cells(wb);
    const undo = wb.info().undoLabel;
    const values = new Array<string[]>(125_001).fill(["追記"]);
    values[125_000] = Array<string>(20).fill("末尾");
    expect(() => wb.pasteCells("t1", 0, 0, values)).toThrow("2,500,000");
    expect(cells(wb)).toEqual(before);
    expect(wb.info().undoLabel).toBe(undo);
  });

  it("同じ文字が続いても列ごとに解釈し、無効な値は件数と最初の位置を返す", () => {
    const before = cells(wb);
    const result = wb.pasteCells("t1", 0, 0, [["100", "100", "完了"], ["100", "未定", "完了"], ["100", "未定"]]);
    expect(result).toMatchObject({ applied: 7, rejected: 2, firstError: "2行目の「金額」：金額として読めません：「未定」" });
    const after = [["100", "100", "100"], ["¥100", "¥200", ""], ["完了", "完了", ""]];
    expect(cells(wb)).toEqual(after);
    wb.undo();
    expect(cells(wb)).toEqual(before);
    wb.redo();
    expect(cells(wb)).toEqual(after);
  });

  it("合わない値は入れずに数え、はみ出した行と列は足す", () => {
    const r = wb.pasteCells("t1", 2, 0, [
      ["メロン", "300", "完了", "12"],
      ["いちご", "高い", "未着手"],
    ]);
    expect(r).toEqual({
      applied: 7,
      rejected: 1,
      firstError: "4行目の「金額」：金額として読めません：「高い」",
      tooLong: 0,
      firstTooLong: null,
      rowsAdded: 1,
      columnsAdded: 1,
      typeNotice: "「列4」を数値の列にしました。型は列名の左のアイコンから変えられます",
    });
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "メロン", "いちご"]);
    expect(wb.tableInfo("t1").columns[3]).toMatchObject({ name: "列4", type: "number", autoType: true });
    wb.undo();
    expect(wb.table("t1").rowCount).toBe(3);
    expect(wb.tableInfo("t1").columns).toHaveLength(3);
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
  });

  it("貼り付けは前後に空白のある文字を保ち、空欄を除いて選択肢を判定する", () => {
    const values = ["東京", "大阪", "東京", "大阪"].map(v => [v, v, v]);
    values.push(["東京　", " 大阪", "　"]);
    wb.pasteCells("t1", 0, 3, values, undefined, false, true);
    expect(wb.tableInfo("t1").columns.slice(3).map(c => c.type)).toEqual(["text", "text", "choice"]);
    expect(cells(wb).slice(3).map(col => col[4])).toEqual(["東京　", " 大阪", ""]);
    wb.undo();
    expect(wb.tableInfo("t1").columns).toHaveLength(3);
    wb.redo();
    expect(cells(wb)[5]![1]).toBe("大阪");
  });

  it("自動判定された選択肢だけは未知の値の貼り付けでテキストに戻し、既存値と履歴を保つ", () => {
    const status = wb.table("t1").columns[2]!;
    status.meta.autoType = true;
    expect(wb.pasteCells("t1", 3, 2, [["保留"]]).rejected).toBe(0);
    expect(status.meta.type).toBe("text");
    expect(cells(wb)[2]).toEqual(["未着手", "完了", "完了", "保留"]);
    wb.updateColumn("t1", "c3", { width: 410, hideRepeats: true });
    wb.undo();
    expect(status.meta.type).toBe("choice");
    expect(status.meta).toMatchObject({ width: 410, hideRepeats: true });
    expect(cells(wb)[2]).toEqual(["未着手", "完了", "完了"]);
    wb.redo();
    expect(cells(wb)[2]).toEqual(["未着手", "完了", "完了", "保留"]);
  });

  it("手動で設定した選択肢は貼り付けで変更しない", () => {
    expect(wb.pasteCells("t1", 0, 2, [["保留"]]).rejected).toBe(1);
    expect(wb.pasteCells("t1", 0, 2, [["保留"]], undefined, false, true).rejected).toBe(1);
    expect(wb.tableInfo("t1").columns[2]!.type).toBe("choice");
    expect(cells(wb)[2]![0]).toBe("未着手");
  });

  it("先頭行を見出しにするたびに空欄の列名を残し、重複を解消して1回ずつ元に戻せる", () => {
    const book = new Workbook(ctx);
    const id = book.createTable();
    book.pasteCells(id, 0, 0, [["売上", "", ""], ["支店", "支店", ""], ["東京", "大阪", "100"]]);
    const names = () => book.tableInfo(id).columns.map((c) => c.name);
    book.promoteHeaders(id);
    expect(names()).toEqual(["売上", "列2", "列3"]);
    book.promoteHeaders(id);
    expect(names()).toEqual(["支店", "支店 (2)", "列3"]);
    expect(book.table(id).readRows(0, 1)).toEqual([["東京"], ["大阪"], ["100"]]);
    book.undo();
    expect(names()).toEqual(["売上", "列2", "列3"]);
    expect(book.tableInfo(id).rowCount).toBe(2);
    book.redo();
    expect(names()).toEqual(["支店", "支店 (2)", "列3"]);
  });

  it("表題と見出しを順に外すと、残った自動列だけを再判定し、型と値を一緒に戻せる", () => {
    const book = new Workbook(ctx);
    const id = book.createTable();
    book.pasteCells(id, 0, 0, [
      ["売上一覧", "", "", "", ""],
      ["支店", "金額", "日付", "番号", "手動"],
      ["東京", "100", "2026-12-01", "001", "11"],
      ["大阪", "200", "2026-12-02", "002", "12"],
      ["東京", "300", "2026-12-03", "003", "13"],
      ["大阪", "400", "2026-12-04", "004", "14"],
    ]);
    book.changeType(id, book.tableInfo(id).columns[4]!.id, "text");
    const types = () => book.tableInfo(id).columns.map((c) => c.type);
    const rows = () => book.table(id).readRows(0, book.table(id).rowCount);
    book.promoteHeaders(id);
    expect(types()).toEqual(["text", "text", "text", "text", "text"]);
    const withHeaders = rows();
    book.promoteHeaders(id);
    expect(types()).toEqual(["text", "number", "date", "text", "text"]);
    const data = withHeaders.map((column) => column.slice(1));
    expect(rows()).toEqual(data);
    expect(data[3]).toEqual(["001", "002", "003", "004"]);
    book.undo();
    expect(types()).toEqual(["text", "text", "text", "text", "text"]);
    expect(rows()).toEqual(withHeaders);
    book.redo();
    expect(types()).toEqual(["text", "number", "date", "text", "text"]);
    expect(rows()).toEqual(data);
  });

  it("列名が入れ替わっても別の表からの参照と同じ表の式を正しい列に保つ", () => {
    const book = new Workbook(ctx);
    const id = book.createTable();
    book.pasteCells(id, 0, 0, [["列2", "列1"], ["東京", "大阪"]]);
    const [formula] = book.addColumns(id, 2, 1);
    book.setFormula(id, formula!, '[列1]&"/"&[列2]');
    const other = book.createTable();
    book.setFormula(other, "c1", 'EXISTS("東京", テーブル1[列1])');
    book.promoteHeaders(id);
    expect(book.tableInfo(id).columns[2]!.formula).toBe('[列2]&"/"&[列1]');
    expect(book.table(id).readRows(0, 1)[2]).toEqual(["東京/大阪"]);
    expect(book.tableInfo(other).columns[0]!.formula).toContain("テーブル1[列2]");
    book.undo();
    expect(book.tableInfo(other).columns[0]!.formula).toContain("テーブル1[列1]");
  });

  it("空の表や絞り込み中の表は見出しを変更しない", () => {
    expect(() => wb.promoteHeaders(wb.createTable())).toThrow(EditError);
    wb.table("t1").setFilter([{ columnId: "c1", condition: { kind: "notEmpty" } }], Uint8Array.of(1, 1, 1));
    expect(() => wb.promoteHeaders("t1")).toThrow(EditError);
    expect(wb.tableInfo("t1").rowCount).toBe(3);
  });

  it("型が決まっていない列は、貼り付けた値から型を決める", () => {
    const [id] = wb.addColumns("t1", 3, 1);
    const r = wb.pasteCells("t1", 0, 3, [["2026/12/01"], ["2026/12/02"], [""]]);
    expect(r.typeNotice).toBe("「列4」を日付の列にしました。型は列名の左のアイコンから変えられます");
    expect(cells(wb)[3]).toEqual(["2026-12-01", "2026-12-02", ""]);
    expect(wb.tableInfo("t1").undecided).toEqual([]);
    wb.undo();
    expect(wb.tableInfo("t1").columns[3]!.type).toBe("text");
    expect(wb.tableInfo("t1").undecided).toEqual([id]);
  });

  it("コピーと貼り付けで往復できる", () => {
    const text = wb.copyCells("t1", { rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 3 });
    expect(text).toBe("りんご\t¥100\t未着手\nみかん\t¥200\t完了");
    wb.pasteCells("t1", 3, 0, [
      ["りんご", "¥100", "未着手"],
      ["みかん", "¥200", "完了"],
    ]);
    expect(wb.copyCells("t1", { rowStart: 3, rowEnd: 5, colStart: 0, colEnd: 3 })).toBe(text);
  });
});

describe("消去", () => {
  it("範囲のセルを空値にし、元に戻せる", () => {
    wb.clearCells("t1", { rowStart: 0, rowEnd: 2, colStart: 1, colEnd: 3 });
    expect(cells(wb)[1]).toEqual(["", "", ""]);
    expect(cells(wb)[2]).toEqual(["", "", "完了"]);
    wb.undo();
    expect(cells(wb)[1]).toEqual(["¥100", "¥200", ""]);
  });
});

describe("行", () => {
  it("途中に空の行を足し、元に戻せる", () => {
    wb.addRows("t1", 1, 2);
    expect(cells(wb)[0]).toEqual(["りんご", "", "", "みかん", "ぶどう"]);
    wb.undo();
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
    wb.redo();
    expect(wb.table("t1").rowCount).toBe(5);
  });

  it("行を消し、元に戻すと同じ場所に戻る", () => {
    wb.deleteRows("t1", 0, 2);
    expect(cells(wb)[0]).toEqual(["ぶどう"]);
    expect(wb.info().undoLabel).toBe("2行の削除");
    wb.undo();
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
  });
});

describe("並べ替え", () => {
  it("1列の値でテーブル全体の行を並べ替え、元に戻すと前の順に戻る", () => {
    wb.sortRows("t1", [{ columnId: "c2", direction: "desc" }]);
    // 金額：200, 100, 空。ほかの列も行ごと動く
    expect(cells(wb)[0]).toEqual(["みかん", "りんご", "ぶどう"]);
    expect(cells(wb)[2]).toEqual(["完了", "未着手", "完了"]);
    expect(wb.info().undoLabel).toBe("「金額」で降順に並べ替え");
    wb.undo();
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
    wb.redo();
    expect(cells(wb)[0]).toEqual(["みかん", "りんご", "ぶどう"]);
  });

  it("並べ替えはその時の1回だけ。あとから値を変えた行は動かない", () => {
    wb.sortRows("t1", [{ columnId: "c2", direction: "asc" }]);
    wb.setCell("t1", 0, "c2", "999");
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
  });

  it("最後に並べ替えた列と向きを返す。値・行が変わったら消え、元に戻すと前の印に戻る", () => {
    const sorted = () => wb.tableInfo("t1").sorted;
    expect(sorted()).toBeUndefined();
    wb.sortRows("t1", [{ columnId: "c2", direction: "asc" }]);
    expect(sorted()).toEqual([{ columnId: "c2", direction: "asc" }]);
    wb.sortRows("t1", [{ columnId: "c2", direction: "desc" }]);
    expect(sorted()).toEqual([{ columnId: "c2", direction: "desc" }]);
    wb.undo();
    expect(sorted()).toEqual([{ columnId: "c2", direction: "asc" }]);
    wb.undo();
    expect(sorted()).toBeUndefined();
    wb.redo();
    expect(sorted()).toEqual([{ columnId: "c2", direction: "asc" }]);

    // 並べ替えたあと、ほかの列でも値を直したら、並んでいるとは言えないので消す
    wb.setCell("t1", 0, "c1", "かき");
    expect(sorted()).toBeUndefined();
    wb.sortRows("t1", [{ columnId: "c1", direction: "asc" }]);
    wb.addRows("t1", 0, 1);
    expect(sorted()).toBeUndefined();
    wb.sortRows("t1", [{ columnId: "c1", direction: "asc" }]);
    wb.deleteRows("t1", 0, 1);
    expect(sorted()).toBeUndefined();
    // 列の幅など見た目の設定では消えない
    wb.sortRows("t1", [{ columnId: "c1", direction: "asc" }]);
    wb.updateColumn("t1", "c1", { width: 200 });
    expect(sorted()).toEqual([{ columnId: "c1", direction: "asc" }]);
  });

  it("複数の列で並べ替える：1つ目の列が同じ行は、2つ目の列で並べる", () => {
    // 状態：未着手 → 完了（選択肢の順）。完了の2行（みかん・ぶどう）は名前の順
    wb.sortRows("t1", [
      { columnId: "c3", direction: "asc" },
      { columnId: "c1", direction: "asc" },
    ]);
    expect(cells(wb)[0]).toEqual(["りんご", "ぶどう", "みかん"]);
    expect(wb.info().undoLabel).toBe("「状態」の昇順→「商品」の昇順で並べ替え");
    expect(wb.tableInfo("t1").sorted).toEqual([
      { columnId: "c3", direction: "asc" },
      { columnId: "c1", direction: "asc" },
    ]);
    wb.sortRows("t1", [
      { columnId: "c3", direction: "desc" },
      { columnId: "c1", direction: "desc" },
    ]);
    expect(cells(wb)[0]).toEqual(["みかん", "ぶどう", "りんご"]);
    wb.undo();
    expect(cells(wb)[0]).toEqual(["りんご", "ぶどう", "みかん"]);
  });

  it("同じ列を2回選ぶ・列がない・向きが正しくないときはエラーにし、並びを変えない", () => {
    expect(() =>
      wb.sortRows("t1", [
        { columnId: "c1", direction: "asc" },
        { columnId: "c1", direction: "desc" },
      ]),
    ).toThrow("「商品」が2回あります");
    expect(() => wb.sortRows("t1", [])).toThrow("並べ替える列を選んでください");
    expect(() => wb.sortRows("t1", [{ columnId: "c1", direction: "up" as "asc" }])).toThrow("向き");
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
    expect(wb.info().undoLabel).toBeNull();
  });

  it("並べ替えると変更ありになる。ない列ではエラー", () => {
    const before = changes;
    wb.sortRows("t1", [{ columnId: "c1", direction: "asc" }]);
    expect(changes).toBe(before + 1);
    expect(() => wb.sortRows("t1", [{ columnId: "nope", direction: "asc" }])).toThrow(EditError);
  });
});

describe("列", () => {
  it("列の幅・グループ化・列の固定は見た目だけなので、保存していない変更に数えない（保存するときはいっしょに書く）", () => {
    const before = changes;
    wb.updateColumn("t1", "c1", { width: 200 });
    wb.updateColumn("t1", "c1", { hideRepeats: true });
    wb.setFrozen("t1", 1);
    wb.setColumnWidths("t1", [{ columnId: "c1", width: 90 }]);
    expect(changes).toBe(before);
    expect(wb.history.undoLabel).toBeNull();
    // 名前を変えるのはデータの変更
    wb.updateColumn("t1", "c1", { name: "品名" });
    expect(changes).toBe(before + 1);
  });

  it("列の幅をまとめて変える。決まった範囲に収め、なくなった列は飛ばす。読み取り専用のテーブルでも変えられる", () => {
    wb.setReadOnly("t1", true);
    wb.setColumnWidths("t1", [
      { columnId: "c1", width: 95.6 },
      { columnId: "なくなった列", width: 100 },
      { columnId: "c2", width: 5 },
      { columnId: "c3", width: 9999 },
    ]);
    expect(wb.tableInfo("t1").columns.map((c) => c.width)).toEqual([96, 48, 1200]);
  });

  it("列を足すと重ならない名前が付き、固定列の数も合わせる", () => {
    wb.setFrozen("t1", 1);
    const [id] = wb.addColumns("t1", 0, 1);
    const info = wb.tableInfo("t1");
    expect(info.columns[0]!.id).toBe(id);
    expect(info.columns[0]!.name).toBe("列4");
    expect(info.columns[0]!.autoType).toBe(true);
    expect(info.undecided).toEqual([id]);
    expect(info.frozenColumns).toBe(2);
    expect(cells(wb)[0]).toEqual(["", "", ""]);
    wb.undo();
    expect(wb.tableInfo("t1").columns).toHaveLength(3);
    expect(wb.tableInfo("t1").frozenColumns).toBe(1);
  });

  it("いくつかの列をまとめて足す", () => {
    const ids = wb.addColumns("t1", 1, 2);
    expect(wb.tableInfo("t1").columns.map((c) => c.name)).toEqual(["商品", "列4", "列5", "金額", "状態"]);
    expect(wb.info().undoLabel).toBe("2列の追加");
    wb.undo();
    expect(wb.tableInfo("t1").columns.map((c) => c.id)).not.toContain(ids[0]);
  });

  it("列を消せる。すべての列は消せない", () => {
    wb.deleteColumns("t1", ["c2"]);
    expect(wb.tableInfo("t1").columns.map((c) => c.name)).toEqual(["商品", "状態"]);
    wb.undo();
    expect(wb.tableInfo("t1").columns.map((c) => c.name)).toEqual(["商品", "金額", "状態"]);
    expect(() => wb.deleteColumns("t1", ["c1", "c2", "c3"])).toThrow("すべての列は削除できません");
    expect(wb.tableInfo("t1").columns).toHaveLength(3);
  });

  it("離れた列をまとめて消し、元に戻すと元の位置に戻る", () => {
    wb.setFrozen("t1", 2);
    wb.deleteColumns("t1", ["c3", "c1"]);
    expect(wb.tableInfo("t1").columns.map((c) => c.name)).toEqual(["金額"]);
    expect(wb.tableInfo("t1").frozenColumns).toBe(1);
    expect(wb.info().undoLabel).toBe("2列の削除");
    wb.undo();
    expect(wb.tableInfo("t1").columns.map((c) => c.name)).toEqual(["商品", "金額", "状態"]);
    expect(wb.tableInfo("t1").frozenColumns).toBe(2);
  });

  it("列を移すと順が変わり、元に戻すと元の順に戻る", () => {
    const names = () => wb.tableInfo("t1").columns.map((c) => c.name);
    const before = changes;
    wb.moveColumns("t1", 0, 1, 2);
    expect(names()).toEqual(["金額", "状態", "商品"]);
    expect(cells(wb).map((c) => c[0])).toEqual(["¥100", "未着手", "りんご"]);
    expect(wb.info().undoLabel).toBe("列の移動");
    expect(changes).toBe(before + 1);
    wb.undo();
    expect(names()).toEqual(["商品", "金額", "状態"]);
    wb.redo();
    expect(names()).toEqual(["金額", "状態", "商品"]);
  });

  it("続いた列をまとめて移す。位置は移す列を除いて数える", () => {
    const names = () => wb.tableInfo("t1").columns.map((c) => c.name);
    wb.moveColumns("t1", 1, 2, 0);
    expect(names()).toEqual(["金額", "状態", "商品"]);
    expect(wb.info().undoLabel).toBe("2列の移動");
    wb.undo();
    expect(names()).toEqual(["商品", "金額", "状態"]);
  });

  it("同じ位置へは移さず、記録も残さない。範囲の外は止める", () => {
    wb.moveColumns("t1", 1, 1, 1);
    expect(wb.info().undoLabel).toBeNull();
    expect(() => wb.moveColumns("t1", 2, 2, 0)).toThrow("移す列の範囲が正しくありません");
    expect(() => wb.moveColumns("t1", 0, 1, 3)).toThrow("移す先の位置が正しくありません");
    expect(() => wb.moveColumns("t1", 0, 0, 1)).toThrow("移す列の範囲が正しくありません");
    expect(wb.table("t1").columns.map((c) => c.meta.id)).toEqual(["c1", "c2", "c3"]);
    expect(wb.info().undoLabel).toBeNull();
  });

  it("固定する列の数は変えない（固定の範囲へ入れた列は固定され、外へ出した列は外れる）", () => {
    wb.setFrozen("t1", 1);
    wb.moveColumns("t1", 2, 1, 0);
    expect(wb.tableInfo("t1").columns.map((c) => c.name)).toEqual(["状態", "商品", "金額"]);
    expect(wb.tableInfo("t1").frozenColumns).toBe(1);
  });

  it("列名は空や重複にできない", () => {
    expect(() => wb.updateColumn("t1", "c1", { name: " " })).toThrow("列名を入力してください");
    expect(() => wb.updateColumn("t1", "c1", { name: "金額" })).toThrow("同じ名前の列がすでにあります");
    wb.updateColumn("t1", "c1", { name: "品名" });
    expect(wb.info().undoLabel).toBe("列の設定の変更");
  });

  it("選択肢名の変更後に保存した列幅とグループ化は、元に戻す・やり直すで変わらない", () => {
    const status = () => wb.tableInfo("t1").columns[2]!;
    const options = status().options.map(o => o.id === 2 ? { ...o, label: "完了済" } : o);
    wb.updateColumn("t1", "c3", { options });
    wb.setColumnWidths("t1", [{ columnId: "c3", width: 444 }]);
    wb.updateColumn("t1", "c3", { hideRepeats: true });
    wb.markSaved();

    wb.undo();
    expect(status().options[1]!.label).toBe("完了");
    expect(status()).toMatchObject({ width: 444, hideRepeats: true });
    wb.redo();
    expect(status()).toMatchObject({ options, width: 444, hideRepeats: true });
    expect(wb.contentChanged()).toBe(false);
    expect(wb.viewChanged()).toBe(false);
    wb.undo();
    wb.updateColumn("t1", "c3", { hideRepeats: false, width: 333 });
    wb.redo();
    expect(status().width).toBe(333);
    expect(status()).not.toHaveProperty("hideRepeats");
    expect(wb.viewChanged()).toBe(true);
  });

  it("型変更後に指定した列幅とグループ化は取り消し後も残す", () => {
    wb.changeType("t1", "c2", "text");
    wb.updateColumn("t1", "c2", { width: 500, hideRepeats: true });
    wb.undo();
    expect(wb.tableInfo("t1").columns[1]).toMatchObject({ type: "currency", width: 500, hideRepeats: true });
    wb.redo();
    expect(wb.tableInfo("t1").columns[1]).toMatchObject({ type: "text", width: 500, hideRepeats: true });
  });

  it("定数名の変更で参照式を戻しても、計算列の表示設定は維持する", () => {
    const id = wb.addConstant();
    wb.updateConstant(id, { name: "税率", value: "10" });
    wb.setFormula("t1", "c1", "{税率}");
    wb.updateConstant(id, { name: "消費税率" });
    wb.updateColumn("t1", "c1", { width: 400, hideRepeats: true });
    wb.undo();
    expect(wb.tableInfo("t1").columns[0]).toMatchObject({ formula: "{税率}", width: 400, hideRepeats: true });
    wb.redo();
    expect(wb.tableInfo("t1").columns[0]).toMatchObject({ formula: "{消費税率}", width: 400, hideRepeats: true });
  });

  it("幅は範囲内に収め、元に戻す記録には残さない", () => {
    wb.updateColumn("t1", "c1", { width: 5 });
    expect(wb.tableInfo("t1").columns[0]!.width).toBe(48);
    expect(wb.info().undoLabel).toBeNull();
  });

  it("「グループ化」は見た目の設定なので、切り替えても元に戻す記録には残さない", () => {
    wb.updateColumn("t1", "c1", { hideRepeats: true });
    expect(wb.tableInfo("t1").columns[0]!.hideRepeats).toBe(true);
    wb.updateColumn("t1", "c1", { hideRepeats: false });
    expect(wb.tableInfo("t1").columns[0]).not.toHaveProperty("hideRepeats");
    expect(wb.info().undoLabel).toBeNull();
  });

  it("選択肢を消すと、使っていたセルは空値になり、元に戻せる", () => {
    expect(wb.countChoiceUse("t1", "c3", 2)).toBe(2);
    wb.updateColumn("t1", "c3", { options: [{ id: 1, label: "未着手", color: "gray" }] });
    expect(cells(wb)[2]).toEqual(["未着手", "", ""]);
    wb.undo();
    expect(cells(wb)[2]).toEqual(["未着手", "完了", "完了"]);
  });

  it("テキストを数値にするとき、小数の桁が多い値は空にせず小数10桁に丸める。丸める数を先に知らせる", () => {
    wb.setCell("t1", 0, "c1", "0.30000000000000004");
    wb.setCell("t1", 1, "c1", "1.5");
    wb.setCell("t1", 2, "c1", "2");
    expect(wb.previewTypeChange("t1", "c1", "number")).toEqual({ failures: 0, examples: [], timesDropped: 0, datesDropped: 0, rounded: 1 });
    wb.changeType("t1", "c1", "number");
    expect(wb.getEditText("t1", 0, "c1")).toBe("0.3");
    expect(wb.getEditText("t1", 1, "c1")).toBe("1.5");
  });

  it("重複した選択肢は作れない", () => {
    expect(() =>
      wb.updateColumn("t1", "c3", {
        options: [
          { id: 1, label: "A", color: "gray" },
          { id: 2, label: "A ", color: "green" },
        ],
      }),
    ).toThrow("同じ名前の選択肢があります");
  });

  it("型を変える前に失敗の数を見て、変えると変換できない値は空値になる", () => {
    wb.setCell("t1", 2, "c1", "300");
    expect(wb.previewTypeChange("t1", "c1", "number")).toEqual({
      failures: 2,
      examples: [
        { row: 1, value: "りんご" },
        { row: 2, value: "みかん" },
      ],
      timesDropped: 0,
      datesDropped: 0,
      rounded: 0,
    });
    wb.changeType("t1", "c1", "number");
    expect(wb.tableInfo("t1").columns[0]!.type).toBe("number");
    expect(cells(wb)[0]).toEqual(["", "", "300"]);
    wb.undo();
    expect(wb.tableInfo("t1").columns[0]!.type).toBe("text");
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "300"]);
  });
});

describe("ブックごとのテーブルと定数の上限", () => {
  // revision は情報を取得するたびに増える連番。ブック本体の変更はセルの値と履歴を含めて比較する。
  function bookState() {
    const { tables, ...book } = wb.info();
    return {
      ...book,
      stamp: wb.contentStamp(),
      tables: tables.map(({ revision: _, ...table }) => ({
        ...table,
        values: wb.table(table.id).readRows(0, table.rowCount),
      })),
    };
  }

  it("テーブルと定数を各100個まで追加でき、101個目を断ってもデータと履歴は変わらない", () => {
    for (let i = 1; i < 100; i++) wb.createTable();
    for (let i = 0; i < 100; i++) wb.addConstant();
    expect(wb.tables).toHaveLength(100);
    expect(wb.constants).toHaveLength(100);
    const before = bookState();
    const notified = changes;
    expect(() => wb.createTable()).toThrow(EditError);
    expect(() => wb.duplicateTable("t1")).toThrow(EditError);
    expect(() => wb.pasteTable(sales(), null)).toThrow(EditError);
    expect(() => wb.addTableWithColumns("追加", [{ name: "金額", type: "number" }])).toThrow(EditError);
    expect(() => wb.addConstant()).toThrow(EditError);
    expect(bookState()).toEqual(before);
    expect(changes).toBe(notified);

    wb.undo();
    expect(wb.constants).toHaveLength(99);
    expect(() => wb.pasteTable(sales(), null, [makeConstant("k", "税率", "number")])).toThrow(EditError);
    expect(wb.constants).toHaveLength(99);
    wb.redo();
    expect(wb.constants).toHaveLength(100);
    wb.deleteTable("t1");
    wb.createTable();
    expect(wb.tables).toHaveLength(100);
  });

  it("貼り付けで新しく増える定数だけを数え、上限を超える場合はテーブルも定数も追加しない", () => {
    for (let i = 0; i < 99; i++) wb.addConstant();
    const existing = makeConstant("a", wb.constants[0]!.meta.name, "number");
    const tax = makeConstant("b", "税率", "number");
    const rate = makeConstant("c", "係数", "number");
    const before = bookState();
    expect(() => wb.pasteTable(sales(), null, [existing, tax, rate])).toThrow(EditError);
    expect(bookState()).toEqual(before);
    wb.pasteTable(sales(), null, [existing, tax]);
    expect(wb.constants).toHaveLength(100);
    expect(wb.tables).toHaveLength(2);
    wb.pasteTable(sales(), null, [tax]);
    expect(wb.constants).toHaveLength(100);
    expect(wb.tables).toHaveLength(3);
  });

  it("既存の101個を開いて編集・再保存でき、削除を取り消しても上限超過分を失わない", async () => {
    const tables = Array.from({ length: 101 }, (_, i) =>
      testTable(`t${i + 1}`, `表${i + 1}`, [[meta("c1", "値", "number"), [i + 1]]]),
    );
    const constants = Array.from({ length: 101 }, (_, i) => makeConstant(`k${i + 1}`, `係数${i + 1}`, "number"));
    const book = await reopen(await writeBluut({ tables, constants }));
    expect(() => book.createTable()).toThrow(EditError);
    expect(() => book.addConstant()).toThrow(EditError);
    book.setCell("t101", 0, "c1", "42");
    book.updateConstant("k101", { value: "7" });
    book.deleteTable("t101");
    book.deleteConstant("k101");
    expect(book.tables).toHaveLength(100);
    expect(book.constants).toHaveLength(100);
    book.undo();
    book.undo();
    const back = await reopen(await writeBluut(book));
    expect(back.tables).toHaveLength(101);
    expect(back.constants).toHaveLength(101);
    expect(back.table("t101").readRows(0, 1)).toEqual([["42"]]);
    expect(back.constants.find((c) => c.meta.id === "k101")?.data.get(0)).toBe(7);
  });
});

describe("テーブル", () => {
  it("名前の重なりを避けて追加し、名前を変え、消して戻せる", () => {
    wb.addTable(sales("t2"));
    expect(wb.info().tables.map((t) => t.name)).toEqual(["売上", "売上 (2)"]);
    wb.undo();
    expect(wb.info().tables).toHaveLength(1);

    expect(() => wb.renameTable("t1", "")).toThrow("テーブル名を入力してください");
    wb.renameTable("t1", "売上2026");
    expect(wb.info().tables[0]!.name).toBe("売上2026");

    wb.deleteTable("t1");
    expect(wb.info().tables).toHaveLength(0);
    expect(() => wb.table("t1")).toThrow("テーブルが見つかりません");
    wb.undo();
    expect(wb.info().tables[0]!.name).toBe("売上2026");
  });

  it("複数のテーブルをまとめて消し、元に戻すと1回で元の並びに戻る", () => {
    wb.addTable(sales("t2"));
    wb.addTable(sales("t3"));
    wb.addTable(sales("t4"));
    expect(wb.info().tables.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4"]);
    // 渡す順や重なりにかかわらず、並びの上から消す
    wb.deleteTables(["t4", "t2", "t4"]);
    expect(wb.info().tables.map((t) => t.id)).toEqual(["t1", "t3"]);
    expect(wb.info().undoLabel).toBe("2つのテーブルの削除");
    wb.undo();
    expect(wb.info().tables.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4"]);
    wb.redo();
    expect(wb.info().tables.map((t) => t.id)).toEqual(["t1", "t3"]);
  });
});

describe("空のテーブルと、一番下・右端の空の行・列", () => {
  it("空のテーブルは1行1列で、型は決まっていない", () => {
    const id = wb.createTable();
    const info = wb.tableInfo(id);
    expect(info.name).toBe("テーブル1");
    expect(info.rowCount).toBe(1);
    expect(info.columns.map((c) => c.name)).toEqual(["列1"]);
    expect(info.undecided).toEqual([info.columns[0]!.id]);
    expect(wb.tableInfo(wb.createTable()).name).toBe("テーブル2");
    expect(wb.info().undoLabel).toBe("テーブルの作成");
  });

  it("最初に入力した値で型を決め、元に戻すと型も戻る", () => {
    const id = wb.createTable();
    const col = wb.tableInfo(id).columns[0]!.id;
    const r = wb.setCell(id, 0, col, "1,200");
    expect(r).toEqual({ col: 0, typeNotice: "「列1」を数値の列にしました。型は列名の左のアイコンから変えられます" });
    expect(wb.tableInfo(id).columns[0]!.type).toBe("number");
    expect(wb.tableInfo(id).undecided).toEqual([]);
    // 決まったあとは、型に合わない値を入れられない
    expect(() => wb.setCell(id, 0, col, "千二百")).toThrow("数値として読めません");
    wb.undo();
    expect(wb.tableInfo(id).columns[0]!.type).toBe("text");
    expect(wb.tableInfo(id).undecided).toEqual([col]);
  });

  it("列の値をすべて消すと、次の入力で型を決め直す", () => {
    const id = wb.createTable();
    const col = wb.tableInfo(id).columns[0]!.id;
    wb.setCell(id, 0, col, "メモ");
    expect(wb.tableInfo(id).columns[0]!.type).toBe("text");
    wb.clearCells(id, { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 });
    wb.setCell(id, 0, col, "2026/12/06");
    expect(wb.tableInfo(id).columns[0]!.type).toBe("date");
  });

  it("型を選んだ列は、値から決め直さない", () => {
    const id = wb.createTable();
    const col = wb.tableInfo(id).columns[0]!.id;
    wb.changeType(id, col, "text");
    expect(wb.tableInfo(id).columns[0]!.autoType).toBe(false);
    wb.setCell(id, 0, col, "100");
    expect(wb.tableInfo(id).columns[0]!.type).toBe("text");
  });

  it("一番下の空の行・右端の空の列に入力すると、行や列が増える", () => {
    const id = wb.createTable();
    expect(wb.setCell(id, 1, null, "TRUE")).toEqual({
      col: 1,
      typeNotice: "「列2」を真偽値の列にしました。型は列名の左のアイコンから変えられます",
    });
    const info = wb.tableInfo(id);
    expect(info.rowCount).toBe(2);
    expect(info.columns.map((c) => `${c.name}:${c.type}`)).toEqual(["列1:text", "列2:boolean"]);
    expect(wb.table(id).readRows(0, 2)).toEqual([["", ""], ["", "TRUE"]]);
    // 1回の「元に戻す」で、行も列も戻る
    wb.undo();
    expect(wb.tableInfo(id).rowCount).toBe(1);
    expect(wb.tableInfo(id).columns).toHaveLength(1);
    wb.redo();
    expect(wb.table(id).readRows(1, 1)).toEqual([[""], ["TRUE"]]);
  });

  it("空の行・列に何も入れなければ、何も変えない", () => {
    const id = wb.createTable();
    const undo = wb.info().undoLabel;
    expect(wb.setCell(id, 1, null, "  ")).toEqual({ col: -1, typeNotice: null });
    expect(wb.tableInfo(id).rowCount).toBe(1);
    expect(wb.info().undoLabel).toBe(undo);
  });

  it("入力が型に合わなければ、足した行も残さない", () => {
    expect(() => wb.setCell("t1", 3, "c2", "高い")).toThrow("金額として読めません");
    expect(wb.tableInfo("t1").rowCount).toBe(3);
    expect(wb.info().undoLabel).toBeNull();
  });
});

describe("テーブルの移動", () => {
  it("並びを変え、元に戻す・やり直すができる。保存していない変更に数える", () => {
    const a = wb.createTable();
    const b = wb.createTable();
    wb.setCell(b, 0, null, "x");
    wb.markSaved();
    const ids = () => wb.info().tables.map((t) => t.id);
    expect(ids()).toEqual(["t1", a, b]);
    // 一番下のテーブルを一番上へ（to は移すテーブルを除いた位置）
    wb.moveTable(b, 0);
    expect(ids()).toEqual([b, "t1", a]);
    expect(wb.info().undoLabel).toBe("テーブルの移動");
    expect(wb.contentChanged()).toBe(true);
    // 一番上を一番下へ
    wb.moveTable(b, 2);
    expect(ids()).toEqual(["t1", a, b]);
    wb.undo();
    expect(ids()).toEqual([b, "t1", a]);
    wb.undo();
    expect(ids()).toEqual(["t1", a, b]);
    wb.redo();
    expect(ids()).toEqual([b, "t1", a]);
  });

  it("同じ位置なら何もしない。範囲の外は断る", () => {
    const a = wb.createTable();
    wb.moveTable("t1", 0);
    expect(wb.info().tables.map((t) => t.id)).toEqual(["t1", a]);
    expect(() => wb.moveTable("t1", 2)).toThrow("移す先の位置が正しくありません");
    expect(() => wb.moveTable("t1", -1)).toThrow("移す先の位置が正しくありません");
  });
});

describe("テーブルのコピー", () => {
  it("値・型・選択肢・固定列を写し、元のすぐ下に置く。元に戻すと消える", () => {
    const other = wb.createTable();
    wb.setFrozen("t1", 1);
    wb.deleteRows("t1", 0, 1);
    const id = wb.duplicateTable("t1");
    expect(wb.info().tables.map((t) => t.name)).toEqual(["売上", "売上のコピー", "テーブル1"]);
    const copy = wb.tableInfo(id);
    expect(copy.columns).toEqual(wb.tableInfo("t1").columns);
    expect(copy.frozenColumns).toBe(1);
    // 消した行は写さない
    expect(wb.table(id).readRows(0, 10)).toEqual(wb.table("t1").readRows(0, 10));
    expect(wb.table(id).slotCount).toBe(2);
    expect(wb.info().undoLabel).toBe("テーブルのコピー");

    // コピーを書き換えても元は変わらない
    wb.setCell(id, 0, "c1", "メロン");
    expect(cells(wb)[0]).toEqual(["みかん", "ぶどう"]);
    expect(wb.tableInfo(wb.duplicateTable("t1")).name).toBe("売上のコピー (2)");

    wb.undo();
    wb.undo();
    wb.undo();
    expect(wb.info().tables.map((t) => t.id)).toEqual(["t1", other]);
  });
});

describe("今日の日付・今の日時を入れる", () => {
  const now = { date: "2026-12-06", datetime: "2026-12-06 14:30:05", datetimeMs: "2026-12-06 14:30:05.250" };

  it("型の決まっていない列は、入れた値で日付・日時の列になる。範囲のセルすべてに入れ、まとめて元に戻せる", () => {
    const wb = new Workbook(ctx);
    const tableId = wb.createTable();
    const rowsBefore = wb.table(tableId).rowCount;
    const r = wb.insertNow(tableId, { rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 2 }, "datetime", now);
    const t = wb.table(tableId);
    expect(t.columns.map((c) => c.meta.type)).toEqual(["datetime", "datetime"]);
    expect(t.readRows(0, t.rowCount)).toEqual([
      ["2026-12-06 14:30", "2026-12-06 14:30"],
      ["2026-12-06 14:30", "2026-12-06 14:30"],
    ]);
    expect(r.typeNotice).toContain("列1：日時、列2：日時");
    expect(wb.info().undoLabel).toBe("今の日時の入力");
    wb.undo();
    expect(wb.table(tableId).columns.length).toBe(1);
    expect(wb.table(tableId).rowCount).toBe(rowsBefore);
  });

  it("日付の列には日付だけ、日時の列には今日の日付なら 0:00 を入れる", () => {
    const wb = new Workbook(ctx);
    const tableId = wb.createTable();
    const id = wb.table(tableId).columns[0]!.meta.id;
    wb.setCell(tableId, 0, id, "2026-01-01");
    wb.insertNow(tableId, { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 }, "datetime", now);
    expect(wb.table(tableId).readRows(0, 1)).toEqual([["2026-12-06"]]);
    wb.setCell(tableId, 0, null, "2026-01-01 09:00");
    wb.insertNow(tableId, { rowStart: 0, rowEnd: 1, colStart: 1, colEnd: 2 }, "date", now);
    expect(wb.table(tableId).readRows(0, 1)).toEqual([["2026-12-06"], ["2026-12-06 00:00"]]);
  });

  it("時刻の列には今の日時から時刻だけを入れ、日付だけの入力は拒む", () => {
    const wb = new Workbook(ctx);
    const tableId = wb.createTable();
    const id = wb.table(tableId).columns[0]!.meta.id;
    wb.changeType(tableId, id, "time");
    const range = { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 };
    wb.insertNow(tableId, range, "datetime", now);
    expect(wb.copyCells(tableId, range)).toBe("14:30:05");
    expect(() => wb.insertNow(tableId, range, "date", now)).toThrow(EditError);
    const format = wb.table(tableId).columns[0]!.meta.format;
    wb.updateColumn(tableId, id, { format: { ...format, timePattern: "HH:mm:ss.SSS" } });
    wb.insertNow(tableId, range, "datetime", now);
    expect(wb.copyCells(tableId, range)).toBe("14:30:05.250");
  });

  it("ミリ秒まで見せる日時の列にはミリ秒まで、秒までの列には秒まで入れる", () => {
    const wb = new Workbook(ctx);
    const tableId = wb.createTable();
    const id = () => wb.table(tableId).columns[0]!.meta.id;
    wb.setCell(tableId, 0, id(), "2026-01-01 09:00:00.100");
    const format = { ...wb.table(tableId).columns[0]!.meta.format, datetimePattern: "yyyy-MM-dd HH:mm:ss.SSS" as const };
    wb.updateColumn(tableId, id(), { format });
    wb.insertNow(tableId, { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 }, "datetime", now);
    expect(wb.table(tableId).readRows(0, 1)).toEqual([["2026-12-06 14:30:05.250"]]);
    wb.updateColumn(tableId, id(), { format: { ...format, datetimePattern: "yyyy-MM-dd HH:mm:ss" } });
    wb.insertNow(tableId, { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 }, "datetime", now);
    wb.updateColumn(tableId, id(), { format });
    expect(wb.table(tableId).readRows(0, 1)).toEqual([["2026-12-06 14:30:05.000"]]);
  });

  it("ほかの型の列が範囲にあれば、何も入れずに理由を返す", () => {
    // 商品（テキスト）・金額（通貨）
    expect(() => wb.insertNow("t1", { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 }, "date", now)).toThrow(
      "「商品」はテキストの列なので、日付を入れられません。列名の左のアイコンから「日付」を選んでください",
    );
    expect(() => wb.insertNow("t1", { rowStart: 0, rowEnd: 1, colStart: 1, colEnd: 2 }, "datetime", now)).toThrow("「金額」は通貨の列なので、日時を入れられません");
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
    expect(wb.info().undoLabel).toBeNull();
  });

  it("一番下の空の行に入れると、行が増える", () => {
    const wb = new Workbook(ctx);
    const tableId = wb.createTable();
    const rows = wb.table(tableId).rowCount;
    wb.insertNow(tableId, { rowStart: rows, rowEnd: rows + 1, colStart: 0, colEnd: 1 }, "date", now);
    expect(wb.table(tableId).rowCount).toBe(rows + 1);
    expect(wb.table(tableId).columns[0]!.meta.type).toBe("date");
  });
});

describe("日時の列", () => {
  it("年だけ・時刻だけの表示でも、コピーと入力の始めは全部の値を ISO の形で出す", () => {
    const wb = new Workbook(ctx);
    const tableId = wb.createTable();
    const id = () => wb.table(tableId).columns[0]!.meta.id;
    wb.setCell(tableId, 0, id(), "2026-12-05 09:30:15");
    const format = wb.table(tableId).columns[0]!.meta.format;
    wb.updateColumn(tableId, id(), { format: { ...format, datetimePattern: "yyyy" } });
    expect(wb.table(tableId).readRows(0, 1)).toEqual([["2026"]]);
    expect(wb.copyCells(tableId, { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 })).toBe("2026-12-05 09:30:15");
    expect(wb.getEditText(tableId, 0, id())).toBe("2026-12-05 09:30:15");
    wb.updateColumn(tableId, id(), { format: { ...format, datetimePattern: "HH:mm" } });
    expect(wb.table(tableId).readRows(0, 1)).toEqual([["09:30"]]);
    expect(wb.copyCells(tableId, { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 })).toBe("2026-12-05 09:30:15");
  });

  it("新しい列に時刻付きの値を入れると日時の列になり、日付と日時は値のまま変換できる（日時→日付は時刻が消える数を先に知らせる）", () => {
    const wb = new Workbook(ctx);
    const tableId = wb.createTable();
    const col = () => wb.table(tableId).columns[0]!;
    wb.setCell(tableId, 0, col().meta.id, "2026/12/5 14:30");
    wb.setCell(tableId, 1, col().meta.id, "2026/12/6");
    expect(col().meta.type).toBe("datetime");
    expect(wb.table(tableId).readRows(0, 2)).toEqual([["2026-12-05 14:30", "2026-12-06 00:00"]]);

    expect(wb.previewTypeChange(tableId, col().meta.id, "date")).toEqual({ failures: 0, examples: [], timesDropped: 1, datesDropped: 0, rounded: 0 });
    wb.changeType(tableId, col().meta.id, "date");
    expect(wb.table(tableId).readRows(0, 2)).toEqual([["2026-12-05", "2026-12-06"]]);
    wb.changeType(tableId, col().meta.id, "datetime");
    expect(wb.table(tableId).readRows(0, 2)).toEqual([["2026-12-05 00:00", "2026-12-06 00:00"]]);
    // 元に戻すと時刻も戻る
    wb.undo();
    wb.undo();
    expect(wb.table(tableId).readRows(0, 2)).toEqual([["2026-12-05 14:30", "2026-12-06 00:00"]]);

    // テキストにすると表示の文字列に、テキストから日時へは読み直す
    wb.changeType(tableId, col().meta.id, "text");
    expect(wb.table(tableId).readRows(0, 1)).toEqual([["2026-12-05 14:30"]]);
    wb.changeType(tableId, col().meta.id, "datetime");
    expect(wb.table(tableId).readRows(0, 1)).toEqual([["2026-12-05 14:30"]]);
  });

  it("日時から時刻への変換は日付の欠落件数を知らせ、1970年より前でもミリ秒を保つ", () => {
    const wb = new Workbook(ctx);
    const tableId = wb.createTable();
    const id = wb.table(tableId).columns[0]!.meta.id;
    wb.changeType(tableId, id, "datetime");
    wb.setCell(tableId, 0, id, "1969-12-31 23:59:59.999");
    wb.setCell(tableId, 1, id, "1970-01-01 00:00");
    expect(wb.previewTypeChange(tableId, id, "time")).toEqual({ failures: 0, examples: [], timesDropped: 0, datesDropped: 2, rounded: 0 });
    wb.changeType(tableId, id, "time");
    expect(wb.table(tableId).readRows(0, 2)).toEqual([["23:59", "00:00"]]);
    expect(wb.copyCells(tableId, { rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 1 })).toBe("23:59:59.999\n00:00");
  });

  it("並べ替えは日時の順", () => {
    const wb = new Workbook(ctx);
    const tableId = wb.createTable();
    const id = wb.table(tableId).columns[0]!.meta.id;
    ["2026/12/5 14:30", "2026/12/5 9:00", "2026/12/4 23:59"].forEach((v, r) => wb.setCell(tableId, r, id, v));
    const t = wb.table(tableId);
    const values = [0, 1, 2].map((r) => t.columns[0]!.data.get(t.slot(r)) as number);
    expect([...values].sort((a, b) => a - b)).toEqual([values[2], values[1], values[0]]);
  });
});

describe("保存していない変更と、空のテーブル・行・列", () => {
  /** 空のテーブル（1行1列）を足して、その id を返す */
  const blankTable = () => wb.createTable();

  it("空の行・列・テーブルの追加だけでは未保存にならず、値を入力して元に戻すと保存済みに戻る", () => {
    wb.markSaved();
    changes = 0;
    wb.addRows("t1", 1, 2);
    wb.addColumns("t1", 1, 1);
    const id = blankTable();
    expect(wb.contentChanged()).toBe(false);
    // 変更の知らせは出す（自動保存の予約などに使う）
    expect(changes).toBe(3);
    wb.setCell(id, 0, wb.table(id).columns[0]!.meta.id, "1");
    expect(wb.contentChanged()).toBe(true);
    wb.undo();
    expect(wb.contentChanged()).toBe(false);
    wb.redo();
    expect(wb.contentChanged()).toBe(true);
    wb.markSaved();
    expect(wb.contentChanged()).toBe(false);
  });

  it.each([HISTORY_LIMIT - 1, HISTORY_LIMIT, HISTORY_LIMIT + 1])("値を入れてから空の行を%i回足しても、変わったまま。保存したあとなら、変わっていないまま", (times) => {
    const addBlankRows = () => {
      for (let i = 0; i < times; i++) wb.addRows("t1", wb.table("t1").rowCount, 1);
    };
    wb.markSaved();
    wb.setCell("t1", 0, "c2", "42");
    addBlankRows();
    expect(cells(wb)[1]![0]).toBe("¥42");
    expect(wb.contentChanged()).toBe(true);
    wb.markSaved();
    addBlankRows();
    expect(wb.contentChanged()).toBe(false);
    wb.setCell("t1", 0, "c2", "43");
    expect(wb.contentChanged()).toBe(true);
    wb.undo();
    expect(wb.contentChanged()).toBe(false);
  });

  it.each([HISTORY_LIMIT - 1, HISTORY_LIMIT, HISTORY_LIMIT + 1])("%i回編集してから戻せるだけ戻すと、最初の値に戻れたときだけ変わっていないになる", (times) => {
    wb.markSaved();
    for (let i = 1; i <= times; i++) wb.setCell("t1", 0, "c2", String(1000 + i));
    while (wb.undo());
    const back = times <= HISTORY_LIMIT;
    expect(cells(wb)[1]![0]).toBe(back ? "¥100" : "¥1,001");
    expect(wb.contentChanged()).toBe(!back);
    // やり直して、戻して、別の値を入れても、変わったまま
    wb.redo();
    expect(wb.contentChanged()).toBe(true);
    wb.undo();
    wb.setCell("t1", 0, "c2", "7");
    expect(wb.contentChanged()).toBe(true);
  });

  it("値のある行・列・テーブルを削除した場合だけ未保存になる", () => {
    wb.addRows("t1", 0, 1);
    wb.addColumns("t1", 0, 1);
    const id = blankTable();
    wb.markSaved();
    wb.deleteRows("t1", 0, 1);
    wb.deleteColumns("t1", [wb.table("t1").columns[0]!.meta.id]);
    wb.deleteTable(id);
    expect(wb.contentChanged()).toBe(false);
    wb.deleteRows("t1", 0, 1);
    expect(wb.contentChanged()).toBe(true);
    wb.undo();
    expect(wb.contentChanged()).toBe(false);
    wb.deleteColumns("t1", ["c1"]);
    expect(wb.contentChanged()).toBe(true);
    wb.undo();
    wb.deleteTable("t1");
    expect(wb.contentChanged()).toBe(true);
  });

  it("空の列：値がなく、名前・型が作ったときのまま。名前を変えた・型を選んだ・選択肢を作った列は空ではない", () => {
    const table = wb.table("t1");
    const [a, b, c, d] = wb.addColumns("t1", 3, 4);
    wb.updateColumn("t1", b!, { name: "備考" });
    wb.changeType("t1", c!, "number");
    wb.updateColumn("t1", d!, { options: [{ id: 1, label: "済", color: "green" }] });
    const blank = (id: string) => wb.isBlankColumn(table, table.columns[table.columnIndex(id)]!);
    expect([a, b, c, d].map((id) => blank(id!))).toEqual([true, false, false, false]);
    // 値を入れて消すと、型は値で決まったままだが、利用者が選んでいないので空に戻る
    wb.setCell("t1", 0, a!, "100");
    expect(blank(a!)).toBe(false);
    wb.clearCells("t1", { rowStart: 0, rowEnd: 1, colStart: 3, colEnd: 4 });
    expect(blank(a!)).toBe(true);
  });

  it("値の入っている最後の行・列までを info で返す。それより下・右の空の行・列は消せないものとして画面が使う", () => {
    const info = () => wb.tableInfo("t1");
    expect([info().dataRows, info().dataColumns]).toEqual([3, 3]);
    // 下に空の行、右に空の列を足しても、値の入っている最後は変わらない
    wb.addRows("t1", 3, 2);
    const [blank] = wb.addColumns("t1", 3, 1);
    expect([info().rowCount, info().dataRows, info().columns.length, info().dataColumns]).toEqual([5, 3, 4, 3]);
    // あいだの空の行・列は数に入る（消すと詰まって見た目が変わるので、消せる）
    wb.addRows("t1", 1, 1);
    wb.addColumns("t1", 0, 1);
    expect([info().dataRows, info().dataColumns]).toEqual([4, 4]);
    // 一番下の空の行に値を入れると、そこまでになる。右の空の列は名前を変えるだけで空でなくなる
    wb.setCell("t1", 5, "c1", "もも");
    wb.updateColumn("t1", blank!, { name: "備考" });
    expect([info().dataRows, info().dataColumns]).toEqual([6, 5]);
    // 作ったばかりのテーブル（空の1行1列）には、消せる行も列もない
    const id = wb.createTable();
    expect([wb.tableInfo(id).rowCount, wb.tableInfo(id).dataRows, wb.tableInfo(id).dataColumns]).toEqual([1, 0, 0]);
  });

  it("空のテーブル：名前が作ったときのままで、列がすべて空。ブックのすべてが空かを info で返す", () => {
    const fresh = new Workbook(ctx);
    const id = fresh.createTable(false);
    expect(fresh.isBlank()).toBe(true);
    expect(fresh.info().blank).toBe(true);
    fresh.renameTable(id, "顧客");
    expect(fresh.isBlank()).toBe(false);
    expect(fresh.info().blank).toBe(false);
    // 空のブックからは何も消さない（保存しないので）
    fresh.undo();
    expect(fresh.findBlanks()).toEqual({ tables: [], inTables: [] });
    expect(wb.info().blank).toBe(false);
  });

  it("空のテーブルのコピーも空。コピーするだけなら内容は変わらない。値のあるテーブルのコピーは空ではない", () => {
    const id = blankTable();
    wb.markSaved();
    const copy = wb.duplicateTable(id);
    const copy2 = wb.duplicateTable(id);
    const copyOfCopy = wb.duplicateTable(copy);
    expect([copy, copy2, copyOfCopy].map((t) => wb.table(t).name)).toEqual(["テーブル1のコピー", "テーブル1のコピー (2)", "テーブル1のコピーのコピー"]);
    expect([copy, copy2, copyOfCopy].map((t) => wb.isBlankTable(wb.table(t)))).toEqual([true, true, true]);
    expect(wb.contentChanged()).toBe(false);
    expect(wb.findBlanks().tables.map((t) => t.id).sort()).toEqual([id, copy, copy2, copyOfCopy].sort());
    const salesCopy = wb.duplicateTable("t1");
    expect(wb.isBlankTable(wb.table(salesCopy))).toBe(false);
    expect(wb.contentChanged()).toBe(true);
  });

  it("残すテーブルの列がすべて空なら、左端の1列は残す。行はすべて消してよい", () => {
    const id = blankTable();
    wb.renameTable(id, "顧客");
    wb.addColumns(id, 1, 2);
    const blanks = wb.findBlanks();
    expect(blanks.tables).toEqual([]);
    expect(blanks.inTables.map((b) => [b.table.id, b.rows, b.columns.map((c) => c.meta.name)])).toEqual([[id, [0], ["列2", "列3"]]]);
    const kept = wb.tablesWithoutBlanks().find((t) => t.id === id)!;
    expect(kept.columns.map((c) => c.meta.name)).toEqual(["列1"]);
    expect(kept.rowCount).toBe(0);
  });

  it("書き出し用に、空のテーブル・行・列を除いたテーブルを作る。ブックは変えない", () => {
    blankTable();
    wb.addRows("t1", 1, 1);
    wb.addColumns("t1", 1, 1);
    wb.setFrozen("t1", 3);
    const [table] = wb.tablesWithoutBlanks();
    expect(wb.tablesWithoutBlanks()).toHaveLength(1);
    expect(table!.columns.map((c) => c.meta.name)).toEqual(["商品", "金額", "状態"]);
    expect(table!.frozenColumns).toBe(2);
    expect(table!.readRows(0, table!.rowCount)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
    expect(wb.tables).toHaveLength(2);
    expect(wb.table("t1").rowCount).toBe(4);
    expect(wb.table("t1").columns).toHaveLength(4);
  });
});

describe("数式に関わる空の列を、.bluut に残す", () => {
  const columnNames = (tables: { name: string; columns: { meta: { name: string } }[] }[]) => tables.map((t) => [t.name, t.columns.map((c) => c.meta.name)]);

  /** 空の列を足して、その名前を返す */
  const addBlank = () => {
    const [id] = wb.addColumns("t1", wb.table("t1").columns.length, 1);
    return { id: id!, name: wb.table("t1").columns.at(-1)!.meta.name };
  };

  it("計算列が使う空の列は残し、使っていない空の列は除く。数式を書かない形式では、どちらも除く", () => {
    const used = addBlank();
    const unused = addBlank();
    const formula = addBlank();
    wb.setFormula("t1", formula.id, `[${used.name}]&"a"`);
    expect(columnNames(wb.tablesWithoutBlanks(true))).toEqual([["売上", ["商品", "金額", "状態", used.name, formula.name]]]);
    expect(columnNames(wb.tablesWithoutBlanks())).toEqual([["売上", ["商品", "金額", "状態", formula.name]]]);
    expect(wb.table("t1").columns.map((c) => c.meta.name)).toContain(unused.name);
  });

  it("集計の式が使う空の列と、集計の式を持つ空の列を残す", () => {
    const used = addBlank();
    const holder = addBlank();
    wb.setSummaryFormula("t1", holder.id, `COUNT([${used.name}])`);
    expect(columnNames(wb.tablesWithoutBlanks(true))).toEqual([["売上", ["商品", "金額", "状態", used.name, holder.name]]]);
  });

  it("ほかのテーブルの数式が使う空のテーブルは、使っている列だけを残す", () => {
    const other = wb.createTable();
    wb.addColumns(other, 1, 2);
    const name = wb.table(other).name;
    const formula = addBlank();
    wb.setFormula("t1", formula.id, `EXISTS([商品], ${name}[列2])`);
    expect(columnNames(wb.tablesWithoutBlanks(true))).toEqual([
      ["売上", ["商品", "金額", "状態", formula.name]],
      [name, ["列2"]],
    ]);
    expect(columnNames(wb.tablesWithoutBlanks())).toHaveLength(1);
  });

  it("残す空の列を移すと、保存していない変更に数える。残さない空の列なら数えない", () => {
    const used = addBlank();
    const unused = addBlank();
    const formula = addBlank();
    wb.setFormula("t1", formula.id, `[${used.name}]&"a"`);
    wb.markSaved();
    wb.moveColumns("t1", wb.table("t1").columnIndex(unused.id), 1, 0);
    expect(wb.contentChanged()).toBe(false);
    wb.moveColumns("t1", wb.table("t1").columnIndex(used.id), 1, 0);
    expect(wb.contentChanged()).toBe(true);
  });
});

describe("最後の行まで続きを入れる", () => {
  /** 金額（通貨）の列に 1〜6 行目を用意する（1行目 100、2行目 200、ほかは空） */
  const sixRows = () => {
    wb.addRows("t1", 3, 3);
    wb.history.clear();
  };
  const amounts = () => wb.table("t1").readRows(0, wb.table("t1").rowCount)[1];

  it("選んだ値の続きを最後の行まで入れ、1回の「元に戻す」で戻る", () => {
    sixRows();
    expect(wb.fillDown("t1", { rowStart: 0, rowEnd: 2, colStart: 1, colEnd: 2 }, false)).toEqual({ filled: 4, overwrite: 0 });
    expect(amounts()).toEqual(["¥100", "¥200", "¥300", "¥400", "¥500", "¥600"]);
    expect(wb.info().undoLabel).toBe("続きを入れる");
    expect(wb.history.nextUndo?.bytes).toBe(4 * 32);
    wb.undo();
    expect(amounts()).toEqual(["¥100", "¥200", "", "", "", ""]);
  });

  it("下に値のあるセルがあれば、何も変えずにその数を返す。overwrite なら上書きする", () => {
    sixRows();
    wb.setCell("t1", 4, "c2", "999");
    wb.history.clear();
    expect(wb.fillDown("t1", { rowStart: 0, rowEnd: 1, colStart: 1, colEnd: 2 }, false)).toEqual({ filled: 0, overwrite: 2 });
    expect(amounts()).toEqual(["¥100", "¥200", "", "", "¥999", ""]);
    expect(wb.info().undoLabel).toBeNull();
    wb.fillDown("t1", { rowStart: 0, rowEnd: 1, colStart: 1, colEnd: 2 }, true);
    expect(amounts()).toEqual(["¥100", "¥100", "¥100", "¥100", "¥100", "¥100"]);
  });

  it("いくつかの列を選べば、列ごとに続きを入れる（選択肢はくり返す）", () => {
    sixRows();
    wb.fillDown("t1", { rowStart: 0, rowEnd: 2, colStart: 1, colEnd: 3 }, true);
    const rows = wb.table("t1").readRows(0, 6);
    expect(rows[1]).toEqual(["¥100", "¥200", "¥300", "¥400", "¥500", "¥600"]);
    expect(rows[2]).toEqual(["未着手", "完了", "未着手", "完了", "未着手", "完了"]);
  });

  it("下に行がない・値がない・計算列・範囲を超えるときは、理由を出して何も変えない", () => {
    expect(() => wb.fillDown("t1", { rowStart: 2, rowEnd: 3, colStart: 0, colEnd: 1 }, false)).toThrow("下に行がない");
    expect(() => wb.fillDown("t1", { rowStart: 2, rowEnd: 3, colStart: 1, colEnd: 2 }, false)).toThrow(EditError);
    sixRows();
    expect(() => wb.fillDown("t1", { rowStart: 3, rowEnd: 4, colStart: 1, colEnd: 2 }, false)).toThrow("値がない");
    wb.setCell("t1", 0, "c1", "品2");
    wb.setCell("t1", 1, "c1", "品1");
    wb.history.clear();
    expect(() => wb.fillDown("t1", { rowStart: 0, rowEnd: 2, colStart: 0, colEnd: 1 }, true)).toThrow("0より小さく");
    expect(wb.table("t1").readRows(0, 6)[0]).toEqual(["品2", "品1", "ぶどう", "", "", ""]);
    expect(wb.info().undoLabel).toBeNull();
    wb.setFormula("t1", "c1", '"x"');
    expect(() => wb.fillDown("t1", { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 }, true)).toThrow("数式で計算している列");
  });

  it("絞り込み中は、見えている行だけに入れる", () => {
    sixRows();
    const t = wb.table("t1");
    // 1・3・5 行目だけを見せる
    t.setFilter([{ columnId: "c1", condition: { kind: "notEmpty" } }], new Uint8Array([1, 0, 1, 0, 1, 0]));
    wb.setCell("t1", 0, "c3", "完了");
    wb.fillDown("t1", { rowStart: 0, rowEnd: 1, colStart: 2, colEnd: 3 }, true);
    t.setFilter([], null);
    expect(t.readRows(0, 6)[2]).toEqual(["完了", "完了", "完了", "", "完了", ""]);
  });
});

describe("読み取り専用のテーブル", () => {
  it("値・行・列を変える操作を止め、理由と解除の仕方を返す", () => {
    wb.setReadOnly("t1", true);
    expect(wb.info().tables[0]!.readOnly).toBe(true);
    const message = "「売上」は読み取り専用なので変更できません。左サイドパネルでテーブルを右クリックし、「読み取り専用を解除」を選んでください";
    expect(() => wb.setCell("t1", 0, "c2", "1")).toThrow(message);
    expect(() => wb.pasteCells("t1", 0, 0, [["x"]])).toThrow(message);
    expect(() => wb.clearCells("t1", { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 })).toThrow(message);
    expect(() => wb.fillDown("t1", { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 }, true)).toThrow(message);
    expect(() => wb.addRows("t1", 0, 1)).toThrow(message);
    expect(() => wb.deleteRows("t1", 0, 1)).toThrow(message);
    expect(() => wb.sortRows("t1", [{ columnId: "c2", direction: "asc" }])).toThrow(message);
    expect(() => wb.addColumns("t1", 0, 1)).toThrow(message);
    expect(() => wb.deleteColumns("t1", ["c1"])).toThrow(message);
    expect(() => wb.moveColumns("t1", 0, 1, 2)).toThrow(message);
    expect(() => wb.updateColumn("t1", "c1", { name: "品名" })).toThrow(message);
    expect(() => wb.changeType("t1", "c2", "number")).toThrow(message);
    expect(() => wb.setFormula("t1", "c2", "1")).toThrow(message);
    expect(() => wb.applyReplacements("t1", [{ col: 0, row: 0, text: "x" }], "置換")).toThrow(message);
    expect(() => wb.renameTable("t1", "売上2")).toThrow(message);
    expect(wb.table("t1").name).toBe("売上");
    expect(cells(wb)[0]).toEqual(["りんご", "みかん", "ぶどう"]);
    expect(wb.info().undoLabel).toBeNull();
  });

  it("見た目の設定（幅・グループ化・集計・縞）とテーブルの移動・削除はできる", () => {
    wb.setReadOnly("t1", true);
    wb.updateColumn("t1", "c1", { width: 200, hideRepeats: true });
    wb.updateColumn("t1", "c2", { summary: "sum" });
    wb.setStripes("t1", { rows: true });
    expect(wb.info().undoLabel).toBe("集計の変更");
    wb.undo();
    wb.deleteTable("t1");
    expect(wb.tables).toHaveLength(0);
    wb.undo();
    expect(wb.table("t1").readOnly).toBe(true);
  });

  it("読み取り専用にする前のテーブルの名前の変更も、元に戻すことを止める", () => {
    wb.renameTable("t1", "売上2");
    wb.setReadOnly("t1", true);
    expect(() => wb.undo()).toThrow("「売上2」は読み取り専用なので、「テーブル名の変更」を元に戻せません。左サイドパネルでテーブルを右クリックし、「読み取り専用を解除」を選んでください");
    expect(wb.table("t1").name).toBe("売上2");
    wb.setReadOnly("t1", false);
    wb.undo();
    expect(wb.table("t1").name).toBe("売上");
  });

  it("読み取り専用にする前の変更は、元に戻す・やり直すことも止める。解除すれば戻せる", () => {
    wb.setCell("t1", 0, "c2", "1");
    wb.setReadOnly("t1", true);
    expect(() => wb.undo()).toThrow("「売上」は読み取り専用なので、「セルの編集」を元に戻せません。左サイドパネルでテーブルを右クリックし、「読み取り専用を解除」を選んでください");
    expect(cells(wb)[1]![0]).toBe("¥1");
    wb.setReadOnly("t1", false);
    wb.undo();
    wb.setReadOnly("t1", true);
    expect(() => wb.redo()).toThrow("やり直せません");
    expect(cells(wb)[1]![0]).toBe("¥100");
  });

  it("切り替えは元に戻す記録に残さず、保存していない変更にする（戻せば保存済み）", () => {
    wb.markSaved();
    wb.setReadOnly("t1", true);
    expect(wb.contentChanged()).toBe(true);
    expect(wb.info().undoLabel).toBeNull();
    wb.setReadOnly("t1", false);
    expect(wb.contentChanged()).toBe(false);
  });

  it("テーブルのコピーは読み取り専用にしない", () => {
    wb.setReadOnly("t1", true);
    const id = wb.duplicateTable("t1");
    expect(wb.table(id).readOnly).toBe(false);
  });
});

describe("URL のデコード", () => {
  const texts = () => wb.table("t1").readRows(0, wb.table("t1").rowCount)[0];

  it("表示中の選択範囲に変換できる URL があるときだけ候補にする", () => {
    wb.setCell("t1", 0, "c1", "https://example.com/%20%2F");
    wb.setCell("t1", 1, "c1", "https://example.com/%82%A0");
    wb.setCell("t1", 2, "c1", "https://example.com/%E6%9D%B1");
    wb.history.clear();
    const all = { rowStart: 0, rowEnd: 3, colStart: 0, colEnd: 3 };
    expect(wb.canDecodeUrls("t1", { ...all, rowEnd: 2 })).toBe(false);
    expect(wb.canDecodeUrls("t1", { ...all, colStart: 1 })).toBe(false);
    expect(wb.canDecodeUrls("t1", all)).toBe(true);
    expect(wb.info().undoLabel).toBeNull();
    expect(texts()![2]).toBe("https://example.com/%E6%9D%B1");
    wb.table("t1").setFilter([{ columnId: "c1", condition: { kind: "notEmpty" } }], Uint8Array.of(1, 1, 0));
    expect(wb.canDecodeUrls("t1", all)).toBe(false);
  });

  it("範囲の中の Web のアドレスだけを戻し、1回の「元に戻す」で戻る。読めないものは数える", () => {
    wb.setCell("t1", 0, "c1", "https://ja.wikipedia.org/wiki/%E6%9D%B1");
    wb.setCell("t1", 1, "c1", "https://example.com/%82%A0");
    wb.setCell("t1", 2, "c1", "%E6%9D%B1");
    wb.history.clear();
    const all = { rowStart: 0, rowEnd: 3, colStart: 0, colEnd: 3 };
    expect(wb.decodeUrls("t1", all)).toEqual({ decoded: 1, failed: 1, firstFailed: "2行目の「商品」" });
    expect(texts()).toEqual(["https://ja.wikipedia.org/wiki/東", "https://example.com/%82%A0", "%E6%9D%B1"]);
    expect(wb.info().undoLabel).toBe("URLデコード");
    wb.undo();
    expect(texts()![0]).toBe("https://ja.wikipedia.org/wiki/%E6%9D%B1");
  });

  it("戻すものがなければ、元に戻す記録に残さない。読み取り専用なら止める", () => {
    expect(wb.decodeUrls("t1", { rowStart: 0, rowEnd: 3, colStart: 0, colEnd: 3 })).toEqual({ decoded: 0, failed: 0, firstFailed: null });
    expect(wb.info().undoLabel).toBeNull();
    wb.setReadOnly("t1", true);
    expect(() => wb.decodeUrls("t1", { rowStart: 0, rowEnd: 1, colStart: 0, colEnd: 1 })).toThrow("読み取り専用");
  });
});

describe("重複を削除", () => {
  /** 支店（文字）・金額（数値）の2列。2行目と4行目は1行目と同じ */
  function branches(): Table {
    return testTable("d1", "支店", [
      [meta("c1", "支店", "text"), ["東京", "東京", "大阪", "東京", "大阪"]],
      [meta("c2", "金額", "number"), [100, 100, 300, 100, 400]],
    ]);
  }
  const rows = () => {
    const t = wb.table("d1");
    return t.readRows(0, t.rowCount)[0]!.map((_, r) => t.readRows(0, t.rowCount).map((c) => c[r]));
  };

  beforeEach(() => {
    wb.addTable(branches());
    wb.history.clear();
  });

  it("消す前に数え、上の行を残して消す。元に戻すと元の位置に戻る", () => {
    expect(wb.countDuplicates("d1", ["c1", "c2"])).toEqual({ duplicates: 2, remaining: 3 });
    expect(wb.countDuplicates("d1", ["c1"])).toEqual({ duplicates: 3, remaining: 2 });
    expect(wb.removeDuplicates("d1", ["c1", "c2"])).toBe(2);
    expect(rows()).toEqual([["東京", "100"], ["大阪", "300"], ["大阪", "400"]]);
    expect(wb.info().undoLabel).toBe("重複した2行の削除");
    wb.undo();
    expect(rows()).toEqual([["東京", "100"], ["東京", "100"], ["大阪", "300"], ["東京", "100"], ["大阪", "400"]]);
    wb.redo();
    expect(wb.table("d1").rowCount).toBe(3);
    // 重複がなければ何もしない（元に戻すにも積まない）
    expect(wb.removeDuplicates("d1", ["c1", "c2"])).toBe(0);
    expect(wb.info().undoLabel).toBe("重複した2行の削除");
  });

  it("空行だけを重複として消したときは、保存する内容は変わらない", () => {
    wb.addRows("d1", 1, 2);
    const table = wb.table("d1");
    wb.setCell("d1", 3, "c2", "200");
    wb.setCell("d1", 5, "c2", "250");
    wb.markSaved();
    expect(wb.countDuplicates("d1", ["c1", "c2"])).toEqual({ duplicates: 1, remaining: 6 });
    expect(wb.removeDuplicates("d1", ["c1", "c2"])).toBe(1);
    expect(wb.contentChanged()).toBe(false);
    expect(rows()).toEqual([["東京", "100"], ["", ""], ["東京", "200"], ["大阪", "300"], ["東京", "250"], ["大阪", "400"]]);
    wb.undo();
    expect(table.rowCount).toBe(7);
    expect(wb.contentChanged()).toBe(false);
  });

  it("比べる列がなければ理由を返す。計算列は比べられない。読み取り専用なら止める", () => {
    expect(() => wb.countDuplicates("d1", [])).toThrow("比べる列を選んでください");
    wb.setFormula("d1", "c2", "1");
    expect(() => wb.removeDuplicates("d1", ["c1", "c2"])).toThrow("「金額」は計算列なので比べられません");
    wb.setReadOnly("d1", true);
    expect(() => wb.removeDuplicates("d1", ["c1"])).toThrow(EditError);
  });
});

describe("集計表の対象行の変化", () => {
  function setupGroup(note: string | null, filtered = false) {
    const source = testTable("t2", "支店別", [
      [meta("c1", "支店", "text"), ["大阪", null, null, "東京"]],
      [meta("c2", "メモ", "text"), ["済", null, note, "済"]],
    ]);
    wb.addTable(source);
    // 絞り込み時は東京を隠し、表示の末尾と元表の末尾を変える。
    if (filtered) source.setFilter([{ columnId: "c1", condition: { kind: "notEquals", text: "東京" } }], Uint8Array.of(1, 1, 1, 0));
    else wb.deleteRows("t2", 3, 4);
    const plan = { sourceId: "t2", keys: ["c1"], metrics: [{ kind: "rows" as const, columnId: "", name: "行数" }] };
    const result = wb.table(wb.applyGroup(plan).tableId);
    return { result, preview: () => wb.buildGroup(plan, result.id).table.readRows(0, 3) };
  }

  it.each([false, true])("末尾の空行に値を入れると途中の空行も集計対象になり、取り消すと印も戻る（絞り込み %s）", filtered => {
    const { result, preview } = setupGroup(null, filtered);
    expect(preview()).toEqual([["大阪"], ["1"]]);
    wb.setCell("t2", 2, "c2", "追加");
    expect(preview()).toEqual([["大阪", ""], ["1", "2"]]);
    expect(result.groupStale).toBe(true);
    wb.undo();
    expect(result.groupStale).toBe(false);
    wb.redo();
    expect(result.groupStale).toBe(true);
  });

  it.each(["消去", "列削除"])("末尾の行を空にする操作を検出する（%s）", action => {
    const { result, preview } = setupGroup("追加");
    expect(preview()).toEqual([["大阪", ""], ["1", "2"]]);
    if (action === "消去") wb.setCell("t2", 2, "c2", "");
    else wb.deleteColumns("t2", ["c2"]);
    expect(preview()).toEqual([["大阪"], ["1"]]);
    expect(result.groupStale).toBe(true);
    wb.undo();
    expect(result.groupStale).toBe(false);
  });

  it("対象行が変わらないメモの修正や途中の空欄への入力には印を付けない", () => {
    const { result, preview } = setupGroup("追加");
    wb.setCell("t2", 2, "c2", "訂正");
    wb.setCell("t2", 1, "c2", "入力");
    expect(preview()).toEqual([["大阪", ""], ["1", "2"]]);
    expect(result.groupStale).toBe(false);
  });
});

describe("アプリ内のマクロを元に戻す", () => {
  it("集計元をマクロで変更しても保存条件を維持し、要更新の印を元に戻せる", () => {
    const saved = [{ name: "りんご", filters: [{ columnId: "c1", condition: { kind: "eq" as const, value: "りんご" } }], groups: [] }];
    wb.setSavedFilters("t1", saved);
    const { tableId } = wb.applyGroup({ sourceId: "t1", keys: ["c1"], metrics: [{ kind: "rows", columnId: "", name: "行数" }] });
    const copy = wb.macroCopy();
    copy.setColumnValues("t1", "c1", ["桃", "梨", "柿"]);
    wb.applyMacro(copy);
    expect(wb.table("t1").savedFilters).toEqual(saved);
    expect(wb.table(tableId).groupStale).toBe(true);
    wb.undo();
    expect(wb.table(tableId).groupStale).toBe(false);
    wb.redo();
    expect(wb.table(tableId).groupStale).toBe(true);
    expect(wb.table("t1").savedFilters).toEqual(saved);
  });

  it("マクロで変えた表の大きい側と通常の編集を同じ容量枠に含める", () => {
    // 大きな表を実際に確保せず、実行前の表がちょうど収まるだけの履歴を積む。
    const table = wb.table("t1");
    wb.history.push({ label: "前の操作", bytes: HISTORY_BYTES - table.estimatedBytes, undo() {}, redo() {} });
    wb.markSaved();
    const copy = wb.macroCopy();
    copy.appendRows("t1", 5000);
    wb.applyMacro(copy);
    expect(wb.info().capacityDrop).toBe(1);
    const retained = wb.history.nextUndo!.bytes;
    expect(retained).toBeGreaterThan(table.estimatedBytes);
    wb.undo();
    expect(wb.contentChanged()).toBe(false);
    expect(wb.history.nextUndo).toBeNull();
    expect(wb.history.nextRedo!.bytes).toBe(retained);
    wb.redo();
    expect(wb.table("t1").rowCount).toBe(5003);
  });

  it("複数の操作と追加した表をまとめて戻し、実行前後の履歴と保存時点を保つ", () => {
    wb.setCell("t1", 0, "c1", "いちご");
    wb.markSaved();
    const copy = wb.macroCopy();
    copy.setColumnValues("t1", "c1", ["桃", "梨", "柿"]);
    copy.appendRows("t1", 1);
    const id = copy.addTableWithColumns("明細", [{ name: "商品", type: "text" }]);
    wb.applyMacro(copy);
    expect(wb.contentChanged()).toBe(true);
    const after = wb.contentStamp();
    wb.setCell("t1", 0, "c1", "栗");
    wb.addTableWithColumns("別表", [{ name: "番号", type: "number" }]);
    wb.undo();
    wb.undo();
    expect(wb.undo()).toBe("マクロ");
    expect(wb.contentChanged()).toBe(false);
    expect(wb.tables).toHaveLength(1);
    expect(cells(wb)[0]![0]).toBe("いちご");
    wb.undo();
    expect(cells(wb)[0]![0]).toBe("りんご");
    wb.markSaved(after);
    expect(wb.contentChanged()).toBe(true);
    wb.redo();
    wb.redo();
    expect(wb.contentChanged()).toBe(false);
    expect(cells(wb)[0]).toEqual(["桃", "梨", "柿", ""]);
    expect(wb.table(id).name).toBe("明細");
    expect(wb.tables).toHaveLength(2);
    wb.redo();
    wb.redo();
    expect(cells(wb)[0]![0]).toBe("栗");
    expect(wb.tables).toHaveLength(3);
  });

  it("変更した表の読み取り専用を守り、変更対象外の表と見た目の設定を保つ", () => {
    const other = sales("t2");
    wb.addTable(other);
    wb.setReadOnly("t2", true);
    const copy = wb.macroCopy();
    copy.appendRows("t1", 1);
    wb.applyMacro(copy);
    wb.setReadOnly("t1", true);
    expect(() => wb.undo()).toThrow();
    wb.setReadOnly("t1", false);
    wb.setFrozen("t1", 2);
    wb.undo();
    expect(wb.table("t1").frozenColumns).toBe(2);
    expect(wb.table("t2")).toBe(other);
    wb.setReadOnly("t1", true);
    expect(() => wb.redo()).toThrow();
    wb.setReadOnly("t1", false);
    wb.setFrozen("t1", 1);
    wb.redo();
    expect(wb.table("t1").frozenColumns).toBe(1);
  });

  it("マクロ後の絞り込みを元の行に引き継ぎ、解除してからやり直しても復活しない", () => {
    wb.sortRows("t1", [{ columnId: "c2", direction: "desc" }]);
    const copy = wb.macroCopy();
    copy.sortRows("t1", [{ columnId: "c2", direction: "asc" }]);
    copy.appendRows("t1", 1);
    wb.applyMacro(copy);
    const groups = [[{ columnId: "c1", condition: { kind: "eq" as const, value: "りんご" } }]];
    const after = wb.table("t1");
    const shown = new Uint8Array(after.slotCount);
    shown[after.slot(0)] = 1;
    after.setFilter([], shown, groups);
    wb.undo();
    const before = wb.table("t1");
    expect(before.groups).toEqual(groups);
    expect(before.viewCount()).toBe(1);
    expect(before.readRows(0, 1)[0]).toEqual(["りんご"]);
    before.setFilter([], null);
    wb.redo();
    expect(wb.table("t1").filtered).toBe(false);
    expect(wb.table("t1").viewCount()).toBe(4);
  });

  it("マクロの取り消し後に絞り込むと、やり直しで加わる行も見せて再判定の対象にする", () => {
    const copy = wb.macroCopy();
    copy.appendRows("t1", 1);
    wb.applyMacro(copy);
    wb.undo();
    wb.table("t1").setFilter([{ columnId: "c2", condition: { kind: "notEmpty" } }], Uint8Array.of(1, 1, 0));
    wb.redo();
    const table = wb.table("t1");
    expect(table.viewCount()).toBe(3);
    expect(table.isShown(table.slot(2))).toBe(false);
    expect(table.touched.has(table.slot(3))).toBe(true);
  });

  it("変更がない実行はやり直しの記録を消さない", () => {
    wb.setCell("t1", 0, "c1", "りんご2");
    wb.undo();
    const copy = wb.macroCopy();
    copy.setColumnValues("t1", "c1", ["りんご", "みかん", "ぶどう"]);
    wb.applyMacro(copy);
    expect(wb.history.nextUndo).toBeNull();
    wb.redo();
    expect(cells(wb)[0]![0]).toBe("りんご2");
  });
});
