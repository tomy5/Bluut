const test = require("node:test");
const assert = require("node:assert/strict");
const { newerVersion, releaseFor, prepareRestart } = require("./updates.cjs");

test("バージョンの3つの数値を左から比較し、同じバージョンや古いバージョンは更新対象にしない", () => {
  for (const [next, current] of [["10.0.0", "9.9.9"], ["0.10.0", "0.9.11"], ["0.7.12", "0.7.9"]]) {
    assert.equal(newerVersion(next, current), true);
    assert.equal(newerVersion(current, next), false);
    assert.equal(newerVersion(next, next), false);
  }
});

test("更新候補と現在のバージョンはどちらも3つの数値で構成する", () => {
  for (const bad of [null, 2, "", "2.0", "2.0.0.1", "v2.0.0", "2.0.0-beta", "2.0.0 ", "2.-1.0", "2..0"]) {
    assert.equal(newerVersion(bad, "1.0.0"), false, String(bad));
    assert.equal(newerVersion("3.0.0", bad), false, String(bad));
  }
});

const version = "0.8.0";
const current = "0.7.11";
function feed(name = "Bluut-Setup-x64.exe") {
  const asset = { name, state: "uploaded", size: 1234,
    browser_download_url: "https://github.com/tomy5/bluut/releases/download/v0.8.0/" + name };
  return { tag_name: "v" + version, draft: false, prerelease: false, assets: [asset] };
}

test("正式版で、現在より新しく、配布先と配布形式が一致するときだけ通知する", () => {
  const data = feed();
  assert.equal(releaseFor(data, current, "nsis").version, version);
  assert.equal(releaseFor(data, version, "nsis"), null);
  assert.equal(releaseFor(data, "0.9.0", "nsis"), null);
  assert.equal(releaseFor(data, current, "portable"), null);
  for (const invalid of [null, {}, { ...data, draft: true }, { ...data, prerelease: true },
    { ...data, tag_name: "v0.8.1" }, { ...data, assets: [] }]) {
    assert.equal(releaseFor(invalid, current, "nsis"), null);
  }
  for (const override of [{ size: 0 }, { state: "new" }, { browser_download_url: "https://example.org/x.exe" }]) {
    assert.equal(releaseFor({ ...data, assets: [{ ...data.assets[0], ...override }] }, current, "nsis"), null);
  }
});

function contents(executeJavaScript) {
  return { isDestroyed: () => false, executeJavaScript, win: { isDestroyed: () => false, isEnabled: () => true, setEnabled() {} } };
}

test("全ウィンドウが明示的に許可した場合だけ再起動できる", async () => {
  const checked = new Set();
  const windows = [1, 2].map((id) => contents(async () => { checked.add(id); return true; }));
  assert.equal(await prepareRestart(windows), true);
  assert.deepEqual(checked, new Set([1, 2]));
  assert.equal(await prepareRestart([]), false);
  for (const reply of [false, undefined, "true"]) {
    assert.equal(await prepareRestart([...windows, contents(async () => reply)]), false);
  }
});

test("応答の取得に失敗した場合や確認前・確認中に閉じた場合は再起動しない", async () => {
  const ready = contents(async () => true);
  const failed = contents(async () => { throw new Error("window closed"); });
  assert.equal(await prepareRestart([ready, failed]), false);
  assert.equal(await prepareRestart([{ ...ready, isDestroyed: () => true }]), false);
  let closed = false;
  const closing = contents(async () => { closed = true; return true; });
  closing.isDestroyed = () => closed;
  assert.equal(await prepareRestart([closing]), false);
});

const { EventEmitter } = require("node:events");
const { createUpdates } = require("./updates.cjs");

function setup(target = "nsis", response = feed()) {
  const updater = new EventEmitter();
  const log = [];
  updater.setFeedURL = options => log.push(options.url);
  const file = { url: "Bluut-Setup-x64.exe", size: 1234, sha512: Buffer.alloc(64).toString("base64") };
  const info = { version, files: [file] };
  updater.checkForUpdates = async () => ({ isUpdateAvailable: true, updateInfo: info });
  updater.downloadUpdate = async () => { log.push("download"); return ["setup.exe"]; };
  updater.quitAndInstall = () => log.push("install");
  const editor = { ...contents(async () => true), send: (_channel, data) => log.push(data.kind) };
  const editors = [editor];
  const updates = createUpdates({
    target, app: { getVersion: () => current }, getUpdater: () => updater,
    net: { fetch: async () => ({ ok: true, json: async () => response }) },
    shell: { openExternal: async href => log.push(href) },
    editors: () => [...editors], windowFor: wc => wc.win,
  });
  return { updates, updater, log, editors, info, file };
}

test("NSIS では一度だけ取得し、通常終了や未保存時には適用しない", async () => {
  const { updates, updater, log, editors } = setup();
  await Promise.all([updates.check(), updates.check()]);
  assert.deepEqual(log, ["https://github.com/tomy5/bluut/releases/download/v0.8.0/", "downloading", "download", "ready"]);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.autoDownload, false);
  editors.push(contents(async () => false));
  assert.equal(await updates.apply(), false);
  assert.ok(!log.includes("install"));
  editors.pop();
  assert.equal(await updates.apply(), true);
  assert.equal(log.at(-1), "install");
});

for (const [target, name] of [["mac", "Bluut-mac-arm64.zip"], ["portable", "Bluut-Portable-x64.exe"]]) {
  test(target + " は通知を押したときだけリリースページを開く", async () => {
    const { updates, log } = setup(target, feed(name));
    await updates.check();
    assert.deepEqual(log, ["manual"]);
    await updates.apply();
    assert.equal(log.at(-1), "https://github.com/tomy5/bluut/releases/tag/v0.8.0");
  });
}

test("更新情報の版やファイルが一致しなければダウンロードしない", async () => {
  for (const change of [
    ({info}) => info.version = "1.0.0", ({info}) => info.packages = {},
    ({file}) => file.url = "https://example.org/setup.exe", ({file}) => file.size++,
    ({file}) => file.sha512 = "", ({info}) => info.files.push({}),
  ]) {
    const ctx = setup();
    change(ctx);
    await ctx.updates.check();
    assert.equal(ctx.updates.status().kind, "manual");
    assert.ok(!ctx.log.includes("download"));
  }
});

test("取得失敗では再起動せず、手動の案内に切り替える", async () => {
  const { updates, updater, log } = setup();
  updater.downloadUpdate = async () => {
    assert.equal(await updates.apply(), false);
    throw new Error("download");
  };
  await updates.check();
  assert.equal(updates.status().kind, "manual");
  assert.ok(!log.includes("install"));
});

test("壊れたフィードは無視し、保存や起動を妨げない", async () => {
  const { updates, log } = setup("nsis", {});
  await updates.check();
  assert.equal(updates.status(), null);
  assert.deepEqual(log, []);
});

test("全員の再起動確認が終わるまで新しい編集を止め、拒否時は操作を戻す", async () => {
  const { updates, editors } = setup();
  await updates.check();
  let enabled = true;
  const win = { isEnabled: () => enabled, setEnabled: value => { enabled = value; }, isDestroyed: () => false };
  editors[0].win = win;
  let during;
  editors.push(contents(async () => {
    during = enabled;
    return false;
  }));
  assert.equal(await updates.apply(), false);
  assert.equal(during, false);
  assert.equal(enabled, true);
});

test("更新の適用に失敗したら操作を再開できる", async () => {
  const { updates, updater, editors } = setup();
  await updates.check();
  let enabled = true;
  editors[0].win.setEnabled = value => { enabled = value; };
  assert.equal(await updates.apply(), true);
  assert.equal(enabled, false);
  updater.emit("error", new Error("install failed"));
  assert.equal(enabled, true);
  assert.equal(updates.status().kind, "manual");
});

test("製品バージョンは Web のマニフェストでのみ指定する", () => {
  const { version } = require("../../web/package.json");
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const lock = require("../../web/package-lock.json");
  assert.equal(lock.version, version);
  assert.equal(lock.packages[""].version, version);
  const desktop = require("../package-lock.json");
  for (const manifest of [require("../package.json"), desktop, desktop.packages[""]]) {
    assert.equal(manifest.version, undefined);
  }
});
