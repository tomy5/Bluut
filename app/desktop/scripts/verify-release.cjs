"use strict";
// node app/desktop/scripts/verify-release.cjs mac | win | all
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { version } = require("../../web/package.json");
const out = path.resolve(__dirname, "../../../out");

function verifyMac() {
  const archive = path.join(out, "mac/Bluut-mac-arm64.zip");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bluut-zip-"));
  try {
    execFileSync("ditto", ["-x", "-k", archive, dir]);
    // 公開用 ZIP の生成時と同じ署名・機種・バージョンの検証を展開した実物に適用する。
    execFileSync("python3", ["-c", [
      "import runpy, sys",
      "from pathlib import Path",
      "verify = runpy.run_path(sys.argv[1])['verify']",
      "if verify(Path(sys.argv[2])) != sys.argv[3]: raise SystemExit('Mac version mismatch')",
    ].join("\n"), path.join(__dirname, "release-mac.py"), path.join(dir, "Bluut.app"), version], { stdio: "inherit" });
    console.log(path.basename(archive), version);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function verifyWindows() {
  // electron-builder と同じロックファイル内の PE・YAML・ASAR 読み取りツールを使う。
  const { NtExecutable, NtExecutableResource, Resource } = require("resedit");
  const yaml = require("js-yaml");
  const asar = require("@electron/asar");
  const root = path.join(out, "win-x64");
  const latest = yaml.load(fs.readFileSync(path.join(root, "nsis/latest.yml"), "utf8"));
  assert.equal(latest.version, version, "latest.yml version");
  const hashes = new Set();
  for (const [target, name] of [["nsis", "Bluut-Setup-x64.exe"], ["portable", "Bluut-Portable-x64.exe"]]) {
    const dir = path.join(root, target);
    const bytes = fs.readFileSync(path.join(dir, name));
    // バージョン情報は先頭だけでも読める。末尾の欠落は NSIS firstheader の全長で検出する。
    const header = bytes.indexOf("NullsoftInst") - 8;
    assert.ok(header >= 0 && bytes.readUInt32LE(header + 4) === 0xdeadbeef, name);
    assert.ok(header + bytes.readUInt32LE(header + 24) <= bytes.length, name + " truncated");
    const exe = NtExecutable.from(bytes, { ignoreCert: true });
    const [info] = Resource.VersionInfo.fromEntries(NtExecutableResource.from(exe).entries);
    const strings = info.getStringValues(info.getAllLanguagesForStringValues()[0]);
    assert.equal(strings.ProductName, "Bluut", name);
    assert.equal(strings.ProductVersion, version, name);
    assert.equal(strings.FileVersion, version, name);
    // NSIS の起動部分は 32 bit。対象 CPU は同時に生成されたアプリ本体で判定する。
    const unpacked = path.join(dir, "win-unpacked");
    const app = NtExecutable.from(fs.readFileSync(path.join(unpacked, "Bluut.exe")), { ignoreCert: true });
    assert.equal(app.newHeader.fileHeader.machine, 0x8664, name);
    const archive = path.join(unpacked, "resources/app.asar");
    const pkg = JSON.parse(asar.extractFile(archive, "package.json"));
    // ビルド用の依存を混入させず、監査した実行用の版だけを同梱する。
    // 一覧の照合は / に統一し、抽出時は ASAR が使う OS 固有の区切りに戻す。
    const entries = asar.listPackage(archive).map(file => file.split(path.sep).join("/").replace(/^\//, ""));
    assert.equal(pkg.main, require("../package.json").main);
    for (const file of require("../package.json").files) assert.ok(entries.includes(file), file);
    assert.ok(entries.includes("web/index.html"));
    const bundled = entries.filter(file => /^(?:node_modules\/(?:@[^/]+\/)?[^/]+\/)+package\.json$/.test(file))
      .map(file => JSON.parse(asar.extractFile(archive, path.normalize(file))));
    const expected = Object.entries(require("../package-lock.json").packages)
      .filter(([key, meta]) => key && !meta.dev && !meta.optional)
      .map(([key, meta]) => key.split("node_modules/").pop() + "@" + meta.version);
    assert.deepEqual(bundled.map(meta => meta.name + "@" + meta.version).sort(), expected.sort(), name + " dependencies");
    assert.equal(pkg.version, version, name);
    assert.equal(pkg.bluutTarget, target, name);
    const sha512 = createHash("sha512").update(bytes).digest("base64");
    hashes.add(sha512);
    if (target === "nsis") {
      assert.equal(latest.path, name, "latest.yml path");
      assert.equal(latest.sha512, sha512, "latest.yml sha512");
      assert.equal(latest.files.length, 1);
      const [file] = latest.files;
      assert.equal(file.url, name, "latest.yml files.url");
      assert.equal(file.size, bytes.length, "latest.yml files.size");
      assert.equal(file.sha512, sha512, "latest.yml files.sha512");
    }
    console.log(name, version, "SHA512", sha512);
  }
  assert.equal(hashes.size, 2, "Setup and Portable must differ");
}

const target = process.argv[2];
assert.ok(["mac", "win", "all"].includes(target), "Expected mac, win or all");
if (target !== "win") verifyMac();
if (target !== "mac") verifyWindows();
