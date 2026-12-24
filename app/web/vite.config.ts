import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, cpSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, sep } from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { build, type Plugin } from "vite";
import { fileURLToPath } from "node:url";
import { buildDate } from "./tools/packaging/buildDate.ts";

// Vite は Worker ごとに別々にビルドする。実行環境は分けたまま、コンパイラの配布ファイルだけを共有する。
function sharedCompiler() {
  let fileName: string;
  const resolveCompiler: Plugin = {
    name: "bluut-resolve-compiler",
    enforce: "pre",
    apply: "build",
    resolveId(id) {
      if (id === "typescript-browser") {
        return { id: "./" + fileName, external: "relative" };
      }
    },
  };
  const emitCompiler: Plugin = {
    name: "bluut-emit-compiler",
    apply: "build",
    async buildStart() {
      const result = await build({
        configFile: false,
        logLevel: "error",
        build: {
          write: false,
          copyPublicDir: false,
          rolldownOptions: {
            input: fileURLToPath(import.meta.resolve("typescript-browser")),
            preserveEntrySignatures: "strict",
          },
        },
      });
      if (Array.isArray(result) || !("output" in result) || result.output.length !== 1) {
        throw new Error("TypeScript のビルド結果が単独のファイルになっていません");
      }
      const chunk = result.output[0];
      if (!chunk || chunk.type !== "chunk") throw new Error("TypeScript のコードがありません");
      fileName = basename(chunk.fileName);
      this.emitFile({ type: "asset", fileName: chunk.fileName, source: chunk.code });
    },
  };
  return { emitCompiler, resolveCompiler };
}

const { emitCompiler, resolveCompiler } = sharedCompiler();

/**
 * Service Worker（src/pwa/sw.js）を、そのビルドのファイルの一覧と版を入れて dist/sw.js として書き出す。
 * 一覧があるので、入れたときに計算エンジンの Worker も含めて確実に取り置ける。
 * 依存ライブラリ（vite-plugin-pwa など）を増やさないよう、ここで自前で行う
 */
function serviceWorker(): Plugin {
  const manifestName = "manifest.webmanifest";
  return {
    name: "bluut-service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle).filter((file) => !file.endsWith(".map") && file !== "index.html");
      // public の中のフォルダ（fonts など）の中のファイルも入れる
      const fromPublic = (readdirSync("public", { recursive: true }) as string[])
        .map((file) => file.split(sep).join("/"))
        .filter((file) => !file.split("/").some((part) => part.startsWith(".")) && statSync(`public/${file}`).isFile());
      // Chrome はインストール済みのアイコンを URL の変更で検知する。
      // 画像が変わったときだけ URL を変え、オフラインでも同じ URL で取得できるようにする。
      type Icon = { src: string };
      const manifest: { icons: Icon[]; file_handlers: { icons?: Icon[] }[] } =
        JSON.parse(readFileSync(join("public", manifestName), "utf8"));
      const icons = [...manifest.icons, ...manifest.file_handlers.flatMap((handler) => handler.icons ?? [])];
      for (const icon of icons) {
        const hash = createHash("sha256").update(readFileSync(join("public", icon.src))).digest("hex").slice(0, 12);
        icon.src += `?v=${hash}`;
      }
      this.emitFile({ type: "asset", fileName: manifestName, source: JSON.stringify(manifest, null, 2) });
      const files = [...new Set([...built, ...fromPublic, ...icons.map((icon) => icon.src)])].sort();
      const version = createHash("sha256").update(files.join("\n")).digest("hex").slice(0, 12);
      // 印（__PRECACHE__・__VERSION__）は sw.js の中に1つずつだけ書く
      const source = readFileSync("src/pwa/sw.js", "utf-8")
        .replace("__PRECACHE__", JSON.stringify(files))
        .replace("__VERSION__", JSON.stringify(version));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

/** 公開の場所の samples/ に写すサンプル（リポジトリの site/samples/ からの場所 → 公開の場所の samples/ からの場所）。
 * リポジトリではフォルダを分けているが、公開の場所では前からのリンクが切れないよう、置き場所を変えない */
const INTRO_SAMPLES: readonly [string, string][] = [
  ["csv/01_売上_基本.csv", "01_売上_基本.csv"],
  ["csv/03_空欄と空行.csv", "03_空欄と空行.csv"],
  ["csv/14_長い文章.csv", "14_長い文章.csv"],
  ["bluut/15_数式.bluut", "15_数式.bluut"],
  ["bluut/24_データの健康診断.bluut", "24_データの健康診断.bluut"],
  ["large/売上_10万行.csv", "large/売上_10万行.csv"],
];

function ensureLargeSample() {
  execFileSync(process.execPath, ["tools/samples/gen-csv.ts", "100000", "../../site/samples/large/売上_10万行.csv", "--if-missing"], { stdio: "ignore" });
}

/** 紹介ページ、ハンドブックとその素材、サンプルは、Service Worker の取り置きの一覧を作ったあとに写す */
function introSite(version: string): Plugin {
  let outDir = "dist";
  return {
    name: "bluut-intro-site",
    configureServer(server) {
      server.middlewares.use("/samples", (req, res, next) => {
        const sample = INTRO_SAMPLES.find(([, to]) => encodeURI("/" + to) === req.url);
        if (!sample) return next();
        const [from] = sample;
        if (from.startsWith("large/")) ensureLargeSample();
        res.setHeader("Content-Type", from.endsWith(".csv") ? "text/csv" : "application/octet-stream");
        createReadStream(join("../../site/samples", from)).on("error", next).pipe(res);
      });
    },
    configResolved(config) {
      outDir = config.build.outDir;
    },
    writeBundle() {
      cpSync("../../site/about", join(outDir, "about"), { recursive: true });
      for (const file of ["about/index.html", "about/en/index.html"]) {
        const html = join(outDir, file);
        writeFileSync(html, readFileSync(html, "utf8").replace("<!-- web-version -->", " " + version));
      }
      // 公開済みの /docs/ を維持する。共有画像は原稿と配布先で同じ相対パスを使う。
      cpSync("../../site/handbook", join(outDir, "docs"), { recursive: true });
      cpSync("../../site/images", join(outDir, "images"), { recursive: true });
      // 紹介ページとハンドブックは、手元ではソースのまま、配布時は共通の fonts/ から書体を読む。
      for (const file of ["about/site.css", "docs/handbook.css"]) {
        const css = join(outDir, file);
        writeFileSync(css, readFileSync(css, "utf8").replace("../../app/web/public/fonts/", "../fonts/"));
      }
      // 動画（mp4）は git に入れず、GitHub の Releases の media に置く。公開版のビルド（pages.yml）が先に取ってくる。手元になければ写さない
      cpSync("../../site/videos", join(outDir, "videos"), { recursive: true });
      // 紹介ページからダウンロードして試せるサンプル（同じ場所から配ると、押しただけでダウンロードになる）。
      // 10万行のサンプル（18MB）は git に入れず、なければここで作る（乱数の種を固定しているので毎回同じデータ。2026-12-11）
      ensureLargeSample();
      for (const [from, to] of INTRO_SAMPLES) cpSync(join("../../site/samples", from), join(outDir, "samples", to));
    },
  };
}

/**
 * Content-Security-Policy（ビルドしたアプリだけ。開発中の Vite はページの中にスクリプトを入れるので付けない）。
 * 通信・スクリプト・Worker・フォント・画像は、アプリを置いた場所（'self'）からだけにする。データを外へ送らないことを、
 * ブラウザにも守らせるため（2026-12-10）。GitHub Pages ではレスポンスのヘッダーを付けられないので <meta> で付ける。
 * 画像の blob: は貼り付けた画像などのため、data: は SVG の中の小さな絵のため。スタイルは React の style（CSSOM）だけで、
 * ページの中の <style> は使わない
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

function contentSecurityPolicy(): Plugin {
  return {
    name: "bluut-csp",
    apply: "build",
    // 文字コードの宣言のすぐ後（それより後のスクリプト・スタイルにかかる）
    transformIndexHtml: (html) => {
      const charset = '<meta charset="UTF-8" />';
      if (!html.includes(charset)) throw new Error("index.html に文字コードの宣言がありません");
      return html.replace(charset, `${charset}\n    <meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />`);
    },
  };
}

/**
 * 配るアプリに入るライブラリ（package-lock.json で開発用でないもの）のライセンスの全文を、licenses.txt にまとめる。
 * MIT・BSD などは、配るものに著作権の表示とライセンスの文を付ける決まりなので。ヘルプの「Bluut について」から開く
 */
function licensesText(): string {
  const lock = JSON.parse(readFileSync("package-lock.json", "utf-8")) as {
    packages: Record<string, { version?: string; license?: string; dev?: boolean }>;
  };
  const sections = Object.entries(lock.packages)
    .filter(([path, info]) => path.startsWith("node_modules/") && !info.dev)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, info]) => {
      const files = readdirSync(path)
        .filter((file) => /^(licen[sc]e|notice|third-party-notices|thirdpartynoticetext)/i.test(file))
        .sort();
      const texts = files.map((file) => readFileSync(`${path}/${file}`, "utf-8").trim());
      return [`${path.slice("node_modules/".length)} ${info.version}（${info.license}）`, "=".repeat(60), ...texts].join("\n\n");
    });
  const head = [
    "Bluut",
    "Copyright 2026 tomy5",
    "Apache License 2.0 で公開しています（https://www.apache.org/licenses/LICENSE-2.0）。",
    "",
    "Bluut には、次のライブラリ、アイコン、フォントが入っています。それぞれのライセンスの全文を載せます。",
  ].join("\n");
  const assets = [
    ["GitHub Octicons mark-github-16（MIT）", "=".repeat(60), readFileSync("src/ui/components/octicons-LICENSE.txt", "utf-8").trim()].join("\n\n"),
    ["Noto Sans JP（SIL Open Font License 1.1。Google Fonts から。public/fonts/NotoSansJP.woff2）", "=".repeat(60), readFileSync("public/fonts/NotoSansJP-OFL.txt", "utf-8").trim()].join("\n\n"),
    ["Noto Sans Mono（SIL Open Font License 1.1。Google Fonts から。public/fonts/NotoSansMono-*.woff2）", "=".repeat(60), readFileSync("public/fonts/OFL.txt", "utf-8").trim()].join("\n\n"),
    ["Outfit Bold（SIL Open Font License 1.1。Google Fonts から。public/fonts/Outfit-Bold-bluut.woff2）", "=".repeat(60), readFileSync("public/fonts/Outfit-OFL.txt", "utf-8").trim()].join("\n\n"),
  ];
  return [head, ...sections, ...assets].join("\n\n\n") + "\n";
}

function licenses(): Plugin {
  return {
    name: "bluut-licenses",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "licenses.txt", source: licensesText() });
    },
    configureServer(server) {
      server.middlewares.use("/licenses.txt", (_req, res) => {
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(licensesText());
      });
    },
  };
}

/** アプリの版・ビルドしたコミット・ビルドした日（src/ui/build.d.ts）。ヘルプの「バージョン」に出す */
function buildInfo() {
  let commit = "";
  try {
    commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    // git のない所でのビルド（zip を展開してビルドし直したときなど）は、コミットを出さない
  }
  const version = (JSON.parse(readFileSync("package.json", "utf-8")) as { version: string }).version;
  // その版そのもののビルドか（今のコミットにタグ v0.4.0 が付いているか、タグのコミットからアプリのコードが変わっていないか）。
  // 違えば、そのあとの変更を含むビルド。文書だけを直した push では番号を上げないので、app/ 全体を比べる。
  // git がなければ分からないので、その版とみなす（番号だけを出す）
  let released = commit === "";
  try {
    const tags = execFileSync("git", ["tag", "--points-at", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    released ||= tags.split("\n").some((t) => t.trim() === `v${version}`);
  } catch {
    // タグを読めなければ、そのあとのビルドとして出す
  }
  if (!released && commit !== "") {
    try {
      // 違いがなければ 0 で終わる。違いがあるか、タグがなければ例外になる
      execFileSync("git", ["diff", "--quiet", `v${version}`, "HEAD", "--", ".."], { stdio: "ignore" });
      released = true;
    } catch {
      // 変わっている（またはタグのコミットがない）ので、そのあとのビルドとして出す
    }
  }
  const date = buildDate(new Date());
  return { version, commit, date, released };
}

const appBuild = buildInfo();

export default defineConfig({
  define: { __APP_BUILD__: JSON.stringify(appBuild) },
  // 置く場所のパスによらず動くよう、相対パスでビルドする（GitHub Pages の /bluut/ にも、社内のサーバーの
  // /tools/bluut/ のような途中のパスにも、同じビルドをそのまま置ける。2026-12-10）
  base: "./",
  // licenses は serviceWorker より先に置く（licenses.txt も取り置く一覧に入れるため）
  plugins: [emitCompiler, resolveCompiler, react(), contentSecurityPolicy(), licenses(), serviceWorker(), introSite(appBuild.version)],
  worker: {
    format: "es",
    plugins: () => [resolveCompiler],
  },
  test: {
    include: ["src/**/*.test.ts", "tests/unit/**/*.test.ts"],
    environment: "node",
    benchmark: {
      include: ["bench/**/*.bench.ts"],
    },
  },
});
