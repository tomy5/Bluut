import { type FunctionSignature } from "../../shared/functionInfo";
// セルの入力欄。透明な textarea をいつも選択中のセルの上に置き、キーボードの入力先にしておく。
// こうすると日本語入力（IME）の変換中の文字が最初からセルの位置に出る。
// 文字を打ち始めたら見える入力欄に切り替え、Enter で確定、Esc で取り消す。
//
// 入力欄の下に出すものは、数式の手助け（FormulaAssist.ts）・選択肢の一覧（ChoiceList.ts）・文字数（TextCounter.ts）に分けてある。
// ここに置くのは、確定とそのあいだに打った分の続き・日本語入力・どのキーを先に使うか・入力欄と下に出すものの位置合わせ。

import type { ColumnMeta } from "../../shared/schema";
import type { ConstantHint, TableHint } from "../../shared/formula/formulaComplete";
import { FORMULA_START } from "../../shared/formula/formulaMessages";
import { msg } from "../../shared/i18n";
import { ChoiceList } from "./ChoiceList";
import { FormulaAssist } from "./FormulaAssist";
import type { Rect } from "../layout/geometry";
import { TextCounter } from "./TextCounter";

export type CommitResult = { ok: true; addedColumn?: boolean } | { ok: false; message: string; notInChoices?: boolean };
export type AfterCommit = "down" | "up" | "right" | "left" | "none";

export interface EditorHost {
  /** 選択中のセルの位置（入れ物の中の座標）。見えていなければ null */
  activeRect(): Rect | null;
  singleCell(): boolean;
  choiceButtonVisible(x: number, y: number): boolean;
  activeColumn(): ColumnMeta | null;
  /**
   * 選択中のセルの列で「=」から打つと計算列になるなら（型がまだ決まっていない空の列）、数式の候補に出す列名（その列は除く）。
   * ならなければ null
   */
  formulaColumns(): string[] | null;
  /** 数式の候補に出す定数 */
  formulaConstants(): ConstantHint[];
  /** 数式の候補に出すテーブル */
  formulaTables(): TableHint[];
  functionSignatures(): FunctionSignature[];
  /** 選択中のセルを見える位置までスクロールする */
  revealActive(): void;
  loadText(): Promise<string>;
  commit(text: string, addChoice: boolean): Promise<CommitResult>;
  afterCommit(move: AfterCommit, addedColumn?: boolean): void;
  /** 入力していないときのキー（移動・消去・元に戻すなど）。処理したら true */
  idleKey(event: KeyboardEvent): boolean;
  /** 右のパネルで続けて編集する（改行を含む値のセルと、入力中の Alt+Enter・Ctrl+Enter）。draft が null ならセルの今の値 */
  editInTextPanel(draft: { text: string; caret: number } | null): void;
  paste(text: string): void;
  /** 読み取りのみか（行と列を入れ替えた表示）。そのあいだは入力を始めない */
  readOnly(): boolean;
  /** 選択中のセルが計算列か。そのときは数式（「=」から）だけを直せる */
  formulaColumn(): boolean;
  /** 読み取りのみのときに入力しようとした（理由を出す） */
  blocked(): void;
}

/** 文字を1つ入れるキーか（⌘・Ctrl・⌥ を押していない、1文字の key） */
function isPrintable(e: KeyboardEvent): boolean {
  return !e.metaKey && !e.ctrlKey && !e.altKey && [...e.key].length === 1;
}

const MAX_EDITOR_WIDTH = 480;

export class CellEditor {
  readonly textarea: HTMLTextAreaElement;
  private readonly errorTip: HTMLDivElement;
  /** 長いテキストを打っているときの文字数 */
  private readonly counter: TextCounter;
  /** 選択肢の列で出す一覧 */
  private readonly choices: ChoiceList;
  private readonly choiceButton = document.createElement("button");
  /** プルダウンを開いただけなら、フォーカスを外しても書き込まない */
  private browsing = false;
  /** 「=」から数式を打っているときの手助け */
  private readonly formula: FormulaAssist;
  private editing = false;
  private initialText = "";
  private loading: Promise<string> | null = null;
  private editId = 0;
  private busy = false;
  /** 今の確定（待つあいだに打った分を続けて確定し終えるまで）。確定していなければ null */
  private inflight: Promise<boolean> | null = null;
  /** 確定を待つあいだに押された Enter・Tab（end はそのときの入力欄の文字数） */
  private queue: { move: AfterCommit; end: number }[] = [];
  private composing = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly host: EditorHost,
  ) {
    const ta = document.createElement("textarea");
    ta.className = "cell-editor idle";
    ta.setAttribute("data-testid", "cell-editor");
    ta.spellcheck = false;
    ta.setAttribute("autocorrect", "off");
    ta.autocomplete = "off";
    ta.wrap = "off";
    this.textarea = ta;

    this.errorTip = document.createElement("div");
    this.errorTip.className = "edit-error";
    this.errorTip.setAttribute("role", "alert");
    this.errorTip.hidden = true;
    this.errorTip.addEventListener("mousedown", (e) => e.preventDefault());

    this.counter = new TextCounter(ta, () => this.reposition());
    this.choices = new ChoiceList((label) => this.pickChoice(label, "down"));
    const button = this.choiceButton;
    button.type = "button";
    button.className = "choice-toggle";
    button.hidden = true;
    button.tabIndex = -1;
    button.textContent = "▼";
    button.setAttribute("aria-haspopup", "listbox");
    button.addEventListener("mousedown", (e) => e.preventDefault());
    button.addEventListener("click", () => {
      if (!this.canOpenChoices()) return;
      this.focus();
      void this.begin(undefined, true);
    });
    container.append(button);
    this.formula = new FormulaAssist(ta, {
      textChanged: () => this.onInput(),
      showError: (message) => this.showError(message, null),
    });
    container.append(ta, this.formula.highlight, this.counter.element, this.errorTip, this.choices.element, this.formula.panel);
    this.applyLabels();
    ta.addEventListener("keydown", this.onKeyDown);
    ta.addEventListener("input", this.onInput);
    ta.addEventListener("compositionstart", this.onCompositionStart);
    ta.addEventListener("compositionend", () => {
      this.composing = false;
      // 読み取りのみのあいだに日本語入力で打った文字は捨てる
      if (!this.editing && this.host.readOnly()) this.textarea.value = "";
    });
    ta.addEventListener("paste", this.onPaste);
    // カーソルを動かしたら、数式の候補をその位置の言葉で出し直す
    const updateAtCaret = () => {
      if (!this.editing) return;
      this.formula.update();
      if (!this.formula.panel.hidden) this.reposition();
    };
    ta.addEventListener("keyup", (e) => {
      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) updateAtCaret();
    });
    ta.addEventListener("mouseup", updateAtCaret);
    ta.addEventListener("blur", this.onBlur);
  }

  /** 読み上げの名前などの言葉を、今の画面の言語で入れ直す（作ったときと、言語を変えたとき） */
  applyLabels(): void {
    this.textarea.setAttribute("aria-label", msg.cellEditor.input);
    this.choiceButton.setAttribute("aria-label", msg.cellEditor.choices);
    this.choiceButton.title = msg.cellEditor.choices;
    this.choices.applyLabels();
    this.formula.applyLabels();
  }

  get hasDraft(): boolean {
    return this.editing && !this.browsing && (this.busy || this.textarea.value !== this.initialText);
  }

  get isEditing(): boolean {
    return this.editing;
  }

  /** 入力中の文字のカーソルの位置に、文字を差し込む（選んでいる文字があれば置き換える） */
  insertText(text: string): void {
    const ta = this.textarea;
    ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, "end");
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }

  focus(): void {
    if (document.activeElement !== this.textarea) this.textarea.focus({ preventScroll: true });
  }

  private canOpenChoices(): boolean {
    const meta = this.host.activeColumn();
    return !this.editing && meta?.type === "choice" && meta.options.length > 0 &&
      !this.host.readOnly() && !this.host.formulaColumn() && this.host.singleCell();
  }

  /** グリッドが描き直されたときに、位置を合わせる */
  reposition(): void {
    const rect = this.host.activeRect();
    const ta = this.textarea;
    const button = this.choiceButton;
    if (rect && this.canOpenChoices()) {
      const x = rect.x + rect.w - 23;
      const y = rect.y + (rect.h - 18) / 2;
      button.hidden = !this.host.choiceButtonVisible(x, y);
      button.style.transform = `translate(${x}px, ${y}px)`;
    } else button.hidden = true;
    if (!rect && this.browsing) {
      // プルダウンだけ開いたセルが画面外へ移ったら、入力待ちも解除する。
      this.cancel();
      return;
    }
    if (!rect) {
      // 見えないところでも入力は受けられるよう、左上に置いておく
      ta.style.transform = "translate(-10000px, 0)";
      this.errorTip.hidden = true;
      this.choices.hide();
      this.counter.hide();
      this.formula.hide();
      return;
    }
    ta.style.transform = `translate(${rect.x}px, ${rect.y}px)`;
    ta.style.minWidth = `${rect.w}px`;
    ta.style.height = `${rect.h}px`;
    if (this.editing) this.autosize(rect);
    else ta.style.width = `${rect.w}px`;
    this.formula.placeHighlight();
    const bottom = rect.y + Math.max(rect.h, ta.offsetHeight);
    // 文字数は入力欄のすぐ下の右端に、理由や選択肢はその下に出す
    const counter = this.counter.element;
    counter.style.transform = `translate(${rect.x}px, ${bottom}px)`;
    counter.style.width = `${ta.offsetWidth}px`;
    const tipTop = bottom + (counter.hidden ? 0 : counter.offsetHeight);
    this.errorTip.style.transform = `translate(${rect.x}px, ${tipTop}px)`;
    if (this.choices.isShown) {
      const list = this.choices.element;
      const width = this.container.clientWidth;
      const space = this.container.clientHeight - bottom - 8;
      const above = space < 240 && rect.y - 8 > space;
      list.style.minWidth = `${Math.min(rect.w, width)}px`;
      list.style.maxWidth = `${Math.min(420, width)}px`;
      list.style.maxHeight = `${Math.max(0, Math.min(240, above ? rect.y - 8 : space))}px`;
      const x = Math.max(0, Math.min(rect.x, width - list.offsetWidth));
      const y = above ? rect.y - list.offsetHeight - 8 : bottom;
      list.style.transform = `translate(${x}px, ${y}px)`;
    }
    // 入力中に引数の説明や候補の大きさが変わっても、表の表示領域に収める。
    const panel = this.formula.panel;
    if (!panel.hidden) {
      const below = tipTop + (this.errorTip.hidden ? 0 : this.errorTip.offsetHeight + 4);
      const space = this.container.clientHeight - below - 8;
      const above = panel.scrollHeight > space && rect.y - 8 > space;
      panel.style.maxHeight = `${Math.max(0, above ? rect.y - 8 : space)}px`;
      const x = Math.max(0, Math.min(rect.x, this.container.clientWidth - panel.offsetWidth));
      const y = above ? rect.y - panel.offsetHeight - 8 : below;
      panel.style.transform = `translate(${x}px, ${y}px)`;
    }
  }

  /** 入力を始める。text を渡せばその文字列で、なければセルの今の値で始める */
  async begin(text?: string, browse = false): Promise<void> {
    if (this.editing) return;
    if (this.host.readOnly()) {
      if (!this.composing) this.textarea.value = "";
      this.host.blocked();
      return;
    }
    // 計算列のセルで打ち始めたら、「=」からだけ（列の数式を置き換える）。ほかの文字は理由を出して止める
    const formula = this.host.formulaColumn();
    if (formula && text !== undefined && !FORMULA_START.test(text.trimStart())) {
      if (!this.composing) this.textarea.value = "";
      this.host.blocked();
      return;
    }
    const meta = this.host.activeColumn();
    if (!meta) return;
    this.host.revealActive();
    this.editing = true;
    this.editId++;
    this.browsing = browse;
    this.choiceButton.hidden = true;
    this.textarea.classList.remove("idle");
    this.choices.setChoices(meta.type === "choice" ? meta.options : []);
    const columns = this.host.formulaColumns();
    this.formula.begin(columns, columns === null ? [] : this.host.formulaConstants(), columns === null ? [] : this.host.formulaTables(),
      columns === null ? [] : this.host.functionSignatures());
    if (text === undefined) {
      const loading = this.loading = this.host.loadText();
      const value = await loading;
      if (loading !== this.loading) return;
      this.loading = null;
      if (browse && !this.browsing) return;
      // F2 の直後、元の値が届く前に打った文字も末尾に残す。
      const typed = this.textarea.value;
      if (!browse && !formula && (value.includes("\n") || value.includes("\r"))) {
        const draft = value + typed;
        this.cancel();
        this.host.editInTextPanel(typed ? { text: draft, caret: draft.length } : null);
        return;
      }
      this.initialText = value.replace(/\r\n?/g, "\n");
      this.textarea.value = value + typed;
    }
    const end = this.textarea.value.length;
    this.textarea.setSelectionRange(browse ? 0 : end, end);
    this.updateChoices();
    this.formula.update();
    this.counter.update();
    this.reposition();
  }

  /** 入力をやめる（確定しない） */
  cancel(): void {
    this.editing = false;
    this.initialText = "";
    this.loading = null;
    this.browsing = false;
    this.busy = false;
    this.queue = [];
    this.textarea.value = "";
    this.textarea.classList.add("idle");
    this.textarea.style.width = "";
    this.errorTip.hidden = true;
    this.choices.hide();
    this.formula.end();
    this.counter.hide();
    this.reposition();
  }

  /** 入力中なら確定する。型に合わなければ入力を続ける（false を返す） */
  async commit(move: AfterCommit, addChoice = false, text?: string): Promise<boolean> {
    if (this.loading && !this.browsing) {
      const id = this.editId;
      const typed = this.textarea.value;
      await this.loading;
      if (!this.editing || this.editId !== id) return false;
      text ??= this.initialText + typed;
    }
    text ??= this.textarea.value;
    if (!this.editing) return true;
    if (this.browsing) {
      this.cancel();
      this.host.afterCommit(move);
      return true;
    }
    if (this.busy) {
      // 確定を待っているあいだに頼まれた「確定だけ」（保存や操作の前の確定）は、今の確定（そのあいだに打った文字と
      // Enter・Tab も含めて）が終わるのを待ってから、残りを確定する。待たずに false を返すと、型に合わないのと
      // 見分けが付かず、保存などが「型に合わない」で止まってしまう
      if (move === "none" && this.inflight) {
        await this.inflight;
        return this.commit("none");
      }
      // 確定を待っているあいだに押した Enter や Tab は、そこまでに打った文字の区切りとして覚え、あとで順に行う
      this.queue.push({ move, end: this.textarea.value.length });
      return false;
    }
    // 一番外の確定（待つあいだに打った分を続けて確定するところまで）を覚え、「確定だけ」の頼みが待てるようにする
    const outer = this.inflight === null;
    const run = this.commitNow(move, addChoice, text);
    if (outer) this.inflight = run;
    try {
      return await run;
    } finally {
      if (outer) this.inflight = null;
    }
  }

  private async commitNow(move: AfterCommit, addChoice: boolean, text: string): Promise<boolean> {
    this.busy = true;
    let result: CommitResult;
    try {
      result = await this.host.commit(text, addChoice);
    } catch (e) {
      result = { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
    this.busy = false;
    const queue = this.queue;
    this.queue = [];
    if (!this.editing) return true;
    if (!result.ok) {
      this.showError(result.message, result.notInChoices ? text : null);
      return false;
    }
    // 確定を待つあいだに打った文字とキーは、移った先のセルで続ける（速く打っても落とさない）
    const typed = this.textarea.value;
    const carried = typed.startsWith(text);
    const rest = carried ? typed.slice(text.length) : "";
    const pending = carried ? queue.map((q) => ({ move: q.move, end: q.end - text.length })) : [];
    this.cancel();
    this.host.afterCommit(move, result.addedColumn);
    return this.replay(rest, pending);
  }

  /** 確定を待つあいだに打った文字（rest）と、そのあいだの Enter・Tab（end は rest の中の位置）を順に行う */
  private async replay(rest: string, pending: { move: AfterCommit; end: number }[]): Promise<boolean> {
    let text = rest;
    let keys = pending;
    // 文字を打たずに押した Enter・Tab は、移るだけ
    while (keys.length > 0 && keys[0]!.end <= 0) {
      this.host.afterCommit(keys[0]!.move);
      keys = keys.slice(1);
    }
    if (text === "") return true;
    this.textarea.value = text;
    await this.begin(text);
    if (keys.length === 0) return true;
    const [first, ...others] = keys;
    this.queue = others;
    text = text.slice(0, first!.end);
    return this.commit(first!.move, false, text);
  }

  destroy(): void {
    this.textarea.remove();
    this.formula.highlight.remove();
    this.counter.element.remove();
    this.errorTip.remove();
    this.choiceButton.remove();
    this.choices.element.remove();
    this.formula.panel.remove();
  }

  // ---- 内部 ----

  private showError(message: string, addable: string | null): void {
    const tip = this.errorTip;
    tip.replaceChildren();
    const text = document.createElement("span");
    text.textContent = message;
    tip.append(text);
    if (addable !== null) {
      const add = document.createElement("button");
      add.type = "button";
      add.className = "btn small";
      add.textContent = msg.cellEditor.addChoice(addable.trim());
      add.addEventListener("click", () => void this.commit("down", true, addable));
      tip.append(add);
    }
    tip.hidden = false;
    this.choices.hide();
    this.reposition();
  }

  private autosize(rect: Rect): void {
    const ta = this.textarea;
    ta.style.width = `${rect.w}px`;
    if (ta.scrollWidth > ta.clientWidth) ta.style.width = `${Math.min(MAX_EDITOR_WIDTH, ta.scrollWidth + 16)}px`;
    const lines = ta.value.split("\n").length;
    ta.style.height = `${Math.max(rect.h, lines * 18 + 10)}px`;
  }

  /** 表の列を押したとき、数式を打っている途中ならその列名を入れる（FormulaAssist の pickColumn）。使ったら true */
  pickColumn(name: string | null, self: boolean): boolean {
    return this.editing && this.formula.pickColumn(name, self);
  }

  private pickChoice(label: string, move: AfterCommit): void {
    if (!this.editing || this.busy) return;
    this.browsing = false;
    // 確定前の文字列の末尾を、次のセルに打った文字として扱わないようにする。
    this.textarea.value = label;
    void this.commit(move);
  }

  private updateChoices(): void {
    this.choices.update(this.browsing ? null : this.textarea.value, !this.errorTip.hidden);
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.isComposing || this.composing || e.keyCode === 229) return;
    // キーの長押し：macOS では長押しで同じ文字が続けて入らず、アクセント付きの文字を選ぶ窓が出る（数字も続けて入らない）。
    // ブラウザから届くくり返しの keydown を受けて、同じ文字を自分で入れる（入力中だけ。日本語入力中は上で除いている）
    if (this.editing && e.repeat && isPrintable(e)) {
      e.preventDefault();
      this.insertText(e.key);
      return;
    }
    if (!this.editing) {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === "ArrowDown" && this.canOpenChoices()) {
        e.preventDefault();
        void this.begin(undefined, true);
        return;
      }
      if (this.host.idleKey(e)) {
        e.preventDefault();
        return;
      }
      // 編集を始めるのは F2（Enter は下へ移る。GridView の idleKey）
      if (e.key === "F2") {
        e.preventDefault();
        void this.begin();
      }
      return;
    }
    // 数式の候補を出しているあいだは、↑↓・Enter・Tab・Esc を候補が先に使う
    if (this.formula.handleKey(e)) return;
    switch (e.key) {
      case "Escape":
        e.preventDefault();
        this.cancel();
        return;
      case "Enter": {
        if (e.altKey || e.ctrlKey) {
          // セルの中では改行しない。テキストの列なら、打った文字の続きに改行を足して、右のパネルで書き続ける
          e.preventDefault();
          const meta = this.host.activeColumn();
          if (this.formula.isFormula) {
            this.showError(msg.cellEditor.formulaNewline, null);
            return;
          }
          if (meta?.type !== "text") {
            this.showError(msg.cellEditor.newlineTextOnly, null);
            return;
          }
          const ta = this.textarea;
          const text = `${ta.value.slice(0, ta.selectionStart)}\n${ta.value.slice(ta.selectionEnd)}`;
          const caret = ta.selectionStart + 1;
          this.cancel();
          this.host.editInTextPanel({ text, caret });
          return;
        }
        e.preventDefault();
        const label = this.choices.highlightedLabel();
        const move = e.shiftKey ? "up" : "down";
        if (label !== null) this.pickChoice(label, move);
        else void this.commit(move);
        return;
      }
      case "Tab":
        e.preventDefault();
        void this.commit(e.shiftKey ? "left" : "right");
        return;
      case "ArrowDown":
      case "ArrowUp":
        if (this.choices.isShown) {
          e.preventDefault();
          this.choices.move(e.key === "ArrowDown" ? 1 : -1);
        }
        return;
    }
  };

  private readonly onInput = (): void => {
    if (!this.editing) {
      if (this.composing || this.textarea.value === "") return;
      void this.begin(this.textarea.value);
      return;
    }
    this.browsing = false;
    this.errorTip.hidden = true;
    this.updateChoices();
    this.formula.textInput();
    this.counter.update();
    this.reposition();
  };

  private readonly onCompositionStart = (): void => {
    this.composing = true;
    if (!this.editing) void this.begin("");
  };

  private readonly onPaste = (e: ClipboardEvent): void => {
    if (this.editing) return; // 入力中はふつうに文字として貼る
    e.preventDefault();
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (text !== "") this.host.paste(text);
  };

  private readonly onBlur = (): void => {
    if (this.editing && !this.busy) void this.commit("none");
  };
}
