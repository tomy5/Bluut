import { expect, type Locator, type Page } from "@playwright/test";
import { ribbonButton } from "../helpers";

export async function macroEditor(page: Page) {
  const button = await ribbonButton(page, "マクロ");
  await button.click();
  const dialog = page.getByRole("region", { name: "マクロ", exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

export async function closeMacro(dialog: Locator) {
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(dialog).toBeHidden();
}

export async function runOnBook(dialog: Locator) {
  await dialog.getByRole("button", { name: "ブックで実行", exact: true }).click();
  const name = await dialog.getByTestId("macro-name").inputValue();
  await expect(dialog.getByRole("alert")).toContainText(name);
  await dialog.getByRole("button", { name: "実行する" }).click();
}
