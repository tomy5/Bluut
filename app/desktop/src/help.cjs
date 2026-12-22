"use strict";

const path = require("node:path");
const { pathToFileURL } = require("node:url");

// ファイル名はリンクから組み立てず、同梱した文書だけをブラウザに渡す。
const pages = new Map([
  ["/docs/", "docs/index.html"],
  ["/docs/index.html", "docs/index.html"],
  ["/docs/formulas.html", "docs/formulas.html"],
  ["/licenses.txt", "licenses.html"],
]);

function helpURL(url, resources) {
  const page = pages.get(url.pathname);
  if (!page) return null;
  const file = pathToFileURL(path.join(resources, "help", page));
  file.hash = url.hash;
  return file.href;
}

module.exports = { helpURL };
