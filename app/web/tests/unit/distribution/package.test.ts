import { describe, expect, it } from "vitest";
import { ZipReader } from "../../../src/engine/io/zip";
import { appFiles, zip } from "../../../tools/packaging/package";

// 社内のサーバーに置く zip（npm run package）
describe("package", () => {
  it("アプリとハンドブック、必要な画像とサンプルを入れる。紹介ページ・その他の写真・動画と .map は入れない", () => {
    expect(appFiles(["sw.js", "about/index.html", "assets/index.js", "assets/index.js.map", "docs/formulas.html", "docs/enterprise.html", "docs/index.html", "docs/handbook.css", "images/icon.svg", "images/overview.png", "images/a.png", "videos/a.mp4", "samples/a.csv", "fonts/a.woff2", "index.html"])).toEqual([
      "assets/index.js",
      "docs/enterprise.html",
      "docs/formulas.html",
      "docs/handbook.css",
      "docs/index.html",
      "fonts/a.woff2",
      "images/icon.svg",
      "images/overview.png",
      "index.html",
      "samples/a.csv",
      "sw.js",
    ]);
  });

  it("作った ZIP を読み戻すと、名前（日本語も）と中身が同じ", async () => {
    const big = new TextEncoder().encode("東京".repeat(1000));
    const small = new Uint8Array([1, 2, 3]);
    const data = zip([
      { name: "bluut/index.html", data: big },
      { name: "bluut/置き方.txt", data: small },
    ]);
    const reader = await ZipReader.open(new Blob([data as Uint8Array<ArrayBuffer>]));
    expect(await reader.read("bluut/index.html")).toEqual(big);
    expect(await reader.read("bluut/置き方.txt")).toEqual(small);
  });
});
