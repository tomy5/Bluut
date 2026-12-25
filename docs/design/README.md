# Bluut 設計書

Bluut の構成、各機能の仕様、設計上の制約とその理由をまとめる。変更前に[必ず守る条件](#必ず守る条件)を確認し、[作業別の参照先](#作業別の参照先)か[目次](#目次)から検証方法をたどる。

文書の役割分担は、[変更したときの記録先](../development-guidelines.md#変更したときの記録先)にある。

## 全体像

Bluut は Web 版とデスクトップ版のどちらでもブックを端末内で処理し、ローカルファイルに保存する。

| 構成要素 | 役割 |
| --- | --- |
| 画面 | 表を描き、入力を受け取る。描画に必要な表示範囲とその前後の行を取得する |
| 計算エンジン | データ本体・数式・並べ替え・絞り込みと、ファイルの中身の読み書き。画面とは別のスレッドで動く |
| ファイル | .bluut には、ブックの中身と設定を残す。Excel・CSV・TSV には、その形式で表せるものだけを残す |
| マクロ | ブック内のマクロはアプリで実行する。外部のマクロは VS Code かターミナルから .bluut を直接更新する |

データは、次の順に流れる。

1. **開く**：エンジンがファイルを読み、型の付いた列にして持つ
2. **直す**：画面が操作を送る。エンジンが値を更新して再計算し、画面が必要な範囲を取得し直す
3. **保存する**：エンジンがファイルの中身を作り、画面が手元のファイルに書き込むか、ダウンロードを開始する

構成図は[画面側と Worker の分担](architecture.md#画面側と-worker-の分担)、性能目標は[性能設計](performance.md#性能目標)、製品の考え方は[設計思想](../../site/handbook/philosophy.html)にある。

## 必ず守る条件

機能を追加・変更するときは、単独の操作とほかの機能を組み合わせた操作の両方で確認する。

| 条件 | 確かめ方 | 詳細設計 |
| --- | --- | --- |
| 1. 保存した .bluut は、同じバージョンで開け、値・型・数式・設定が変わらない | 保存後に再度開き、保存前の内容と比較する：[codec.test.ts](../../app/web/src/engine/io/bluut/codec.test.ts) | [専用ファイル形式](file-formats.md#専用ファイル形式bluut) |
| 2. 「保存済み」の表示中は、画面の内容と最後に保存した内容が一致する | 保存中の編集・元に戻す・書き込みの失敗を組み合わせ、保存状態を確認する：[handler.test.ts](../../app/web/src/engine/handler.test.ts) | [未保存状態の判定](workbook.md#未保存状態の判定) |
| 3. 保存や読み込みに失敗しても、元のファイルと開いているブックを失わない | 書き込みを途中で失敗させる：[localFile.test.ts](../../app/web/src/ui/files/localFile.test.ts)。不正なファイルの読み込みを試す：[codec.test.ts](../../app/web/src/engine/io/bluut/codec.test.ts) | [書き込みと失敗時の処理](file-io.md#書き込みと失敗時の処理) |
| 4. 利用者に知らせずに値を変更・破棄しない。型に合わない入力は止め、読み込みや型の変更で変わる値は知らせる | 合わない値や桁の多い値を入れ、理由と件数を見る：[handler.test.ts](../../app/web/src/engine/handler.test.ts)・[csvLoader.test.ts](../../app/web/src/engine/io/csv/csvLoader.test.ts)・[workbook.test.ts](../../app/web/src/engine/workbook.test.ts) | [データモデル](data-model.md) |
| 5. 表の値・行・列を変える操作は、直近100件・推定256 MiBまで取り消せる。直前の1件は容量を超えても残す | 操作ごとに戻し、前の表と比べる：[workbook.test.ts](../../app/web/src/engine/workbook.test.ts)・[history.test.ts](../../app/web/src/engine/history.test.ts) | [元に戻す](workbook.md#元に戻す) |
| 6. 利用者のデータを外部に送信しない | ふだんの操作を一通り行い、外部への通信の有無を確認する：[no-external-traffic.spec.ts](../../app/web/tests/e2e/distribution/no-external-traffic.spec.ts) | [通信する先](distribution.md#通信する先) |
| 7. 表示言語を変えても、値・計算結果・並び順・日付の書式が変わらない | 同じ CSV と数式をすべての対応言語で読み込んで比べる：[handler.test.ts](../../app/web/src/engine/handler.test.ts) | [表示言語](languages.md) |

各条件には次の例外がある。

- **条件1**：絞り込みの表示状態（[名前を付けた条件](data-operations.md#絞り込み)は保存）と、[保存対象外の空行・空列・空テーブル](file-io.md#空のものはファイルに入れない)は、ファイルに入れない
- **条件2**：保存対象外の空行・空列・空テーブルを追加・削除・移動しただけでは、未保存の変更とみなさない。[空行を保存する](file-io.md#書き出すとき)場合は、保存対象の表の空行の増減も変更に含める。縞・列幅・列の固定・グループ化だけを変えたときは、[次の保存で .bluut に設定を保存できる場合のみ未保存と表示し、閉じる際の確認は省略する](workbook.md#見た目の設定だけの変更)。また、CSV・TSV・Excel 形式では、その形式で残せない数式や設定は、「保存済み」でもファイルに入らない。残るものは[ハンドブックの比較表](../../site/handbook/index.html#screens-files-formats)にある
- **条件3**：Safari・Firefox の保存はダウンロードになる。ファイルが本当に保存されたかは、アプリからは分からない
- **条件5**：VS Code やターミナルから実行した外部マクロによる変更は、アプリの「元に戻す」では戻せない

## 作業別の参照先

実装ファイルを探すときは[ソースコードの構成](architecture.md#変更する場所の探し方)を参照。

| 変更するもの | 最初に読む節 | 合わせて確認すること |
| --- | --- | --- |
| 検索・置換 | [一致方法](data-operations.md#一致方法) | [絞り込み中の対象行](data-operations.md#ほかの操作との関係)・[読み取り専用](table-operations.md#読み取り専用時の操作制限) |
| 貼り付け・型の判定 | [区切り文字](table-operations.md#貼り付けるテキストの区切り文字) | [型の推定と変更](data-model.md#型の推定と変更)・[大量操作の確認](table-operations.md#大きなセル範囲を扱うときの確認) |
| ファイル保存 | [保存の流れ](file-io.md#保存の流れ) | [保存中の編集](workbook.md#書いているあいだの変更)・[失敗時の保護](file-io.md#書き込みと失敗時の処理)・[互換性](file-formats.md#互換性) |
| 編集を取り消す操作 | [元に戻す](workbook.md#元に戻す) | [未保存状態](workbook.md#未保存状態の判定)・[履歴の時点](workbook.md#履歴の時点) |
| 数式関数の追加 | [関数](formula.md#関数) | [再計算](formula.md#再計算)・[型と値](data-model.md#型の一覧)・[表示言語](languages.md) |
| 表示性能の改善 | [測定手順](../../app/README.md#性能測定)・[性能測定結果](../benchmarks.md) | [グリッドの描画](architecture.md#グリッドの描画と位置計算)・[列の固定](table-view.md#列の固定と表示幅) |
| リボンやメニュー | [UIの共通ルール](screen.md#uiの共通ルール) | [キーボード操作](screen.md#キーボードだけで使う)・[表示言語](languages.md) |
| マクロの実行 | [ブック内のマクロ](macro.md#ブック内のマクロ) | [外部のマクロ](macro.md#外部のマクロ)・[通信先](distribution.md#通信する先) |

## 目次

| 章 | ここで決めること |
| --- | --- |
| [アーキテクチャ](architecture.md) | 画面・Worker・計算エンジンの責務、依存方向、データの流れ |
| [画面](screen.md) | 共通UI、パネル、リボン、列ヘッダー、キー操作、テーマ、フォント |
| [表の操作](table-operations.md) | 入力、行・列・テーブルの操作、コピーと貼り付け、読み取り専用 |
| [表の表示](table-view.md) | 表示形式、固定と列幅、強調、グループ化、長文、行列の入れ替え、リンク |
| [データ操作](data-operations.md) | 並べ替え、検索と置換、絞り込み、重複削除、健康診断、集計表 |
| [データモデル](data-model.md) | 列の型、値の制約、文字数、精度と丸め |
| [ブック](workbook.md) | ブック名、未保存状態、操作の取り消し、履歴の時点 |
| [ファイルの読み書き](file-io.md) | 保存先、読み込みと書き込みの手順、失敗時の保護 |
| [ファイル形式](file-formats.md) | .bluut の構造と互換性、CSV・TSV・Excel の変換と制限 |
| [数式](formula.md) | 構文、関数、再計算、計算列、集計行、定数 |
| [性能](performance.md) | 性能目標、処理時間とメモリ使用量を抑える仕組み |
| [表示言語](languages.md) | 翻訳とデータ解釈の境界、既定名 |
| [マクロ](macro.md) | 実行環境、API、CLI、VS Code 拡張 |
| [配布とセキュリティ](distribution.md) | 配布経路、通信、ライセンス、PWA、デスクトップ版 |
| [未実装機能](future.md) | 帳票とグラフの設計方針 |

章の追加・変更は[開発ガイドライン](../development-guidelines.md#変更したときの記録先)に従う。[文書テスト](../../app/web/tests/unit/docs/docs-links.test.ts)で目次、容量、参照先を検査する。

紹介ページと動画の制作手順は[制作資料の一覧](../README.md#目的から探す)を参照。
