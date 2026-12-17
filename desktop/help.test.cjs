const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { fileURLToPath } = require("node:url");
const { helpURL } = require("./help.cjs");

test("ハンドブック、数式、ライセンスは同梱の HTML を開く", () => {
  const root = path.resolve("Bluut test");
  for (const [link, name] of [["docs/", "docs/index.html"], ["docs/formulas.html", "docs/formulas.html"], ["licenses.txt", "licenses.html"]]) {
    const page = new URL(helpURL(new URL("bluut://app/" + link + "#section"), root));
    assert.equal(fileURLToPath(page), path.join(root, "help", name));
    assert.equal(page.hash, "#section");
  }
  for (const link of ["/", "/docs/../main.cjs", "/docs/%2Fetc", "/licenses.html"]) {
    assert.equal(helpURL(new URL("bluut://app" + link), root), null);
  }
});
