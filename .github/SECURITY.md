# セキュリティの方針 / Security Policy

## 脆弱性の報告 / Reporting a vulnerability

Bluut の脆弱性を見つけたら、公開の Issue には書かず、GitHub の **Private vulnerability reporting**（このリポジトリの「Security」タブ →「Report a vulnerability」）で知らせてください。報告は開発者だけが読みます。日本語でも英語でもかまいません。

- 受け取ったら、なるべく早く返事をします（個人で作っているので、数日かかることがあります）。
- 直したら、変更の履歴（[docs/CHANGELOG.md](../docs/CHANGELOG.md)）に書き、新しいバージョンを出します。報告した人の名前を載せるかは、報告した人に確かめます。

Please do not open a public issue. Use GitHub's **Private vulnerability reporting** (the "Security" tab of this repository → "Report a vulnerability"). Reports are read only by the maintainer, in Japanese or English. Bluut is maintained by one person, so a reply may take a few days. Fixes are listed in [docs/CHANGELOG.md](../docs/CHANGELOG.md) and released as a new version.

## サポートするバージョン / Supported versions

最新のバージョンだけを直します。古いバージョンを使っているときは、最新のバージョンに入れ替えてください。公開版（https://tomy5.github.io/bluut/ ）はいつも最新のビルドです。

Only the latest version receives fixes. The public site (https://tomy5.github.io/bluut/) always runs the latest build.

| バージョン / Version | サポート / Supported |
| --- | --- |
| 最新 / latest | ✅ |
| それより前 / older | ❌ |

## 守っていること / What Bluut does to protect data

- **データを外へ送らない**：アプリは、置いた場所（オリジン）とだけ通信します。開いたファイルの中身は、どのサーバーにも送りません。HTML の Content-Security-Policy はページの接続先を制限します。URL から読み込む計算エンジンの Worker には継承されず、同一オリジンへの送信や配信内容の改変も防げません。
- **端末内の自動復旧**　初期設定では未保存のブックと編集中のマクロの下書きを端末の IndexedDB に直近2回分記録します。復旧期限は記録から7日間です。期限切れの記録は次に候補を調べるときに削除します。共有端末などで記録を残せない場合は、作業前に画面右上の「設定」→「自動復旧」で無効にしてください。この設定をオフにすると、その利用環境の復旧データをすべて削除します。
- **ブック内のコード**　ユーザー定義関数は許可した構文だけを式に変換します。マクロは利用者が実行を確認したときだけ、通信やファイル操作の機能を持たない QuickJS（WebAssembly 版）で動かします。信頼できるマクロだけを実行してください。
- **同梱するもの**　React、TypeScript、QuickJS とその関連ライブラリ、フォントの Noto Sans JP、Noto Sans Mono、Outfit を同梱します。

- **No data leaves the browser**: the app only talks to the origin it is served from, and never sends file contents to any server. The HTML Content Security Policy limits connections from the page. It does not apply to the engine worker loaded from a URL, prevent same-origin requests or protect against changes to the files served.
- **Local recovery** is on by default. Bluut keeps the two most recent recovery copies of each unsaved workbook, including the current macro draft, in IndexedDB on your device. Each copy expires after seven days and is removed the next time Bluut checks for recovery candidates. On shared devices, turn off automatic recovery in Settings at the top right before editing if local copies are unsuitable. This deletes all recovery copies for that installation and profile.
- Bluut converts **custom functions** into formula expressions using only supported TypeScript syntax. Macros run only after user confirmation, in QuickJS (WebAssembly) without network or file APIs. Only run macros you trust.
- The **bundled software** includes React, TypeScript, QuickJS, their dependencies and the Noto Sans JP, Noto Sans Mono and Outfit fonts.

くわしくは「企業で使うとき」（https://tomy5.github.io/bluut/docs/enterprise.html ）をご覧ください。
