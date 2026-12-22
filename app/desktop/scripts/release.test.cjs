const test = require("node:test");
const assert = require("node:assert/strict");
const { nextLog, publish, releaseFiles } = require("./release.cjs");

test("配布対象に Electron の入口と実行コードを含め、テストと制作ツールを含めない", () => {
  const { main, files } = require("../package.json");
  const runtime = require("node:fs").readdirSync(require("node:path").join(__dirname, "../src"))
    .filter(name => name.endsWith(".cjs") && !name.endsWith(".test.cjs"))
    .map(name => "src/" + name);
  assert.ok(files.includes(main));
  assert.deepEqual([...files].sort(), runtime.sort());
});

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

test("Windows 版と更新情報は指定した場合だけ配布する", () => {
  const mac = "out/mac/Bluut-mac-arm64.zip";
  const vsix = "app/web/release/bluut-macro-1.2.4.vsix";
  assert.deepEqual(releaseFiles("1.2.4", false), [mac, vsix]);
  assert.deepEqual(releaseFiles("1.2.4", true), [
    mac, "out/win-x64/nsis/Bluut-Setup-x64.exe", "out/win-x64/portable/Bluut-Portable-x64.exe",
    "out/win-x64/nsis/latest.yml", vsix,
  ]);
});

test("配布ツールの依存に GHSA-rwwr-mcmf-whxp の対象となる plist を含めない", () => {
  for (const [path, pkg] of Object.entries(require("../package-lock.json").packages)) {
    if (!path.endsWith("node_modules/plist")) continue;
    const [major, minor, patch] = pkg.version.split(".").map(Number);
    assert.ok(major > 5 || (major === 5 && (minor > 0 || patch >= 1)), path + "@" + pkg.version);
  }
});
