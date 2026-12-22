import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

// 紹介ページとハンドブックの共有画像を ../../site/images/ に出力する（npm run docs:screenshots）。
// 普段の E2E とは分け、写真がぶれないよう1つずつ順に撮る。
export default defineConfig({
  ...base,
  testDir: "tools/media/screenshots",
  outputDir: "test-results/docs",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  projects: [
    {
      name: "chromium",
      // 表示言語は日本語（ブラウザの言語に合わせて決めるため）
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 760 }, deviceScaleFactor: 2, colorScheme: "light", locale: "ja-JP" },
    },
  ],
});
