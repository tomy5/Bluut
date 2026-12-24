import { expect, test, type Page } from "../fixtures";
import { cellText, clickCell, csv, importCsv, openApp, openFileSettings, ribbonButton, selection, waitForGridDrawn } from "../helpers";
import { fileText, fs, installFakeFs, setFs } from "./fakeFs";

const dialog = (page: Page) => page.getByRole("dialog", { name: "ブックの復旧" });
const recoveryLink = (page: Page) => page.getByRole("button", { name: "復旧できるブックがあります" });
const status = (page: Page) => page.getByTestId("save-status");

// タイマーが発火しても Worker の出力や IndexedDB の書き込みは非同期。
// 記録の完了だけをDBで待ち、復旧した内容と保存状態は画面から確認する。
async function recordedTimes(page: Page) {
  return page.evaluate(async () => {
    const name = (await indexedDB.databases()).find(db => db.name?.startsWith("bluut-recovery-v1"))?.name;
    if (!name) return [];
    return new Promise<number[]>((resolve, reject) => {
      const open = indexedDB.open(name);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const read = db.transaction("books").objectStore("books").getAll();
        read.onerror = () => reject(read.error);
        read.onsuccess = () => resolve(read.result.map(book => book.current.meta.time));
        db.close();
      };
    });
  });
}

async function edit(page: Page, value: string) {
  await clickCell(page, 0, 0);
  await page.keyboard.type(value);
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe(value);
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
}

async function waitForRecord(page: Page) {
  const before = await recordedTimes(page);
  await page.clock.fastForward(10_000);
  await expect.poll(() => recordedTimes(page)).not.toEqual(before);
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
}

async function restart(page: Page) {
  const context = page.context();
  await page.close();
  const next = await context.newPage();
  await installFakeFs(next);
  await next.goto("/?debug");
  await expect(recoveryLink(next)).toBeVisible();
  await expect(dialog(next)).toBeHidden();
  await expect(next.getByTestId("cell-editor")).toBeFocused();
  await recoveryLink(next).click();
  await expect(dialog(next)).toBeVisible();
  return next;
}

test.beforeEach(async ({ page }) => {
  await page.clock.install();
  await installFakeFs(page);
  await openApp(page, { fileSave: true });
});

test("最後の編集から10秒で記録し、使用中のタブを閉じると未保存の別ブックとして復旧できる", async ({ page, context }) => {
  const name = "在庫.csv";
  const original = "数量\r\n10\r\n20\r\n";
  await setFs(page, { nextOpen: name, files: { [name]: { bytes: [...Buffer.from(original)], lastModified: 500 } } });
  await (await ribbonButton(page, "開く")).click();
  await expect(page.getByTestId("save-target")).toHaveText(name);
  await waitForGridDrawn(page);
  await edit(page, "12");
  await page.clock.fastForward(5_000);
  await edit(page, "15");
  await page.clock.fastForward(6_000);
  expect(await recordedTimes(page)).toEqual([]);
  await page.clock.fastForward(4_000);
  await expect.poll(() => recordedTimes(page)).toHaveLength(1);
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
  expect(await fileText(page, name)).toBe(original);

  const other = await context.newPage();
  await openApp(other);
  await openFileSettings(other, "自動復旧");
  await expect(other.getByRole("button", { name: "復旧する" })).toBeDisabled();
  await expect(dialog(other)).toBeHidden();
  await expect(recoveryLink(other)).toBeHidden();
  await other.close();

  const restored = await restart(page);
  await setFs(restored, { files: { [name]: { bytes: [...Buffer.from(original)], lastModified: 500 } } });
  await dialog(restored).getByRole("button", { name: "復旧する" }).click();
  await expect.poll(() => cellText(restored, 0, 0)).toBe("15");
  await expect.poll(() => cellText(restored, 1, 0)).toBe("20");
  await expect(status(restored)).toHaveAttribute("data-status", "unsaved");
  await expect(restored.getByTestId("save-target")).toHaveCount(0);
  await expect(recoveryLink(restored)).toBeHidden();
  // 「保存」を押しても元のCSVに上書きせず、保存先の選択を求める。ここではキャンセルする。
  await (await ribbonButton(restored, "保存")).click();
  await expect.poll(async () => (await fs(restored)).savePickers.length).toBe(1);
  expect(await fileText(restored, name)).toBe(original);
  await expect(status(restored)).toHaveAttribute("data-status", "unsaved");
});

test("3回記録した後でも前回分を選ぶと2回目の値に戻せる", async ({ page }) => {
  for (const value of ["100", "200", "300"]) {
    await edit(page, value);
    await waitForRecord(page);
  }
  const restored = await restart(page);
  await dialog(restored).getByRole("checkbox", { name: "前回分を使う" }).check();
  await dialog(restored).getByRole("button", { name: "復旧する" }).click();
  await expect.poll(() => cellText(restored, 0, 0)).toBe("200");
  await expect(status(restored)).toHaveAttribute("data-status", "unsaved");
});

test("手動保存が失敗したら記録を残し、保存に成功したら削除する", async ({ page }) => {
  await edit(page, "123");
  await waitForRecord(page);
  await setFs(page, { nextSave: "記録.bluut", failWrite: true });
  await (await ribbonButton(page, "保存")).click();
  await expect(page.getByRole("alert")).toContainText("記録.bluut");
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
  expect(await recordedTimes(page)).toHaveLength(1);
  await setFs(page, { failWrite: false });
  await (await ribbonButton(page, "保存")).click();
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect.poll(() => recordedTimes(page)).toEqual([]);
});

test("自動復旧を無効にすると次の起動でも編集を記録しない", async ({ page }) => {
  const option = page.getByRole("checkbox", { name: "自動復旧を有効にする" });
  await openFileSettings(page, "自動復旧");
  await expect(option).toBeChecked();
  await option.click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tab", { name: "自動復旧", selected: true })).toBeFocused();
  await expect(option).toBeChecked();
  await option.click();
  await page.getByRole("dialog", { name: "自動復旧" }).getByRole("button", { name: "復旧データを削除" }).click();
  await expect(option).not.toBeChecked();
  await openApp(page, { fileSave: true });
  await openFileSettings(page, "自動復旧");
  await expect(option).not.toBeChecked();
  await page.keyboard.press("Escape");
  await edit(page, "100");
  await page.clock.fastForward(20_000);
  expect(await recordedTimes(page)).toEqual([]);
});

test("編集が続いても最初の編集から60秒で記録し、元に戻すと不要な記録を消す", async ({ page }) => {
  await edit(page, "1");
  for (let i = 2; i <= 8; i++) {
    await page.clock.fastForward(8_000);
    await edit(page, String(i));
  }
  expect(await recordedTimes(page)).toEqual([]);
  await page.clock.fastForward(4_000);
  await expect.poll(() => recordedTimes(page)).toHaveLength(1);
  for (let i = 0; i < 8; i++) await page.keyboard.press("ControlOrMeta+z");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect.poll(() => recordedTimes(page)).toEqual([]);
});

test("7日を過ぎた記録と共有部品を次の起動時に消す", async ({ page }) => {
  await edit(page, "123");
  await waitForRecord(page);
  await page.clock.fastForward(8 * 86400_000);
  await page.reload();
  await waitForGridDrawn(page);
  await expect.poll(() => recordedTimes(page)).toEqual([]);
  await expect(dialog(page)).toBeHidden();
  await expect(recoveryLink(page)).toBeHidden();
  expect(await page.evaluate(async () => {
    const name = (await indexedDB.databases()).find(db => db.name?.startsWith("bluut-recovery-v1"))!.name!;
    return new Promise<number>(resolve => {
      const open = indexedDB.open(name);
      open.onsuccess = () => {
        const count = open.result.transaction("parts").objectStore("parts").count();
        count.onsuccess = () => resolve(count.result);
        open.result.close();
      };
    });
  })).toBe(0);
});

test("記録先が使えないときにも編集と通常保存ができる", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", { get() { throw new DOMException("denied", "SecurityError"); } });
  });
  await page.reload();
  await waitForGridDrawn(page);
  await expect(status(page)).toContainText("手動で保存");
  await clickCell(page, 0, 0);
  await page.keyboard.type("123");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 0, 0)).toBe("123");
  await setFs(page, { nextSave: "手動.bluut" });
  await (await ribbonButton(page, "保存")).click();
  await expect.poll(async () => (await fs(page)).files["手動.bluut"]?.bytes.length).toBeGreaterThan(0);
});

test("復旧候補があってもすぐに編集でき、復旧を中止したら新しい入力と候補が残る", async ({ page, context }) => {
  await edit(page, "100");
  await waitForRecord(page);
  await page.close();
  const next = await context.newPage();
  await next.setViewportSize({ width: 390, height: 844 });
  await openApp(next);
  await expect(recoveryLink(next)).toBeInViewport({ ratio: 1 });
  const size = await next.getByTestId("table-size").boundingBox();
  const link = await recoveryLink(next).boundingBox();
  // 行数・列数と復旧ボタンの縦の中心をそろえる。
  expect(Math.abs(size!.y + size!.height / 2 - (link!.y + link!.height / 2))).toBeLessThan(1);
  await expect(next.locator(".zoom-control")).toBeInViewport({ ratio: 1 });
  await expect(dialog(next)).toBeHidden();
  await edit(next, "200");
  await recoveryLink(next).press("Enter");
  await dialog(next).getByRole("button", { name: "復旧する" }).click();
  await next.getByRole("dialog", { name: "保存していない変更があります" }).getByRole("button", { name: "キャンセル" }).click();
  await expect(dialog(next)).toBeHidden();
  await expect(recoveryLink(next)).toBeVisible();
  await expect.poll(() => cellText(next, 0, 0)).toBe("200");
});

test("復旧を保留してから設定の「自動復旧」で破棄できる", async ({ page }) => {
  await edit(page, "100");
  await waitForRecord(page);
  const next = await restart(page);
  await dialog(next).getByRole("button", { name: "あとで" }).click();
  await expect(recoveryLink(next)).toBeVisible();
  await openFileSettings(next, "自動復旧");
  await next.getByRole("button", { name: "復旧する" }).click();
  await dialog(next).getByRole("button", { name: "破棄" }).click();
  await next.getByRole("dialog").getByRole("button", { name: "破棄" }).click();
  await expect.poll(() => recordedTimes(next)).toEqual([]);
  await expect(dialog(next)).toBeHidden();
  await expect(recoveryLink(next)).toBeHidden();
});

for (const target of ["見出し", "ブック本体"] as const) {
  test(`最新の記録の${target}が壊れていても前回分を開ける`, async ({ page }) => {
    for (const value of ["100", "200"]) {
      await edit(page, value);
      await waitForRecord(page);
    }
    await page.evaluate(async target => {
      const name = (await indexedDB.databases()).find(db => db.name?.startsWith("bluut-recovery-v1"))!.name!;
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onsuccess = () => {
          const tx = open.result.transaction("books", "readwrite");
          const request = tx.objectStore("books").openCursor();
          request.onsuccess = () => {
            const cursor = request.result!;
            const pair = cursor.value;
            if (target === "見出し") pair.current.meta.time = NaN;
            else pair.current.manifest = Uint8Array.of(0);
            cursor.update(pair);
          };
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
          open.result.close();
        };
      });
    }, target);
    const next = await restart(page);
    if (target === "ブック本体") {
      await dialog(next).getByRole("button", { name: "復旧する" }).click();
      await expect(next.getByText("ブックを復旧できませんでした。")).toBeVisible();
      await openFileSettings(next, "自動復旧");
      await next.getByRole("button", { name: "復旧する" }).click();
      await dialog(next).getByRole("checkbox").check();
    } else {
      await expect(dialog(next).getByRole("checkbox")).toHaveCount(0);
    }
    await dialog(next).getByRole("button", { name: "復旧する" }).click();
    await expect.poll(() => cellText(next, 0, 0)).toBe("100");
  });
}

test("無効化は他のタブにも反映され、記録済みの内容も消える", async ({ page, context }) => {
  await edit(page, "100");
  await waitForRecord(page);
  const other = await context.newPage();
  await openApp(other);
  await openFileSettings(other, "自動復旧");
  await other.getByRole("checkbox", { name: "自動復旧を有効にする" }).click();
  await other.getByRole("dialog").getByRole("button", { name: "復旧データを削除" }).click();
  await expect.poll(() => recordedTimes(page)).toEqual([]);
  await edit(page, "200");
  await page.clock.fastForward(11_000);
  expect(await recordedTimes(page)).toEqual([]);
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
});

test("絞り込んだ表を復旧しても、別の行に入力先が移らない", async ({ page }) => {
  await importCsv(page, csv("支店.csv", "支店,金額\n東京,1200\n大阪,300\n東京,800\n名古屋,500\n東京,200\n"));
  await waitForGridDrawn(page);
  await clickCell(page, 0, 0);
  await page.keyboard.press("ControlOrMeta+Shift+KeyL");
  const pop = page.getByTestId("filter-popover");
  await pop.getByRole("checkbox", { name: /大阪/ }).uncheck();
  await pop.getByRole("checkbox", { name: /名古屋/ }).uncheck();
  await page.getByTestId("filter-apply").click();
  await expect(page.getByTestId("table-size")).toContainText("3 / 5行を表示");
  await clickCell(page, 1, 1);
  await page.keyboard.type("777");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellText(page, 1, 1)).toBe("777");
  await clickCell(page, 1, 1);
  await waitForRecord(page);

  const restored = await restart(page);
  await dialog(restored).getByRole("button", { name: "復旧する" }).click();
  await expect.poll(() => cellText(restored, 2, 1)).toBe("777");
  expect((await selection(restored)).anchor).toEqual({ row: 2, col: 1 });
});

test("別タブを閉じた後はファイルタブを経由せず設定から復旧できる", async ({ page, context }) => {
  await edit(page, "123");
  await waitForRecord(page);
  const other = await context.newPage();
  await openApp(other);
  await other.bringToFront();
  await openFileSettings(other, "自動復旧");
  const restore = other.getByRole("button", { name: "復旧する" });
  await expect(restore).toBeDisabled();
  await other.keyboard.press("Escape");
  await page.close();
  await expect.poll(() => other.evaluate(async () =>
    (await navigator.locks.query()).held?.some(lock => lock.name?.startsWith("bluut-recovery:")))).toBe(false);
  await openFileSettings(other, "自動復旧");
  await expect(restore).toBeEnabled();
  await restore.click();
  await dialog(other).getByRole("button", { name: "復旧する" }).click();
  await expect.poll(() => cellText(other, 0, 0)).toBe("123");
});
