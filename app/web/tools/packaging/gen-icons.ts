// アプリの SVG から、PWA 用の 192・512px と iPhone 用の 180px の PNG を作る。
// public/file-icon.svg（.bluut のファイルのアイコン。manifest の file_handlers の icons）からは 256・512px を作る。
// アイコンの絵を変えたら npm run icons で作り直す。描くのは Playwright の Chromium（ブラウザと同じ描き方にするため）
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const svg = readFileSync("public/icon.svg", "utf8");
for (const target of ["../../site/about/icon.svg", "../../site/images/icon.svg"]) {
  writeFileSync(target, svg);
}

const fileIcon = readFileSync("public/file-icon.svg", "utf8");

const targets: { file: string; size: number; source: string }[] = [
  { file: "public/icon-192.png", size: 192, source: svg },
  { file: "public/icon-512.png", size: 512, source: svg },
  { file: "public/apple-touch-icon.png", size: 180, source: svg },
  { file: "public/file-icon-256.png", size: 256, source: fileIcon },
  { file: "public/file-icon-512.png", size: 512, source: fileIcon },
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const { file, size, source } of targets) {
  await page.setViewportSize({ width: size, height: size });
  const sized = source.replace("<svg ", `<svg width="${size}" height="${size}" `);
  // iPhone のホーム画面では透明部分が黒くなるのを避けるため白地にする。
  const background = file === "public/apple-touch-icon.png" ? "#FFFFFF" : "transparent";
  await page.setContent(`<html><body style="margin:0;background:${background}">${sized}</body></html>`);
  writeFileSync(file, await page.locator("svg").screenshot({ omitBackground: true }));
  process.stdout.write(`${file}（${size}px）\n`);
}
await browser.close();
