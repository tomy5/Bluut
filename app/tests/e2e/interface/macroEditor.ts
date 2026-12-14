import { expect, type Locator, type Page } from "@playwright/test";
import { ribbonButton } from "../helpers";

export async function macroEditor(page: Page) {
  const button = await ribbonButton(page, "マクロ");
  const [popup] = await Promise.all([page.waitForEvent("popup"), button.click()]);
  const dialog = popup.getByRole("dialog", { name: "マクロ", exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

export async function closeMacro(dialog: Locator) {
  await Promise.all([
    dialog.page().waitForEvent("close"),
    dialog.getByRole("button", { name: "閉じる" }).click(),
  ]);
}

export async function runWithF5(dialog: Locator) {
  await dialog.getByTestId("script-source").press("F5");
  const name = await dialog.getByTestId("macro-name").inputValue();
  await expect(dialog.getByRole("alert")).toContainText(name);
  await dialog.getByRole("button", { name: "実行する" }).click();
}
