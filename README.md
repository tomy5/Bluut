# Frogel（フローゲル）

型付きの列を持つテーブルを中心にした、ブラウザで動く表計算ソフト。どんなデータでも、速く・見やすく・壊さずに見られる。Excel に取って代わるのではなく、Excel と行き来しながら、Excel だとつらいところ（100万行の CSV、列の多いデータ、長い文章の混ざったデータ）を受け持つ。

**アプリ：[https://tomy5.github.io/frogel/](https://tomy5.github.io/frogel/)**

**紹介ページ：[https://tomy5.github.io/frogel/about/](https://tomy5.github.io/frogel/about/)**（英語版：[https://tomy5.github.io/frogel/about/en/](https://tomy5.github.io/frogel/about/en/)）

**ハンドブック：[https://tomy5.github.io/frogel/docs/](https://tomy5.github.io/frogel/docs/)**

ブラウザの「インストール」でアプリとして入れられ、一度開けばオフラインでも使える。main に push すると GitHub Actions でビルドし、この URL に公開する。

## フォルダの案内

### 人が見るもの

| 場所 | 中身 |
| --- | --- |
| [README.md](README.md) | この案内 |
| [docs/](docs/) | 使う人・開発する人に向けた文書と、技術の[設計書](docs/design/README.md)。中身は下の表にある |
| [samples/](samples/README.md) | 手で動きを確かめるためのデータ。CSV・計算列の入った .frogel・マクロの例と、その開き方 |
| [LICENSE](LICENSE)・[NOTICE](NOTICE) | ライセンスの全文と、著作権の表示 |

### 開発に使うもの

| 場所 | 中身 |
| --- | --- |
| [AGENTS.md](AGENTS.md) | 開発責任者と各担当の役割、並行作業の進め方、完了条件 |
| [.claude/CLAUDE.md](.claude/CLAUDE.md) | Frogel 固有の設計方針と、実装・検証・文書管理・公開の決まり |
| [app/](app/README.md) | アプリのコード・テスト・設定 |
| `.github/` | テストと公開の自動実行の設定と、[脆弱性の報告のしかた](.github/SECURITY.md) |
| [.vscode/settings.json](.vscode/settings.json) | VS Code でリポジトリのルートフォルダを開くと、ビルド結果や大きなサンプルを検索対象から外す |

### docs/ の中身

| 読む人 | 文書 |
| --- | --- |
| 使う人 | [ハンドブック](docs/handbook/index.html)・[変更の履歴](docs/CHANGELOG.md) |
| 考え方を知りたい人 | [設計思想](docs/handbook/philosophy.html) |
| 社内で配る人 | [企業で使うとき](docs/handbook/enterprise.html) |
| 初めて見る人 | [紹介ページ](docs/about/index.html)と、その[英語版](docs/about/en/index.html) |
| 開発する人 | [設計書](docs/design/README.md) |
| ほかの開発を始める人 | [教訓集](docs/kit/vibe-coding-knowledge.md)・[始めるときのチェックリスト](docs/kit/vibe-coding-checklist.md)・[公開の前後のチェックリスト](docs/kit/RELEASE-checklist.md) |
| 同じく、雛形がほしい人 | [要件](docs/kit/REQUIREMENTS-template.md)・[CLAUDE.md](docs/kit/CLAUDE-template.md)・[レビューの依頼文](docs/kit/REVIEW-template.md) |

HTML の文書は、GitHub の上ではコードとして表示される。手元に取り込み、ダブルクリックしてブラウザで開く。

## コマンド

[開発環境の準備](app/README.md#準備と起動)を済ませ、`app/` で `npm run dev` を実行すると、開発サーバーが起動する。

よく使うコマンドは次のとおり。

| すること | コマンド |
| --- | --- |
| 準備と起動 | `npm ci`・`npm run dev` |
| 確かめる | `npm run typecheck`・`npm test`・`npm run test:watch`・`npm run test:e2e` |
| 性能を測る | `npm run bench`・`npm run bench:browser` |
| ビルドする | `npm run build`・`npm run preview` |
| そのほか | `npm run docs:screenshots`・`npm run stats` |

それぞれの内容と、マクロ・動画・配布などのほかのコマンドは、[app/README.md](app/README.md) にある。

## ライセンス

Frogel はオープンソースとして、無料で公開しています。ライセンスは [Apache License 2.0](LICENSE) です。使う・変える・配ることができます。配るときは、ライセンスの全文と [NOTICE](NOTICE) の著作権の表示を残し、変えたところはその旨を書いてください。
