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
async function render(source: string, size: number, background = "transparent"): Promise<Buffer> {
  // SVG のメディアクエリが 16px 用の絵を選べるよう、画面も画像と同じ大きさにする。
  await page.setViewportSize({ width: size, height: size });
  const sized = source.replace("<svg ", `<svg width="${size}" height="${size}" `);
  await page.setContent(`<html><body style="margin:0;background:${background}">${sized}</body></html>`);
  return page.locator("svg").screenshot({ omitBackground: true });
}

for (const { file, size, source } of targets) {
  // iPhone のホーム画面では透明部分が黒くなるのを避けるため白地にする。
  const background = file === "public/apple-touch-icon.png" ? "#FFFFFF" : "transparent";
  writeFileSync(file, await render(source, size, background));
  process.stdout.write(`${file}（${size}px）\n`);
}

// 512px から縮小すると 16px で隙間がつぶれる。Mac と Windows の両方で専用の絵を使う。
// ICO は 6 バイトのヘッダー、画像ごとに 16 バイトの目次、各サイズの PNG を順に並べる。
const sizes = [16, 24, 32, 48, 64, 128, 256];
const directory = Buffer.alloc(6 + 16 * sizes.length);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(sizes.length, 4);
const images: Buffer[] = [];
let offset = directory.length;
for (const [index, size] of sizes.entries()) {
  const png = await render(svg, size);
  if (size === 16) writeFileSync("../desktop/icon-16.png", png);
  const entry = 6 + index * 16;
  directory[entry] = directory[entry + 1] = size === 256 ? 0 : size;
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(png.length, entry + 8);
  directory.writeUInt32LE(offset, entry + 12);
  images.push(png);
  offset += png.length;
}
writeFileSync("../desktop/icon.ico", Buffer.concat([directory, ...images]));
await browser.close();
