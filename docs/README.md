# Bluut の文書案内

## 目的から探す

| 目的 | 入口 |
| --- | --- |
| Bluut を使う | [ハンドブック](../site/handbook/index.html)・[数式リファレンス](../site/handbook/formulas.html)・[サンプル](../site/samples/README.md) |
| 採用や更新を判断する | [設計思想](../site/handbook/philosophy.html)・[企業向け資料](../site/handbook/enterprise.html)・[性能測定結果](benchmarks.md)・[変更履歴](CHANGELOG.md) |
| 仕様と根拠を調べる | [設計書の作業別索引](design/README.md#作業別の参照先)・[必ず守る条件と例外](design/README.md#必ず守る条件) |
| 開発・検証・配布する | [開発環境](../app/README.md)・[性能測定の手順](../app/README.md#性能測定)・[開発ガイドライン](development-guidelines.md)・[デスクトップ版](../app/desktop/README.md) |
| 紹介素材を作る | [紹介ページと写真](marketing/website.md)・[動画制作](marketing/video.md)・日本語台本（[長編](marketing/intro-long-ja.md)・[短編](marketing/intro-short-ja.md)） |

## 文書を置く場所

まず同じ目的の既存の節を探す。説明は一か所に置き、ほかの入口からその節へリンクする。新しい文書が必要なら、読む人が何をするかで置き場所を決める。

| 場所 | 責務 |
| --- | --- |
| `docs/` | 開発運用、変更履歴、性能測定結果。仕様・設計は `design/`、制作手順・台本は `marketing/` |
| `site/` | 利用者に届ける紹介ページ（`about/`）、使い方（`handbook/`）、共有画像（`images/`）、サンプル（`samples/`）、動画（`videos/`） |
| `app/` | アプリと、実装に密接な環境構築・実行手順・検証コード |
| [AGENTS.md](../AGENTS.md)・`.agents/` | 開発体制と担当別の指示 |
| `.github/` | GitHub の設定、自動化、[脆弱性の報告窓口](../.github/SECURITY.md) |

ハンドブックの公開先は [`/bluut/docs/`](https://tomy5.github.io/bluut/docs/)。原稿と公開先の対応は[紹介ページの配置](marketing/website.md#公開の場所)を参照。
