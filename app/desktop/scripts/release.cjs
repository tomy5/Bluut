"use strict";
// 統合担当用。コミット・タグ・push はこのスクリプトでは行わない。
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../../..");
const web = path.join(root, "app/web");
const desktop = path.join(root, "app/desktop");
const manifest = path.join(root, "out/release.json");
const log = path.join(root, "docs/CHANGELOG.md");
const repo = "tomy5/bluut";
const query = (cmd, ...args) => execFileSync(cmd, args, { cwd: root, encoding: "utf8" }).trim();
const git = (...args) => query("git", ...args);
const run = (cwd, cmd, ...args) => execFileSync(cmd, args, { cwd, stdio: "inherit" });

function nextLog(text, version, next, now) {
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(now);
  const header = "## " + next + "（" + date + "）";
  const pending = "## 次のバージョン（まだ出していません）";
  const old = "## " + version + "（";
  assert.ok(text.includes(old) && !text.includes("## " + next + "（"), "CHANGELOG version");
  if (text.includes(pending)) return text.replace(pending, header);
  return text.replace(old, header + "\n\n使う人に見える変更はありません。\n\n" + old);
}

function releaseFiles(version, windows) {
  return [
    "out/mac/Bluut-mac-arm64.zip",
    ...(windows ? [
      "out/win-x64/nsis/Bluut-Setup-x64.exe",
      "out/win-x64/portable/Bluut-Portable-x64.exe",
      "out/win-x64/nsis/latest.yml",
    ] : []),
    "app/web/release/bluut-macro-" + version + ".vsix",
  ];
}

function inventory(version, sha, windows) {
  const assets = releaseFiles(version, windows).map(file => {
    const bytes = fs.readFileSync(path.join(root, file));
    assert.ok(bytes.length > 0, file);
    return { file, size: bytes.length, digest: "sha256:" + createHash("sha256").update(bytes).digest("hex") };
  });
  return { version, sha, assets };
}

function checkRemote(gh, tag, sha) {
  for (const ref of ["main", tag]) {
    assert.equal(gh("api", "repos/" + repo + "/commits/" + ref, "--jq", ".sha"), sha, ref);
  }
  for (const workflow of ["ci.yml", "pages.yml"]) {
    const latest = gh("run", "list", "-R", repo, "--workflow", workflow, "--branch", "main",
      "--commit", sha, "--limit", "1", "--json", "conclusion", "--jq", ".[0].conclusion");
    assert.equal(latest, "success", workflow);
  }
}

function publish(gh, tag, plan, notes) {
  const release = (...args) => gh("release", ...args, "-R", repo);
  checkRemote(gh, tag, plan.sha);
  release("create", tag, "--draft", "--verify-tag", "--title", "Bluut " + tag,
    "--notes-file", notes, ...plan.assets.map(a => a.file));
  const draft = JSON.parse(gh("api", "repos/" + repo + "/releases?per_page=100",
    "--jq", '.[] | select(.tag_name == "' + tag + '" and .draft)'));
  assert.ok(draft.draft && draft.tag_name === tag, "draft");
  assert.equal(draft.assets.length, plan.assets.length);
  for (const { file, size, digest } of plan.assets) {
    const uploaded = draft.assets.find(a => a.name === path.basename(file));
    assert.ok(uploaded && uploaded.size === size && uploaded.digest === digest, file);
  }
  checkRemote(gh, tag, plan.sha);
  release("edit", tag, "--draft=false", "--latest");
}

function main(args) {
  const windows = args.at(-1) === "--with-windows";
  const [action, arg, notes, ...extra] = windows ? args.slice(0, -1) : args;
  if (windows) assert.notEqual(action, "prepare");
  assert.equal(extra.length, 0);
  assert.ok(["prepare", "build", "verify", "publish"].includes(action));
  assert.equal(git("status", "--porcelain"), "", "作業ツリーに変更があります");
  const version = require("../../web/package.json").version;
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const tag = "v" + version;
  const sha = git("rev-parse", "HEAD");
  const branch = git("branch", "--show-current");
  if (action === "publish") {
    assert.equal(branch, "main");
    assert.equal(arg, "--confirm=" + tag);
    assert.ok(notes && fs.readFileSync(notes, "utf8").trim());
  } else if (action !== "prepare") assert.equal(args.length, windows ? 2 : 1);
  if (action === "prepare") {
    assert.ok(branch && branch !== "main" && !notes && ["patch", "minor"].includes(arg));
    const [major, minor, patch] = version.split(".").map(Number);
    const next = [major, arg === "minor" ? minor + 1 : minor, arg === "minor" ? 0 : patch + 1].join(".");
    assert.equal(git("tag", "--list", "v" + next), "");
    const text = nextLog(fs.readFileSync(log, "utf8"), version, next, new Date());
    run(web, "npm", "version", next, "--no-git-tag-version", "--ignore-scripts");
    fs.writeFileSync(log, text);
    return;
  }
  assert.equal(git("rev-parse", "refs/tags/" + tag + "^{commit}"), sha, tag);
  run(web, "npm", "audit");
  run(desktop, "npm", "run", "check:deps");
  if (action === "build") {
    fs.rmSync(manifest, { force: true });
    run(web, "npm", "run", "build");
    run(web, "npm", "run", "vscode:package");
    run(desktop, "npm", "run", "package:mac");
    run(desktop, "python3", "scripts/release-mac.py");
    if (windows) run(desktop, "npm", "run", "package:win");
  }
  run(desktop, process.execPath, "scripts/verify-release.cjs", windows ? "all" : "mac");
  const plan = inventory(version, sha, windows);
  const vsix = plan.assets.at(-1).file;
  assert.equal(JSON.parse(query("unzip", "-p", vsix, "extension/package.json")).version, version);
  const dist = path.join(web, "dist/assets");
  const index = fs.readdirSync(dist).find(name => /^index-.*\.js$/.test(name));
  const bundle = fs.readFileSync(path.join(dist, index), "utf8");
  assert.ok(bundle.includes(git("rev-parse", "--short", "HEAD")) && bundle.includes(version), "Web build");
  assert.equal(git("rev-parse", "HEAD"), sha);
  assert.equal(git("status", "--porcelain"), "");
  if (action === "build") fs.writeFileSync(manifest, JSON.stringify(plan, null, 2) + "\n");
  assert.deepEqual(JSON.parse(fs.readFileSync(manifest, "utf8")), plan);
  if (action === "publish") {
    publish((...args) => query("gh", ...args), tag, plan, path.resolve(notes));
  }
  console.log(action, tag, sha, "OK");
}

if (require.main === module) main(process.argv.slice(2));
module.exports = { nextLog, publish, releaseFiles };
