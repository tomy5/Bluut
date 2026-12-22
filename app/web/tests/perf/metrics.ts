import { test, type Page } from "@playwright/test";
import { recordPerformance, type Measurement } from "../../tools/metrics/performance";

export function recordBrowser(page: Page, rows: number, values: Measurement[]) {
  const browser = page.context().browser()!;
  const mode = test.info().project.use.headless === false ? "headed" : "headless";
  recordPerformance(rows, [browser.browserType().name(), browser.version(), mode].join(" "), values);
}
