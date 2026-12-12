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
| [docs/](docs/index.html) | 使う人・開発する人に向けた文書。中身は下の表にある |
| [samples/](samples/README.md) | 手で動きを確かめるためのデータ。CSV・計算列の入った .frogel・マクロの例と、その開き方 |
| [LICENSE](LICENSE)・[NOTICE](NOTICE) | ライセンスの全文と、著作権の表示 |

### 開発に使うもの

| 場所 | 中身 |
| --- | --- |
| [CLAUDE.md](CLAUDE.md) | 開発の決まりと進め方。Claude Code もこれを読んで作業する |
| [AGENTS.md](AGENTS.md) | Codex など、ほかの AI の道具に CLAUDE.md を読むよう案内する |
| [app/](app/README.md) | アプリのコード・テスト・設定と、技術の[設計書](app/docs/DESIGN.md) |
| [memo/](memo/TODO.md) | まだやることの一覧と、[作らない・保留と決めたもの](memo/NOT-TODO.md)の一覧 |
| `.github/` | テストと公開の自動実行の設定と、[脆弱性の報告のしかた](.github/SECURITY.md) |
| [package.json](package.json) | 一番上で打ったコマンドを `app/` へ中継する |
| `Frogel.code-workspace` | VS Code でこのフォルダを開くためのファイル |

### docs/ の中身

| 読む人 | 文書 |
| --- | --- |
| 使う人 | [ハンドブック](docs/index.html)・[変更の履歴](docs/CHANGELOG.md) |
| 考え方を知りたい人 | [設計思想](docs/philosophy.html) |
| 社内で配る人 | [企業で使うとき](docs/enterprise.html) |
| 初めて見る人 | [紹介ページ](docs/about/index.html)と、その[英語版](docs/about/en/index.html) |
| ほかの開発を始める人 | [教訓集](docs/vibe-coding-knowledge.md)・[始めるときのチェックリスト](docs/vibe-coding-checklist.md)・[公開の前後のチェックリスト](docs/RELEASE-checklist.md) |
| 同じく、雛形がほしい人 | [要件](docs/REQUIREMENTS-template.md)・[CLAUDE.md](docs/CLAUDE-template.md)・[レビューの依頼文](docs/REVIEW-template.md) |

HTML の文書は、GitHub の上ではコードとして表示される。手元に取り込み、ダブルクリックしてブラウザで開く。

## コマンド

初めに `npm run setup` を一度だけ打ち、必要なライブラリを入れる。そのあと `npm run dev` で、開発サーバーが起動する。

この一番上の場所で打てるのは、次のコマンド。どれも `app/` の同じ名前のコマンドへ中継する。`setup` だけは、`app/` の中の `npm install` に当たる。

| すること | コマンド |
| --- | --- |
| 準備と起動 | `npm run setup`・`npm run dev` |
| 確かめる | `npm run typecheck`・`npm test`・`npm run test:watch`・`npm run test:e2e` |
| 性能を測る | `npm run bench`・`npm run bench:browser` |
| ビルドする | `npm run build`・`npm run preview` |
| そのほか | `npm run docs:screenshots`・`npm run stats` |

それぞれの内容と、`app/` の中でだけ打てるマクロ・動画・配布などのコマンドは、[app/README.md](app/README.md) にある。

## ライセンス

Frogel はオープンソースとして、無料で公開しています。ライセンスは [Apache License 2.0](LICENSE) です。使う・変える・配ることができます。配るときは、ライセンスの全文と [NOTICE](NOTICE) の著作権の表示を残し、変えたところはその旨を書いてください。
