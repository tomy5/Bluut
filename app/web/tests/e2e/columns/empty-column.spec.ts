import { expect, test } from "../fixtures";
import { cellText, chooseColumnType, clickCell, csv, iconName, importCsv, openApp, openColumnMenu, ribbonButton, waitForGridDrawn } from "../helpers";

test("値がない列ではグループ化・デコード・幅調整を使えない。0 と FALSE は値に含める", async ({ page }) => {
  await openApp(page);
  await importCsv(page, csv("空列.csv", "見出しのみ,数量,確認\n,0,FALSE\n"));
  await waitForGridDrawn(page);
  await chooseColumnType(page, 2, "真偽値");
  await expect.poll(() => iconName(page, 2)).toBe("真偽値");
  await expect.poll(() => cellText(page, 0, 2)).toBe("FALSE");

  const checkMenu = async (col: number, disabled: boolean) => {
    const menu = await openColumnMenu(page, col);
    await expect(menu.getByRole("menuitem", { name: /デコード/ })).toHaveCount(0);
    for (const name of ["グループ化", "幅を値にあわせる"]) {
      const item = menu.getByRole("menuitem", { name });
      if (disabled) await expect(item).toBeDisabled();
      else await expect(item).toBeEnabled();
    }
    await page.keyboard.press("Escape");
  };

  await checkMenu(0, true);
  await checkMenu(1, false);
  await checkMenu(2, false);

  await clickCell(page, 0, 1);
  await page.keyboard.press("Delete");
  await checkMenu(1, true);
  await (await ribbonButton(page, "元に戻す")).click();
  await checkMenu(1, false);
});
