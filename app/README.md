# app（開発用）

作業分担と完了条件は[開発体制](../AGENTS.md)、Bluut 固有の実装・検証の決まりは[開発ガイドライン](../docs/development-guidelines.md)を参照。仕組みと判断の理由は[設計書](../docs/design/README.md)、使い方は[ハンドブック](../site/handbook/index.html)にまとめている。

## 開発環境と起動

ブラウザ版とデスクトップ版は画面と計算エンジンを共有する。どちらの開発にも **Node.js 26 と npm** を使う。[GitHub Actions](../.github/workflows/ci.yml) も Node.js 26 でテストする。手元のバージョンは `node -v` と `npm -v` で確認できる。

共通の画面をブラウザで確認するには、リポジトリのルートから次のコマンドを実行し、ターミナルに表示された URL をブラウザで開く。

```sh
cd app/web
npm ci
npm run dev
```

`npm ci` は新しい作業ディレクトリを使うときや [package-lock.json](web/package-lock.json) が変わったときに実行する。通常の起動は `app/web/` で `npm run dev` だけでよい。

### 作業別の準備

| 作業 | 追加で必要なもの |
| --- | --- |
| E2E・ブラウザでの性能計測・画面撮影・統計グラフの PNG 出力 | Playwright 用の Chromium。初回は `app/web/` で `npx playwright install chromium` を実行する |
| デスクトップ版 | ブラウザ版をビルドし、`app/desktop/` でも `npm ci` で Electron などを入れる。Mac 版の作成には macOS と Python 3 が必要。[ビルド手順](desktop/README.md#ビルド) |
| 紹介動画 | 撮影用の Mac に Chromium と FFmpeg を用意する。日本語版では Python 3 と VOICEVOX も使う。[言語別の撮影手順](../docs/marketing/video.md#撮り方) |

## コマンド

以下のコマンドとパスは `app/web/` を基準にする。

| コマンド | 内容 |
| --- | --- |
| `npm ci` | ロックファイルの内容で依存ライブラリを入れ直す。既存の `node_modules/` は置き換わる |
| `npm run dev` | 開発サーバーを起動 |
| `npm run typecheck` | 型チェック（画面側・Worker側・設定ファイル） |
| `npm test` | 型チェックと単体テスト |
| `npm run test:watch` | 単体テストを、ファイルを変えるたびに流す。型チェックはしない |
| `npm run test:e2e` | 本番ビルドに対して Playwright の E2E テスト |
| `npm run bench` | 性能計測（`bench/*.bench.ts`） |
| `npm run bench:browser` | ブラウザで大きな表を操作し、読み込み・検索などの時間を計測する |
| `npm run build` | 型チェックして本番ビルド（`dist/` に出す） |
| `npm run preview` | ビルドした `dist/` を手元で開く。先に `npm run build` が要る |
| `npm run docs:screenshots` | 人向けの説明（`../../site/images/`）に載せる画面の写真を撮る（`tools/media/screenshots/`） |
| `npm run docs:video` | 問い合わせ編の動画と表紙を生成する。日本語版を上書きしないよう、[撮影手順](../docs/marketing/video.md#撮り方)に従って言語を指定する |
| `npm run docs:video:upload` | GitHub Releases の media にある公開動画を差し替える。[公開前の許可と手順](../docs/marketing/video.md#動画)を確認する |
| `npm run samples` | サンプルのブック（`../../site/samples/bluut/`・`../../site/samples/macros/`）を作り直す |
| `npm run gen:wide` | 列の多い表を試す CSV を作る。くわしくは下にある |
| `npm run stats` | [開発規模の推移](../docs/design/architecture.md#コードの量の推移)を集計し、リポジトリ直下の `out/` に5区分の日別グラフ（`stats-categories.html`・PNG・CSV）と従来の日別・時間別 CSV を出力する |
| `npm run icons` | `public/icon.svg` と `public/file-icon.svg` から各サイズの PNG と Windows 用の ICO を作り、アプリの SVG を紹介ページと文書にコピーする |
| `npm run package` | 社内のサーバーに置くための zip を作る（`tools/packaging/package.ts`） |
| `npm run licenses` | 開発だけで使うものも含めた、ライブラリのライセンスの一覧を出す |
| `npm run macro -- init\|types\|run\|debug …` | マクロのコマンド（`src/cli/bluut.ts` を `dist-cli/` にまとめてから動かす）。`init <フォルダ> <ブック.bluut>` でマクロを書くフォルダを作り、`types` で型定義を作り直し、`run <マクロ.ts> <ブック.bluut>` で型を確かめてから動かす（`--slow <ミリ秒>` で1手ずつ書き戻す）。`debug <マクロ.ts> <ブック.bluut>` は1手ずつ書き戻しながら VS Code のデバッガーを待つ（`init` が書く .vscode/launch.json の「Bluut：マクロをデバッグ」で F5）。Node 25 以上が要る |
| `npm run vscode:package` | Bluut の VS Code 拡張を作る（`src/vscode/` と `dist-cli/bluut.js` を `dist-vscode/` に並べ、`release/bluut-macro-<バージョン>.vsix` にする）。入れ方は `code --install-extension release/bluut-macro-<バージョン>.vsix`。入れると、マクロの .ts を開いて F5 で動かせる |

### 変更に合わせた確認

- 文書のリンクと見出しを確かめるには `npx vitest run tests/unit/docs/docs-links.test.ts` を使う。外部 URL の到達確認は含まない。
- 紹介ページの日英の対応は `npx vitest run tests/unit/docs/about-parity.test.ts` で確認する。
- ハンドブックと紹介ページを含む本番ビルドの確認には `npx playwright test tests/e2e/distribution/pwa.spec.ts` を使う。

テストの範囲と全件を実行する条件は[開発ガイドライン](../docs/development-guidelines.md#テストの範囲)に従う。

### 対象を絞って実行する

実装単位のテストは `src/` で対象ファイルの隣に置く。例えば、CSV の読み書きだけを確認するときは `npx vitest run src/engine/io/csv/` を使う。

複数の機能にまたがるテストは `tests/unit/` から選ぶ。文書は `docs/`、構成・表示の共通ルール・集計は `architecture/`、配布物は `distribution/`、サンプルは `samples/`、マクロのコマンドは `macro/` にある。

エンジンの単体テストで共用する表、数式エラー、保存ファイル、乱数の準備は `tests/unit/engine/` にまとめる。集計では単体テストに含まれる。

画面の操作は `npx playwright test tests/e2e/files/` のようにフォルダを指定できる。複数の操作に関わる変更では、関連するフォルダを合わせて確認する。

| 操作 | `tests/e2e/` 内の場所 |
| --- | --- |
| 開く・保存・履歴 | `files/` |
| セルの編集・行や列の操作 | `editing/`、`tables/`、`columns/` |
| 数式・定数・集計 | `formula/` |
| 検索・並べ替え・絞り込み・健康診断 | `query/` |
| 表示・キーボード操作・リボンやパネル | `display/`、`navigation/`、`interface/` |
| 配布・オフライン・通信 | `distribution/` |

基本操作を通して確認する `smoke.spec.ts`、共通の操作をまとめた `helpers.ts`、型定義の `global.d.ts` は `tests/e2e/` 直下にある。

E2E を追加するときは `tests/e2e/fixtures.ts` から `test` と `expect` を読み込む。別ウィンドウを含め、未処理の例外があるとテストは失敗する。数式の操作には `formula/formulaHelpers.ts`、保存先と書き込みの制御には `files/fakeFs.ts`、マクロエディタには `interface/macroEditor.ts` を使える。

実行時はポート 4173 を空けておく。毎回ビルドした内容を専用のサーバーで確認する。失敗の再現には、例えば `npx playwright test local-save.spec.ts --repeat-each=3 --trace retain-on-failure` を使う。失敗時の記録は `test-results/e2e/` に残る。

### 計測用のデータ

`npm run bench -- workflows`、`npm run bench -- endurance --execArgv=--expose-gc`、`npm run bench:browser` で生成したグラフは `../../out/performance.html` で確認できる。

計測に使う100万行の CSV は `../../site/samples/large/売上_100万行.csv`（git には入れない。`npm run bench` と `npm run bench:browser` は、なければ `tools/samples/gen-csv.ts` で作る）。列の多い表を試す10万行×100列の CSV は `npm run gen:wide` で `../../site/samples/large/売上_100000行_100列.csv`（約91MB）に作る（20列の並びを5回くり返し、2回目からは列名に「_2」…を付ける。`--columns=列数` で列の数を変えられる）。

## フォルダ構成

`app/` の下に [web/](web/) と [desktop/](desktop/README.md) を置く。共通の画面と計算エンジンは Web 版でビルドし、デスクトップ版に同梱する。

### web/ の構成

| 場所 | 内容 |
| --- | --- |
| `../../docs/` | [設計・開発・制作資料](../docs/README.md) |
| `../../site/` | ハンドブック、共有画像、[紹介ページ](../site/about/index.html)、[紹介動画の制作・配信](../docs/marketing/video.md#紹介動画)、[サンプル](../site/samples/README.md) |
| `src/` | アプリのコード（`ui/` 画面の外枠、`grid/` 表の描画、`engine/` Worker で動く計算、`macro/` マクロの API と型定義、`cli/` マクロのコマンド、`vscode/` VS Code の拡張、`shared/` 両方で使う型、`pwa/` オフライン用） |
| `tests/` | `e2e/` 画面のテスト、`perf/` ブラウザでの計測、`unit/` 構成のテスト、`fixtures/` テストで使うデータ |
| `bench/` | Node での性能計測 |
| `tools/media/` | `screenshots/` 公開用の画面撮影、`video/` 紹介動画の収録・字幕・音声・合成 |
| `tools/metrics/` | コード量の集計と性能の測定結果の記録 |
| `tools/samples/` | 計測用の CSV と配布用のサンプルブックの生成 |
| `tools/packaging/` | ビルド日、アイコン、ライセンス、社内配布用の zip と VS Code 拡張の作成 |
| `public/` | アイコンなど、そのまま公開するファイル |
| `index.html`、`*.config.ts`、`tsconfig*.json` | 入口のページと、ビルド・テスト・型チェックの設定 |

`node_modules/`・`dist/`・`dist-cli/`・`dist-vscode/`・`release/`・`test-results/` は自動でできるもの（git には入れない）。

## 構成の要点

- `src/engine` は Web Worker で動く。`tsconfig.worker.json` は DOM の型を含めないので、DOM を使うと型チェックで失敗する。React や画面側のコードを import すると `tests/unit/architecture/engine-boundary.test.ts` が失敗する
- 画面側と Worker のメッセージの型は `src/shared/protocol.ts` に置く
