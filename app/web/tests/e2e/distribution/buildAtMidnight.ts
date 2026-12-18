import { execFileSync } from "node:child_process";
import { mock } from "node:test";
import { build, preview } from "vite";

// 時計とタイムゾーンを変えるのはビルド用の子プロセスだけにする。
if (import.meta.main) {
  const outDir = process.argv[2];
  if (!outDir) throw new Error("テスト用のビルド出力先を指定してください");
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-31T15:00:00Z") });
  await build({ build: { outDir, emptyOutDir: false }, logLevel: "error" });
}

export async function buildAtMidnight(outDir: string) {
  execFileSync(process.execPath, [import.meta.filename, outDir], { env: { ...process.env, TZ: "UTC" } });
  return preview({ configFile: false, build: { outDir }, preview: { host: "127.0.0.1", port: 0 } });
}
