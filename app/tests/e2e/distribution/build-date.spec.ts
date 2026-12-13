import { expect, test } from "@playwright/test";
import { buildAtMidnight } from "./buildAtMidnight";

test("UTC の大みそか 15 時にビルドすると「バージョン」に日本時間の元日が表示される", async ({ page }, testInfo) => {
  const server = await buildAtMidnight(testInfo.outputPath("dist"));
  try {
    await page.goto(server.resolvedUrls!.local[0]!);
    await expect(page.locator('[data-engine-status="ready"]')).toBeAttached();
    await page.getByRole("tab", { name: "ヘルプ" }).click();
    await page.getByRole("button", { name: "バージョン", exact: true }).click();
    const version = page.getByRole("dialog", { name: "バージョン" });
    await expect(version.getByText("2027-01-01 にビルド")).toBeVisible();
  } finally {
    await server.close();
  }
});
