// 履歴の時点（ディスカッション #107・#116）：.bluutに、番号とメモの付いた時点を残す
import { describe, expect, it } from "vitest";
import { msg } from "../../../shared/i18n";
import { defaultContext } from "../../types/values";
import { EditError, Workbook } from "../../workbook";
import { FileFormatError, type FileTable, type PackedBook, packBook, readBluutInto, writeBluut, writeBluutSync, writeSnapshotFile } from "./codec";
import { type PackedBlob, ZipReader, writeZip } from "../zip";
import { contentNames, reopen, rewriteManifest, rowsOf, text } from "../../../../tests/unit/engine/bluutFixtures";

const AT = "2026-12-13T09:30:15.000Z";

/** 1列のテーブルを作り、上から値を入れる */
function book(values: string[]): { wb: Workbook; tableId: string; columnId: string } {
  const wb = new Workbook(defaultContext);
  const tableId = wb.createTable();
  const columnId = wb.table(tableId).columns[0]!.meta.id;
  values.forEach((v, r) => wb.setCell(tableId, r, columnId, v, false));
  return { wb, tableId, columnId };
}

/** 今の状態を、メモを添えて履歴に残し、付いた番号を返す（handler の addSnapshot と同じ道） */
async function keep(wb: Workbook, memo = ""): Promise<number> {
  const packed = await packBook({ tables: wb.tablesWithoutBlanks(true), constants: wb.constants, scripts: wb.scripts }, wb.blobs);
  return wb.addSnapshot(memo, packed, "0.5.0", AT);
}

/** 保存するときと同じものを書く */
const save = (wb: Workbook) =>
  writeBluut({ tables: wb.tablesWithoutBlanks(true), constants: wb.constants, scripts: wb.scripts, snapshots: wb.snapshots, nextSnapshotNumber: wb.nextSnapshotNumber, blobs: wb.blobs });

const manifestOf = async (file: Blob) => JSON.parse(new TextDecoder().decode(await (await ZipReader.open(file)).read("manifest.json")));

it("保存した条件は元に戻せる。再読込は全行表示し、履歴だけに条件があるときも形式9にする", async () => {
  const { wb, tableId, columnId } = book(["東京", "大阪", ""]);
  const filters = [{ columnId, condition: { kind: "equals" as const, text: "東京" } }];
  const saved = [{ name: "東京", filters, groups: [] }, { name: "東京または空", filters: [], groups: [filters, [{ columnId, condition: { kind: "empty" as const } }]] }];
  wb.markSaved();
  wb.table(tableId).setFilter(filters, Uint8Array.of(1, 0, 0));
  wb.setSavedFilters(tableId, saved);
  expect(wb.contentChanged()).toBe(true);
  wb.undo();
  expect(wb.contentChanged()).toBe(false);
  expect(wb.table(tableId).savedFilters).toEqual([]);
  wb.redo();
  expect(wb.macroCopy().table(tableId).savedFilters).toEqual(saved);
  const copy = wb.duplicateTable(tableId);
  expect(wb.table(copy).savedFilters).toEqual(saved);
  wb.undo();
  const file = await save(wb);
  expect((await manifestOf(file)).version).toBe(9);
  const loaded = await reopen(file);
  expect(loaded.table(tableId)).toMatchObject({ savedFilters: saved, filtered: false });
  expect(rowsOf(loaded, tableId)).toEqual([["東京", "大阪"]]);
  await keep(wb);
  wb.setSavedFilters(tableId, []);
  const snapshot = await save(wb);
  expect((await manifestOf(snapshot)).version).toBe(9);
  expect((await reopen(snapshot)).snapshots[0]!.tables[0]!.savedFilters).toEqual(saved);
  const broken = await rewriteManifest(await ZipReader.open(file), m => { m.tables[0]!.savedFilters![0]!.groups = [[]]; });
  await expect(reopen(broken)).rejects.toThrow(FileFormatError);
  const downgraded = await rewriteManifest(await ZipReader.open(snapshot), m => { m.version = 8; });
  await expect(reopen(downgraded)).rejects.toThrow(FileFormatError);
});

it("保存した条件が参照する空列は専用形式に残し、同じ名前の条件は拒否する", async () => {
  const { wb, tableId, columnId } = book([]);
  const preset = { name: "空欄", filters: [{ columnId, condition: { kind: "empty" as const } }], groups: [] };
  expect(() => wb.setSavedFilters(tableId, [preset, preset])).toThrow(EditError);
  wb.setSavedFilters(tableId, [preset]);
  expect(wb.isBlank()).toBe(false);
  expect((await reopen(await save(wb))).table(tableId).columns[0]!.meta.id).toBe(columnId);
});

it("集計表で条件の並びを変えても、保存済み条件は元の列を指し続ける", () => {
  const { wb, tableId, columnId } = book(["東京", "大阪"]);
  const key = { sourceId: tableId, keys: [columnId] };
  const rows = { kind: "rows" as const, columnId: "", name: "行数" };
  const count = { kind: "count" as const, columnId, name: "件数" };
  const result = wb.applyGroup({ ...key, metrics: [rows, count] }).tableId;
  const target = wb.table(result).columns[1]!.meta.id;
  const saved = [{ name: "1行", filters: [{ columnId: target, condition: { kind: "eq" as const, value: "1" } }], groups: [] }];
  wb.setSavedFilters(result, saved);
  wb.applyGroup({ ...key, metrics: [count, rows] }, result);
  expect(wb.table(result).savedFilters).toEqual(saved);
  expect(wb.table(result).columns[2]!.meta.id).toBe(target);
  wb.applyGroup({ ...key, metrics: [count, { ...rows, name: "新しい列" }] }, result);
  expect(wb.table(result).columnIndex(target)).toBe(-1);
});

it("集計条件と値を履歴に残し、履歴だけに集計表があっても形式8にする", async () => {
  const { wb, tableId, columnId } = book(["東京", "東京"]);
  const id = wb.createTable();
  wb.setCell(id, 0, wb.table(id).columns[0]!.meta.id, "東京");
  wb.setCell(id, 0, null, "2");
  const table = wb.table(id);
  table.group = { sourceId: tableId, keys: [columnId], metrics: [{ kind: "rows", columnId: "", name: "件数" }] };
  table.groupFiltered = true;
  table.readOnly = true;
  await keep(wb);
  const zip = await ZipReader.open(await save(wb));
  const loaded = await reopen(await save(wb));
  expect(loaded.table(id)).toMatchObject({ group: table.group, readOnly: true, groupStale: true });
  expect(rowsOf(loaded, id)).toEqual(rowsOf(wb, id));
  const broken = await rewriteManifest(zip, m => { m.tables[1]!.group!.keys = []; });
  await expect(reopen(broken)).rejects.toThrow(FileFormatError);
  wb.tables = [wb.table(tableId)];
  const file = await save(wb);
  expect((await manifestOf(file)).version).toBe(8);
  expect((await reopen(file)).snapshots[0]!.tables[1]).toMatchObject({ group: table.group, groupStale: true });
  const downgraded = await rewriteManifest(await ZipReader.open(file), m => { m.version = 7; });
  await expect(reopen(downgraded)).rejects.toThrow(FileFormatError);
});

it("元の表がなくても集計値を保持し、新しい表に元の表の ID を割り当てない", async () => {
  const { wb, tableId } = book(["東京"]);
  wb.setCell(tableId, 0, null, "2");
  const table = wb.table(tableId);
  table.group = { sourceId: "t2", keys: ["c1"], metrics: [{ kind: "rows", columnId: "", name: "件数" }] };
  table.readOnly = true;
  table.groupStale = true;
  const loaded = await reopen(new Blob([writeBluutSync(wb, { hash: contentNames() })]));
  expect(loaded.table(tableId)).toMatchObject({ group: table.group, groupStale: true });
  expect(loaded.createTable()).not.toBe("t2");
});

/** ZIP のすべての項目を、ほどいた文字として並べる（残っていてはいけない文字を探す） */
async function allText(file: Blob): Promise<string> {
  const zip = await ZipReader.open(file);
  const decoder = new TextDecoder();
  let all = "";
  for (const name of zip.names()) all += decoder.decode(await zip.read(name));
  return all;
}

const blobNames = async (file: Blob) => (await ZipReader.open(file)).names().filter((n) => n.startsWith("blobs/"));

describe("履歴の時点", () => {
  it("履歴だけにある入力規則も検査し、時点を開くと規則が戻る", async () => {
    const { wb, tableId, columnId } = book(["A01"]);
    const validation = { kind: "regex", value: "A[0-9]{2}" } as const;
    wb.updateColumn(tableId, columnId, { validation });
    const number = await keep(wb);
    wb.updateColumn(tableId, columnId, { validation: null });
    const file = await save(wb);
    const back = await reopen(file);
    expect(back.table(tableId).columns[0]!.meta.validation).toBeUndefined();
    const taken = await reopen(await writeSnapshotFile(back.snapshotOf(number), back.blobs));
    expect(taken.table(tableId).columns[0]!.meta.validation).toEqual(validation);
    const zip = await ZipReader.open(file);
    await expect(reopen(await rewriteManifest(zip, (m) => (m.version = 4)))).rejects.toThrow(FileFormatError);
    const broken = await rewriteManifest(zip, (m) => {
      m.snapshots![0]!.tables[0]!.columns[0]!.validation = { kind: "regex", value: "(" };
    });
    await expect(reopen(broken)).rejects.toThrow(FileFormatError);
  });

  it("時刻の列が履歴にだけ残っていても形式7で保存し、時点を開ける", async () => {
    const { wb, tableId } = book(["00:00", "23:59:59.999"]);
    const number = await keep(wb);
    wb.createTable();
    wb.deleteTable(tableId);
    const file = await save(wb);
    expect((await manifestOf(file)).version).toBe(7);
    const back = await reopen(file);
    const taken = await reopen(await writeSnapshotFile(back.snapshotOf(number), back.blobs));
    const column = taken.table(tableId).columns[0]!;
    expect(column.meta.type).toBe("time");
    expect([column.data.get(0), column.data.get(1)]).toEqual([0, 86_399_999]);
  });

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
    const manifest = await manifestOf(file);
    expect(manifest.version).toBe(7);
    expect("snapshots" in manifest).toBe(false);
    expect("nextSnapshotNumber" in manifest).toBe(false);
  });

  it("2. ファイル形式のバージョン 2・3 のファイルは、前のバージョンで保存したファイルとして断る。0.5.x の名前の付いた時点も読まない", async () => {
    for (const version of [2, 3]) {
      const old = { format: "frogel", version, byteOrder: "little", tables: [], snapshots: [{ id: "s1", name: "締め前", createdAt: AT, appVersion: "0.5.1", tables: [] }] };
      const file = await writeZip([{ name: "manifest.json", data: text(JSON.stringify(old)) }]);
      await expect(readBluutInto(new Workbook(defaultContext), file)).rejects.toThrow(msg.bluut.olderVersion);
    }
    const newer = await writeZip([{ name: "manifest.json", data: text(JSON.stringify({ format: "frogel", version: 10 })) }]);
    await expect(readBluutInto(new Workbook(defaultContext), newer)).rejects.toThrow("新しいバージョンの Bluut で保存されたファイルです");
  });

  it("3. 2つの時点を記録して保存し、開き直しても一覧と各時点のデータが残る", async () => {
    const { wb, tableId, columnId } = book(["100"]);
    const first = await keep(wb, "締め前");
    wb.setCell(tableId, 0, columnId, "200", false);
    const second = await keep(wb);
    wb.setCell(tableId, 0, columnId, "300", false);
    const back = await reopen(await save(wb));
    expect(back.info().snapshots).toEqual([
      { number: 1, memo: "締め前", createdAt: AT, appVersion: "0.5.0" },
      { number: 2, memo: "", createdAt: AT, appVersion: "0.5.0" },
    ]);
    expect(rowsOf(back, tableId)).toEqual([["300"]]);
    const later = await reopen(await writeSnapshotFile(back.snapshotOf(second), back.blobs));
    expect(rowsOf(later, tableId)).toEqual([["200"]]);
    const taken = await reopen(await writeSnapshotFile(back.snapshotOf(first), back.blobs));
    expect(rowsOf(taken, tableId)).toEqual([["100"]]);
    expect(taken.snapshots).toEqual([]);
    // 開き直したブックをもう一度保存しても、時点のデータは変わらない
    const again = await reopen(await save(back));
    expect(rowsOf(await reopen(await writeSnapshotFile(again.snapshotOf(first), again.blobs)), tableId)).toEqual([["100"]]);
  });

  it("4. 変わっていない列のデータは、ZIP の中に1つだけ置く", async () => {
    const { wb, tableId } = book(["東京", "大阪"]);
    wb.pasteCells(tableId, 0, 1, [["1"], ["2"]]);
    const plain = await blobNames(await save(wb));
    await keep(wb);
    await keep(wb);
    expect(await blobNames(await save(wb))).toEqual(plain);
    // 1列だけ変えると、増えるのはその列のデータだけ
    wb.setCell(tableId, 0, wb.table(tableId).columns[1]!.meta.id, "9", false);
    const changed = await blobNames(await save(wb));
    expect(changed.length - plain.length).toBeGreaterThan(0);
    expect(changed.length - plain.length).toBeLessThanOrEqual(2);
  });

  it("5. 途中の時点を削除して保存すると、その時点だけが参照するデータが消える", async () => {
    const { wb, tableId, columnId } = book(["残す値"]);
    const first = await keep(wb);
    wb.setCell(tableId, 0, columnId, "消す値", false);
    const second = await keep(wb, "消すメモ");
    wb.setCell(tableId, 0, columnId, "今の値", false);
    const third = await keep(wb);
    wb.deleteSnapshot(second);
    const file = await save(wb);
    const all = await allText(file);
    expect(all).not.toContain("消す値");
    expect(all).not.toContain("消すメモ");
    expect(all).toContain("残す値");
    const back = await reopen(file);
    expect([first, second, third]).toEqual([1, 2, 3]);
    expect(back.snapshots.map((s) => s.number)).toEqual([1, 3]);
    expect(rowsOf(await reopen(await writeSnapshotFile(back.snapshotOf(first), back.blobs)), tableId)).toEqual([["残す値"]]);
    expect(rowsOf(back, tableId)).toEqual([["今の値"]]);
  });

  it("6. 履歴を含めずにコピーを保存すると、過去の時点にしかない値はどこにも残らない", async () => {
    const { wb, tableId, columnId } = book(["旧住所", "東京"]);
    await keep(wb, "引っ越し前");
    wb.setCell(tableId, 0, columnId, "新住所", false);
    const copy = await writeBluut({ tables: wb.tablesWithoutBlanks(true), constants: wb.constants });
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
    // 小さなテストデータで 65,536 個のエントリ（列 16,384 本 × 4 種類）を持つ時点を作る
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

  it("8. マクロが待たずに書き戻しても（writeBluutSync）、時点が残る", async () => {
    const { wb, tableId, columnId } = book(["100"]);
    const number = await keep(wb, "マクロの前");
    wb.setCell(tableId, 0, columnId, "200", false);
    const bytes = writeBluutSync(wb, { hash: contentNames() });
    const back = await reopen(new Blob([bytes]));
    expect(back.snapshots.map((s) => [s.number, s.memo])).toEqual([[1, "マクロの前"]]);
    expect(rowsOf(back, tableId)).toEqual([["200"]]);
    expect(rowsOf(await reopen(await writeSnapshotFile(back.snapshotOf(number), back.blobs)), tableId)).toEqual([["100"]]);
  });

  it("9. 履歴に残す・メモの変更・削除は、⌘Z で戻せて、保存していない変更になる", async () => {
    const { wb } = book(["1"]);
    wb.markSaved();
    const number = await keep(wb, "時点");
    expect(wb.contentChanged()).toBe(true);
    expect(wb.undo()).toBe(msg.history.addSnapshot);
    expect(wb.snapshots).toEqual([]);
    expect(wb.contentChanged()).toBe(false);
    wb.redo();
    expect(wb.snapshots.map((s) => [s.number, s.memo])).toEqual([[1, "時点"]]);

    wb.setSnapshotMemo(number, "  新しいメモ  ");
    expect(wb.snapshotOf(number).memo).toBe("新しいメモ");
    expect(wb.undo()).toBe(msg.history.editSnapshotMemo);
    expect(wb.snapshotOf(number).memo).toBe("時点");
    wb.redo();

    wb.deleteSnapshot(number);
    expect(wb.snapshots).toEqual([]);
    expect(wb.undo()).toBe(msg.history.deleteSnapshot);
    expect([wb.snapshotOf(number).number, wb.snapshotOf(number).memo]).toEqual([1, "新しいメモ"]);
    // 消してから元に戻した時点も、保存すれば内容ごと残る
    const back = await reopen(await save(wb));
    expect(back.snapshots.map((s) => [s.number, s.memo])).toEqual([[1, "新しいメモ"]]);
  });

  it("メモは空でも残せて、同じメモも残せる。空にするとファイルに書かない。長すぎると断り、何も変えない", async () => {
    const { wb } = book(["1"]);
    await keep(wb, "時点");
    expect(await keep(wb, "   ")).toBe(2);
    expect(await keep(wb, " 時点 ")).toBe(3);
    expect(wb.info().snapshots.map((s) => s.memo)).toEqual(["時点", "", "時点"]);
    wb.setSnapshotMemo(1, "");
    expect("memo" in wb.snapshotOf(1)).toBe(false);
    expect((await manifestOf(await save(wb))).snapshots.map((s: { memo?: string }) => s.memo ?? null)).toEqual([null, null, "時点"]);
    const undoLabel = wb.history.undoLabel;
    await expect(keep(wb, "あ".repeat(101))).rejects.toThrow(msg.workbook.snapshotMemoTooLong(100));
    expect(() => wb.setSnapshotMemo(3, "あ".repeat(101))).toThrow(msg.workbook.snapshotMemoTooLong(100));
    expect(wb.snapshots.map((s) => s.number)).toEqual([1, 2, 3]);
    expect(wb.snapshotOf(3).memo).toBe("時点");
    expect(wb.history.undoLabel).toBe(undoLabel);
  });

  it("番号は使い回さない：最後の時点やすべての時点を消しても、保存して開き直しても、元に戻しても続きから振る", async () => {
    const { wb } = book(["1"]);
    expect([await keep(wb), await keep(wb), await keep(wb)]).toEqual([1, 2, 3]);
    wb.deleteSnapshot(3);
    let back = await reopen(await save(wb));
    expect(back.snapshots.map((s) => s.number)).toEqual([1, 2]);
    expect(await keep(back)).toBe(4);
    back.deleteSnapshot(1);
    back.deleteSnapshot(2);
    back.deleteSnapshot(4);
    const empty = await save(back);
    expect((await manifestOf(empty)).nextSnapshotNumber).toBe(5);
    back = await reopen(empty);
    expect(back.snapshots).toEqual([]);
    expect(await keep(back, "次")).toBe(5);
    // 残したのを元に戻して、やり直すと同じ番号で戻る。元に戻したまま次を残しても、番号は下げない
    back.undo();
    expect(back.snapshots).toEqual([]);
    back.redo();
    expect(back.snapshots.map((s) => [s.number, s.memo])).toEqual([[5, "次"]]);
    back.undo();
    expect(await keep(back)).toBe(6);
  });

  it("番号が重なる・1より小さい時点のファイルは、理由を返して開かない", async () => {
    const { wb } = book(["1"]);
    await keep(wb);
    await keep(wb);
    const zip = await ZipReader.open(await save(wb));
    await expect(reopen(await rewriteManifest(zip, (m) => (m.snapshots![1]!.number = 1)))).rejects.toThrow(FileFormatError);
    await expect(reopen(await rewriteManifest(zip, (m) => (m.snapshots![0]!.number = 0)))).rejects.toThrow(FileFormatError);
  });

  it("時点のデータが不足するファイルは、理由を返して開かず、今のブックはそのまま", async () => {
    const { wb, tableId } = book(["1"]);
    await keep(wb, "時点");
    const zip = await ZipReader.open(await save(wb));
    const invalid = await rewriteManifest(zip, (m) => {
      m.snapshots![0]!.tables[0]!.columns[0]!.files!.null = "f".repeat(64);
    });
    const current = book(["今のブック"]);
    await expect(readBluutInto(current.wb, invalid)).rejects.toThrow(FileFormatError);
    expect(rowsOf(current.wb, tableId)).toEqual([["今のブック"]]);
    expect(current.wb.snapshots).toEqual([]);
  });
});
