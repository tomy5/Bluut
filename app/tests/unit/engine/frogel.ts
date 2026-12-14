import { defaultContext } from "../../../src/engine/types/values";
import { Workbook } from "../../../src/engine/workbook";
import { type ZipReader, writeZip } from "../../../src/engine/io/zip";
import { type FileManifest, readFrogelInto } from "../../../src/engine/io/frogel/frogel";

export const text = (s: string) => new TextEncoder().encode(s);

/** 待たずに書くときのハッシュの代わり：同じ中身には同じ名前を付ける（Node の crypto は、エンジンのテストでは使えないため） */
export function contentNames(): (data: Uint8Array) => string {
  const names = new Map<string, string>();
  return (data) => {
    const key = Array.from(data).join(",");
    let name = names.get(key);
    if (!name) names.set(key, (name = (names.size + 1).toString(16).padStart(64, "0")));
    return name;
  };
}

export async function reopen(file: Blob): Promise<Workbook> {
  const back = new Workbook(defaultContext);
  await readFrogelInto(back, file);
  return back;
}

export const rowsOf = (wb: Workbook, tableId: string) => {
  const t = wb.table(tableId);
  return t.readRows(0, t.rowCount);
};

/** 正常なファイルの指定した項目だけを壊し、列データは元のまま残す。 */
export async function rewriteManifest(zip: ZipReader, change: (manifest: FileManifest) => void): Promise<Blob> {
  const manifest = JSON.parse(new TextDecoder().decode(await zip.read("manifest.json"))) as FileManifest;
  change(manifest);
  const entries: { name: string; data: Uint8Array }[] = [{ name: "manifest.json", data: text(JSON.stringify(manifest)) }];
  for (const name of zip.names()) if (name !== "manifest.json") entries.push({ name, data: await zip.read(name) });
  return writeZip(entries);
}
