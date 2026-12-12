// 子のプロセス（型の確かめ・マクロ）に渡す環境変数。
// マクロからは process が使えるので、親の環境をそのまま渡すと、トークンなどの秘密の値がブックやターミナルに出され得る。
// 「渡さないもの」を並べると漏れるので、動かすのに要るものだけを並べ、ほかは渡さない

const PASSED: ReadonlySet<string> = new Set([
  // パスを数える元と言葉（src/cli/frogel.ts が読む）
  "INIT_CWD",
  "FROGEL_REAL_BASE",
  "FROGEL_LANG",
  // 言葉と時刻帯（今日の日付などは時刻帯で決まる）。LC_ で始まるものをまとめて許すと、別の用途の値も通るので、1つずつ書く
  "LANG",
  "LC_ALL",
  "LC_COLLATE",
  "LC_CTYPE",
  "LC_MESSAGES",
  "LC_MONETARY",
  "LC_NUMERIC",
  "LC_TIME",
  "TZ",
  // 一時フォルダ
  "TMPDIR",
  "TEMP",
  "TMP",
  // ターミナルの色
  "TERM",
  "COLORTERM",
  "NO_COLOR",
  "FORCE_COLOR",
  // Windows で Node を起こすのに要る
  "SYSTEMROOT",
  "WINDIR",
]);

/** 親の環境から、子に渡すものだけを選ぶ。Windows では名前の大文字・小文字がそろわない（SystemRoot など）ので、区別しない */
export function childEnv(parent: NodeJS.ProcessEnv, realBase: string): NodeJS.ProcessEnv {
  const passed = Object.entries(parent).filter(([name]) => PASSED.has(name.toUpperCase()));
  return { ...Object.fromEntries(passed), FROGEL_REAL_BASE: realBase };
}
