// 履歴の時点（ディスカッション #107）：.frogel の形の番号 3 に、名前を付けた時点を残す
import { describe, expect, it } from "vitest";
import { msg } from "../../shared/i18n";
import { defaultContext } from "../types/values";
import { EditError, Workbook } from "../workbook";
import { FileFormatError, type FileTable, type PackedBook, packBook, readFrogelInto, writeFrogel, writeFrogelSync, writeSnapshotFile } from "./frogel";
import { type PackedBlob, ZipReader, writeZip } from "./zip";

const text = (s: string) => new TextEncoder().encode(s);

/** 待たずに書くときのハッシュの代わり：同じ中身には同じ名前を付ける（Node の crypto は、エンジンのテストでは使えないため） */
function contentNames(): (data: Uint8Array) => string {
  const names = new Map<string, string>();
  return (data) => {
    const key = Array.from(data).join(",");
    let name = names.get(key);
    if (!name) names.set(key, (name = (names.size + 1).toString(16).padStart(64, "0")));
    return name;
  };
}
const AT = "2026-12-13T09:30:15.000Z";

/** 1列のテーブルを作り、上から値を入れる */
function book(values: string[]): { wb: Workbook; tableId: string; columnId: string } {
  const wb = new Workbook(defaultContext);
  const tableId = wb.createTable();
  const columnId = wb.table(tableId).columns[0]!.meta.id;
  values.forEach((v, r) => wb.setCell(tableId, r, columnId, v, false));
  return { wb, tableId, columnId };
}

/** 今の状態を、名前を付けて履歴に残す（handler の addSnapshot と同じ道） */
async function keep(wb: Workbook, name: string): Promise<string> {
  const packed = await packBook({ tables: wb.tablesWithoutBlanks(true), constants: wb.constants }, wb.blobs);
  return wb.addSnapshot(name, packed, "0.5.0", AT);
}

/** 保存するときと同じものを書く */
const save = (wb: Workbook) => writeFrogel({ tables: wb.tablesWithoutBlanks(true), constants: wb.constants, snapshots: wb.snapshots, blobs: wb.blobs });

async function reopen(file: Blob): Promise<Workbook> {
  const back = new Workbook(defaultContext);
  await readFrogelInto(back, file);
  return back;
}

const rowsOf = (wb: Workbook, tableId: string) => {
  const t = wb.table(tableId);
  return t.readRows(0, t.rowCount);
};

/** ZIP のすべての項目を、ほどいた文字として並べる（残っていてはいけない文字を探す） */
async function allText(file: Blob): Promise<string> {
  const zip = await ZipReader.open(file);
  const decoder = new TextDecoder();
  let all = "";
  for (const name of zip.names()) all += decoder.decode(await zip.read(name));
  return all;
}

const blobNames = async (file: Blob) => (await ZipReader.open(file)).names().filter((n) => n.startsWith("blobs/"));

describe("履歴の時点（.frogel の形の番号 3）", () => {
  it("1. 履歴のないブックを保存して開き直すと、値・型・数式・定数・見た目の設定が同じ", async () => {
    const { wb, tableId, columnId } = book(["100", "200"]);
    const [formula] = wb.addColumns(tableId, 1, 1);
    wb.setFormula(tableId, formula!, `[${wb.table(tableId).columns[0]!.meta.name}]*2`);
    wb.updateColumn(tableId, columnId, { hideRepeats: true, width: 150 });
    wb.setStripes(tableId, { rows: true });
    wb.addConstant();
    const file = await save(wb);
    const back = await reopen(file);
    back.recalc();
    expect(rowsOf(back, tableId)).toEqual(rowsOf(wb, tableId));
    // autoType は true のときだけ書く（false と、ないことは同じ）
    const metas = (w: Workbook) => w.table(tableId).columns.map(({ meta: { autoType, ...rest } }) => ({ ...rest, autoType: autoType === true }));
    expect(metas(back)).toEqual(metas(wb));
    expect(back.table(tableId).rowStripes).toBe(true);
    expect(back.constants.map((c) => c.meta.name)).toEqual(wb.constants.map((c) => c.meta.name));
    expect(back.snapshots).toEqual([]);
    const manifest = JSON.parse(new TextDecoder().decode(await (await ZipReader.open(file)).read("manifest.json")));
    expect(manifest.version).toBe(3);
    expect("snapshots" in manifest).toBe(false);
  });

  it("2. 形の番号 2 のファイルは、前のバージョンで保存したファイルとして断る", async () => {
    const file = await writeZip([{ name: "manifest.json", data: text(JSON.stringify({ format: "frogel", version: 2, byteOrder: "little", tables: [] })) }]);
    await expect(readFrogelInto(new Workbook(defaultContext), file)).rejects.toThrow(msg.frogel.olderVersion);
    const newer = await writeZip([{ name: "manifest.json", data: text(JSON.stringify({ format: "frogel", version: 4 })) }]);
    await expect(readFrogelInto(new Workbook(defaultContext), newer)).rejects.toThrow("新しいバージョンの Frogel で保存されたファイルです");
  });

  it("3. 2つの時点を残して保存し開き直すと、一覧と中身が残る。時点は残したときの中身で固まる", async () => {
    const { wb, tableId, columnId } = book(["100"]);
    const first = await keep(wb, "締め前");
    wb.setCell(tableId, 0, columnId, "200", false);
    await keep(wb, "締め後");
    wb.setCell(tableId, 0, columnId, "300", false);
    const back = await reopen(await save(wb));
    expect(back.info().snapshots.map(({ name, createdAt, appVersion, tables, rows }) => ({ name, createdAt, appVersion, tables, rows }))).toEqual([
      { name: "締め前", createdAt: AT, appVersion: "0.5.0", tables: 1, rows: 1 },
      { name: "締め後", createdAt: AT, appVersion: "0.5.0", tables: 1, rows: 1 },
    ]);
    expect(rowsOf(back, tableId)).toEqual([["300"]]);
    const taken = await reopen(await writeSnapshotFile(back.snapshotOf(first), back.blobs));
    expect(rowsOf(taken, tableId)).toEqual([["100"]]);
    expect(taken.snapshots).toEqual([]);
    // 開き直したブックをもう一度保存しても、時点の中身はそのまま写る
    const again = await reopen(await save(back));
    expect(rowsOf(await reopen(await writeSnapshotFile(again.snapshotOf(first), again.blobs)), tableId)).toEqual([["100"]]);
  });

  it("4. 変わっていない列の中身は、ZIP の中に1つだけ置く", async () => {
    const { wb, tableId } = book(["東京", "大阪"]);
    wb.pasteCells(tableId, 0, 1, [["1"], ["2"]]);
    const plain = await blobNames(await save(wb));
    await keep(wb, "時点1");
    await keep(wb, "時点2");
    expect(await blobNames(await save(wb))).toEqual(plain);
    // 1列だけ変えると、増えるのはその列の中身だけ
    wb.setCell(tableId, 0, wb.table(tableId).columns[1]!.meta.id, "9", false);
    const changed = await blobNames(await save(wb));
    expect(changed.length - plain.length).toBeGreaterThan(0);
    expect(changed.length - plain.length).toBeLessThanOrEqual(2);
  });

  it("5. 途中の時点を消して保存すると、消した時点にしかない中身だけがなくなる", async () => {
    const { wb, tableId, columnId } = book(["残す値"]);
    const first = await keep(wb, "一つ目");
    wb.setCell(tableId, 0, columnId, "消す値", false);
    const second = await keep(wb, "二つ目");
    wb.setCell(tableId, 0, columnId, "今の値", false);
    const third = await keep(wb, "三つ目");
    wb.deleteSnapshot(second);
    const file = await save(wb);
    const all = await allText(file);
    expect(all).not.toContain("消す値");
    expect(all).toContain("残す値");
    const back = await reopen(file);
    expect(back.snapshots.map((s) => s.id)).toEqual([first, third]);
    expect(rowsOf(await reopen(await writeSnapshotFile(back.snapshotOf(first), back.blobs)), tableId)).toEqual([["残す値"]]);
    expect(rowsOf(back, tableId)).toEqual([["今の値"]]);
  });

  it("6. 履歴を含めずにコピーを保存すると、過去の時点にしかない値はどこにも残らない", async () => {
    const { wb, tableId, columnId } = book(["旧住所", "東京"]);
    await keep(wb, "引っ越し前");
    wb.setCell(tableId, 0, columnId, "新住所", false);
    const copy = await writeFrogel({ tables: wb.tablesWithoutBlanks(true), constants: wb.constants });
    const all = await allText(copy);
    expect(all).not.toContain("旧住所");
    expect(all).not.toContain("引っ越し前");
    expect(all).toContain("新住所");
    // 履歴を含めて保存したほうには残る
    expect(await allText(await save(wb))).toContain("旧住所");
  });

  it("7. ZIP の項目の数が上限を超える時点は、残す前に断る。今の状態とほかの時点は変わらない", async () => {
    const { wb } = book(["1"]);
    await keep(wb, "残せる時点");
    const before = wb.snapshots.slice();
    const undoLabel = wb.history.undoLabel;
    // 中身の名前が 65,536 個ある時点（列 16,384 本 × 4 種類）を、小さな偽の中身で作る
    const tiny: PackedBlob = { crc: 0, size: 0, method: 0, body: new Uint8Array(0) };
    const blobs = new Map<string, PackedBlob>();
    const columns = Array.from({ length: 16_384 }, (_, i) => {
      const files = Object.fromEntries((["null", "bin", "dict", "strings"] as const).map((kind) => {
        const hash = (i * 4 + ["null", "bin", "dict", "strings"].indexOf(kind)).toString(16).padStart(64, "0");
        blobs.set(hash, tiny);
        return [kind, hash];
      }));
      return { ...wb.tables[0]!.columns[0]!.meta, id: `c${i + 1}`, name: `列${i + 1}`, encoding: "dict" as const, files };
    });
    const table: FileTable = { id: "t1", name: "表", rowCount: 1, frozenColumns: 0, nextColumnId: 16_385, columns };
    const huge: PackedBook = { tables: [table], constants: [], blobs };
    expect(() => wb.addSnapshot("多すぎる時点", huge, "0.5.0", AT)).toThrow(new EditError(msg.workbook.snapshotTooManyEntries));
    expect(wb.snapshots).toEqual(before);
    expect(wb.history.undoLabel).toBe(undoLabel);
    expect(wb.blobs.size).toBeLessThan(10);
  });

  it("8. マクロが待たずに書き戻しても（writeFrogelSync）、時点が残る", async () => {
    const { wb, tableId, columnId } = book(["100"]);
    const id = await keep(wb, "マクロの前");
    wb.setCell(tableId, 0, columnId, "200", false);
    const bytes = writeFrogelSync(wb, { hash: contentNames() });
    const back = await reopen(new Blob([bytes]));
    expect(back.snapshots.map((s) => s.name)).toEqual(["マクロの前"]);
    expect(rowsOf(back, tableId)).toEqual([["200"]]);
    expect(rowsOf(await reopen(await writeSnapshotFile(back.snapshotOf(id), back.blobs)), tableId)).toEqual([["100"]]);
  });

  it("9. 履歴に残す・名前の変更・削除は、⌘Z で戻せて、保存していない変更になる", async () => {
    const { wb } = book(["1"]);
    wb.markSaved();
    const id = await keep(wb, "時点");
    expect(wb.contentChanged()).toBe(true);
    expect(wb.undo()).toBe(msg.history.addSnapshot);
    expect(wb.snapshots).toEqual([]);
    expect(wb.contentChanged()).toBe(false);
    wb.redo();
    expect(wb.snapshots.map((s) => s.name)).toEqual(["時点"]);

    wb.renameSnapshot(id, "  新しい名前  ");
    expect(wb.snapshotOf(id).name).toBe("新しい名前");
    expect(wb.undo()).toBe(msg.history.renameSnapshot);
    expect(wb.snapshotOf(id).name).toBe("時点");
    wb.redo();

    wb.deleteSnapshot(id);
    expect(wb.snapshots).toEqual([]);
    expect(wb.undo()).toBe(msg.history.deleteSnapshot);
    expect(wb.snapshotOf(id).name).toBe("新しい名前");
    // 消してから元に戻した時点も、保存すれば中身ごと残る
    const back = await reopen(await save(wb));
    expect(back.snapshots.map((s) => s.name)).toEqual(["新しい名前"]);
  });

  it("名前は空・長すぎる・重なるときに断り、何も変えない", async () => {
    const { wb } = book(["1"]);
    await keep(wb, "時点");
    const undoLabel = wb.history.undoLabel;
    await expect(keep(wb, "   ")).rejects.toThrow(msg.workbook.snapshotNameEmpty);
    await expect(keep(wb, "あ".repeat(101))).rejects.toThrow(msg.workbook.snapshotNameTooLong(100));
    await expect(keep(wb, " 時点 ")).rejects.toThrow(msg.workbook.snapshotNameTaken("時点"));
    expect(wb.snapshots.map((s) => s.name)).toEqual(["時点"]);
    expect(wb.history.undoLabel).toBe(undoLabel);
  });

  it("時点の中身が足りないファイルは、理由を返して開かず、今のブックはそのまま", async () => {
    const { wb, tableId } = book(["1"]);
    await keep(wb, "時点");
    const zip = await ZipReader.open(await save(wb));
    const manifest = JSON.parse(new TextDecoder().decode(await zip.read("manifest.json")));
    manifest.snapshots[0].tables[0].columns[0].files.null = "f".repeat(64);
    const entries: { name: string; data: Uint8Array }[] = [{ name: "manifest.json", data: text(JSON.stringify(manifest)) }];
    for (const name of zip.names()) if (name !== "manifest.json") entries.push({ name, data: await zip.read(name) });
    const current = book(["今のブック"]);
    await expect(readFrogelInto(current.wb, await writeZip(entries))).rejects.toThrow(FileFormatError);
    expect(rowsOf(current.wb, tableId)).toEqual([["今のブック"]]);
    expect(current.wb.snapshots).toEqual([]);
  });
});
