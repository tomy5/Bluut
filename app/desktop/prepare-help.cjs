"use strict";
const fs = require("node:fs");
const path = require("node:path");
const dist = path.resolve(__dirname, "../web/dist");
const help = path.resolve(__dirname, "../../out/desktop-help");
fs.mkdirSync(help, { recursive: true });
for (const dir of ["docs", "images"]) {
  fs.cpSync(path.join(dist, dir), path.join(help, dir), { recursive: true });
}
// .txt の関連付けがエディターでも、ブラウザでライセンスを読めるようにする。
const text = fs.readFileSync(path.join(dist, "licenses.txt"), "utf8")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
fs.writeFileSync(path.join(help, "licenses.html"),
  '<!doctype html><meta charset="utf-8"><title>Bluut Licenses</title><pre style="white-space:pre-wrap">' + text + '</pre>');
