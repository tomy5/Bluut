# 配布とセキュリティ

[設計書の目次へ](README.md#目次)

## Electron 版のローカル検証

Apple Silicon 搭載の Mac と Windows x64 で、Web 版と同じ画面と計算エンジンを使う。[ビルド手順](../../app/desktop/README.md)に従い、ファイルからの起動、読み書き、更新を配布形式ごとに検証する。

- 最後に操作したブックのモニター ID を端末に記録する。起動時の最初のウィンドウはそのモニターで最大化する。初回や取り外し後はメイン画面を使う
- Mac 版は商品コードなどへの意図しないピリオドの挿入を防ぐため、Bluut 内でスペースの連続入力による自動変換を無効にする
- 本番ビルドした Web 版をアプリに同梱し、独自プロトコル `bluut://app/` で読み込む。Web サーバーや Service Worker のキャッシュには依存しない
- メインプロセスが起動時の引数や OS のファイルダイアログからパスを受け取り、ウィンドウごとにファイルの ID を発行する。画面側は自分のウィンドウで発行されたファイル ID だけを使って読み書きを依頼する
- シンボリックリンクを開く場合は、選択時にリンク先を解決し、対応形式の通常ファイルに限って ID を発行する。ファイル名、形式、変更検出、書き込み先には実ファイルを使う。別名保存でのリンク指定は拒否する
- CSV や Excel などの[上書き前の確認](file-io.md#保存前の確認)は Web 版と共通。保存先と同じフォルダに一時ファイルを作り、書き込み後に保存先が変わっていないことを確かめてから入れ替える。状態を確認できない場合は保存を中止する。新規ファイルは同名のファイルが存在しない場合だけ作成するため、保存先の選択後に別のアプリが作成したファイルを上書きしない。保存確定後の一時ファイルの削除は、失敗しても保存結果を変えない
- 保存先の変更や操作のキャンセルで不要になったファイル ID は、進行中の読み書きが終わり次第解放する

- 紹介ページは既定のブラウザで開く。ハンドブック、数式リファレンス、ライセンスも同じ方法で開き、オフラインでも読めるように同梱した HTML を使う。外部に渡すファイルは固定した一覧から選ぶ

### Electron 版の更新

起動の5秒後にメインプロセスが GitHub API で GitHub Releases の最新の安定版を確認する。ブックの中身は送らない。

- Mac 版と Windows のポータブル版は、GitHub API で新しいバージョンに該当する配布ファイルがあることを確認してから通知する。利用者が通知からリリースページを開き、手動で入れ替える
- Windows のインストーラー版（NSIS）は、`electron-updater` で更新を自動ダウンロードする。未保存の変更を守るため、適用は「再起動して更新」を押したときに限る。通常の終了時には適用しない
- 「再起動して更新」を押した後、再起動の可否を確認する間は全ウィンドウで新たな入力を止め、すべての許可がそろったときだけ再起動する。中止した場合は入力を再開する。未保存の変更があるときや、編集中、マクロの実行中、応答を確認できないときは再起動しない

## 通信する先

Bluut 本体の通信と、利用者がリンクを開いたときの移動を分けて示す。アプリ・紹介ページ・ハンドブックにはアクセス解析を組み込まない。詳しくは[企業向け資料の通信の表](../../site/handbook/enterprise.html#communication)を参照。

| 種類 | 先 |
| --- | --- |
| [Electron 版の更新](#electron-版の更新) | GitHub API と GitHub Releases から更新情報を取得。Windows のインストーラー版は更新ファイルも取得する |
| ブラウザ版と PWA を配るための取得 | アプリを置いた場所と、同じオリジンだけ。index.html、assets/、fonts/、アイコン、theme.js、manifest.webmanifest、licenses.txt、sw.js |
| 利用者の操作で開くページ | 紹介ページ、ハンドブック、数式リファレンス、ライセンス、GitHub、「不具合を報告」、セルの値のリンク、「新規」。新しいタブで開き、ブックのデータは送らない。「不具合を報告」は、GitHub の入力画面の URL に Bluut のバージョンとビルド日、ブラウザと OS の情報（`navigator.userAgent`）、表示言語を入れる。ビルド時に取得できた場合は短縮コミット ID も入れる |
| リボンまたは紹介ページからサンプルを開く場合 | 同じオリジンの `samples/` から指定されたサンプルを取得する |
| ブックの中身を送る通信 | ない |

ブックは[手元のファイル](workbook.md#ブック)、[自動復旧](file-io.md#自動復旧)の記録は端末の IndexedDB、言語・テーマ・リボンの開閉設定とライブラリに保存した[マクロ](macro.md#コード補完とライブラリ)と[ユーザー定義関数](../../app/web/src/ui/scripts/functionLibrary.ts)は `localStorage`、オフライン起動用のファイルは [Service Worker](#service-worker) のキャッシュに置く。[旧バージョンが保存したデータ](workbook.md#前にブラウザの中に保存したデータ)は自動で削除しない。

- [Service Worker](../../app/web/src/pwa/sw.js) はアプリのファイルを、[サンプルの読み込み処理](../../app/web/src/ui/files/sample.ts) は許可したサンプルを、同じオリジンから GET で取得する
- 復旧用のデータベースは設置先ごとに分け、同じオリジン上の別の設置先の記録を誤って復旧・削除しない。オフライン起動用のキャッシュにはブックの内容を入れない
- 外のサーバーのフォント・解析・エラーの報告は使っていない
- 英語などの文言は、選んだときだけ読み込む

### Content-Security-Policy

ビルドした index.html に、`<meta http-equiv="Content-Security-Policy">` を入れる。文字コードの宣言のすぐ後に置く。設定は `vite.config.ts` の `CONTENT_SECURITY_POLICY` で定義し、`contentSecurityPolicy` で挿入する。

ページからの接続やリソースの読み込みを制限する。適用範囲は次のディレクティブで定め、実際の通信先は[操作テスト](#通信の検証)で確認する。

| 決まり | 値 |
| --- | --- |
| script-src | 'self' 'wasm-unsafe-eval' |
| default-src・style-src・font-src・connect-src・worker-src・manifest-src・base-uri | 'self' |
| img-src | 'self' data: blob: |
| object-src・form-action | 'none' |

- [ブック内のマクロ](macro.md#ブック内のマクロ)で QuickJS を使うため、WebAssembly のコンパイルを許可する。JavaScript の文字列を実行する `unsafe-eval` は許可しない
- GitHub Pages では HTML の meta に設定する。worker-src は Worker の読み込み元を制限する。URL から起動した Worker 内の通信には、そのスクリプトのレスポンスヘッダーで CSP を指定する必要がある（[社内配布の設定例](../../site/handbook/enterprise.html#intranet)）。同一オリジンへの送信や配信物の改変を防ぐ仕組みではない
- ページの中のスクリプトを許さないので、描く前にテーマを決めるスクリプトは public/theme.js に分けた。ハッシュを書く案は、書き換えるたびに直す手間があるので採らない
- スタイルは React の style だけで、ページの中の `<style>` や style 属性の文字は使わない。'unsafe-inline' は要らない
- 開発中の Vite は、ページの中にスクリプトを入れる。そのため、ビルドのときだけ付ける
- 使う人がリンクを押して外のページへ移るのは、このポリシーの対象外とする

### 通信の検証

tests/e2e/distribution/no-external-traffic.spec.ts で、開く・直す・探す・保存・書き出し・言語の切り替えを一通り行い、次のことを確かめる。

- ページ・Worker・Service Worker の通信が、すべて同一オリジンであること。blob:・data: は通信ではないので除く
- 通常操作でページの securitypolicyviolation が発生しないこと
- 別オリジンの応答を Playwright で模擬する。ページからの fetch は meta で遮断され、実際の計算エンジンからの fetch は Worker の CSP ヘッダーがないと届き、設定すると遮断されること

ブラウザ版の通信先は開発者ツールの「ネットワーク」で確認できる。Electron 版のメインプロセスによる更新確認とダウンロードは、このブラウザテストの対象外とする。

## 社内サーバーへの配備

配備手順は企業向け資料の[社内サーバーへの配備](../../site/handbook/enterprise.html#intranet)にある。QuickJS の `.wasm` は `Content-Type: application/wasm` で配信する。

### 相対パスでビルドする

vite.config.ts の base を "./" にする。同じビルドを、GitHub Pages の /bluut/ にも、社内の /tools/bluut/ のような途中のパスにも、そのまま置ける。

- index.html のアイコン・manifest・スクリプトは ./ から、CSS のフォントは ../fonts/ から、Worker は import.meta.url から読む
- Service Worker は import.meta.env.BASE_URL で登録する。受け持つ範囲は、置いた場所になる
- 紹介ページへのリンクは、https://tomy5.github.io/bluut/about/ の絶対アドレスにする。公開の場所のための宣伝のページで、開けなくてもアプリの動きには関わらないため

### 配布用の zip

`app/web/` で `npm run package` を実行すると、[package.ts](../../app/web/tools/packaging/package.ts) がビルド後に `app/web/release/bluut-<バージョン>.zip` を作る。

- 中身は bluut/ のフォルダに、dist/ のうちアプリ、ハンドブック（docs/）、その画像（images/icon.svg と images/overview.png）、LICENSE・NOTICE・README.txt。samples/ を同梱し、about/・videos/ と .map は入れない
- ZIP は、Node の zlib で自前で書く。エンジンの zip.ts は i18n などを読むので、Node の型を外すだけの実行では使えないため
- tests/unit/distribution/package.test.ts が、入れるファイルの選び方と、エンジンの ZipReader で読み戻せることを確かめる

### ハンドブックも公開の場所に載せる

[ハンドブック](https://tomy5.github.io/bluut/docs/)は利用者や情報システム担当者に単独で共有できるよう、アプリとは別のパスに置く。

原稿の書き方は[開発ガイドライン](../development-guidelines.md#変更したときの記録先)、各ページの配置は[公開の場所](../marketing/website.md#公開の場所)を参照。

[使い方](../../site/handbook/index.html)、[数式リファレンス](../../site/handbook/formulas.html)、[設計思想](../../site/handbook/philosophy.html)、[企業向け資料](../../site/handbook/enterprise.html)は `handbook.css` を共有する。ビルド時に `introSite` が `site/handbook/` を `dist/docs/` にコピーする。Service Worker のキャッシュ対象には含めない。

- 手元と公開先の両方で開けるようにページ間のリンクは相対パスとし、画像は `../images/` から読み込む
- 配布済みの案内から参照される [#enterprise](../../site/handbook/index.html#enterprise) と [#screens-intranet](../../site/handbook/index.html#screens-intranet) は残し、自動転送せず移動先へのリンクを表示する

#### 目次の表示

画面幅が 960px 以下の場合は、左側から開くメニューに目次を収める。

- ヘッダーの「目次」で HTML のポップオーバーを開く。JavaScript が無効でも開閉できる。
- 目次のリンクを選ぶと、`nav` の `onclick` で目次を閉じる。JavaScript が無効な場合は「閉じる」を押して閉じる。
- 画面が広い場合は左側に目次を常時表示し、印刷時は本文の前に配置する。
- スマートフォンでリンク先の見出しがヘッダーに隠れないよう、`scroll-padding-top` を指定する。

### サブディレクトリへの配置の検証

tests/e2e/distribution/subpath.spec.ts が、静的ファイルサーバーで `dist/` を `/tools/bluut/` に配信する。CSV を開けること、フォントなどが同じ場所から届くこと、Service Worker の範囲、配信先のパス以外にアクセスしないこと、オフラインでも起動できることを確かめる。サーバーが返す Content-Type は、[企業向け資料の表](../../site/handbook/enterprise.html#intranet)と同じにする。

## ライセンス

Apache License 2.0。一番上に LICENSE と NOTICE を置き、package.json にも書く。

### 選んだ理由

配布条件に加えて特許の扱いも明記されているため、Apache License 2.0 を採用する。具体的な条件は [LICENSE](../../LICENSE)、同梱する著作権表示は [NOTICE](../../NOTICE) を参照。

### 配るアプリに入るもの

画面に React（MIT）、フォントに Noto Sans JP、Noto Sans Mono、Outfit（OFL 1.1）を使う。コードの解析と型検査には TypeScript 6（Apache-2.0）、マクロの実行には QuickJS とその WebAssembly 用ライブラリ（MIT）を使う。開発用の TypeScript 7 と区別するため、ブラウザ版は `typescript-browser` の名前で導入する。Web 版では TypeScript のコンパイラを単独のファイルにビルドし、各 Worker から同じ URL で読み込む。実行環境は分離し、オフラインで初めてマクロを使う場合に備えて配布ファイルを取り置く。

- ビルドのとき、vite.config.ts の licenses プラグインが package-lock.json から集めて、licenses.txt にする。「Bluut について」の「ライセンス」から、オフラインでも開ける
- NOTICE に同梱するソフトウェアとフォントの著作権表示をまとめる

### 開発にだけ使うもの

MIT・Apache-2.0・ISC・BSD-3-Clause と、MPL-2.0 の lightningcss。lightningcss は、Vite が CSS の処理に使う。配るものにも、Bluut のコードにも入らない。

`npm run licenses` を実行すると、`tools/packaging/licenses.ts` が配布物に含める依存パッケージと開発専用の依存パッケージを分けて一覧表示する。

### ライセンスのテスト

tests/unit/distribution/licenses.test.ts が、次のことを確かめる。

- 実行時の依存パッケージが React・TypeScript・QuickJS 関連の一覧に一致すること。構成が変わったら、[企業向け資料](../../site/handbook/enterprise.html)・[NOTICE](../../NOTICE)・[セキュリティ方針](../../.github/SECURITY.md)を見直す
- どのライブラリも、決めた中のライセンスであること。配るアプリに入るものは MIT・Apache-2.0・BSD・ISC・0BSD だけで、コピーレフトなし

## バージョンと変更の履歴

番号の付け方・区切り・push の手順は[開発ガイドライン](../development-guidelines.md#バージョン)にある。バージョンごとの変更は docs/CHANGELOG.md に書く。

### バージョンの管理単位

エンジン・UI・数式は同じビルドとして配布する。利用者が組み合わせを選ぶ必要がなく、不具合報告でもアプリのバージョンだけで構成を特定できる。

[.bluut の形式番号](file-formats.md#互換性)は保存する内容によって決まるため、アプリの「バージョン」画面には表示しない。対応していない形式のファイルを開くときはエラーで知らせる。

### アプリに埋める情報

vite.config.ts の buildInfo が、ビルドのときに define の `__APP_BUILD__` へ埋める。型は src/ui/build.d.ts。

| 情報 | 取り方 |
| --- | --- |
| バージョン | `app/web/package.json` の `version` |
| コミット | `git rev-parse --short HEAD`。git がなければ空 |
| ビルドした日 | [ビルド時刻を日本時間に変換](../../app/web/tools/packaging/buildDate.ts)し、`YYYY-MM-DD` で記録する。GitHub Actions と手元で日付の切り替わりをそろえるため |
| released | そのバージョンそのもののビルドか |

released は、次のどれかなら true にする。

- 今のコミットに、タグ v{version} が付いている
- タグのコミットから、`app/` 配下に変更がない。番号を上げるかどうかはファイルの置き場所で決めるため、app/README.md の変更も数える。[バージョンの更新条件](../development-guidelines.md#バージョン)を参照
- git がない

GitHub Pages のビルドでは、pages.yml の actions/checkout に fetch-depth: 0 と fetch-tags: true を付ける。タグのコミットがないと、比べられないため。main だけが先に届くとタグのないままビルドされるので、main とタグは一緒に push する。

### 「バージョン」の画面

リボンの「ヘルプ」の一番右に置く。部品は HelpDialogs の VersionDialog。社内に置いたものが、どのバージョンのどのコミットかを見分けられるようにする。

- バージョン、ビルド日、コミット、変更履歴へのリンクを表示する。
- released でなければ「0.4.0 のあとの変更を含むビルドです」のように出す
- 見出しと重なる「バージョン」の言葉、「（開発版）」、番号の付け方の説明は出さない
- 言葉は言語ごとにし、日本語では「版」ではなく「バージョン」とする。例えば中国語は「版本」、英語・フランス語は「Version」

### Releases に載せる手順

GitHub Releases への配布物の登録は、明示的な公開指示がある場合に限る。

1. `npm run package` で zip、`npm run vscode:package` で .vsix を作る
2. `gh release create v0.3.0 release/bluut-0.3.0.zip` の形で載せる。説明は、CHANGELOG のそのバージョンの節から取る

Electron 版の更新を配布する場合は、[更新ファイルの作成手順](../../app/desktop/README.md#更新ファイルの作成)に従って配布ファイルと更新情報を同じ安定版に添付する。

ハンドブックと、マクロの説明の site/samples/macros/README.md は releases/latest を指す。最新のバージョンにする Releases には、必ず .vsix も載せる。zip だけを載せると、リンクの先に拡張がなくなる。

## セキュリティの方針

- **.github/SECURITY.md**：日本語と英語で書く。脆弱性は公開の Issue に書かず、GitHub の Private vulnerability reporting で知らせてもらう。直すのは、最新のバージョンだけ
- **GitHub の設定**：Private vulnerability reporting と Dependabot alerts を入れてある
- **更新のプルリクエスト**：[Dependabot](../../.github/dependabot.yml) が Web 版とデスクトップ版の npm 依存関係を毎週確認し、マイナー・パッチ更新をグループ化する

## 企業で使うときの説明

情報システム・セキュリティの担当が、社内で使ってよいかを判断するための材料。[企業向け資料](../../site/handbook/enterprise.html)にまとめる。

- 中身は、データの置き場所・通信・利用形態・ブラウザごとの違い・社内サーバーへの配備・配布と更新・ライセンスと費用・保守体制
- 紹介ページの「企業での利用」と[セキュリティ方針](../../.github/SECURITY.md)からリンクする
- 自動のテストは Chromium だけ、個人で開発、正式リリースまで .bluut の形が変わることがある、といった事実も書く

## PWA

夜間統合後の[サイトの自動公開](../development-guidelines.md#サイトの公開)は Web 版と PWA を対象とする。[Electron 版](#electron-版のローカル検証)は Mac と Windows で個別に検証する。

PWA は独立したウィンドウで開き、初回のキャッシュ作成後はオフラインでも起動できる。Mac の Safari では「ファイル」→「Dock に追加」を使う。Chrome・Edge では手元のファイルを直接上書きでき、インストール後は関連付けたファイルからも起動できる。

### manifest とアイコン

manifest は public/manifest.webmanifest。`npm run icons` で、app/web/tools/packaging/gen-icons.ts が Playwright の Chromium を使って各サイズの画像を書き出す。

[Chrome 144 以降のアイコン更新](https://developer.chrome.com/blog/improvements-to-web-app-updates)に対応するため、ビルド時にアプリとファイルの各アイコンの URL に画像の SHA-256 の先頭12桁を付ける。画像が変わったときだけ URL が変わる。Service Worker はこの URL でも画像をキャッシュする。インストール済みのアプリでは、新しいアイコンの適用に利用者の確認が必要な場合がある。

| アイコン | 元 | 使うところ |
| --- | --- | --- |
| アプリ | public/icon.svg | タブ・紹介ページ・ハンドブック。192・512px の PNG は PWA、180px は iPhone のホーム画面 |
| ファイル | public/file-icon.svg | .bluut のファイル。256・512px の PNG を、file_handlers の icons に書く |

- アプリのアイコンは淡い水色の角丸の正方形に、水色の縦線と濃淡の異なる青い曲線で「B」を描く。角の外側は透明にし、iPhone 用のみ白で塗る。OS・タブ・サイトのアイコンは Original に固定する。SVG の幅が16px以下のときとデスクトップ用の16px画像では、縦線と曲線の間に1pxの隙間を確保した専用の図形を使う
- ファイルは右上を折り返した白い書類に同じロゴを描く。Mac 版ではアプリに `Bluut.icns`、.bluut の書類に画像のハッシュを含む `BluutBook-<ハッシュ>.icns` を使う
- Mac の Chrome では、ファイルのアイコンは使われない。Chrome が作るアプリの Info.plist に、書類のアイコンの指定がないため。Windows など、使う環境のために残す

### ダブルクリックで開く

インストールしたアプリでは、.bluut のファイルをダブルクリックすると開く。manifest の file_handlers に書く。Safari・Firefox には launchQueue がないので、何もしない。

- CSV・TSV・Excel も書く。OS の既定のアプリは変わらず、「このアプリで開く」の候補に出るだけ。アイコンは付けない。既定のアプリにしたときに、Excel のファイルのアイコンまで変えないため
- `launch_handler` の `client_mode` は `navigate-new`。ファイルをダブルクリックするたびに新しいウィンドウを開き、既存のウィンドウのブックは保持する。
- ファイルは launchQueue から受け取る。FileAccess.onLaunch → BookFiles.listenLaunch。ブラウザは受け取り手が決まるまで預かるので、エンジンの準備ができてから受け取り始める
- ファイルの場所も受け取るので、「保存」で上書きできる
- 1回の起動で開くのは、1つ目のファイルだけ

### Service Worker

Service Worker は `app/web/src/pwa/sw.js` に実装し、`vite-plugin-pwa` は使わない。ビルド時に `vite.config.ts` のプラグインが、ファイル一覧とそのハッシュを埋め込んで `dist/sw.js` を生成する。

- インストール時に画面、計算エンジン、アイコンをキャッシュする。1つでも取得に失敗するとインストールを中止する。
- `index.html` はネットワークを優先する。`assets/` 配下のファイルは内容のハッシュをファイル名に含むため、キャッシュを優先する。どちらもインストール時の `Cache.addAll` でまとめて保存し、通常のリクエストでは書き換えない。新版の取得に失敗しても、オフラインでは旧版の HTML とスクリプトを組み合わせて起動できる。
- 更新時に開いていたタブの ID を旧版のキャッシュに記録する。タブの再読み込みは行わず、マクロ編集などの遅延読み込みには旧版のハッシュ付きファイルも使えるようにする。
- 更新時とアプリを開いたときに、記録したタブがすべて閉じた旧版を削除する。遷移開始時に終了処理中のタブが残っている場合に備え、画面の読み込み後にも確認する。検索と削除の対象は `bluut-〈Service Worker のスコープURL〉::` で始まる同じ設置先のキャッシュに限る。
- キャッシュの検索時は `Vary` を無視する。`crossorigin` を指定したリクエストが `Vary: Origin` によってキャッシュに一致しなくなるのを防ぐ。
- ページ遷移のうち、アプリ画面だけを処理対象にする。紹介ページなどがオフライン用のアプリ画面を上書きしないよう、`about/`、`docs/`、`images/`、`videos/`、`samples/` は除外する。
- 開発中は登録しない
