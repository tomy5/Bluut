import { defineConfig } from "vite";

// マクロのコマンド（src/cli/bluut.ts）を、Node で動く1つの .js（dist-cli/bluut.js）にまとめる。
// エンジンのコードは拡張子なしで import しているので、Node でそのままは動かせないため。
// 言語の文言（i18n）も1つのファイルに入れる（子のプロセスは、権限の仕組みでこのフォルダしか読めないので）
export default defineConfig({
  logLevel: "warn",
  build: {
    ssr: "src/cli/bluut.ts",
    outDir: "dist-cli",
    emptyOutDir: true,
    target: "node25",
    minify: false,
    rollupOptions: {
      output: { entryFileNames: "bluut.js", inlineDynamicImports: true },
    },
  },
});
