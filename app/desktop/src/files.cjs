"use strict";

const fs = require("node:fs/promises");
const { constants } = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const WRITE = new Set([".bluut", ".csv", ".tsv", ".xlsx"]);
const READ = new Set([...WRITE, ".txt", ".xls", ".xlsm"]);
const MAX_CHUNK = 4 * 1024 * 1024;
// ウィンドウをまたいでも同じ保存先への同時書き込みは許可しない。
const writers = new Set();

function check(ok) {
  if (!ok) throw new Error("Invalid file operation");
}

async function inspect(file, allowLink = false) {
  try {
    const info = await fs.lstat(file, { bigint: true });
    check(info.isFile() || (allowLink && info.isSymbolicLink()));
    return info;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function unchanged(a, b) {
  if (!a || !b) return a === b;
  return a.dev === b.dev && a.ino === b.ino && a.ctimeNs === b.ctimeNs && a.mtimeNs === b.mtimeNs && a.size === b.size;
}

function version(info) {
  return info && {
    size: Number(info.size),
    lastModified: Number(info.mtimeMs),
    // ミリ秒単位の更新日時だけでは、同名ファイルへの差し替えを識別できない。
    identity: [info.dev, info.ino, info.ctimeNs, info.mtimeNs].join(":"),
  };
}

function createFiles() {
  const entries = new Map();
  let disposing;

  // レンダラーが渡せるのは、この窓で発行した ID だけ。処理順は ID ごとに保つ。
  async function run(id, operation) {
    const entry = entries.get(id);
    check(!disposing && entry && !entry.releasing);
    const result = entry.pending.then(() => operation(entry));
    entry.pending = result.catch(() => {});
    return result;
  }

  async function grant(input, saving = false) {
    check(typeof input === "string" && path.isAbsolute(input) && !input.includes("\0"));
    check(READ.has(path.extname(input).toLowerCase()) && !path.basename(input).includes(":") && !input.endsWith(path.sep));
    const dir = await fs.realpath(path.dirname(input));
    check((await fs.stat(dir)).isDirectory());
    let file = path.join(dir, path.basename(input));
    let selected = await inspect(file, true);
    if (selected?.isSymbolicLink()) {
      // 別名保存のダイアログではリンク先の上書きは承認されていない。
      if (saving) throw Object.assign(new Error("Save link"), { code: "BLUUT_SAVE_LINK" });
      try {
        const target = await fs.realpath(file);
        check(READ.has(path.extname(target).toLowerCase()) && !path.basename(target).includes(":"));
        const info = await inspect(target);
        check(info && unchanged(selected, await inspect(file, true)));
        check(unchanged(info, await fs.stat(file, { bigint: true })));
        // ID 発行後はリンクをたどり直さない。形式・書き込み権限・ロックも実ファイルにそろえる。
        file = target;
        selected = info;
      } catch {
        throw Object.assign(new Error("Invalid link"), { code: "BLUUT_BAD_LINK" });
      }
    }
    const name = path.basename(file);
    const ext = path.extname(name).toLowerCase();
    check(!disposing);
    const id = randomUUID();
    const key = process.platform === "win32" ? file.toLowerCase() : file;
    // 画面で保存先を再確認するまでは、選択時点のファイルだけを許可する。
    entries.set(id, { file, key, checked: selected, writable: WRITE.has(ext), pending: Promise.resolve(), tx: null });
    return saving ? { id, name, selectedVersion: version(selected) } : { id, name };
  }

  function stat(id, forSave = false) {
    return run(id, async entry => {
      const info = await inspect(entry.file);
      if (forSave) {
        entry.checked = info;
        if (!info) return null;
      }
      check(info);
      return version(info);
    });
  }

  function read(id, offset, length) {
    return run(id, async ({ file }) => {
      check(Number.isSafeInteger(offset) && offset >= 0 && Number.isSafeInteger(offset + length));
      check(Number.isInteger(length) && length >= 0 && length <= MAX_CHUNK);
      const info = await inspect(file);
      check(info);
      const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        check(unchanged(info, await handle.stat({ bigint: true })));
        const data = new Uint8Array(length);
        let total = 0;
        while (total < length) {
          const { bytesRead } = await handle.read(data, total, length - total, offset + total);
          if (!bytesRead) break;
          total += bytesRead;
        }
        return data.subarray(0, total);
      } finally {
        await handle.close();
      }
    });
  }

  function begin(id) {
    return run(id, async (entry) => {
      check(entry.writable && !writers.has(entry.key));
      writers.add(entry.key);
      try {
        const before = await inspect(entry.file);
        // 画面での最終確認と一時ファイル作成の間に起きた変更も検出する。
        check(unchanged(entry.checked, before));
        if (before) await fs.access(entry.file, constants.W_OK);
        const temp = path.join(path.dirname(entry.file), ".bluut-" + randomUUID() + ".tmp");
        const handle = await fs.open(temp, "wx", 0o600);
        entry.tx = { temp, handle, before };
      } catch (error) {
        writers.delete(entry.key);
        throw error;
      }
    });
  }

  async function discard(entry) {
    const tx = entry.tx;
    if (!tx) return;
    try {
      try {
        await tx.handle.close();
      } finally {
        await fs.rm(tx.temp, { force: true });
      }
    } finally {
      entry.tx = null;
      writers.delete(entry.key);
    }
  }

  function append(id, data) {
    return run(id, async (entry) => {
      check(entry.tx);
      try {
        check(data instanceof Uint8Array && data.byteLength <= MAX_CHUNK);
        await entry.tx.handle.writeFile(data);
      } catch (error) {
        // 途中で失敗したファイルを finish できないようにする。
        await discard(entry);
        throw error;
      }
    });
  }

  function finish(id) {
    return run(id, async (entry) => {
      const tx = entry.tx;
      check(tx);
      let written;
      let copied = false;
      try {
        if (tx.before) await tx.handle.chmod(Number(tx.before.mode & 0o777n));
        await tx.handle.sync();
        const temp = await tx.handle.stat({ bigint: true });
        await tx.handle.close();
        // Windows では最後の書き込み時刻が close 後に確定する。
        written = await inspect(tx.temp);
        check(written && written.dev === temp.dev && written.ino === temp.ino && written.size === temp.size);
        if (tx.before) {
          check(unchanged(tx.before, await inspect(entry.file)));
          await fs.rename(tx.temp, entry.file);
        } else {
          // 新規は存在確認と作成を分けない。同名が先に作られたら EEXIST で止める。
          try {
            await fs.link(tx.temp, entry.file);
          } catch (error) {
            // exFAT などハードリンクが使えない保存先でも、既存ファイルを置換しない。
            if (!["ENOTSUP", "EOPNOTSUPP", "EPERM", "ENOSYS"].includes(error.code)) throw error;
            await fs.copyFile(tx.temp, entry.file, constants.COPYFILE_EXCL);
            copied = true;
          }
        }
        entry.tx = null;
      } catch (error) {
        await discard(entry);
        throw error;
      }
      try {
        // 保存先への作成は確定済み。一時ファイルの削除に失敗しても書き込みを再試行させない。
        if (!tx.before) {
          try {
            await fs.unlink(tx.temp);
          } catch {
            await fs.rm(tx.temp, { force: true }).catch(() => console.warn("Bluut: temporary file cleanup failed"));
          }
        }
        // リンクの削除でも ctime が変わるため、後始末の後に保存結果を記録する。
        // 確定後の取得失敗や差し替えは保存失敗にせず、次回は再確認する。
        const current = await inspect(entry.file).catch(() => null);
        entry.checked = current && current.size === written.size &&
          (copied || (current.dev === written.dev && current.ino === written.ino && current.mtimeNs === written.mtimeNs))
          ? current : null;
        return version(entry.checked);
      } finally {
        writers.delete(entry.key);
      }
    });
  }

  // 新しい要求は即座に止め、受け付けた処理が完了してから一時ファイルと ID を捨てる。
  async function release(id) {
    const entry = entries.get(id);
    check(entry);
    entry.releasing ??= entry.pending.then(() => discard(entry)).finally(() => entries.delete(id));
    return entry.releasing;
  }

  function dispose() {
    disposing ??= Promise.all(Array.from(entries.keys(), release)).then(() => {});
    return disposing;
  }

  return { grant, stat, read, begin, append, finish, abort: (id) => run(id, discard), release, dispose };
}

// 保存ダイアログとは独立して、ファイル名を含まないディレクトリだけを記録する。
function openHistory(userData) {
  const settings = path.join(userData, "last-open-directory.json");
  async function directory() {
    try {
      const dir = JSON.parse(await fs.readFile(settings, "utf8"));
      if (typeof dir === "string" && path.isAbsolute(dir) && (await fs.stat(dir)).isDirectory()) {
        await fs.access(dir, constants.R_OK | constants.X_OK);
        return dir;
      }
    } catch {
      // 初回、移動済みのフォルダ、取り外したドライブなどでは OS に任せる。
    }
    return undefined;
  }
  async function open(files, file) {
    const handle = await files.grant(file);
    try {
      await files.stat(handle.id);
    } catch (error) {
      await files.release(handle.id);
      throw error;
    }
    try {
      await fs.writeFile(settings, JSON.stringify(path.dirname(file)), { mode: 0o600 });
    } catch {
      // 設定を保存できなくてもファイルは開ける。
    }
    return handle;
  }
  return { directory, open };
}

module.exports = { createFiles, openHistory };
