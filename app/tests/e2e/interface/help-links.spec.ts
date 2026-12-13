import { expect, test } from "@playwright/test";
import { importCsv, openApp, ribbonButton } from "../helpers";

test("見出しのアプリ名の左にアイコンを出し、ヘルプの「GitHub」で GitHub のページを新しいタブで開く", async ({ page, context }) => {
  await openApp(page);
  const icon = page.getByRole("heading", { name: "Frogel" }).locator("img.app-icon");
  await expect(icon).toBeVisible();
  // 画像が読み込めている
  expect(await icon.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);

  // 外へは出ないよう、GitHub への通信は止めて、開いたタブの行き先だけを確かめる
  await context.route("https://github.com/**", (route) => route.fulfill({ status: 200, body: "ok" }));
  const opened = context.waitForEvent("page");
  await (await ribbonButton(page, "GitHub")).click();
  const tab = await opened;
  await expect.poll(() => tab.url()).toBe("https://github.com/tomy5/frogel");
});

test("ヘルプの「不具合を報告」で、書く欄と環境の入った GitHub の入力画面を新しいタブで開く。ブックの名前と表の中身は入れない", async ({ page, context }) => {
  await openApp(page);
  await importCsv(page, { name: "秘密のブック.csv", mimeType: "text/csv", buffer: Buffer.from("秘密の列\n秘密の値\n") });

  await context.route("https://github.com/**", (route) => route.fulfill({ status: 200, body: "ok" }));
  const opened = context.waitForEvent("page");
  await (await ribbonButton(page, "不具合を報告")).click();
  const tab = await opened;
  await expect.poll(() => tab.url()).toContain("https://github.com/tomy5/frogel/issues/new?");
  const body = new URL(tab.url()).searchParams.get("body")!;
  expect(body).toContain("## 何が起きましたか");
  expect(body).toContain(await page.evaluate(() => navigator.userAgent));
  expect(body).toContain("画面の言葉: 日本語");
  expect(body).not.toContain("秘密");
});
