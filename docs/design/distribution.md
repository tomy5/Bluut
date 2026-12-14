# 配布とセキュリティ

[設計書の目次へ](README.md#目次)

## 通信する先

表計算アプリの通信と、利用者がリンクを開いたときの移動を分けて示す。紹介ページでのアクセス集計は[企業向け資料の通信の表](../handbook/enterprise.html#communication)を参照。

| 種類 | 先 |
| --- | --- |
| アプリを配るための取得 | アプリを置いた場所と、同じオリジンだけ。index.html、assets/、fonts/、アイコン、theme.js、manifest.webmanifest、licenses.txt、sw.js |
| 使う人が押したときだけの移動 | 紹介ページ、GitHub、「不具合を報告」、セルの値のリンク、「新規」。新しいタブで開き、ブックのデータは送らない。「不具合を報告」は、GitHub の入力画面の URL に Frogel のバージョンとビルド日、ブラウザと OS の情報（`navigator.userAgent`）、画面の言葉を入れる。ビルド時に取得できた場合は短縮コミット ID も入れる |
| 紹介ページからサンプルを開く場合 | 同じオリジンの `samples/` から指定されたサンプルを取得する |
| ブックの中身を送る通信 | ない |

ブックの保存先とブラウザに残る設定は区別する。ブックは[手元のファイル](files.md#ブック)、言語・テーマ・クイックアクセスの設定は `localStorage`、オフライン起動用のファイルは [Service Worker](#service-worker) のキャッシュに置く。[旧バージョンが保存したデータ](files.md#前にブラウザの中に保存したデータ)は自動で削除しない。

- [Service Worker](../../app/src/pwa/sw.js) はアプリのファイルを、[サンプルの読み込み処理](../../app/src/app/files/sample.ts) は許可したサンプルを、同じオリジンから GET で取得する
- ファイルの読み書きは、ブラウザの中で行う。IndexedDB にも、業務データを置かない
- 外のサーバーのフォント・解析・エラーの報告は使っていない
- 英語などの文言は、選んだときだけ読み込む

### Content-Security-Policy

ビルドした index.html に、`<meta http-equiv="Content-Security-Policy">` を入れる。文字コードの宣言のすぐ後に置く。受け持つのは vite.config.ts の contentSecurityPolicy で、中身は CONTENT_SECURITY_POLICY。

外部への接続や外部リソースの読み込みをブラウザ側でも制限する。適用範囲は次のディレクティブで定め、実際の通信先は[操作テスト](#通信の確かめ方)で確認する。

| 決まり | 値 |
| --- | --- |
| script-src | 'self' 'wasm-unsafe-eval' |
| default-src・style-src・font-src・connect-src・worker-src・manifest-src・base-uri | 'self' |
| img-src | 'self' data: blob: |
| object-src・form-action | 'none' |

- [ブック内のマクロ](macro.md#ブック内のマクロ)で QuickJS を使うため、WebAssembly のコンパイルを許可する。JavaScript の文字列を実行する `unsafe-eval` は許可しない
- GitHub Pages ではレスポンスのヘッダーを付けられないので、meta にした。frame-ancestors・report-uri は効かないが、要るのは connect-src などなので足りる
- ページの中のスクリプトを許さないので、描く前にテーマを決めるスクリプトは public/theme.js に分けた。ハッシュを書く案は、書き換えるたびに直す手間があるので採らない
- スタイルは React の style だけで、ページの中の `<style>` や style 属性の文字は使わない。'unsafe-inline' は要らない
- 開発中の Vite は、ページの中にスクリプトを入れる。そのため、ビルドのときだけ付ける
- 使う人がリンクを押して外のページへ移るのは、このポリシーの対象外とする

### 通信の確かめ方

tests/e2e/distribution/no-external-traffic.spec.ts で、開く・直す・探す・保存・書き出し・言語の切り替えを一通り行い、次のことを確かめる。

- ページ・Worker・Service Worker の通信が、すべて同じ場所であること。blob:・data: は通信ではないので除く
- securitypolicyviolation が、1つも起きないこと
- ページと Worker から外へ fetch すると、止まること

通信先はブラウザの開発者ツールの「ネットワーク」で確認できる。

### 紹介ページの訪問数

アクセス集計は公開サイトの日英の紹介ページに限定する。ブックを扱うアプリ本体には集計用スクリプトを含めない。

- `https://gc.zgo.at/count.js` を読み込み、`frogel.goatcounter.com` で集計する
- 閲覧数、参照元、国、ブラウザ、画面サイズを集計する。Cookie は使わず、localhost は集計しない

- アプリ本体・ハンドブック・社内向けの zip には入れない。2つにだけ入っていることを、tests/unit/docs/analytics.test.ts が確かめる
- E2E で紹介ページを開くときは、gc.zgo.at への通信を止める

## 社内のサーバーに置く

置き方の手順は、企業向け資料の[社内のサーバーに置く](../handbook/enterprise.html#intranet)にある。QuickJS の `.wasm` は `Content-Type: application/wasm` で配信する。

### 相対パスでビルドする

vite.config.ts の base を "./" にする。同じビルドを、GitHub Pages の /frogel/ にも、社内の /tools/frogel/ のような途中のパスにも、そのまま置ける。

- index.html のアイコン・manifest・スクリプトは ./ から、CSS のフォントは ../fonts/ から、Worker は import.meta.url から読む
- Service Worker は import.meta.env.BASE_URL で登録する。受け持つ範囲は、置いた場所になる
- 紹介ページへのリンクは、https://tomy5.github.io/frogel/about/ の絶対アドレスにする。公開の場所のための宣伝のページで、開けなくてもアプリの動きには関わらないため

### 配布用の zip

`npm run package` が、ビルドしてから app/release/frogel-<バージョン>.zip を作る。scripts/package.ts。

- 中身は frogel/ のフォルダに、dist/ のうちアプリのファイルと、LICENSE・NOTICE・README.txt。about/・docs/・images/・videos/・samples/ と .map は入れない
- ZIP は、Node の zlib で自前で書く。エンジンの zip.ts は i18n などを読むので、Node の型を外すだけの実行では使えないため
- tests/unit/distribution/package.test.ts が、入れるファイルの選び方と、エンジンの ZipReader で読み戻せることを確かめる

### ハンドブックも公開の場所に載せる

[ハンドブック](https://tomy5.github.io/frogel/docs/)は利用者や情報システム担当者に単独で共有できるよう、アプリとは別のパスに置く。

- 使い方は約3,000字を目安に、画面全体の写真1枚と基本操作に絞る
- 設計思想には製品全体の原則を、設計書の各章には個別の仕様と理由を記載する

[使い方](../handbook/index.html)、[設計思想](../handbook/philosophy.html)、[企業向け資料](../handbook/enterprise.html)は `handbook.css` を共有する。ビルド時に `introSite` が `docs/handbook/` を `dist/docs/` にコピーする。Service Worker のキャッシュ対象には含めない。

- 手元と公開先の両方で開けるようにページ間のリンクは相対パスとし、画像は `../images/` から読み込む
- 配布済みの案内から参照される [#enterprise](../handbook/index.html#enterprise) と [#screens-intranet](../handbook/index.html#screens-intranet) は残し、自動転送せず移動先へのリンクを表示する

#### 目次の表示

画面幅が 960px 以下の場合は、左側から開くメニューに目次を収める。

- HTML の popover を使い、上の帯の「目次」で開く。JavaScript が動かなくても開け閉めできる
- 目次のリンクを押すと閉じる。ここだけ、nav の onclick で閉じている。JavaScript がなければ、開いたままなので「閉じる」を押す
- 広い画面では、同じ目次を左に出したままにする。印刷では、本文の前に出す
- スマホで見出しが上の帯に隠れないよう、scroll-padding-top を付ける

### 途中のパスでの確かめ方

tests/e2e/distribution/subpath.spec.ts が、小さな静的ファイルのサーバーから、dist/ を /tools/frogel/ に配る。CSV を開けること、フォントなどが同じ場所から届くこと、Service Worker の範囲、置いた場所の外を読みにいかないこと、ネットを切っても開けることを確かめる。サーバーが返す Content-Type は、[企業向け資料の表](../handbook/enterprise.html#intranet)と同じにする。

## ライセンス

Apache License 2.0。一番上に LICENSE と NOTICE を置き、package.json にも書く。

### 選んだ理由

配布条件に加えて特許の扱いも明記されているため、Apache License 2.0 を採用する。具体的な条件は [LICENSE](../../LICENSE)、同梱する著作権表示は [NOTICE](../../NOTICE) を参照。

### 配るアプリに入るもの

画面に React（MIT）、フォントに Noto Sans Mono（OFL 1.1）を使う。コードの解析と型検査には TypeScript 6（Apache-2.0）、マクロの実行には QuickJS とその WebAssembly 用ライブラリ（MIT）を使う。開発用の TypeScript 7 と区別するため、ブラウザ版は `typescript-browser` の名前で導入する。

- ビルドのとき、vite.config.ts の licenses プラグインが package-lock.json から集めて、licenses.txt にする。「Frogel について」の「ライセンス」から、オフラインでも開ける
- NOTICE に同梱するソフトウェアとフォントの著作権表示をまとめる

### 開発にだけ使うもの

MIT・Apache-2.0・ISC・BSD-3-Clause と、MPL-2.0 の lightningcss。lightningcss は、Vite が CSS の処理に使う。配るものにも、Frogel のコードにも入らない。

`npm run licenses` が、配るアプリに入るものと、開発だけで使うものに分けて、一覧の表を出す。scripts/licenses.ts。

### ライセンスのテスト

tests/unit/distribution/licenses.test.ts が、次のことを確かめる。

- 実行時の依存パッケージが React・TypeScript・QuickJS 関連の一覧に一致すること。構成が変わったら、[企業向け資料](../handbook/enterprise.html)・[NOTICE](../../NOTICE)・[セキュリティ方針](../../.github/SECURITY.md)を見直す
- どのライブラリも、決めた中のライセンスであること。配るアプリに入るものは MIT・Apache-2.0・BSD・ISC・0BSD だけで、コピーレフトなし

## バージョンと変更の履歴

番号の付け方・区切り・push の手順は[開発ガイドライン](../../.claude/CLAUDE.md#バージョン)にある。バージョンごとの変更は docs/CHANGELOG.md に書く。

### 部品ごとの番号は持たない

エンジン・UI・数式は同じビルドとして配布する。利用者が組み合わせを選ぶ必要がなく、不具合報告でもアプリのバージョンだけで構成を特定できる。

[.frogel の形式番号](files.md#互換性)は保存する内容によって決まるため、アプリの「バージョン」画面には表示しない。対応していない形式のファイルを開くときはエラーで知らせる。

### アプリに埋める情報

vite.config.ts の buildInfo が、ビルドのときに define の `__APP_BUILD__` へ埋める。型は src/app/build.d.ts。

| 情報 | 取り方 |
| --- | --- |
| バージョン | package.json の version |
| コミット | `git rev-parse --short HEAD`。git がなければ空 |
| ビルドした日 | [ビルド時刻を日本時間に変換](../../app/scripts/buildDate.ts)し、`YYYY-MM-DD` で記録する。GitHub Actions と手元で日付の切り替わりをそろえるため |
| released | そのバージョンそのもののビルドか |

released は、次のどれかなら true にする。

- 今のコミットに、タグ v{version} が付いている
- タグのコミットから、app/ の中が変わっていない。番号を上げるかどうかはファイルの置き場所で決めるため、app/README.md の変更も数える。[番号を上げるものの一覧](../../.claude/CLAUDE.md#ふだんの-push)を参照
- git がない

GitHub Pages のビルドでは、pages.yml の actions/checkout に fetch-depth: 0 と fetch-tags: true を付ける。タグのコミットがないと、比べられないため。main だけが先に届くとタグのないままビルドされるので、main とタグは一緒に push する。

### 「バージョン」の画面

リボンの「ヘルプ」の一番右に置く。部品は HelpDialogs の VersionDialog。社内に置いたものが、どのバージョンのどのコミットかを見分けられるようにする。

- 番号・ビルドした日・コミット・変更の履歴へのリンクを出す
- released でなければ「0.4.0 のあとの変更を含むビルドです」のように出す
- 見出しと重なる「バージョン」の言葉、「（開発版）」、番号の付け方の説明は出さない
- 言葉は言語ごとにし、日本語では「版」ではなく「バージョン」とする。例えば中国語は「版本」、英語・フランス語は「Version」

### Releases に載せる手順

GitHub Releases への配布物の登録は、明示的な公開指示がある場合に限る。

1. `npm run package` で zip、`npm run vscode:package` で .vsix を作る
2. `gh release create v0.3.0 release/frogel-0.3.0.zip` の形で載せる。説明は、CHANGELOG のそのバージョンの節から取る

ハンドブックと、マクロの説明の site/samples/macros/README.md は releases/latest を指す。最新のバージョンにする Releases には、必ず .vsix も載せる。zip だけを載せると、リンクの先に拡張がなくなる。

## セキュリティの方針

- **.github/SECURITY.md**：日本語と英語で書く。脆弱性は公開の Issue に書かず、GitHub の Private vulnerability reporting で知らせてもらう。直すのは、最新のバージョンだけ
- **GitHub の設定**：Private vulnerability reporting と Dependabot alerts を入れてある
- **更新のプルリクエスト**：Dependabot version updates は使用していない

## 企業で使うときの説明

情報システム・セキュリティの担当が、社内で使ってよいかを判断するための材料。[企業向け資料](../handbook/enterprise.html)にまとめる。

- 中身は、データの置き場所・通信・使い方の形・ブラウザごとの違い・社内のサーバーに置く・配布と更新・ライセンスと費用・続けていく体制
- 紹介ページの「会社でも、安心して使える」と、.github/SECURITY.md からリンクする
- 自動のテストは Chromium だけ、個人で開発、正式リリースまで .frogel の形が変わることがある、といった事実も書く

## PWA

ブラウザ版と PWA のみを提供する。OS ごとの性能検証、配布サイズ、複数の実装を保守する負担を抑えるため、Tauri・Electron のデスクトップ版は提供しない。

PWA は独立したウィンドウで開き、初回のキャッシュ作成後はオフラインでも起動できる。Mac の Safari では「ファイル」→「Dock に追加」を使う。Chrome・Edge では手元のファイルを直接上書きでき、インストール後は関連付けたファイルからも起動できる。

### manifest とアイコン

manifest は public/manifest.webmanifest。PNG のアイコンは、`npm run icons` で SVG から作る。app/scripts/gen-icons.ts が、Playwright の Chromium で描く。

[Chrome 144 以降のアイコン更新](https://developer.chrome.com/blog/improvements-to-web-app-updates)に対応するため、ビルド時にアプリとファイルの各アイコンの URL に画像の SHA-256 の先頭12桁を付ける。画像が変わったときだけ URL が変わる。Service Worker はこの URL でも画像を取り置く。インストール済みのアプリでは、新しいアイコンの適用に利用者の確認が必要な場合がある。

| アイコン | 元 | 使うところ |
| --- | --- | --- |
| アプリ | public/icon.svg | タブ・上の帯・紹介ページ。192・512px の PNG は PWA、180px は iPhone のホーム画面 |
| ファイル | public/file-icon.svg | .frogel のファイル。256・512px の PNG を、file_handlers の icons に書く |

- アプリのアイコンは、薄藤色（`#F0E9FF`）の角丸の正方形に、横にたなびく紫雲（`#6832BE`）を描く。明るい画面と暗い画面で同じ配色を使う
- iPhone 用は OS が角を丸めるため、薄藤色の背景を正方形にする
- ファイルのアイコンは、右上に折り目のある書類の形でアプリと区別する。配色と紫雲のモチーフは共通
- Mac の Chrome では、ファイルのアイコンは使われない。Chrome が作るアプリの Info.plist に、書類のアイコンの指定がないため。Windows など、使う環境のために残す

### ダブルクリックで開く

インストールしたアプリでは、.frogel のファイルをダブルクリックすると開く。manifest の file_handlers に書く。Safari・Firefox には launchQueue がないので、何もしない。

- CSV・TSV・Excel も書く。OS の既定のアプリは変わらず、「このアプリで開く」の候補に出るだけ。アイコンは付けない。既定のアプリにしたときに、Excel のファイルのアイコンまで変えないため
- launch_handler の client_mode は navigate-new。ダブルクリックのたびに新しい窓で開き、開いている窓のブックを入れ替えない
- ファイルは launchQueue から受け取る。FileAccess.onLaunch → BookFiles.listenLaunch。ブラウザは受け取り手が決まるまで預かるので、エンジンの準備ができてから受け取り始める
- ファイルの場所も受け取るので、「保存」で上書きできる
- 1回の起動で開くのは、1つ目のファイルだけ

### Service Worker

app/src/pwa/sw.js を自作した。vite-plugin-pwa は使わない。ビルドのとき、vite.config.ts のプラグインが、ファイルの一覧と、一覧から作る版のハッシュを書き入れて、dist/sw.js にする。

- 入れたときに、画面・計算エンジン・アイコンをすべて取り置く。1つでも取れなければ入れない
- index.html はネットを先に、assets/ のファイルは取り置きを先に使う。assets/ は、名前に中身の印が付き、中身が変わらないため
- ビルドが変われば sw.js も変わり、新しいバージョンに入れ替わる。消すのは、frogel- で始まる前のバージョンの取り置きだけ。同じ tomy5.github.io の、ほかのページの取り置きまで消さないため
- 取り置きを探すときは、Vary を見ない。画面は crossorigin 付きで読み込むので、「Vary: Origin」で見つからなくなるのを防ぐ
- 受け持つのは、アプリの画面への移動だけ。about/・docs/・images/・videos/・samples/ は扱わない。どのページへの移動も取り置くと、オフライン用の画面が紹介ページに置き換わるため
- 開発中は登録しない
