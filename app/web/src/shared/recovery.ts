// 画面と計算 Worker が共有する復旧用ストア。通常の保存先やアクセス権は保持しない。
export type RecoveryDraft = { index: number; name: string; source: string };
type Point = { row: number; col: number };
export type RecoveryMeta = {
  name: string; rows: number; time: number; generation: string;
  view?: {
    tableId: string; transposed: boolean; scroll: { x: number; y: number };
    revealSelection?: boolean;
    selection: { anchor: Point; focus: Point; axis?: "row" | "column" };
  };
  draft?: RecoveryDraft;
};
export type RecoveryCandidate = { id: string; current: RecoveryMeta; previous?: RecoveryMeta };
export type RecoveryPart = { readonly crc: number; readonly size: number; readonly method: number; readonly body: Uint8Array };
type Version = { meta: RecoveryMeta; manifest: Uint8Array; parts: string[] };
type RecordPair = { current: Version; previous?: Version };
export const RETENTION = 7 * 86400_000;
const stores = ["books", "parts", "settings"];

// 設定や位置情報の破損を、ブックを切り替える前に検出する。
function validMeta(meta: RecoveryMeta) {
  const { draft, view } = meta;
  return typeof meta.name === "string" && Number.isFinite(meta.time) && Number.isSafeInteger(meta.rows)
    && (!draft || (Number.isInteger(draft.index) && typeof draft.name === "string" && typeof draft.source === "string"))
    && (!view || (typeof view.tableId === "string" && typeof view.transposed === "boolean"
      && Number.isFinite(view.scroll?.x) && Number.isFinite(view.scroll?.y)
      && [view.selection?.anchor, view.selection?.focus].every(p => Number.isSafeInteger(p?.row) && Number.isSafeInteger(p?.col))));
}

// Worker には画面から設置先の接頭辞付きのキーを渡す。
function openStore(key: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("bluut-recovery-v1" + key.split("|")[0], 1);
    request.onupgradeneeded = () => {
      for (const name of stores) request.result.createObjectStore(name);
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function transaction<T>(key: string, mode: IDBTransactionMode,
  action: (tx: IDBTransaction, finish: (result: T) => void) => void): Promise<T> {
  const db = await openStore(key);
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      let value: T;
      tx.oncomplete = () => resolve(value);
      tx.onabort = () => reject(tx.error ?? new Error("Recovery transaction aborted"));
      try { action(tx, result => { value = result; }); }
      catch (error) { tx.abort(); reject(error); }
    });
  } finally { db.close(); }
}

// 無効化の前に開始した圧縮結果は、再度有効にした後でも書き込ませない。
export function recoverySetting(scope: string): Promise<string | null> {
  return transaction(scope, "readonly", (tx, finish) => {
    const request = tx.objectStore("settings").get("generation");
    request.onsuccess = () => finish(request.result === undefined ? "initial" : request.result);
  });
}
export function setRecoverySetting(scope: string, generation: string | null): Promise<void> {
  return transaction(scope, "readwrite", tx => {
    tx.objectStore("settings").put(generation, "generation");
    if (!generation) {
      tx.objectStore("books").clear();
      tx.objectStore("parts").clear();
    }
  });
}

export function writeRecovery(key: string, meta: RecoveryMeta, manifest: Uint8Array,
  parts: ReadonlyMap<string, RecoveryPart>): Promise<void> {
  return transaction(key, "readwrite", tx => {
    const books = tx.objectStore("books"), data = tx.objectStore("parts");
    const generation = tx.objectStore("settings").get("generation");
    const request = books.get(key);
    request.onsuccess = () => {
      if ((generation.result === undefined ? "initial" : generation.result) !== meta.generation) {
        tx.abort();
        return;
      }
      const old: RecordPair | undefined = request.result;
      const previous = old?.current && old.current.meta.time > Date.now() - RETENTION ? old.current : undefined;
      const current: Version = { meta, manifest, parts: [...parts.keys()] };
      // 部品名は内容のハッシュ。世代間で重複している列を再度複製しない。
      const known = new Set([...(old?.current.parts ?? []), ...(old?.previous?.parts ?? [])]);
      const retained = new Set(previous?.parts);
      for (const [name, part] of parts) if (!known.has(name)) data.put(part, [key, name]);
      for (const name of known) if (!parts.has(name) && !retained.has(name)) data.delete([key, name]);
      books.put({ current, previous }, key);
    };
  });
}

export function readRecovery(key: string, previous: boolean): Promise<{
  meta: RecoveryMeta; manifest: Uint8Array; parts: Map<string, RecoveryPart>;
}> {
  return transaction(key, "readonly", (tx, finish) => {
    const request = tx.objectStore("books").get(key);
    request.onsuccess = () => {
      const version: Version | undefined = request.result?.[previous ? "previous" : "current"];
      if (!version || !version.meta || !validMeta(version.meta) || version.meta.time <= Date.now() - RETENTION) { tx.abort(); return; }
      const parts = new Map<string, RecoveryPart>();
      for (const name of version.parts) {
        const part = tx.objectStore("parts").get([key, name]);
        part.onsuccess = () => {
          if (!part.result) tx.abort();
          else parts.set(name, part.result);
        };
      }
      finish({ meta: version.meta, manifest: version.manifest, parts });
    };
  });
}

function remove(tx: IDBTransaction, key: string) {
  tx.objectStore("books").delete(key);
  tx.objectStore("parts").delete(IDBKeyRange.bound([key], [key, []]));
}

export function deleteRecovery(key: string): Promise<void> {
  return transaction(key, "readwrite", tx => remove(tx, key));
}

export function listRecovery(scope: string): Promise<RecoveryCandidate[]> {
  return transaction(scope, "readwrite", (tx, finish) => {
    const request = tx.objectStore("books").openCursor();
    const result: RecoveryCandidate[] = [];
    const cutoff = Date.now() - RETENTION;
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) { finish(result.sort((a, b) => b.current.time - a.current.time)); return; }
      const id = String(cursor.key);
      const pair: RecordPair = cursor.value;
      // 最新の見出しが壊れていても前回分は残す。圧縮内容の検証は実際に開くときに行う。
      const versions = [pair.current, pair.previous];
      const [current, previous] = versions.filter((v): v is Version =>
        !!v?.meta && validMeta(v.meta) && v.meta.time > cutoff && Array.isArray(v.parts));
      if (!current) remove(tx, id);
      else {
        if (current !== pair.current || previous !== pair.previous) {
          const keep = new Set(current.parts);
          for (const v of versions) {
            if (!Array.isArray(v?.parts)) continue;
            for (const name of v.parts) if (!keep.has(name)) tx.objectStore("parts").delete([id, name]);
          }
          cursor.update({ current });
        }
        result.push({ id, current: current.meta, ...(previous && { previous: previous.meta }) });
      }
      cursor.continue();
    };
  });
}
