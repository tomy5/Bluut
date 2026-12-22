const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, readdir, readFile, rm, stat, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { createFiles, openHistory } = require("./files.cjs");

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), "bluut-files-"));
  const files = createFiles();
  t.after(async () => {
    try {
      await files.dispose();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  return { dir, files };
}

test("開く場所は再起動後も残り、保存先や存在しないファイルで変わらない", async t => {
  const { dir, files } = await setup(t);
  const folder = await mkdtemp(join(dir, "売上 "));
  const source = join(folder, "明細.csv");
  await writeFile(source, "A,B");
  const history = openHistory(dir);
  assert.equal(await history.directory(), undefined);
  await history.open(files, source);
  assert.equal(await openHistory(dir).directory(), folder);
  await files.grant(join(dir, "別名.bluut"));
  await assert.rejects(history.open(files, join(dir, "なし.csv")));
  assert.equal(await history.directory(), folder);
  await rm(folder, { recursive: true });
  assert.equal(await history.directory(), undefined);
});

test("許可した形式の名前とIDだけを渡し、拡張子のないファイルや二重拡張子の偽装を拒否する", async (t) => {
  const { dir, files } = await setup(t);
  for (const ext of ["bluut", "csv", "tsv", "txt", "xlsx", "xls", "xlsm"]) {
    const name = "売上 12月." + ext;
    const path = join(dir, name);
    await writeFile(path, "data");
    const grant = await files.grant(path);
    assert.deepEqual(Object.keys(grant).sort(), ["id", "name"]);
    assert.equal(grant.name, name);
    if (["txt", "xls", "xlsm"].includes(ext)) await assert.rejects(files.begin(grant.id));
    assert.ok(grant.id && !String(grant.id).includes(dir));
  }
  for (const name of ["売上", "売上.csv.exe", "売上.html"]) {
    await assert.rejects(files.grant(join(dir, name)));
  }
});

test("別ウィンドウのIDやパスを渡しても、読み取り・書き込みはできない", async (t) => {
  const { dir, files } = await setup(t);
  const other = createFiles();
  t.after(() => other.dispose());
  const path = join(dir, "売上.csv");
  await writeFile(path, "東京");
  const { id } = await files.grant(path);
  await other.grant(join(dir, "別名.csv"));
  for (const key of [id, path]) {
    await assert.rejects(other.stat(key));
    await assert.rejects(other.read(key, 0, 1));
    await assert.rejects(other.begin(key));
  }
  assert.equal(await readFile(path, "utf8"), "東京");
});

test("ファイルの大きさと更新日時を取得し、4 MiB の境界をまたいでバイト単位で読める", async (t) => {
  const { dir, files } = await setup(t);
  const path = join(dir, "売上.bluut");
  const limit = 4 * 1024 * 1024;
  const bytes = new Uint8Array(limit + 2);
  bytes.set([0xff, 0x80, 0x00], limit - 1);
  await writeFile(path, bytes);
  const { id } = await files.grant(path);
  const info = await files.stat(id);
  assert.equal(info.size, bytes.length);
  assert.ok(Math.abs(info.lastModified - (await stat(path)).mtimeMs) < 1);
  const chunk = await files.read(id, 0, limit);
  assert.ok(chunk instanceof Uint8Array);
  assert.equal(chunk.length, limit);
  assert.equal(chunk.at(-1), 0xff);
  assert.deepEqual([...await files.read(id, limit, 2)], [0x80, 0]);
  for (const [offset, length] of [[-1, 1], [0.5, 1], [0, -1], [0, limit + 1]]) {
    await assert.rejects(files.read(id, offset, length));
  }
});

test("追記中は同じフォルダに一時ファイルを置き、完了時だけ元ファイルを置き換える", async (t) => {
  const { dir, files } = await setup(t);
  const path = join(dir, "表.bluut");
  await writeFile(path, "元の内容");
  const { id } = await files.grant(path);
  await files.begin(id);
  await files.append(id, Uint8Array.of(10, 20, 30).subarray(1));
  await files.append(id, Uint8Array.of(0, 255));
  assert.equal((await readdir(dir)).length, 2);
  assert.equal(await readFile(path, "utf8"), "元の内容");
  await files.finish(id);
  assert.deepEqual(await readdir(dir), ["表.bluut"]);
  assert.deepEqual([...await readFile(path)], [20, 30, 0, 255]);
  assert.deepEqual([...await files.read(id, 0, 4)], [20, 30, 0, 255]);
});

test("新規保存を中止すると空のファイルも残らず、同じIDで保存し直せる", async (t) => {
  const { dir, files } = await setup(t);
  const path = join(dir, "新規.tsv");
  const { id } = await files.grant(path);
  await files.begin(id);
  await files.append(id, Uint8Array.of(1));
  await files.abort(id);
  assert.deepEqual(await readdir(dir), []);
  await files.begin(id);
  await files.append(id, Uint8Array.of(2));
  await files.finish(id);
  assert.deepEqual([...await readFile(path)], [2]);
});

test("書き込み中にウィンドウを閉じても元の内容を保ち、一時ファイルと権限を残さない", async (t) => {
  const { dir, files } = await setup(t);
  const path = join(dir, "表.csv");
  await writeFile(path, "変更前");
  const { id } = await files.grant(path);
  await files.begin(id);
  await files.append(id, Uint8Array.of(1));
  await files.dispose();
  assert.deepEqual(await readdir(dir), ["表.csv"]);
  assert.equal(await readFile(path, "utf8"), "変更前");
  await assert.rejects(files.read(id, 0, 1));
});

test("別ウィンドウからの二重保存を防ぎ、保存中に外部で更新されたデータを守る", async (t) => {
  const { dir, files } = await setup(t);
  const other = createFiles();
  t.after(() => other.dispose());
  const path = join(dir, "売上.xlsx");
  await writeFile(path, "旧");
  const { id } = await files.grant(path);
  const second = await other.grant(path);
  await files.begin(id);
  await assert.rejects(files.begin(id));
  await assert.rejects(other.begin(second.id));
  await files.append(id, Uint8Array.of(1));
  await writeFile(path, "外部で編集");
  await assert.rejects(files.finish(id));
  assert.equal(await readFile(path, "utf8"), "外部で編集");
  assert.deepEqual(await readdir(dir), ["売上.xlsx"]);
  await assert.rejects(other.begin(second.id));
  await other.stat(second.id, true);
  await other.begin(second.id);
  await other.abort(second.id);
});

test("4 MiB を超える追記を拒否し、直前に書いた分も破棄して元のファイルを守る", async (t) => {
  const { dir, files } = await setup(t);
  const path = join(dir, "表.bluut");
  await writeFile(path, "元の内容");
  const { id } = await files.grant(path);
  await files.begin(id);
  const bytes = new Uint8Array(4 * 1024 * 1024 + 1);
  await files.append(id, bytes.subarray(1));
  await assert.rejects(files.append(id, bytes));
  await assert.rejects(files.finish(id));
  assert.deepEqual(await readdir(dir), ["表.bluut"]);
  assert.equal(await readFile(path, "utf8"), "元の内容");
});

test("新規保存先に同名ファイルが出現したら書き込み開始前でも確定前でも上書きしない", async (t) => {
  const { dir, files } = await setup(t);
  const path = join(dir, "新版.bluut");
  const first = await files.grant(path);
  const second = await files.grant(path);
  await files.begin(first.id);
  await files.append(first.id, Uint8Array.of(1));
  await writeFile(path, "他のアプリ");
  await assert.rejects(files.finish(first.id));
  await assert.rejects(files.begin(second.id));
  assert.equal(await readFile(path, "utf8"), "他のアプリ");
  assert.deepEqual(await readdir(dir), ["新版.bluut"]);
});

test("新規保存先に現れたファイルの状態を確認し直してからなら上書きできる", async (t) => {
  const { dir, files } = await setup(t);
  const path = join(dir, "新版.bluut");
  const { id } = await files.grant(path);
  assert.equal(await files.stat(id, true), null);
  await writeFile(path, "ABC");
  assert.equal((await files.stat(id, true)).size, 3);
  await files.begin(id);
  await files.append(id, Uint8Array.of(1));
  await files.finish(id);
  assert.deepEqual([...await readFile(path)], [1]);
});

test("保存先の選択から確定までの状態を引き継ぎ、別のウィンドウで開き直せる", async t => {
  const { dir, files } = await setup(t);
  const path = join(dir, "新規.csv");
  const target = await files.grant(path, true);
  assert.equal(target.selectedVersion, null);
  assert.equal(await files.stat(target.id, true), null);
  const data = Buffer.from("品名,数量\n本,3\n");
  await files.begin(target.id);
  await files.append(target.id, data);
  await files.finish(target.id);
  const next = createFiles();
  t.after(() => next.dispose());
  const saved = await next.grant(path, true);
  const info = await next.stat(saved.id);
  assert.deepEqual(saved.selectedVersion, info);
  assert.deepEqual(Buffer.from(await next.read(saved.id, 0, info.size)), data);
  await next.stat(saved.id, true);
  await writeFile(path, "確認直後の外部変更");
  await assert.rejects(next.begin(saved.id));
  assert.equal(await readFile(path, "utf8"), "確認直後の外部変更");
});

for (const copy of [false, true]) {
  test(`新規保存確定後の一時ファイル削除失敗は保存結果を変えない（${copy ? "コピー" : "リンク"}）`, async t => {
    const { dir, files } = await setup(t);
    const fs = require("node:fs/promises");
    const path = join(dir, "data.csv");
    const { id } = await files.grant(path, true);
    if (copy) t.mock.method(fs, "link", async () => { throw Object.assign(new Error(), { code: "ENOTSUP" }); });
    const unlink = t.mock.method(fs, "unlink", async () => { throw Object.assign(new Error(), { code: "EBUSY" }); });
    await files.begin(id);
    await files.append(id, Buffer.from("first"));
    await files.finish(id);
    assert.equal(unlink.mock.callCount(), 1);
    assert.equal(await readFile(path, "utf8"), "first");
    assert.deepEqual(await readdir(dir), ["data.csv"]);
    await files.begin(id);
    await files.append(id, Buffer.from("next"));
    await files.finish(id);
    assert.equal(await readFile(path, "utf8"), "next");
  });
}

test("ファイルIDの解放は受付済みの読み取りを待ち、以後の要求を拒否する", async t => {
  const { dir, files } = await setup(t);
  const path = join(dir, "原本.csv");
  await writeFile(path, "ABC");
  const { id } = await files.grant(path);
  const read = files.read(id, 0, 3);
  const released = files.release(id);
  await assert.rejects(files.stat(id));
  assert.equal(Buffer.from(await read).toString(), "ABC");
  await released;
  await assert.rejects(files.begin(id));
});

test("途中で解放しても保存先を変えず一時ファイルと書込ロックを取り除く", async t => {
  const { dir, files } = await setup(t);
  const path = join(dir, "原本.csv");
  await writeFile(path, "ABC");
  const { id } = await files.grant(path);
  await files.begin(id);
  await files.append(id, Uint8Array.of(1));
  await files.release(id);
  await assert.rejects(files.finish(id));
  assert.equal(await readFile(path, "utf8"), "ABC");
  assert.deepEqual(await readdir(dir), ["原本.csv"]);
  const next = await files.grant(path);
  await files.begin(next.id);
  await files.abort(next.id);
});

test("同じ更新日時・サイズで入れ替わった保存先を選択時、保存後、書き込み中に識別する", async t => {
  const { dir, files } = await setup(t);
  const { rename, utimes } = require("node:fs/promises");
  const path = join(dir, "保存.csv");
  const other = join(dir, "差替.csv");
  const replace = async modified => {
    await writeFile(other, "new");
    const time = new Date(modified);
    await utimes(other, time, time);
    await rename(other, path);
  };
  await writeFile(path, "old");
  await utimes(path, 1700000000, 1700000000);
  const target = await files.grant(path, true);
  const before = await files.stat(target.id);
  await replace(before.lastModified);
  const changed = await files.stat(target.id, true);
  assert.equal(before.lastModified, changed.lastModified);
  assert.equal(before.size, changed.size);
  assert.notEqual(before.identity, changed.identity);
  assert.deepEqual(target.selectedVersion, before);
  await files.begin(target.id);
  await files.append(target.id, Buffer.from("own"));
  const written = await files.finish(target.id);
  assert.deepEqual(written, await files.stat(target.id));
  await replace(written.lastModified);
  await assert.rejects(files.begin(target.id));
  const confirmed = await files.stat(target.id, true);
  await files.begin(target.id);
  await files.append(target.id, Buffer.from("own"));
  await replace(confirmed.lastModified);
  await assert.rejects(files.finish(target.id));
  assert.equal(await readFile(path, "utf8"), "new");
});

async function linkFile(t, target, link) {
  try {
    await require("node:fs/promises").symlink(target, link, "file");
    return true;
  } catch (error) {
    if (process.platform !== "win32" || error.code !== "EPERM") throw error;
    t.skip("シンボリックリンクの作成権限がありません");
    return false;
  }
}

test("リンク選択時の実ファイルに名前・形式・読み書き・変更検出を固定する", async t => {
  const { dir, files } = await setup(t);
  const { readlink } = require("node:fs/promises");
  const target = join(dir, "data.tsv");
  const alias = join(dir, "alias.csv");
  const other = join(dir, "other.csv");
  await writeFile(target, "one");
  await writeFile(other, "two");
  if (!await linkFile(t, "data.tsv", alias)) return;
  const { id, name } = await openHistory(dir).open(files, alias);
  assert.equal(name, "data.tsv");
  const original = await files.stat(id);
  const direct = await files.grant(target);
  await files.begin(id);
  await assert.rejects(files.begin(direct.id));
  await files.append(id, Buffer.from("saved"));
  const saved = await files.finish(id);
  assert.notEqual(saved.identity, original.identity);
  assert.equal(await readlink(alias), "data.tsv");
  assert.equal(await readFile(target, "utf8"), "saved");
  await rm(alias);
  await linkFile(t, "other.csv", alias);
  assert.deepEqual(await files.stat(id), saved);
  assert.equal(Buffer.from(await files.read(id, 0, 5)).toString(), "saved");
  await files.begin(id);
  await files.append(id, Buffer.from("final"));
  const final = await files.finish(id);
  assert.equal(await readFile(target, "utf8"), "final");
  assert.equal(await readFile(alias, "utf8"), "two");
  await writeFile(target, "changed");
  assert.notDeepEqual(await files.stat(id), final);
  await assert.rejects(files.begin(id));
  await rm(target);
  await linkFile(t, "other.csv", target);
  await assert.rejects(files.stat(id, true));
  await assert.rejects(files.read(id, 0, 1));
  await assert.rejects(files.begin(id));
  assert.equal(await readFile(other, "utf8"), "two");
});

test("無効なリンク・非対応の実ファイル・リンクを指定した別名保存を拒否する", async t => {
  const { dir, files } = await setup(t);
  await writeFile(join(dir, "data.exe"), "bad");
  const alias = join(dir, "link.csv");
  for (const dest of ["missing.csv", "data.exe", "link.csv", "."]) {
    if (!await linkFile(t, dest, alias)) return;
    await assert.rejects(files.grant(alias), { code: "BLUUT_BAD_LINK" });
    await rm(alias);
  }
  await writeFile(join(dir, "source.xls"), "xls");
  await linkFile(t, "source.xls", alias);
  const handle = await files.grant(alias);
  await assert.rejects(files.begin(handle.id));
  await assert.rejects(files.grant(alias, true), { code: "BLUUT_SAVE_LINK" });
});
