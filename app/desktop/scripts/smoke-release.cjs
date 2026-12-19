"use strict";
// 実際にウィンドウを開くため、GitHub ホストランナー上の手動検証に限る。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRequire } = require("node:module");
const { _electron, expect } = createRequire(require.resolve("../../web/package.json"))("@playwright/test");
const { version } = require("../../web/package.json");

const out = path.resolve(__dirname, "../../../out");
const mac = process.platform === "darwin";
const timeout = 20_000;
const modifier = mac ? "Meta" : "Control";

async function open(executablePath, profile, input, output) {
  const instance = await _electron.launch({
    executablePath, timeout,
    args: ["--user-data-dir=" + profile, "--host-resolver-rules=MAP * ~NOTFOUND"],
  });
  try {
    // ファイル選択画面だけを代替し、通常のメニュー操作と IPC・ディスク読み書きを通す。
    const state = await instance.evaluate(({ app, dialog }, { input, output }) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [input] });
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: output });
      return { packaged: app.isPackaged, version: app.getVersion(), profile: app.getPath("userData") };
    }, { input, output });
    assert.equal(state.packaged, true);
    assert.equal(state.version, version);
    assert.equal(fs.realpathSync(state.profile), fs.realpathSync(profile));
    const page = await instance.firstWindow({ timeout });
    const editor = page.getByTestId("cell-editor");
    const name = page.getByTestId("book-name");
    await expect(page.locator('[data-engine-status="ready"]')).toBeAttached({ timeout });
    await expect(editor).toBeFocused({ timeout });
    await page.keyboard.press(modifier + "+o");
    await expect(name).toHaveText(path.parse(input).name, { timeout });
    await expect(page.getByTestId("table-size")).toHaveText(/2\D+2/, { timeout });
    await expect(editor).toBeFocused({ timeout });
    await page.keyboard.press("F2");
    await expect(editor).toHaveValue("Bluut-123", { timeout });
    await page.keyboard.press("Escape");
    if (output) {
      await page.keyboard.press(modifier + "+Shift+s");
      await expect(name).toHaveText(path.parse(output).name, { timeout });
      assert.ok(fs.statSync(output).size > 0);
    }
  } finally {
    await instance.close();
  }
}

async function smoke() {
  assert.ok(process.env.GITHUB_ACTIONS === "true" && process.env.BLUUT_RUNNER === "github-hosted");
  assert.ok(mac || process.platform === "win32");
  assert.equal(process.arch, mac ? "arm64" : "x64");
  // Windows はインストールせず、それぞれの配布用に構築された実行ファイルを起動する。
  const paths = mac ? ["mac/build.noindex/Bluut.app/Contents/MacOS/Bluut"]
    : ["nsis", "portable"].map(target => "win-x64/" + target + "/win-unpacked/Bluut.exe");
  for (const file of paths) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bluut-smoke-"));
    try {
      const csv = path.join(dir, "source.csv");
      const book = path.join(dir, "saved.bluut");
      const exe = path.join(out, file);
      const text = "Item,Amount\r\nBluut-123,42\r\nBluut-456,17\r\n";
      fs.writeFileSync(csv, text);
      await open(exe, path.join(dir, "import"), csv, book);
      assert.equal(fs.readFileSync(csv, "utf8"), text);
      await open(exe, path.join(dir, "reopen"), book);
      console.log(file, version, "CSV → .bluut → reopen OK");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
