"use strict";
const { ipcRenderer, contextBridge, webUtils } = require("electron");
const call = (action, ...args) => ipcRenderer.invoke("bluut:file", action, ...args);
// パスは分離された preload で実際のドロップから取得し、画面には ID とファイル名だけを渡す。
let dropped;
window.addEventListener("drop", e => {
  dropped = undefined;
  if (!e.isTrusted || !e.dataTransfer.files.length) return;
  const path = webUtils.getPathForFile(e.dataTransfer.files[0]);
  if (path) dropped = path;
  setTimeout(() => { if (dropped === path) dropped = undefined; });
}, true);
contextBridge.exposeInMainWorld("bluutFiles", {
  launch: () => call("launch"),
  open: () => call("open"),
  save: name => call("save", name),
  drop: () => {
    const path = dropped;
    dropped = undefined;
    return path ? call("drop", path) : Promise.resolve(null);
  },
  stat: (id, forSave) => call("stat", id, forSave),
  release: id => call("release", id),
  read: (id, offset, length) => call("read", id, offset, length),
  begin: id => call("begin", id),
  append: (id, chunk) => call("append", id, chunk),
  finish: id => call("finish", id),
  abort: id => call("abort", id)
});

contextBridge.exposeInMainWorld("bluutUpdates", {
  subscribe(callback) {
    let active = true;
    let received = false;
    const listener = (_event, state) => { received = true; callback(state); };
    ipcRenderer.on("bluut:update", listener);
    ipcRenderer.invoke("bluut:update-status").then(state => {
      if (active && !received && state) callback(state);
    });
    return () => { active = false; ipcRenderer.removeListener("bluut:update", listener); };
  },
  apply: () => ipcRenderer.invoke("bluut:update-apply"),
});
