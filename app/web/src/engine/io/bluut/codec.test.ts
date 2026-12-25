import type { TableInfo } from "../../../shared/protocol";
import { describe, expect, it, vi } from "vitest";
import { Column } from "../../store/column";
import { makeConstant } from "../../store/constant";
import { Table } from "../../store/table";
import { defaultContext } from "../../types/values";
import { Workbook } from "../../workbook";
import { FileFormatError, packBook, writeSnapshotFile, readBluutInto, writeBluut, writeBluutSync } from "./codec";
import { ZipReader, writeZip } from "../zip";
import { contentNames, reopen, rewriteManifest, rowsOf, text } from "../../../../tests/unit/engine/bluutFixtures";

/** 比べるときは、情報を作った順の番号（revision）を除く */
const withoutRevision = (tables: TableInfo[]) => tables.map(({ revision: _revision, ...rest }) => rest);

/** テスト用のファイルで、列のデータを指す名前（形だけ SHA-256 に合わせる） */
const NULL_HASH = "a".repeat(64);
const BIN_HASH = "b".repeat(64);

/** 型の違う列を持つ表を作る（値は入力と同じ道で入れる） */
function sample(): { wb: Workbook; tableId: string } {
  const wb = new Workbook(defaultContext);
  const tableId = wb.createTable();
  const rows = [
    ["東京", "1200", "2026/12/01", "TRUE", "¥500"],
    ["大阪", "", "2026/12/02", "FALSE", "¥600"],
    ["", "3.5", "", "", ""],
    ["東京", "-4", "2026/12/04", "TRUE", "¥700"],
  ];
  rows.forEach((row, r) => row.forEach((v, c) => wb.setCell(tableId, r, c < wb.table(tableId).columns.length ? wb.table(tableId).columns[c]!.meta.id : null, v, false)));
  return { wb, tableId };
}

async function roundTrip(wb: Workbook): Promise<Workbook> {
  return reopen(await writeBluut(wb));
}

describe("専用ファイル（.bluut）", () => {
  it("再保存では同じ部品だけを再利用し、通常保存と同じ内容にする", async () => {
    const { wb, tableId } = sample();
    const cache = new Map<string, import("../zip").PackedBlob>();
    const now = new Date(2026, 0, 1);
    await writeBluut(wb, { cache, now });
    const before = new Map(cache);
    wb.setCell(tableId, 0, wb.table(tableId).columns[0]!.meta.id, "京都");
    const file = await writeBluut(wb, { cache, now });
    expect([...before].some(([key, part]) => cache.get(key) === part)).toBe(true);
    expect([...before.keys()].some((key) => !cache.has(key))).toBe(true);
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array(await (await writeBluut(wb, { now })).arrayBuffer()));
    expect(rowsOf(await reopen(file), tableId)).toEqual(rowsOf(wb, tableId));
  });

  it("行順が変われば全列を並べ直し、未変更の列でも欠けた部品は作り直す", async () => {
    const { wb, tableId } = sample();
    const cache = new Map<string, import("../zip").PackedBlob>();
    const now = new Date(2026, 0, 1);
    await writeBluut(wb, { cache, now });
    const table = wb.table(tableId);
    table.setOrder(Uint32Array.of(3, 1, 2, 0));
    const sorted = await writeBluut(wb, { cache, now });
    expect(rowsOf(await reopen(sorted), tableId)).toEqual(rowsOf(wb, tableId));

    cache.delete(cache.keys().next().value!);
    const progress: number[] = [];
    const retry = await writeBluut(wb, { cache, now, onProgress: (done) => progress.push(done) });
    expect(await retry.arrayBuffer()).toEqual(await sorted.arrayBuffer());
    const complete: number[][] = [];
    const reused = await writeBluut(wb, { cache, now, onProgress: (done, total) => complete.push([done, total]) });
    expect(complete.at(-1)).toEqual([progress.at(-1), progress.at(-1)]);
    expect(await reused.arrayBuffer()).toEqual(await sorted.arrayBuffer());
  });

  it("同じ列を共有する保存用の表でも、除いた行が違えば別の内容になる", async () => {
    const { wb, tableId } = sample();
    const original = wb.table(tableId);
    const cache = new Map<string, import("../zip").PackedBlob>();
    for (const skip of [0, 1]) {
      const copy = new Table(tableId, original.name);
      copy.columns = original.columns;
      copy.nextColumnId = original.nextColumnId;
      copy.loadOrder(original.order.subarray(0, original.rowCount), original.slotCount, [skip]);
      const file = await writeBluut({ tables: [copy] }, { cache });
      expect(rowsOf(await reopen(file), tableId)).toEqual(rowsOf(wb, tableId).map((column) => column.filter((_, r) => r !== skip)));
    }
  });

  it("同じ空行を持つ列を復元しても、空セルの変更は他の列に影響しない", async () => {
    const { wb, tableId } = sample();
    const back = await roundTrip(wb);
    const [first, , third] = back.table(tableId).columns;
    expect(first!.data.isNull(2)).toBe(true);
    expect(third!.data.isNull(2)).toBe(true);
    back.setCell(tableId, 2, first!.meta.id, "大阪");
    expect(first!.data.isNull(2)).toBe(false);
    expect(third!.data.isNull(2)).toBe(true);
  });

  it("正規表現と数値範囲を列の値とともに保存し、復元する", async () => {
    const { wb, tableId } = sample();
    const [city, price] = wb.table(tableId).columns;
    const regex = { kind: "regex", value: "東京|大阪" } as const;
    const range = { kind: "number", min: -4, max: 1200 } as const;
    wb.updateColumn(tableId, city!.meta.id, { validation: regex });
    wb.updateColumn(tableId, price!.meta.id, { validation: range });
    const back = await roundTrip(wb);
    expect(back.table(tableId).columns[0]!.meta.validation).toEqual(regex);
    expect(back.table(tableId).columns[1]!.meta.validation).toEqual(range);
    expect(rowsOf(back, tableId)).toEqual(rowsOf(wb, tableId));
  });

  it("列と定数の通貨に継承プロパティを指定しても開かない", async () => {
    const { wb } = sample();
    wb.constants = [makeConstant("k1", "金額", "currency")];
    const zip = await ZipReader.open(await writeBluut(wb));
    for (const field of ["column", "constant"]) {
      const file = await rewriteManifest(zip, (m) => {
        const target = field === "column" ? m.tables[0]!.columns[4]! : m.constants![0]!;
        Object.assign(target.format, { currency: "toString" });
      });
      await expect(reopen(file)).rejects.toThrow("通貨が正しくありません");
    }
  });

  it("選択肢の色は定義済みの色だけを許し、継承プロパティを拒む", async () => {
    const wb = new Workbook(defaultContext);
    const id = wb.createTable();
    wb.setCell(id, 0, "c1", "東京");
    wb.changeType(id, "c1", "choice");
    const zip = await ZipReader.open(await writeBluut(wb));
    const file = await rewriteManifest(zip, (m) => {
      Object.assign(m.tables[0]!.columns[0]!.options[0]!, { color: "constructor" });
    });
    await expect(reopen(file)).rejects.toThrow("選択肢の色が正しくありません");
  });

  it("欠番があっても列 ID を再発行せず、保存済みの採番位置は戻さない", async () => {
    const { wb, tableId } = sample();
    const zip = await ZipReader.open(await writeBluut(wb));
    for (const [stored, expected] of [[1, "c6"], [0, "c6"], [20, "c20"]] as const) {
      const file = await rewriteManifest(zip, (m) => {
        const t = m.tables[0]!;
        t.columns = [t.columns[0]!, t.columns[4]!];
        t.nextColumnId = stored;
      });
      const back = await reopen(file);
      expect(back.addColumns(tableId, 2, 1)).toEqual([expected]);
      expect((await roundTrip(back)).table(tableId).columns.map(c => c.meta.id)).toEqual(["c1", "c5", expected]);
    }
  });

  it("計算列だけの表で過大な行数を指定しても、領域を確保せず編集内容を保つ", async () => {
    const { wb, tableId } = sample();
    const before = rowsOf(wb, tableId);
    const column = { id: "c1", name: "金額", type: "number", format: {}, width: 120, encoding: "formula", formula: "1" };
    const table = { id: "t1", name: "表", rowCount: 400_000_000, columns: [column] };
    const manifest = { format: "frogel", version: 7, byteOrder: "little", tables: [table] };
    const file = await writeZip([{ name: "manifest.json", data: text(JSON.stringify(manifest)) }]);
    // 検証が抜けても、大きな配列を実際に確保する前に試験を止める。
    const allocate = vi.spyOn(Column.prototype, "ensureLength").mockImplementation(() => {
      throw new Error("計算列の確保に進みました");
    });
    try {
      await expect(readBluutInto(wb, file)).rejects.toThrow(FileFormatError);
      expect(allocate).not.toHaveBeenCalled();
    } finally {
      allocate.mockRestore();
    }
    expect(rowsOf(wb, tableId)).toEqual(before);
  });

  it("計算列と行順は複数表で合計1 GiBまで保存でき、履歴は時点ごとに判定する", async () => {
    const wb = new Workbook(defaultContext);
    // 行を実際に作らず、数式だけを保存する。値と空欄ビットで520 + 260 MiB、行順で244 MiB。
    for (let i = 0; i < 2; i++) {
      const id = wb.createTable();
      const t = wb.table(id);
      wb.setFormula(id, t.columns[0]!.meta.id, "1");
    }
    wb.tables[0]!.rowCount = 41 * 2 ** 20;
    wb.tables[1]!.rowCount = 20 * 2 ** 20;
    const { tables } = await packBook(wb, new Map());
    const snapshot = { number: 1, createdAt: "2026-12-01", appVersion: "0.7.48", tables };
    const file = await writeBluut({ tables: wb.tables, snapshots: [snapshot] });
    // 履歴は開くまで配列を確保しないので、境界値の読み込みも実際に検査できる。
    const history = await rewriteManifest(await ZipReader.open(file), m => { m.tables = []; });
    expect((await reopen(history)).snapshots).toHaveLength(1);
    const invalid = await rewriteManifest(await ZipReader.open(history), m => {
      m.snapshots![0]!.tables[0]!.rowCount++;
    });
    await expect(reopen(invalid)).rejects.toThrow("1 GiB");
    tables[0]!.rowCount++;
    await expect(writeSnapshotFile(snapshot, new Map())).rejects.toThrow("1 GiB");
    await expect(writeBluut({ tables: [], snapshots: [snapshot] })).rejects.toThrow("1 GiB");
    wb.tables[0]!.rowCount++;
    await expect(packBook(wb, new Map())).rejects.toThrow("1 GiB");
    await expect(writeBluut(wb)).rejects.toThrow("1 GiB");
    expect(() => writeBluutSync(wb, { hash: contentNames() })).toThrow("1 GiB");
  });

  it("壊れた規則や列の型に合わない規則を無視して開かない", async () => {
    const zip = await ZipReader.open(await writeBluut(sample().wb));
    for (const validation of [null, { kind: "regex", value: "[" }, { kind: "number", min: 1 }, { kind: "length", min: 3, max: 1 }]) {
      const file = await rewriteManifest(zip, (m) => Object.assign(m.tables[0]!.columns[0]!, { validation }));
      await expect(reopen(file)).rejects.toThrow(FileFormatError);
    }
  });

  it("形式4〜6を読み込めるが、旧形式に入力規則を追加したファイルは拒む", async () => {
    const { wb, tableId } = sample();
    const zip = await ZipReader.open(await writeBluut(wb));
    for (const version of [4, 5, 6]) {
      const file = await rewriteManifest(zip, (m) => {
        m.version = version;
        if (version === 5) m.scripts = { functions: "", macros: [{ name: "出力", source: "function main() {}" }] };
        if (version === 6) m.constants = [{ id: "k1", name: "開始", type: "time", format: makeConstant("k1", "開始", "time").meta.format, value: 0 }];
      });
      expect(rowsOf(await reopen(file), tableId)).toEqual(rowsOf(wb, tableId));
      const invalid = await rewriteManifest(await ZipReader.open(file), (m) => {
        m.tables[0]!.columns[0]!.validation = { kind: "length", min: 1 };
      });
      await expect(reopen(invalid)).rejects.toThrow(FileFormatError);
    }
  });

  it("時刻の定数は形式7で書式ごと保存し、型と合わない値や形式番号を拒む", async () => {
    const { wb } = sample();
    const constant = makeConstant("k1", "終了", "time");
    constant.meta.format.timePattern = "HH:mm:ss.SSS";
    constant.data.set(0, 86_399_999);
    wb.constants = [constant];
    const file = await writeBluut(wb);
    const back = await reopen(file);
    expect(back.constants[0]!.meta.format.timePattern).toBe("HH:mm:ss.SSS");
    expect(back.constants[0]!.data.get(0)).toBe(86_399_999);
    const zip = await ZipReader.open(file);
    expect(JSON.parse(new TextDecoder().decode(await zip.read("manifest.json"))).version).toBe(7);
    await expect(reopen(await rewriteManifest(zip, (m) => (m.version = 4)))).rejects.toThrow(FileFormatError);
    for (const value of [-1, 0.5, 86_400_000]) {
      await expect(reopen(await rewriteManifest(zip, (m) => (m.constants![0]!.value = value)))).rejects.toThrow(FileFormatError);
    }
    const invalid = await rewriteManifest(zip, (m) => Object.assign(m.constants![0]!.format, { timePattern: "yyyy" }));
    await expect(reopen(invalid)).rejects.toThrow(FileFormatError);
  });

  it("保存時の空列整理で入力規則だけを設定した列を残す", async () => {
    const wb = new Workbook(defaultContext);
    const id = wb.createTable();
    wb.setCell(id, 0, "c1", "42");
    const [ruled] = wb.addColumns(id, 1, 2);
    const validation = { kind: "regex", value: "A[0-9]{2}" } as const;
    wb.updateColumn(id, ruled!, { validation });
    const back = await reopen(await writeBluut({ tables: wb.tablesWithoutBlanks(true), constants: wb.constants }));
    expect(back.table(id).columns).toHaveLength(2);
    expect(back.table(id).columns[1]!.meta.validation).toEqual(validation);
  });

  it("空の列を使う計算列は、開き直しても式と結果が変わらない", async () => {
    const wb = new Workbook(defaultContext);
    const id = wb.createTable();
    wb.setCell(id, 0, "c1", "42");
    const [formula, blank] = wb.addColumns(id, 1, 2);
    const blankName = wb.table(id).columns[2]!.meta.name;
    wb.setFormula(id, formula!, `[${blankName}]&"a"`);
    const back = new Workbook(defaultContext);
    await readBluutInto(back, await writeBluut({ tables: wb.tablesWithoutBlanks(true), constants: wb.constants }));
    back.recalc();
    expect(back.table(id).columnIndex(blank!)).toBe(2);
    expect(rowsOf(back, id)).toEqual(rowsOf(wb, id));
    expect(rowsOf(back, id)[1]).toEqual(["a"]);
  });

  it("1万文字を超える計算列の式・集計の式も、開き直せる", async () => {
    const wb = new Workbook(defaultContext);
    const id = wb.createTable();
    wb.setCell(id, 0, "c1", "1");
    const [formula] = wb.addColumns(id, 1, 1);
    const long = `1${" ".repeat(9_998)}+1`;
    expect(long).toHaveLength(10_001);
    wb.setFormula(id, formula!, long);
    wb.setSummaryFormula(id, "c1", long);
    const back = await roundTrip(wb);
    expect(back.table(id).columns.map((c) => [c.meta.formula, c.meta.summaryFormula])).toEqual([
      [undefined, long],
      [long, undefined],
    ]);
  });

  it("1,000を超える数の定数・テーブルも、開き直せる", async () => {
    const wb = new Workbook(defaultContext);
    // 1つずつ足すと、そのたびにブック全体を計算し直して時間がかかるので、直接組み立てる
    const first = wb.table(wb.createTable());
    for (let i = 2; i <= 1001; i++) {
      const table = new Table(`t${i}`, `表${i}`);
      table.columns = first.columns;
      table.resetOrder(first.rowCount);
      wb.tables.push(table);
    }
    for (let i = 1; i <= 1001; i++) wb.constants.push(makeConstant(`k${i}`, `定数${i}`, "number"));
    const back = await roundTrip(wb);
    expect([back.constants.length, back.tables.length]).toEqual([1001, 1001]);
  });

  it("待たずに書き出したもの（writeBluutSync。圧縮しない）も、読み戻すと同じになる", async () => {
    const { wb, tableId } = sample();
    const back = new Workbook(defaultContext);
    await readBluutInto(back, new Blob([writeBluutSync(wb, { hash: contentNames() })]));
    expect(withoutRevision(back.info().tables)).toEqual(withoutRevision(wb.info().tables));
    expect(rowsOf(back, tableId)).toEqual(rowsOf(wb, tableId));
  });

  it("書き出して読み戻すと、型・書式・値・空値がそのまま戻る", async () => {
    const { wb, tableId } = sample();
    const back = await roundTrip(wb);
    expect(withoutRevision(back.info().tables)).toEqual(withoutRevision(wb.info().tables));
    expect(rowsOf(back, tableId)).toEqual(rowsOf(wb, tableId));
    // 元に戻す操作の記録は持ち込まない
    expect(back.history.undoLabel).toBeNull();
  });

  it("読み取り専用の設定も書いて読み戻す", async () => {
    const { wb, tableId } = sample();
    wb.setReadOnly(tableId, true);
    const back = await roundTrip(wb);
    expect(back.table(tableId).readOnly).toBe(true);
    expect((await roundTrip(back)).table(tableId).readOnly).toBe(true);
    back.setReadOnly(tableId, false);
    expect((await roundTrip(back)).table(tableId).readOnly).toBe(false);
  });

  it("「グループ化」の設定も書いて読み戻す。true / false 以外なら開かない", async () => {
    const { wb, tableId } = sample();
    const columnId = wb.table(tableId).columns[0]!.meta.id;
    wb.updateColumn(tableId, columnId, { hideRepeats: true });
    const back = await roundTrip(wb);
    expect(back.table(tableId).columns.map((c) => !!c.meta.hideRepeats)).toEqual([true, false, false, false, false]);

    const zip = await ZipReader.open(await writeBluut(wb));
    const invalid = await rewriteManifest(zip, (m) => Object.assign(m.tables[0]!.columns[0]!, { hideRepeats: "yes" }));
    await expect(reopen(invalid)).rejects.toThrow("の設定が正しくありません");
  });

  it("行・列の縞模様の設定も書いて読み戻す。オフの縞は書かない", async () => {
    const { wb, tableId } = sample();
    wb.setStripes(tableId, { rows: true });
    const back = await roundTrip(wb);
    expect([back.table(tableId).rowStripes, back.table(tableId).columnStripes]).toEqual([true, false]);
    const zip = await ZipReader.open(await writeBluut(wb));
    const manifest = JSON.parse(new TextDecoder().decode(await zip.read("manifest.json")));
    expect(manifest.tables[0].rowStripes).toBe(true);
    expect("columnStripes" in manifest.tables[0]).toBe(false);
  });

  it("日時の列も、表示の形ごと書いて読み戻す。日時の形が正しくなければ開かない", async () => {
    const wb = new Workbook(defaultContext);
    const tableId = wb.createTable();
    const id = wb.table(tableId).columns[0]!.meta.id;
    wb.setCell(tableId, 0, id, "2026/12/5 9:05:07", false);
    wb.setCell(tableId, 1, id, "1960/1/1 0:00", false);
    wb.updateColumn(tableId, id, { format: { ...wb.table(tableId).columns[0]!.meta.format, datetimePattern: "yyyy-MM-dd HH:mm:ss" } });
    const back = await roundTrip(wb);
    expect(back.table(tableId).columns[0]!.meta.type).toBe("datetime");
    expect(rowsOf(back, tableId)).toEqual([["2026-12-05 09:05:07", "1960-01-01 00:00:00"]]);

    const file = await writeBluut(wb);
    const zip = await ZipReader.open(file);
    const invalid = await rewriteManifest(zip, (m) => Object.assign(m.tables[0]!.columns[0]!.format, { datetimePattern: "HH" }));
    await expect(reopen(invalid)).rejects.toThrow("日時の形式が正しくありません");
  });

  it("旧バージョンの「年月日」の形の列は、ハイフン区切りにして開く（値はそのまま）", async () => {
    const { wb, tableId } = sample();
    const zip = await ZipReader.open(await writeBluut(wb));
    const legacy = await rewriteManifest(zip, (m) => {
      const column = m.tables[0]!.columns[2]!;
      expect(column.type).toBe("date");
      Object.assign(column.format, { datePattern: "yyyy年M月d日" });
    });
    const back = await reopen(legacy);
    expect(back.table(tableId).columns[2]!.meta.format.datePattern).toBe("yyyy-MM-dd");
    expect(rowsOf(back, tableId)[2]).toEqual(["2026-12-01", "2026-12-02", "", "2026-12-04"]);
  });

  it("行は表示順に並べ直して書き、消した行や使わなくなった値は残さない", async () => {
    const { wb, tableId } = sample();
    wb.deleteRows(tableId, 0, 1);
    wb.addRows(tableId, 0, 1);
    wb.setCell(tableId, 0, "c1", "名古屋", false);
    const zip = await ZipReader.open(await writeBluut(wb));
    const manifest = JSON.parse(new TextDecoder().decode(await zip.read("manifest.json")));
    const dict = JSON.parse(new TextDecoder().decode(await zip.read(`blobs/${manifest.tables[0].columns[0].files.dict}`))) as string[];
    expect(dict).toEqual(["名古屋", "大阪", "東京"]);
    expect(manifest).toMatchObject({ format: "frogel", version: 7, byteOrder: "little", tables: [{ id: tableId, rowCount: 4 }] });
    const back = new Workbook(defaultContext);
    await readBluutInto(back, await writeBluut(wb));
    expect(rowsOf(back, tableId)).toEqual(rowsOf(wb, tableId));
  });

  it("値がほとんど重ならないテキスト列は、文字列のまま書いて読み戻す", async () => {
    const wb = new Workbook(defaultContext);
    const tableId = wb.createTable();
    const values = Array.from({ length: 10_000 }, (_, i) => [`電話${i}`]);
    wb.pasteCells(tableId, 0, 0, values);
    const zip = await ZipReader.open(await writeBluut(wb));
    const manifest = JSON.parse(new TextDecoder().decode(await zip.read("manifest.json")));
    expect(manifest.tables[0].columns[0].encoding).toBe("strings");
    expect(zip.has(`blobs/${manifest.tables[0].columns[0].files.strings}`)).toBe(true);
    const back = await roundTrip(wb);
    expect(back.table(tableId).readRows(9_998, 2)).toEqual([["電話9998", "電話9999"]]);
  });

  it("Bluut のファイルでないもの・新しい形式・壊れた値は、理由を返して開かない", async () => {
    const open = async (entries: { name: string; data: Uint8Array }[]) => {
      const file = await writeZip(entries);
      try {
        await reopen(file);
      } catch (e) {
        if (e instanceof FileFormatError) return e.message;
        throw e;
      }
      throw new Error("不正なファイルを読み込めました");
    };
    const manifest = (m: unknown) => ({ name: "manifest.json", data: text(JSON.stringify(m)) });
    const table = (columns: unknown[], rowCount = 1) => ({ format: "frogel", version: 4, byteOrder: "little", tables: [{ id: "t1", name: "表", rowCount, frozenColumns: 0, nextColumnId: 2, columns }] });
    const numberColumn = { id: "c1", name: "金額", type: "number", format: {}, options: [], width: 120, encoding: "f64", files: { null: NULL_HASH, bin: BIN_HASH } };

    expect(await readBluutInto(new Workbook(defaultContext), new Blob(["a,b\n1,2\n"])).catch((e: Error) => e.message)).toContain(
      "Bluut のファイルとして読めません",
    );
    expect(await open([{ name: "a.txt", data: text("x") }])).toBe("manifest.json がないため、Bluut のファイルではありません");
    expect(await open([manifest({ format: "frogel", version: 10 })])).toContain("新しいバージョンの Bluut で保存されたファイルです");
    // コードの有無と形式番号が食い違うファイルを、コードを落として開かない。
    const scripts = { functions: "function TAX(n: number): number { return n / 10; }", macros: [] };
    expect(await open([manifest({ ...table([numberColumn]), scripts })])).toContain("コードの形式");
    expect(await open([manifest({ ...table([numberColumn]), version: 5 })])).toContain("コードの形式");
    // 前の形（日時が秒）のファイルは開かない（正式リリースまでは互換性を考えない）
    expect(await open([manifest({ format: "frogel", version: 1 })])).toContain("前のバージョンの Bluut で保存したファイルです");
    expect(await open([manifest(table([{ ...numberColumn, type: "money" }]))])).toBe("テーブル「表」の列「金額」の型が正しくありません");
    expect(await open([manifest(table([numberColumn, { ...numberColumn, id: "c2" }]))])).toBe("テーブル「表」に同じ名前の列があります");
    expect(await open([manifest(table([numberColumn]))])).toBe(`テーブル「表」の列「金額」のデータ blobs/${NULL_HASH} がありません`);
    const nan = new Uint8Array(new Float64Array([NaN]).buffer);
    expect(
      await open([manifest(table([numberColumn])), { name: `blobs/${NULL_HASH}`, data: new Uint8Array(1) }, { name: `blobs/${BIN_HASH}`, data: nan }]),
    ).toBe("テーブル「表」の列「金額」に数として読めない値があります");
    expect(
      await open([manifest(table([numberColumn], 2)), { name: `blobs/${NULL_HASH}`, data: new Uint8Array(1) }, { name: `blobs/${BIN_HASH}`, data: new Uint8Array(8) }]),
    ).toBe("テーブル「表」の列「金額」の値のデータの大きさが合いません");
  });

  it("形式5のユーザー定義関数の構文が壊れていても、編集中の値と元に戻す履歴を保つ", async () => {
    const zip = await ZipReader.open(await writeBluut(sample().wb));
    const invalid = await rewriteManifest(zip, (m) => {
      m.version = 5;
      m.scripts = { functions: "function BROKEN(", macros: [] };
    });
    const { wb, tableId } = sample();
    wb.setCell(tableId, 0, "c1", "変更中", false);
    const before = rowsOf(wb, tableId);
    const progress: number[] = [];
    await expect(readBluutInto(wb, invalid, (done) => progress.push(done))).rejects.toThrow(FileFormatError);
    expect(progress.at(-1)).toBe(5);
    expect(rowsOf(wb, tableId)).toEqual(before);
    wb.undo();
    expect(rowsOf(wb, tableId)[0]![0]).toBe("東京");
  });

  it("読み込みに失敗したら、ワークブックの内容はそのまま", async () => {
    const { wb } = sample();
    const before = wb.info();
    await expect(readBluutInto(wb, new Blob(["x"]))).rejects.toThrow(FileFormatError);
    const after = wb.info();
    expect({ ...after, tables: withoutRevision(after.tables) }).toEqual({ ...before, tables: withoutRevision(before.tables) });
  });
});
