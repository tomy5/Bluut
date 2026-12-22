import type { FileHandle, LocalFileAccess, OpenedFile } from "./fileAccess";
import { msg } from "../../shared/i18n";
import { type FileVersion, FileWriteError, sameVersion } from "./localFile";

export type DesktopHandle = { name: string; id: string; selectedVersion?: FileVersion | null };
type FileInfo = FileVersion & { identity: string };
type Selection = DesktopHandle | { error: "BLUUT_BAD_LINK" | "BLUUT_SAVE_LINK" } | null;
function selectedFile(result: Selection): DesktopHandle | null {
  if (result && "error" in result) throw new Error(result.error === "BLUUT_SAVE_LINK" ? msg.files.saveLink : msg.files.invalidLink);
  return result;
}

type Bridge = {
  open(): Promise<Selection>;
  drop(): Promise<Selection>;
  launch(): Promise<Selection>;
  save(name: string): Promise<Selection>;
  stat(id: string): Promise<FileInfo>;
  stat(id: string, forSave: true): Promise<FileInfo | null>;
  read(id: string, offset: number, length: number): Promise<Uint8Array<ArrayBuffer>>;
  begin(id: string): Promise<void>;
  append(id: string, bytes: Uint8Array): Promise<void>;
  finish(id: string): Promise<FileInfo | null>;
  abort(id: string): Promise<void>;
  release(id: string): Promise<void>;
};

declare global {
  interface Window { bluutFiles?: Bridge }
}

// 一度の IPC で大きなブックを丸ごと複製しない。
const chunk = 4 * 1024 * 1024;
export function desktopAccess(api: Bridge, download: LocalFileAccess["download"]): LocalFileAccess {
  // 大きなファイルでは IPC を複数回使う。読み書きの途中で保存先が替わっても、最後の通信まで ID は有効。
  const active = new Map<string, { count: number; release: boolean }>();
  function release(handle: FileHandle) {
    if (!("id" in handle)) return;
    const task = active.get(handle.id);
    if (task) task.release = true;
    else void api.release(handle.id).catch(() => console.error("Bluut: file release failed"));
  }
  async function using<T>(handle: DesktopHandle, task: () => Promise<T>): Promise<T> {
    const state = active.get(handle.id) ?? { count: 0, release: false };
    active.set(handle.id, state);
    state.count++;
    try {
      return await task();
    } finally {
      if (--state.count === 0) {
        active.delete(handle.id);
        if (state.release) release(handle);
      }
    }
  }

  async function getFile({ id, name }: DesktopHandle, previous?: FileVersion): Promise<File | null> {
    const info = await api.stat(id);
    if (previous && sameVersion(info, previous)) return null;
    const parts: Blob[] = [];
    for (let offset = 0; offset < info.size; offset += chunk) {
      const length = Math.min(info.size - offset, chunk);
      const bytes = await api.read(id, offset, length);
      if (bytes.byteLength !== length) throw new Error(msg.app.cannotOpen(name));
      parts.push(new Blob([bytes]));
    }
    const end = await api.stat(id);
    if (!sameVersion(end, info)) throw new Error(msg.app.cannotOpen(name));
    return Object.assign(new File(parts, name, { lastModified: info.lastModified }), { identity: info.identity });
  }
  async function open(result: Selection): Promise<OpenedFile | null> {
    const handle = selectedFile(result);
    if (!handle) return null;
    try {
      const file = await getFile(handle);
      return file && { file, handle };
    } catch (error) {
      release(handle);
      throw error;
    }
  }
  return {
    canWriteInPlace: true,
    release,
    download,
    pickToOpen: async () => open(await api.open()),
    pickToSave: async (name) => selectedFile(await api.save(name)),
    async fromDrop(data) {
      const file = data.files[0];
      const handle = await api.drop();
      return handle ? open(handle) : file ? { file, handle: null } : null;
    },
    async onLaunch(consume) {
      const opened = await open(await api.launch());
      if (opened) consume(opened);
    },
    async read(handle: FileHandle, previous?: FileVersion) {
      return "id" in handle ? using(handle, () => getFile(handle, previous)).catch(() => null) : null;
    },
    async version(handle) {
      if (!("id" in handle)) throw new FileWriteError(msg.files.noPermission(handle.name));
      try {
        return await api.stat(handle.id, true);
      } catch (error) {
        throw new FileWriteError(msg.files.writeFailed(handle.name, String(error)));
      }
    },
    async write(handle, data) {
      if (!("id" in handle)) throw new Error(msg.files.noPermission(handle.name));
      return using(handle, async () => {
        const { id, name } = handle;
        try {
          await api.begin(id);
          try {
            for (let offset = 0; offset < data.size; offset += chunk) {
              await api.append(id, new Uint8Array(await data.slice(offset, offset + chunk).arrayBuffer()));
            }
            return await api.finish(id);
          } catch (error) {
            await api.abort(id).catch(() => {});
            throw error;
          }
        } catch (error) {
          throw new FileWriteError(msg.files.writeFailed(name, String(error)));
        }
      });
    },
  };
}
