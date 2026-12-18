"use strict";

const releases = "https://github.com/tomy5/bluut/releases";
const assets = {
  mac: "Bluut-mac-arm64.zip",
  portable: "Bluut-Portable-x64.exe",
  nsis: "Bluut-Setup-x64.exe",
};
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function newerVersion(version, current) {
  for (const v of [version, current]) {
    if (typeof v !== "string" || !versionPattern.test(v) || !v.split(".").every(n => Number.isSafeInteger(Number(n)))) return false;
  }
  const next = version.split(".").map(Number);
  const installed = current.split(".").map(Number);
  const index = next.findIndex((n, i) => n !== installed[i]);
  return index >= 0 && next[index] > installed[index];
}

function releaseFor(json, current, target) {
  const tag = json?.tag_name;
  if (json?.draft !== false || json.prerelease !== false || !Array.isArray(json.assets) ||
      typeof tag !== "string" || !tag.startsWith("v") || !newerVersion(tag.slice(1), current)) return null;
  const base = releases + "/download/" + tag + "/";
  const asset = json.assets.find(a => a?.name === assets[target] && a.state === "uploaded" &&
    a.browser_download_url === base + assets[target] && Number.isSafeInteger(a.size) && a.size > 0);
  if (!asset) return null;
  return { version: tag.slice(1), base, asset };
}

async function downloadInstaller(updater, { version, base, asset }, notify) {
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.disableDifferentialDownload = true;
  updater.allowPrerelease = false;
  updater.allowDowngrade = false;
  updater.on("error", () => notify("manual", version));
  updater.setFeedURL({ provider: "generic", url: base });
  const result = await updater.checkForUpdates();
  const info = result?.updateInfo;
  const file = info?.files?.[0];
  // 公開タグにあるインストーラーだけを取得する。別の URL や追加パッケージは許可しない。
  if (!result?.isUpdateAvailable || info?.version !== version || info.packages ||
      info.files?.length !== 1 || file?.url !== asset.name || file.size !== asset.size || file.sha2 ||
      !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512) || file.isAdminRightsRequired) {
    return notify("manual", version);
  }
  notify("downloading", version);
  const paths = await updater.downloadUpdate();
  notify(paths?.length === 1 ? "ready" : "manual", version);
}

async function prepareRestart(windows) {
  if (!windows.length) return false;
  let timer;
  try {
    const checks = windows.map(async wc => !wc.isDestroyed() &&
      (await wc.executeJavaScript("window.bluutCanRestart?.() === true")) === true && !wc.isDestroyed());
    return await Promise.race([
      Promise.all(checks).then(values => values.every(Boolean)),
      new Promise(resolve => { timer = setTimeout(() => resolve(false), 3000); }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function createUpdates({ app, getUpdater, net, shell, target, editors, windowFor }) {
  let updater;
  let state = null;
  let restarting = false;
  let started = false;
  function notify(kind, version) {
    state = { kind, version };
    for (const wc of editors()) if (!wc.isDestroyed()) wc.send("bluut:update", state);
  }
  async function check() {
    if (started) return;
    started = true;
    let release;
    try {
      const response = await net.fetch("https://api.github.com/repos/tomy5/bluut/releases/latest", {
        credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) return;
      release = releaseFor(await response.json(), app.getVersion(), target);
      if (!release) return;
      if (target !== "nsis") return notify("manual", release.version);
      updater = getUpdater();
      await downloadInstaller(updater, release, notify);
    } catch {
      // 起動を妨げず、配布先が確定している場合だけ手動更新を案内する。
      if (release && state?.kind !== "manual") notify("manual", release.version);
    }
  }

  async function apply() {
    if (state?.kind === "manual") {
      await shell.openExternal(releases + "/tag/v" + state.version);
      return true;
    }
    if (state?.kind !== "ready" || restarting) return false;
    restarting = true;
    const windows = editors();
    // Windows インストーラー版だけ。先に確認が済んだ窓でも下書きを始められないようにする。
    const locked = [];
    const unlock = () => {
      for (const win of locked) if (!win.isDestroyed()) win.setEnabled(true);
      restarting = false;
    };
    let installing = false;
    try {
      for (const wc of windows) {
        const win = !wc.isDestroyed() && windowFor(wc);
        if (!win || win.isDestroyed() || !win.isEnabled()) return false;
        win.setEnabled(false);
        locked.push(win);
      }
      if (!await prepareRestart(windows)) return false;
      const current = editors();
      if (state.kind !== "ready" || current.length !== windows.length ||
          current.some(wc => !windows.includes(wc) || wc.isDestroyed())) return false;
      updater.once("error", unlock);
      updater.quitAndInstall(true, true);
      installing = true;
      return true;
    } finally {
      if (!installing) {
        updater.removeListener("error", unlock);
        unlock();
      }
    }
  }
  return { check, apply, status: () => state };
}
module.exports = { newerVersion, releaseFor, prepareRestart, createUpdates };
