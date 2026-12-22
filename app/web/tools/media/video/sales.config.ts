import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: ".", testMatch: "sales.capture.ts", timeout: 180000, workers: 1,
  outputDir: "../../../test-results/capture-"+process.env.SCENE,
  use: { baseURL:"http://localhost:4189", locale:"ja-JP", colorScheme:"light",
    viewport:{ width:1280,height:720 }, permissions:["clipboard-read","clipboard-write"],
    screenshot:"only-on-failure", video:{ mode:"on",size:{ width:1280,height:720 }} },
});
