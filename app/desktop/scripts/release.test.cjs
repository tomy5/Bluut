const test = require("node:test");
const assert = require("node:assert/strict");
const { nextLog, publish } = require("./release.cjs");

test("日本時間で未公開欄を確定し、欄がなければ直前の版の上に挿入する", () => {
  const now = new Date("2026-01-01T15:00:00Z");
  const old = "## 1.2.3（2025-12-30）";
  const header = "## 1.2.4（2026-01-02）";
  const pending = "## 次のバージョン（まだ出していません）\n内容\n" + old;
  assert.equal(nextLog(pending, "1.2.3", "1.2.4", now), header + "\n内容\n" + old);
  const updated = nextLog(old, "1.2.3", "1.2.4", now);
  assert.equal(updated, header + "\n\n使う人に見える変更はありません。\n\n" + old);
  assert.throws(() => nextLog(updated, "1.2.3", "1.2.4", now));
});

for (const stage of ["main", "tag", "ci.yml", "pages.yml", "digest", "size", "moved", "ok"]) {
  test("公開前の照合 " + stage, () => {
    const writes = [];
    const plan = { sha: "abc", assets: [{ file: "out/setup.exe", size: 10, digest: "sha256:123" }] };
    const gh = (cmd, op, ...args) => {
      if (cmd === "release") return writes.push(op);
      if (cmd === "run") return args.includes(stage) ? "failure" : "success";
      if (op.endsWith("/main")) return stage === "main" || (stage === "moved" && writes.length) ? "def" : "abc";
      if (op.endsWith("/v1.2.4")) return stage === "tag" ? "def" : "abc";
      return JSON.stringify({ draft: true, tag_name: "v1.2.4", assets: [
        { name: "setup.exe", size: stage === "size" ? 9 : 10, digest: stage === "digest" ? "sha256:456" : "sha256:123" },
      ] });
    };
    const send = () => publish(gh, "v1.2.4", plan, "notes");
    if (stage === "ok") send();
    else assert.throws(send);
    assert.deepEqual(writes, stage === "ok" ? ["create", "edit"] :
      ["digest", "size", "moved"].includes(stage) ? ["create"] : []);
  });
}
