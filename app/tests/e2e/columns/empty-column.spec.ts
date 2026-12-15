import { expect, test } from "../fixtures";
import { clickCell, csv, importCsv, openApp, ribbonButton, waitForGridDrawn } from "../helpers";

test("値がない列ではグループ化・デコード・幅調整を使えない。0 と FALSE は値に含める", async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("空列.csv", "見出しのみ,数量,確認\n,0,FALSE\n"));
  await waitForGridDrawn(page);

  const checkMenu = async (col: number, disabled: boolean) => {
    const rect = await page.evaluate((c) => window.__frogel!.grid!.headerScreenRect(c)!, col);
    await page.mouse.click((rect.left + rect.right) / 2, rect.bottom - 14, { button: "right" });
    const menu = page.getByRole("menu", { name: "列のメニュー" });
    for (const name of ["グループ化", "デコード", "幅を値にあわせる"]) {
      const item = menu.getByRole("menuitem", { name });
      if (disabled) await expect(item).toBeDisabled();
      else await expect(item).toBeEnabled();
    }
    await page.keyboard.press("Escape");
  };

  await checkMenu(0, true);
  await expect(await ribbonButton(page, "グループ化")).toBeDisabled();
  await checkMenu(1, false);
  await checkMenu(2, false);

  await clickCell(page, 0, 1);
  await page.keyboard.press("Delete");
  await expect(await ribbonButton(page, "グループ化")).toBeDisabled();
  await checkMenu(1, true);
  await (await ribbonButton(page, "元に戻す")).click();
  await checkMenu(1, false);
});
