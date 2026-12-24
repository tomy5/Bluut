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
| `npm run bench` | [性能測定](#性能測定)（`bench/*.bench.ts`） |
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

## 性能測定

`app/web/` で実行する。[性能目標](../docs/design/performance.md#性能目標)の判定には MacBook Air（M3）と Chrome を使い、クラウドの測定値は使わない。比較には同じ環境・行数・指標を使う。

| 確かめたいこと | 測定方法 | 比較するときの注意 |
| --- | --- | --- |
| スクロールや入力の応答 | [ブラウザ計測](web/tests/perf/) | データの取得と描画を含め、同じ行数・表示環境で比べる |
| 計算・検索・変換の処理時間 | [エンジン計測](web/bench/) | Node.js の測定値を画面の応答時間として扱わない |
| 大きな編集を繰り返したときのメモリ | [連続操作](#連続操作のメモリを測る) | 回収後に残る量とプロセス全体の最大値を分ける |

操作ごとの比較、連続操作、ブラウザ計測の結果はリポジトリ直下の `out/performance.jsonl` に追記され、`out/performance.html` で推移を確認できる。[性能測定結果](../docs/benchmarks.md)には測定日、対象の版、環境、データ量、測定範囲、試行回数を添える。

### 計測用のデータ

計測に使う100万行の CSV は `../../site/samples/large/売上_100万行.csv`（git には入れない。`npm run bench` と `npm run bench:browser` は、なければ `tools/samples/gen-csv.ts` で作る）。列の多い表を試す10万行×100列の CSV は `npm run gen:wide` で `../../site/samples/large/売上_100000行_100列.csv`（約91MB）に作る（20列の並びを5回くり返し、2回目からは列名に「_2」…を付ける。`--columns=列数` で列の数を変えられる）。

### ブラウザで測る：`npm run bench:browser`

ヘッドレスの Chromium で大きな CSV を実際に開き、スクロールし、セルを直して測る。

- 読み込み、スクロール、検索、数式、並べ替え、健康診断、保存と再読み込みなどを測る。検索は入力から最初のセルの選択と件数表示までをそれぞれ測る
- 操作に応じて10万行または100万行の売上データを使う
- 自動復旧では初回と1セル変更後の記録、記録中のセル更新、復元を Worker の要求から応答まで測る。タブを閉じて再度開き、後から編集した値が残ることも確認する
- 設定は playwright.perf.config.ts、テストは tests/perf/

### エンジンだけを測る：`npm run bench`

Vitest の bench で、エンジンだけを Node.js で動かして測る。ファイルは bench/ にある。

| 測るもの | ファイル |
| --- | --- |
| 並べ替え | sort.bench.ts |
| 絞り込み | filter.bench.ts |
| 検索 | find.bench.ts |
| 数式（集計対象・LOOKUP の検索元・無関係な列の変更と全行再計算） | formula.bench.ts |
| 集計 | summary.bench.ts |
| 健康診断 | dataCheck.bench.ts |
| 5万行×4列の貼り付けと取り消し | paste.bench.ts |
| 保存時の空行整理 | save-blanks.bench.ts |
| 編集 | edit.bench.ts |
| ファイル | file.bench.ts |
| CSV | csv.bench.ts |
| 重複の削除 | duplicates.bench.ts |
| マクロでの列の読み書き | macro.bench.ts |
| 計測方法の検証。型付き配列と通常の配列で合計の計算時間を比較する | baseline.bench.ts |

### 操作ごとの比較

`npm run bench -- workflows` を実行する。売上データ（10万行・100万行、各20列）を使い、表全体のコピーと復元、ファイルの読み書き、初回の履歴作成、1行目を見出しにしたときのデータ型の再判定を計測する。セル範囲のコピーと貼り付けは両方とも先頭10万行を使う。環境変数 `BLUUT_PROFILE` に `clip`、`file`、`save`、`width` を指定すると、該当する操作に絞れる。

経過時間は Node.js での処理時間。CSV の型推定、画面表示、OS のクリップボードとの転送は含まない。メモリは操作前後のプロセス全体の RSS（MiB）。先行処理や回収待ちの領域も含み、処理中の最大値や単独の確保量は表さない。各操作は1回計測する。データ型の再判定のみ、貼り付けから再判定までを3回計測する。差が小さい場合は追加で計測し、再現性を確認する。

### 連続操作のメモリを測る

`npm run bench -- endurance --execArgv=--expose-gc` を実行する。10万行の CSV を開いて新規ブックに戻る操作を5回、10万セルの貼り付けと一括置換を各12回繰り返す。全24回の取り消しとやり直しで値を確かめる。メモリ回収後のヒープと配列バッファの合計をプロセス全体の RSS と分けて記録する。RSS は先行する処理の影響も受けるため、ブック切り替え直後の値だけでメモリの解放を判断しない。

同じコマンドで5,000行の追加と取り消しを60回繰り返し、1回目と60回目のメモリを比較する。

同じコマンドの先頭に `BLUUT_STRESS=1` を付けると、200万セルの上書きと取り消し、100万行×20列の連続読み込み、100テーブルの表示行取得、4表の LOOKUP、100列の数式の再計算も測る。描画時間は含まない。3回測定した項目の95パーセンタイルは最大値に等しい。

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
