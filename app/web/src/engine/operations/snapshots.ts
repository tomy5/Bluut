import { msg } from "../../shared/i18n";
import type { SnapshotInfo } from "../../shared/protocol";
import type { FileSnapshot, PackedBook } from "../io/bluut/bluut";
import { MAX_ZIP_ENTRIES, type PackedBlob } from "../io/zip";
import { EditError } from "./steps";

/** ZIP の1項目に足される大きさ（見出しと目次。名前は blobs/ と SHA-256 の16進） */
const ZIP_ENTRY_OVERHEAD = 30 + 46 + 2 * 70;
/** ZIP64 を使わないので、ファイルは 4GB 未満（manifest の分を少し残す） */
const ZIP_MAX_BYTES = 0xffffffff - 64 * 1024 * 1024;

export function snapshotInfo(s: FileSnapshot): SnapshotInfo {
  return { number: s.number, memo: s.memo ?? "", createdAt: s.createdAt, appVersion: s.appVersion };
}

/** 時点が参照するデータの名前（重なりなし） */
function snapshotBlobNames(snapshots: readonly FileSnapshot[]): Set<string> {
  const names = new Set<string>();
  for (const s of snapshots) for (const t of s.tables) for (const c of t.columns) for (const h of Object.values(c.files ?? {})) names.add(h);
  return names;
}

/** 履歴が参照するデータの、圧縮した大きさの合計 */
export function snapshotBytes(snapshots: readonly FileSnapshot[], blobs: ReadonlyMap<string, PackedBlob>): number {
  let bytes = 0;
  for (const name of snapshotBlobNames(snapshots)) bytes += blobs.get(name)?.body.length ?? 0;
  return bytes;
}

/** 既存の履歴とデータが重なる部分は一度だけ数え、ZIP の上限を超える前に止める。 */
export function checkSnapshotSize(snapshots: readonly FileSnapshot[], blobs: ReadonlyMap<string, PackedBlob>, book: PackedBook): void {
  const names = snapshotBlobNames(snapshots);
  if (names.size + 1 > MAX_ZIP_ENTRIES) throw new EditError(msg.workbook.snapshotTooManyEntries);
  let bytes = 0;
  for (const n of names) bytes += (blobs.get(n) ?? book.blobs.get(n))!.body.length + ZIP_ENTRY_OVERHEAD;
  if (bytes > ZIP_MAX_BYTES) throw new EditError(msg.workbook.snapshotTooLarge);
}
