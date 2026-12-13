# 配布とセキュリティ

[設計書の目次へ](README.md#目次)

## 通信する先

表計算アプリの通信と、利用者がリンクを開いたときの移動を分けて示す。紹介ページでのアクセス集計は[企業向け資料の通信の表](../handbook/enterprise.html#communication)を参照。

| 種類 | 先 |
| --- | --- |
| アプリを配るための取得 | アプリを置いた場所と、同じオリジンだけ。index.html、assets/、fonts/、アイコン、theme.js、manifest.webmanifest、licenses.txt、sw.js |
| 使う人が押したときだけの移動 | 紹介ページ、GitHub、「不具合を報告」、セルの値のリンク、「新規」。新しいタブで開き、ブックのデータは送らない。「不具合を報告」は、GitHub の入力画面の URL に Frogel のバージョンとビルド日、ブラウザと OS の情報（`navigator.userAgent`）、画面の言葉を入れる。ビルド時に取得できた場合は短縮コミット ID も入れる |
| ブックの中身を送る通信 | ない |

ブックの保存先とブラウザに残る設定は区別する。ブックは[手元のファイル](files.md#ブック)、言語・テーマ・クイックアクセスの設定は `localStorage`、オフライン起動用のファイルは [Service Worker](#service-worker) のキャッシュに置く。[旧バージョンが保存したデータ](files.md#前にブラウザの中に保存したデータ)は自動で削除しない。

- アプリのコードで fetch を使うのは、Service Worker の src/pwa/sw.js だけ。送るのは、同じ場所への GET だけ
- ファイルの読み書きは、ブラウザの中で行う。IndexedDB にも、業務データを置かない
- 外のサーバーのフォント・解析・エラーの報告は使っていない
- 英語などの文言は、選んだときだけ読み込む

### Content-Security-Policy

ビルドした index.html に、`<meta http-equiv="Content-Security-Policy">` を入れる。文字コードの宣言のすぐ後に置く。受け持つのは vite.config.ts の contentSecurityPolicy で、中身は CONTENT_SECURITY_POLICY。

「データを外へ送らない」を、作りの約束だけでなく、ブラウザの決まりとして確かめられるようにするため。万一アプリの中に外へ送るコードが入っても、ブラウザが止める。決まりは、開いたページのソースで、だれでも見られる。

| 決まり | 値 |
| --- | --- |
| default-src・script-src・style-src・font-src・connect-src・worker-src・manifest-src・base-uri | 'self' |
| img-src | 'self' data: blob: |
| object-src・form-action | 'none' |

- GitHub Pages ではレスポンスのヘッダーを付けられないので、meta にした。frame-ancestors・report-uri は効かないが、要るのは connect-src などなので足りる
- ページの中のスクリプトを許さないので、描く前にテーマを決めるスクリプトは public/theme.js に分けた。ハッシュを書く案は、書き換えるたびに直す手間があるので採らない。開発者の決定
- スタイルは React の style だけで、ページの中の `<style>` や style 属性の文字は使わない。'unsafe-inline' は要らない
- 開発中の Vite は、ページの中にスクリプトを入れる。そのため、ビルドのときだけ付ける
- 使う人がリンクを押して外のページへ移るのは、止まらない。止めるものでもない

### 通信の確かめ方

tests/e2e/distribution/no-external-traffic.spec.ts で、開く・直す・探す・保存・書き出し・言語の切り替えを一通り行い、次のことを確かめる。

- ページ・Worker・Service Worker の通信が、すべて同じ場所であること。blob:・data: は通信ではないので除く
- securitypolicyviolation が、1つも起きないこと
- ページと Worker から外へ fetch すると、止まること

使う人は、開発者ツールのネットワークのタブで、同じことを確かめられる。

### 紹介ページの訪問数

公開の場所の紹介ページ2つにだけ、GoatCounter のスクリプトを入れる。どこから見に来ているかを知りたいが、アプリは「データを外へ送らない」約束を守るため。開発者の決定。

- スクリプトは `https://gc.zgo.at/count.js`、サイトは `frogel.goatcounter.com`。結果は開発者のアカウントで見る
- 見られた回数・どこから来たか・国・ブラウザ・画面の大きさを数える。Cookie を使わず、人を見分けないので、同意を求める表示は要らない。localhost では数えない
- アプリ本体・ハンドブック・社内向けの zip には入れない。2つにだけ入っていることを、tests/unit/docs/analytics.test.ts が確かめる
- E2E で紹介ページを開くときは、gc.zgo.at への通信を止める

## 社内のサーバーに置く

作成：2026-12-10

置き方の手順は、企業向け資料の[社内のサーバーに置く](../handbook/enterprise.html#intranet)にある。

### 相対パスでビルドする

vite.config.ts の base を "./" にする。同じビルドを、GitHub Pages の /frogel/ にも、社内の /tools/frogel/ のような途中のパスにも、そのまま置ける。

- index.html のアイコン・manifest・スクリプトは ./ から、CSS のフォントは ../fonts/ から、Worker は import.meta.url から読む
- Service Worker は import.meta.env.BASE_URL で登録する。受け持つ範囲は、置いた場所になる
- 紹介ページへのリンクは、https://tomy5.github.io/frogel/about/ の絶対アドレスにする。公開の場所のための宣伝のページで、開けなくてもアプリの動きには関わらないため。開発者の決定

### 配布用の zip

`npm run package` が、ビルドしてから app/release/frogel-<バージョン>.zip を作る。scripts/package.ts。

- 中身は frogel/ のフォルダに、dist/ のうちアプリのファイルと、LICENSE・NOTICE・README.txt。about/・docs/・images/・videos/・samples/ と .map は入れない
- ZIP は、Node の zlib で自前で書く。エンジンの zip.ts は i18n などを読むので、Node の型を外すだけの実行では使えないため
- tests/unit/distribution/package.test.ts が、入れるファイルの選び方と、エンジンの ZipReader で読み戻せることを確かめる

### ハンドブックも公開の場所に載せる

情シスなどに、リンク1つで渡せるようにする。開発者の決定。場所は https://tomy5.github.io/frogel/docs/ 。

ページは3つ。使い方の index.html、設計思想の philosophy.html、企業向けの enterprise.html。読む目的が違うので分けた。見た目は handbook.css を一緒に使う。

使い方のページは、読み切れる長さに保つ。約3,000字を目安にし、写真は画面全体の1枚だけにする。前は機能ごとに節と写真があり、長すぎて読まれなかった。開発者の決定。

設計思想のページには、大もとの考え方だけを載せる。1つ1つの決定とその理由は、この設計書のそれぞれの節に書く。開発者の決定。

- ビルドのとき、introSite が docs/handbook/ の中身をそのまま dist/docs/ に写す。画像は手元でも公開先でも ../images/ から読み込む。Service Worker はハンドブックを取り置かない
- ページどうしは相対パスでつなぐ。手元のファイルを直接開いても、公開の場所でも、同じに動く
- index.html から移した見出しの id（#enterprise・#screens-intranet）は、新しい場所への案内と一緒に残す。前に配った zip の案内や、外からのリンクが指しているため。JavaScript で自動では移さない

幅が 960px 以下の画面では、目次を左から出るメニューにする。開発者の決定。

- HTML の popover を使い、上の帯の「目次」で開く。JavaScript が動かなくても開け閉めできる
- 目次のリンクを押すと閉じる。ここだけ、nav の onclick で閉じている。JavaScript がなければ、開いたままなので「閉じる」を押す
- 広い画面では、同じ目次を左に出したままにする。印刷では、本文の前に出す
- スマホで見出しが上の帯に隠れないよう、scroll-padding-top を付ける

### 途中のパスでの確かめ方

tests/e2e/distribution/subpath.spec.ts が、小さな静的ファイルのサーバーから、dist/ を /tools/frogel/ に配る。CSV を開けること、フォントなどが同じ場所から届くこと、Service Worker の範囲、置いた場所の外を読みにいかないこと、ネットを切っても開けることを確かめる。サーバーが返す Content-Type は、[企業向け資料の表](../handbook/enterprise.html#intranet)と同じにする。

## ライセンス

Apache License 2.0。一番上に LICENSE と NOTICE を置き、package.json にも書く。

### 選んだ理由

MIT と同じくらい緩く、そのうえ特許の扱いが書いてあるので、企業にも安心して使ってもらいやすい。

- 使う人の条件は、著作権の表示とライセンスの文を残すことと、変えたところにその旨を書くことくらい
- コードを提供した人は、そのコードに含まれる自分の特許を使うことも認める。将来ほかの人がコードを提供しても、使う人が特許で訴えられる心配がない
- 使っているライブラリのライセンスとも、食い違わない

### 配るアプリに入るもの

react・react-dom・scheduler の MIT と、Noto Sans Mono の OFL 1.1 だけ。

- ビルドのとき、vite.config.ts の licenses プラグインが package-lock.json から集めて、licenses.txt にする。「Frogel について」の「ライセンス」から、オフラインでも開ける
- NOTICE には、React と Noto Sans Mono の著作権の表示を書く

### 開発にだけ使うもの

MIT・Apache-2.0・ISC・BSD-3-Clause と、MPL-2.0 の lightningcss。lightningcss は、Vite が CSS の処理に使う。配るものにも、Frogel のコードにも入らない。

`npm run licenses` が、配るアプリに入るものと、開発だけで使うものに分けて、一覧の表を出す。scripts/licenses.ts。

### ライセンスのテスト

tests/unit/distribution/licenses.test.ts が、次のことを確かめる。

- 配るアプリに入るのが、React の3つだけであること。落ちたら、docs/handbook/enterprise.html・NOTICE・SECURITY.md も直す
- どのライブラリも、決めた中のライセンスであること。配るアプリに入るものは MIT・Apache-2.0・BSD・ISC・0BSD だけで、コピーレフトなし

## バージョンと変更の履歴

作成：2026-12-10

番号の付け方・区切り・push の手順は[開発ガイドライン](../../.claude/CLAUDE.md#バージョン)にある。バージョンごとの変更は docs/CHANGELOG.md に書く。

### 部品ごとの番号は持たない

エンジン・UI・数式・拡張ごとに番号を持つ案は、とらない。2026-12-10 に開発者が決めた。

- いつも1つのビルドとして一緒に配られ、使う人が組み合わせを選べない。番号を分けても役に立たず、不具合の報告で聞く番号が増えるだけのため。アプリ全体の1つのままにする
- 拡張（自作関数・操作の自動化）を作るときは、拡張の API の番号だけを足す。どの API に合わせて書いたかを確かめるため
- .frogel のファイル形式のバージョン（FILE_VERSION）は「バージョン」の画面に出さない。開けないときは、開くときのエラーに理由を出す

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
- 見出しと重なる「バージョン」の言葉、「（開発版）」、番号の付け方の説明は出さない。開発者の決定
- 言葉は言語ごとにし、日本語では「版」ではなく「バージョン」とする。中国語は「版本」、英語・フランス語は「Version」。開発者の決定

### Releases に載せる手順

開発者が指示したときだけ行う。

1. `npm run package` で zip、`npm run vscode:package` で .vsix を作る
2. `gh release create v0.3.0 release/frogel-0.3.0.zip` の形で載せる。説明は、CHANGELOG のそのバージョンの節から取る

ハンドブックと、マクロの説明の samples/macros/README.md は releases/latest を指す。最新のバージョンにする Releases には、必ず .vsix も載せる。zip だけを載せると、リンクの先に拡張がなくなる。

## セキュリティの方針

作成：2026-12-10

- **.github/SECURITY.md**：日本語と英語で書く。脆弱性は公開の Issue に書かず、GitHub の Private vulnerability reporting で知らせてもらう。直すのは、最新のバージョンだけ。一番上に増やさないため .github/ に置いた。GitHub はここでも認識する。開発者の決定
- **GitHub の設定**：Private vulnerability reporting と Dependabot alerts を入れてある
- **更新のプルリクエスト**：Dependabot version updates は入れない。実行時のライブラリが React だけで、手間のわりに得るものが少ないため。開発者の決定

## 企業で使うときの説明

作成：2026-12-10

情報システム・セキュリティの担当が、社内で使ってよいかを判断するための材料。[企業向け資料](../handbook/enterprise.html)にまとめる。

- 中身は、データの置き場所・通信・使い方の形・ブラウザごとの違い・社内のサーバーに置く・配布と更新・ライセンスと費用・続けていく体制
- 紹介ページの「会社でも、安心して使える」と、.github/SECURITY.md からリンクする
- 自動のテストは Chromium だけ、個人で開発、正式リリースまで .frogel の形が変わることがある、といった事実も書く

## PWA

Tauri・Electron のデスクトップ版は、将来も作らない。開発者の決定。ブラウザ版と PWA だけで提供する。Tauri は OS ごとに性能を測り直す必要があり、Electron はアプリが 100MB 以上になる。どちらも、同じものを2つ保つ手間がかかる。

PWA で足りる。アプリの窓で開け、オフラインでも使え、Chrome・Edge では手元のファイルに直接保存でき、ファイルのダブルクリックでも開ける。

ブラウザの「アプリとしてインストール」で、アプリの窓で開ける。Mac の Safari では「ファイル」→「Dock に追加」。一度開けば、ネットにつながっていなくても使える。ファイルへの直接の上書きは、Chrome・Edge だけでできる。

### manifest とアイコン

manifest は public/manifest.webmanifest。PNG のアイコンは、`npm run icons` で SVG から作る。app/scripts/gen-icons.ts が、Playwright の Chromium で描く。

| アイコン | 元 | 使うところ |
| --- | --- | --- |
| アプリ | public/icon.svg | タブ・上の帯・紹介ページ。192・512px の PNG は PWA、180px は iPhone のホーム画面 |
| ファイル | public/file-icon.svg | .frogel のファイル。256・512px の PNG を、file_handlers の icons に書く |

- アプリのアイコンは、ニホンアマガエルを上から見た、紫 #763491 の影絵。元の絵は、開発者が用意した SVG。開発者の決定。背景はなく、枠の幅いっぱいに描く。横に広い形なので、16px でもカエルと分かる
- 暗い画面では紫が沈むので、SVG の中の style で、明るい紫 #C9A2D8 にする。PNG は、明るい画面として描く
- iPhone 用は、透明なところが黒くなるので、白い四角を敷く。iPhone が自分で丸めるので、角は丸めない
- ファイルのアイコンは、角を折った白い紙に、紫のアマガエルと「FROGEL」の帯。ファイルだと分かる形にする
- Mac の Chrome では、ファイルのアイコンは使われない。Chrome が作るアプリの Info.plist に、書類のアイコンの指定がないため。Windows など、使う環境のために残す

### ダブルクリックで開く

作成：2026-12-10

インストールしたアプリでは、.frogel のファイルをダブルクリックすると開く。manifest の file_handlers に書く。Safari・Firefox には launchQueue がないので、何もしない。

- CSV・TSV・Excel も書く。OS の既定のアプリは変わらず、「このアプリで開く」の候補に出るだけ。開発者の決定。アイコンは付けない。既定のアプリにしたときに、Excel のファイルのアイコンまで変えないため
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
