"use strict";
const { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell, Menu } = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { helpURL } = require("./help.cjs");
const { createFiles, openHistory } = require("./files.cjs");

// 商品コードなどの末尾の連続スペースをピリオドに置き換えない。Bluut の設定だけに限定する。
if (process.platform === "darwin" && app.isPackaged) {
  require("electron").systemPreferences.setUserDefault("NSAutomaticPeriodSubstitutionEnabled", "boolean", false);
}

const target = require("../package.json").bluutTarget;
// インストーラー版はすべてのブックを同じプロセスで管理し、更新前に保存を確認する。
if (target === "nsis" && !app.requestSingleInstanceLock()) {
  app.quit();
  return;
}
const home = "bluut://app/";
const root = path.join(__dirname, "../web");
const formats = ["bluut", "csv", "tsv", "xlsx"];
const inputs = [...formats, "xls", "xlsm", "txt"];
const contexts = new Map();
const updates = require("./updates.cjs").createUpdates({
  app, net, shell, target,
  getUpdater: () => require("electron-updater").autoUpdater,
  editors: () => [...contexts.keys()],
  windowFor: wc => contexts.get(wc)?.win,
});
const history = openHistory(app.getPath("userData"));
const pending = [];
const disposals = new Set();
protocol.registerSchemesAsPrivileged([{ scheme: "bluut", privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true
} }]);

function local(url) {
  return url.protocol === "bluut:" && url.host === "app" && !url.username && !url.password;
}

async function asset(request) {
  const url = new URL(request.url);
  if (!local(url) || request.method !== "GET") return new Response(null, { status: 403 });
  try {
    const name = decodeURIComponent(url.pathname.slice(1)) + (url.pathname.endsWith("/") ? "index.html" : "");
    const file = path.resolve(root, name);
    if (file.startsWith(root + path.sep)) return await net.fetch(pathToFileURL(file).href);
  } catch {}
  return new Response(null, { status: 404 });
}

let displays;
function openWindow(file, url = home) {
  const editor = new URL(url).pathname === "/";
  displays ??= require("./display.cjs").createDisplayState(require("electron").screen, app.getPath("userData"));
  const first = editor && contexts.size === 0;
  const win = new BrowserWindow({
    ...displays.bounds(), show: false,
    webPreferences: {
      sandbox: true, nodeIntegration: false, contextIsolation: true,
      ...(editor && { preload: path.join(__dirname, "preload.cjs") })
    }
  });
  const wc = win.webContents;
  if (editor) contexts.set(wc, { win, files: createFiles(), launch: file });
  wc.on("destroyed", () => {
    const ctx = contexts.get(wc);
    if (!ctx) return;
    contexts.delete(wc);
    const closing = ctx.files.dispose().catch(() => console.error("Bluut: cleanup failed"));
    disposals.add(closing);
    closing.finally(() => disposals.delete(closing));
  });
  wc.on("will-prevent-unload", event => {
    const ja = app.getLocale().startsWith("ja");
    const choice = dialog.showMessageBoxSync(win, {
      type: "warning", message: ja ? "保存せずに閉じますか？" : "Close without saving?",
      buttons: ja ? ["キャンセル", "保存せずに閉じる"] : ["Cancel", "Close without saving"], defaultId: 0, cancelId: 0
    });
    if (choice === 1) event.preventDefault();
  });
  function follow(href) {
    const u = new URL(href);
    const page = local(u) && helpURL(u, process.resourcesPath);
    if (page) void shell.openExternal(page);
    else if (local(u)) openWindow(undefined, href);
    else if (["https:", "http:"].includes(u.protocol)) void shell.openExternal(href);
  }
  wc.setWindowOpenHandler(({ url }) => { follow(url); return { action: "deny" }; });
  wc.on("will-navigate", (event, href) => {
    const u = new URL(href);
    if (!editor && local(u) && u.pathname !== "/") return;
    event.preventDefault();
    follow(href);
  });
  if (editor) displays.track(win);
  win.once("ready-to-show", () => {
    if (first) win.maximize();
    win.show();
  });
  win.loadURL(url).catch(() => win.destroy());
}

function requestOpen(file) {
  if (!inputs.includes(path.extname(file).slice(1).toLowerCase())) return;
  if (app.isReady()) openWindow(file);
  else pending.push(file);
}
app.on("open-file", (e, file) => { e.preventDefault(); requestOpen(file); });
if (target === "nsis") {
  app.on("second-instance", (_event, args) => {
    const files = args.slice(1).filter(arg => path.isAbsolute(arg) && inputs.includes(path.extname(arg).slice(1).toLowerCase()));
    if (files.length) files.forEach(requestOpen);
    else openWindow();
  });
}
if (process.platform !== "darwin") {
  for (const arg of process.argv.slice(1)) if (path.isAbsolute(arg)) requestOpen(arg);
}

function editorContext(event) {
  const ctx = contexts.get(event.sender);
  if (!ctx || event.senderFrame !== event.sender.mainFrame ||
      !event.senderFrame.url.startsWith(home) || new URL(event.senderFrame.url).pathname !== "/") {
    throw new Error("Invalid sender");
  }
  return ctx;
}
ipcMain.handle("bluut:update-status", event => {
  editorContext(event);
  return updates.status();
});
ipcMain.handle("bluut:update-apply", event => {
  editorContext(event);
  return updates.apply();
});
ipcMain.handle("bluut:file", async (event, action, ...args) => {
  const ctx = editorContext(event);
  const { win, files } = ctx;
  try {
    switch (action) {
      case "launch": {
        const file = ctx.launch;
        ctx.launch = undefined;
        return file ? await history.open(files, file) : null;
      }
      case "open": {
        const result = await dialog.showOpenDialog(win, {
          defaultPath: await history.directory(),
          properties: ["openFile"], filters: [{ name: "Bluut / CSV / TSV / Excel", extensions: inputs }]
        });
        return result.canceled ? null : await history.open(files, result.filePaths[0]);
      }
      case "save": {
        const name = path.basename(args[0]);
        const ext = path.extname(name).slice(1).toLowerCase();
        const order = [...formats].sort((a,b) => Number(b === ext) - Number(a === ext));
        const result = await dialog.showSaveDialog(win, {
          defaultPath: name, filters: order.map(x => ({name:x.toUpperCase(),extensions:[x]}))
        });
        return result.canceled ? null : await files.grant(result.filePath, true);
      }
      case "drop": return await history.open(files, args[0]);
      case "release": case "read": case "stat": case "begin": case "append": case "abort": case "finish":
        return await files[action](...args);
      default: throw new Error();
    }
  } catch (error) {
    // ファイルのパスや OS のエラー文は画面へ渡さない。
    if (error?.code === "BLUUT_BAD_LINK" || error?.code === "BLUUT_SAVE_LINK") return { error: error.code };
    throw new Error("Bluut: file operation failed");
  }
});
app.whenReady().then(() => {
  protocol.handle("bluut", asset);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, reply) => reply(permission === "clipboard-sanitized-write"));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === "darwin" ? [{role:"appMenu"}] : []),
    {role:"editMenu"}, {role:"windowMenu"}
  ]));
  if (app.isPackaged && target) {
    setTimeout(() => void updates.check(), 5000).unref();
  }
  if (!pending.length) openWindow();
  else for (const file of pending.splice(0)) openWindow(file);
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) openWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
app.on("will-quit", event => {
  if (disposals.size) {
    event.preventDefault();
    Promise.allSettled([...disposals]).then(() => app.quit());
  }
});
