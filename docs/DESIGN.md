# Frogel 設計書

作成：2026-12-05

Frogel がどう作ってあるかと、なぜそう決めたかを書く。この冒頭で全体像と必ず守る条件をつかみ、くわしいことは[目次](#目次)から章へ進む。

何をどの文書に書くかは、[CLAUDE.md の「変更したときの記録先」](../CLAUDE.md#変更したときの記録先)にある。

## 全体像

Frogel の表計算アプリはブラウザ内で動く。ブックの処理にサーバーは使わず、手元のファイルに保存する。マクロはブラウザの外で動く。

| 部分 | 受け持ち |
| --- | --- |
| 画面 | 表を描き、入力を受け取る。描画に必要な表示範囲とその前後の行を取得する |
| 計算エンジン | データ本体・数式・並べ替え・絞り込みと、ファイルの中身の読み書き。画面とは別のスレッドで動く |
| ファイル | .frogel には、ブックの中身と設定を残す。Excel・CSV・TSV には、その形式で表せるものだけを残す |
| マクロ | VS Code かターミナルから動かす。アプリを通さず、.frogel を直接書き換える |

データは、次の順に流れる。

1. **開く**：エンジンがファイルを読み、型の付いた列にして持つ
2. **直す**：画面が操作を送る。エンジンが値を更新して再計算し、画面が必要な範囲を取得し直す
3. **保存する**：エンジンがファイルの中身を作り、画面が手元のファイルに書き込むか、ダウンロードを開始する

構成図は[画面側と Worker の分担](design/architecture.md#画面側と-worker-の分担)、性能目標は [CLAUDE.md](../CLAUDE.md#性能目標)、製品の考え方は[設計思想](philosophy.html)にある。

## 必ず守る条件

製品が使う人に約束すること。機能を足す・変えるときは、ほかの機能と組み合わせても守れるかを確かめる。

| 条件 | 確かめ方 | くわしい作り |
| --- | --- | --- |
| 1. 保存した .frogel は、同じバージョンで開け、値・型・数式・設定が変わらない | 書いて読み戻し、元と比べる：[frogel.test.ts](../app/src/engine/io/frogel/frogel.test.ts) | [専用ファイル形式](design/files.md#専用ファイル形式frogel) |
| 2. 「保存済み」と出ているときは、画面の中身と最後に保存した中身が同じ | 保存中の編集・元に戻す・書き込みの失敗を組み合わせ、保存の状態を見る：[handler.test.ts](../app/src/engine/handler.test.ts) | [保存していない変更の数え方](design/files.md#保存していない変更の数え方) |
| 3. 保存や読み込みに失敗しても、元のファイルと開いているブックを失わない | 書き込みを途中で失敗させる：[localFile.test.ts](../app/src/app/files/localFile.test.ts)。読めないファイルを読ませる：[frogel.test.ts](../app/src/engine/io/frogel/frogel.test.ts) | [書き方と失敗](design/files.md#書き方と失敗) |
| 4. 値を黙って変えたり、捨てたりしない。型に合わない入力は止め、読み込みや型の変更で変わる値は知らせる | 合わない値や桁の多い値を入れ、理由と件数を見る：[handler.test.ts](../app/src/engine/handler.test.ts)・[csvLoader.test.ts](../app/src/engine/io/csv/csvLoader.test.ts)・[workbook.test.ts](../app/src/engine/workbook.test.ts) | [データモデル](design/data.md) |
| 5. 表の値・行・列を変える操作は、新しいものから100件まで「元に戻す」で戻せる | 操作ごとに戻し、前の表と比べる：[workbook.test.ts](../app/src/engine/workbook.test.ts)・[history.test.ts](../app/src/engine/history.test.ts) | [元に戻す](design/files.md#元に戻す) |
| 6. 使う人のデータを外部に送信しない | ふだんの操作を一通り行い、通信をすべて数える：[no-external-traffic.spec.ts](../app/tests/e2e/distribution/no-external-traffic.spec.ts) | [通信する先](design/distribution.md#通信する先) |
| 7. 画面の言葉を変えても、値・計算結果・並び順・日付の形が変わらない | 同じ CSV と数式を4つの言葉で読み込んで比べる：[handler.test.ts](../app/src/engine/handler.test.ts) | [画面の言葉](design/languages.md) |

次のものは例外とする。

- **条件1**：絞り込みと、[数式に関わらない空の行・列・テーブル](design/files.md#空のものはファイルに入れない)は、ファイルに入れない
- **条件2**：空のものを足す・消す・移すだけの操作は、変更に数えない。縞・列幅・列の固定・グループ化だけを変えたときは、[次の保存で .frogel に入るなら「未保存」と出すが、閉じるときの確認は出さない](design/files.md#見た目の設定だけの変更)。また、CSV・TSV・Excel 形式では、その形式で残せない数式や設定は、「保存済み」でもファイルに入らない。残るものは[ハンドブックの比較表](index.html#screens-files-formats)にある
- **条件3**：Safari・Firefox の保存はダウンロードになる。ファイルが本当に保存されたかは、アプリからは分からない
- **条件5**：マクロによる変更は、アプリの「元に戻す」では戻せない

## 目次

本文は、章ごとに design/ のファイルに分けてある。1つのファイルにすると大きすぎて、GitHub が整形して表示しないため。

| 章 | 中身 |
| --- | --- |
| [アーキテクチャと技術スタック](design/architecture.md) | 画面と Worker の分担、操作ごとのデータの流れ、計算エンジンと画面の構成、採用技術、コード規模の集計 |
| [画面の構成とフォント](design/screen.md) | 画面の配置、リボン、列の見出し、最初の画面、ショートカットキー、テーマ、フォント、[列の固定](design/screen.md#列の固定と表示幅) |
| [表の操作](design/table.md) | 入力、行と列の挿入と削除、コピーと貼り付け、%、グループ化、並べ替え、検索と置換、絞り込み、重複の削除 |
| [データモデル](design/data.md) | テーブルと列の持ち方、型、日付と日時、数の桁と丸め |
| [ブックとファイル](design/files.md) | 保存、開く、保存していない変更の数え方、Excel と CSV の読み書き、[元に戻す](design/files.md#元に戻す)、[履歴の時点](design/files.md#履歴の時点)、.frogel の形 |
| [数式言語の設計](design/formula.md) | 構文、関数、計算列、再計算、数式の入力の手助け、集計行、定数、LOOKUP・EXISTS |
| [性能の作り](design/performance.md) | 速さを出すための作り、測り方、性能の記録 |
| [機能ごとの作り](design/features.md) | 文字数の上限、全文のパネル、縞模様、行と列の入れ替え、リンク、読み取り専用、続きを入れる |
| [画面の言葉](design/languages.md) | 4つの言葉の切り替え、日本語でしか通じない作りを避ける決まり |
| [マクロ](design/macro.md) | マクロの API とコマンド、VS Code の拡張 |
| [配布とセキュリティ](design/distribution.md) | 通信する先、社内への設置、ライセンス、バージョン、PWA |
| [紹介ページと動画](design/site.md) | 打ち出し方、ほかの道具との比較、紹介ページ、文書のリンクの確かめ、紹介動画 |
| [まだ作っていない機能の設計](design/future.md) | 帳票とグラフ、自作関数、アプリからマクロを動かす |
| [これまでの経緯](design/history.md) | いつ何を決めたか |

- 細かい節は、GitHub では章を開いて右上の一覧から、手元では design/ のフォルダ全体の検索で探す
- 1つのファイルは60KBまでにする。超えたら、話題で分けて上の表に足す。tests/unit/docs/docs-links.test.ts が確かめる
- ほかの章の節を指すときは、「◯◯」ではなくリンクで書く
