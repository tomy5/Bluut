// 動かす Node の場所を、絶対パスで決める（vscode に依存しない）。
// 名前だけ（node）で起こすと、Windows では PATH より先に今のフォルダが探され、もらったフォルダに置かれた node.exe が動き得る。
// そこで PATH を自分で探し、見つけた絶対パスで起こす

import { accessSync, constants, statSync } from "node:fs";
import { posix, win32 } from "node:path";

/**
 * 設定の値（空なら node）から、Node の絶対パスを求める。見つからなければ null。
 * PATH の中の相対パス（. など）と空の欄は、動かす場所で変わるので探さない。設定に書かれた相対パスも、同じ理由で使わない
 */
export function resolveNode(setting: string, pathValue: string, platform: NodeJS.Platform, runnable: (path: string) => boolean): string | null {
  const windows = platform === "win32";
  const path = windows ? win32 : posix;
  const name = setting.trim() || "node";
  if (path.isAbsolute(name)) return name;
  if (path.basename(name) !== name) return null;
  const file = windows && path.extname(name) === "" ? `${name}.exe` : name;
  for (const entry of pathValue.split(path.delimiter)) {
    // Windows の PATH には、" で囲んだ欄があり得る
    const folder = windows ? entry.replaceAll('"', "") : entry;
    if (!path.isAbsolute(folder)) continue;
    const found = path.join(folder, file);
    if (runnable(found)) return found;
  }
  return null;
}

/** 起こせるファイルか（フォルダと、実行の許可のないファイルを除く） */
export function isRunnable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
