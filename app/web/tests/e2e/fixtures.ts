import { expect, test as base, type WebError } from "@playwright/test";

export { expect, type Locator, type Page } from "@playwright/test";

// 画面の検証が通っても、未処理の例外があれば失敗にする。別タブや途中で閉じた窓も対象。
export const test = base.extend({
  context: async ({ context }, use) => {
    const errors: string[] = [];
    const record = (event: WebError) => {
      const error = event.error();
      errors.push([event.page()?.url(), error.stack ?? error.message].join("\n"));
    };
    context.on("weberror", record);
    try {
      await use(context);
    } finally {
      context.off("weberror", record);
      expect(errors, "ブラウザの未処理例外").toEqual([]);
    }
  },
});
