import { readFileSync } from "node:fs";
import { join } from "node:path";

// 変換前の色やフォントの指定を、app.css の読み込み順で検査する。
const root = join(import.meta.dirname, "../../../src/app");
export const css = readFileSync(join(root, "app.css"), "utf8").replace(
  /^@import "(.+?\.css)";$/gm,
  (_, file: string) => readFileSync(join(root, file), "utf8"),
);
