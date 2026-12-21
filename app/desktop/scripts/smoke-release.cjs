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

// 列番号に渡した描画幅と、省略処理後に実際に描いた日付を記録する。
async function watchDates(page) {
  await page.evaluate(() => {
    const proto = CanvasRenderingContext2D.prototype;
    const draw = proto.fillText;
    const report = window.dateReport = { rows: {}, scale: devicePixelRatio };
    proto.fillText = function(text, x, y, maxWidth) {
      if (this.canvas.getAttribute("role") === "grid") {
        if (text === "2" && maxWidth !== undefined && y === 24) report.column = maxWidth + 8;
        if (/^2026/.test(text)) {
          report.rows[y] = text;
          report.required = Math.ceil(this.measureText("2026-12-31").width + 20);
          report.font = this.font;
        }
      }
      return draw.apply(this, arguments);
    };
  });
}

async function dateReport(page, phase) {
  await page.waitForFunction(() => Object.keys(window.dateReport.rows).length >= 2, null, { timeout });
  const report = await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return window.dateReport;
  });
  console.log(phase, JSON.stringify(report));
  return report;
}

function checkDates(report) {
  assert.deepEqual(Object.values(report.rows).sort(), ["2026-01-08", "2026-12-31"]);
  assert.ok(report.column >= report.required);
}

async function open(executablePath, profile, input, output, scale) {
  const instance = await _electron.launch({
    executablePath, timeout,
    args: ["--force-device-scale-factor=" + scale, "--user-data-dir=" + profile, "--host-resolver-rules=MAP * ~NOTFOUND"],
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
    await watchDates(page);
    await page.keyboard.press(modifier + "+o");
    await expect(name).toHaveText(path.parse(input).name, { timeout });
    await expect(page.getByTestId("table-size")).toHaveText(/2\D+2/, { timeout });
    await expect(editor).toBeFocused({ timeout });
    const initial = await dateReport(page, output ? "CSV" : "reopen");
    assert.equal(initial.scale, scale);
    if (output) {
      await page.keyboard.press(modifier + "+Alt+7");
      await expect(page.getByTestId("notice")).toHaveText(/Fitted|幅を値にあわせました/, { timeout });
      const fitted = await dateReport(page, "manual fit");
      checkDates(fitted);
      assert.equal(initial.column, fitted.column);
    }
    checkDates(initial);
    await page.keyboard.press("F2");
    await expect(editor).toHaveValue(output ? "Bluut-123" : "Bluut-789", { timeout });
    if (output) {
      await page.keyboard.press(modifier + "+a");
      await page.keyboard.type("Bluut-789");
      await expect(editor).toHaveValue("Bluut-789", { timeout });
      await page.keyboard.press("Enter");
    } else {
      await page.keyboard.press("Escape");
    }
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
  const failures = [];
  for (const file of paths) for (const scale of mac ? [1] : [1, 1.25, 1.5]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bluut-smoke-"));
    try {
      const csv = path.join(dir, "source.csv");
      const book = path.join(dir, "saved.bluut");
      const exe = path.join(out, file);
      const text = "\uFEFFItem,\u65e5\u4ed8\r\nBluut-123,2026/01/08\r\nBluut-456,2026/12/31\r\n";
      fs.writeFileSync(csv, text);
      await open(exe, path.join(dir, "import"), csv, book, scale);
      assert.equal(fs.readFileSync(csv, "utf8"), text);
      await open(exe, path.join(dir, "reopen"), book, undefined, scale);
      console.log(file, version, "CSV → .bluut → reopen OK");
    } catch (error) {
      console.error(file, scale, error);
      failures.push(error);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  }
  if (failures.length) throw new AggregateError(failures);
}

smoke().catch(error => { console.error(error); process.exitCode = 1; });
