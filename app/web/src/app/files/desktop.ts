import type { FileHandle, LocalFileAccess, OpenedFile } from "./fileAccess";
import { msg } from "../../shared/i18n";
import { FileWriteError } from "./localFile";

export type DesktopHandle = { name: string; id: string; selectedModified?: number | null };
type FileInfo = { size: number; lastModified: number };
type Bridge = {
  open(): Promise<DesktopHandle | null>;
  drop(): Promise<DesktopHandle | null>;
  launch(): Promise<DesktopHandle | null>;
  save(name: string): Promise<DesktopHandle | null>;
  stat(id: string): Promise<FileInfo>;
  stat(id: string, forSave: true): Promise<FileInfo | null>;
  read(id: string, offset: number, length: number): Promise<Uint8Array<ArrayBuffer>>;
  begin(id: string): Promise<void>;
  append(id: string, bytes: Uint8Array): Promise<void>;
  finish(id: string): Promise<void>;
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

  async function getFile({ id, name }: DesktopHandle, previous?: number): Promise<File | null> {
    const info = await api.stat(id);
    if (info.lastModified === previous) return null;
    const parts: Blob[] = [];
    for (let offset = 0; offset < info.size; offset += chunk) {
      const length = Math.min(info.size - offset, chunk);
      const bytes = await api.read(id, offset, length);
      if (bytes.byteLength !== length) throw new Error(msg.app.cannotOpen(name));
      parts.push(new Blob([bytes]));
    }
    const end = await api.stat(id);
    if (end.size !== info.size || end.lastModified !== info.lastModified) throw new Error(msg.app.cannotOpen(name));
    return new File(parts, name, { lastModified: info.lastModified });
  }
  async function open(handle: DesktopHandle | null): Promise<OpenedFile | null> {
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
    pickToSave: (name) => api.save(name),
    async fromDrop(data) {
      const file = data.files[0];
      const handle = await api.drop();
      if (file) return { file, handle };
      return open(handle);
    },
    async onLaunch(consume) {
      const opened = await open(await api.launch());
      if (opened) consume(opened);
    },
    async read(handle: FileHandle, previous?: number) {
      return "id" in handle ? using(handle, () => getFile(handle, previous)).catch(() => null) : null;
    },
    async lastModified(handle) {
      if (!("id" in handle)) throw new FileWriteError(msg.files.noPermission(handle.name));
      try {
        return (await api.stat(handle.id, true))?.lastModified ?? null;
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
            await api.finish(id);
          } catch (error) {
            await api.abort(id).catch(() => {});
            throw error;
          }
        } catch (error) {
          throw new FileWriteError(msg.files.writeFailed(name, String(error)));
        }
        // 書き込み完了後に更新日時を読めなくても、書き込みの失敗にはしない。
        return this.lastModified(handle).catch(() => null);
      });
    },
  };
}
