import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDownIcon, ChevronUpIcon } from "../components/icons";
import type { TableInfo } from "../../shared/protocol";
import { MAX_TEXT_LENGTH, TEXT_COUNT_SHOWN_FROM, TEXT_COUNT_WARN_FROM, graphemeCount } from "../../shared/textLimit";
import type { CommitResult } from "../../grid/editor/CellEditor";
import { IS_MAC } from "../commands/shortcuts";
import { msg } from "../../shared/i18n";

/** 書き込む先のセル。columnId が null なら右端の空の列、row が行数と同じなら一番下の空の行 */
type Target = { tableId: string; row: number; columnId: string | null };

export type TextPanelHandle = {
  /** 書きかけの文章があれば確定する。型に合わないなどで確定できなければ false（理由はパネルに出す） */
  commit(): Promise<boolean>;
  hasDraft(): boolean;
};

type Props = {
  table: TableInfo;
  locked: boolean;
  /** 選んでいるセル（右端の空の列は columns.length、一番下の空の行は rowCount） */
  row: number;
  col: number;
  loadText: (tableId: string, row: number, columnId: string) => Promise<string>;
  save: (target: Target, text: string) => Promise<CommitResult>;
  /** 入力中の Alt+Enter などで、パネルで書き続ける文字。n が変わるたびに、選んでいるセルの編集として始める */
  draft: { text: string; caret: number; n: number } | null;
  /** 数が変わったら、文章の欄にフォーカスを移す（改行を含むセルで Enter・F2 を押したとき） */
  focusRequest: number;
  /** 確定・取り消しのあと、表にフォーカスを戻す */
  onDone: () => void;
};

/** 長い値は、打つのが止まってから数える（セルの入力欄と同じ） */
const COUNT_LATER_FROM = 20_000;
const COUNT_DELAY_MS = 150;

/** 右サイドパネルの欄：選んでいるセルの値を、表と同じ入力規則で編集する */
export const TextPanel = forwardRef<TextPanelHandle, Props>(function TextPanel(
  { table, locked, row, col, loadText, save, draft, focusRequest, onDone },
  ref,
) {
  const column = table.columns[col];
  const ghost = col >= table.columns.length;
  // 計算列の式を変更すると列全体に影響するため、式の編集は「列の設定」に限る。
  const editable = !locked && (ghost || (column !== undefined && column.formula === undefined));
  const multiline = ghost || column?.type === "text";
  const [expanded, setExpanded] = useState(false);
  const [value, setValue] = useState("");
  const [dirty, setDirtyState] = useState(false);
  // 確定は blur からも呼ばれる。Esc で取り消して表へフォーカスを戻すときなど、描き直す前に blur が来るので、今の状態は ref で見る
  const dirtyRef = useRef(false);
  const setDirty = (next: boolean) => {
    dirtyRef.current = next;
    setDirtyState(next);
  };
  const [error, setError] = useState<string | null>(null);
  const [count, setCount] = useState(0);
  /** 今出している値のセル（書きかけのあいだは、ほかのセルを選んでもこのセルのまま） */
  const targetRef = useRef<Target | null>(null);
  const setTarget = (next: Target) => {
    targetRef.current = next;
  };
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const choiceRef = useRef<HTMLSelectElement>(null);
  const saving = useRef<Promise<boolean> | null>(null);
  const loadSeq = useRef(0);

  // 選んでいるセルが変わったら（書きかけでなければ）、そのセルの値を読む。表が変わったとき（入力・元に戻すなど）も読み直す
  useEffect(() => {
    if (dirty) return;
    const seq = ++loadSeq.current;
    if (textareaRef.current) {
      textareaRef.current.scrollTop = 0;
      textareaRef.current.scrollLeft = 0;
    }
    const columnId = ghost ? null : (column?.id ?? null);
    setTarget({ tableId: table.id, row, columnId });
    setError(null);
    if (columnId === null || row >= table.rowCount) {
      setValue("");
      return;
    }
    loadText(table.id, row, columnId).then(
      (text) => seq === loadSeq.current && setValue(text),
      (e: unknown) => seq === loadSeq.current && setError(e instanceof Error ? e.message : String(e)),
    );
  }, [table, row, column?.id, ghost, dirty, loadText]);

  // セルの入力中に Alt+Enter を押したとき：打っていた文字の続きから書く
  useEffect(() => {
    if (!draft) return;
    setExpanded(true);
    loadSeq.current++;
    setTarget({ tableId: table.id, row, columnId: ghost ? null : (column?.id ?? null) });
    setValue(draft.text);
    setDirty(true);
    setError(null);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(draft.caret, draft.caret);
    });
    // draft.n が変わったときだけ始める
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.n]);

  useEffect(() => {
    if (focusRequest === 0) return;
    setExpanded(true);
    requestAnimationFrame(() => {
      const ta = textareaRef.current;
      if (!ta) return choiceRef.current?.focus();
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    });
  }, [focusRequest]);

  // 1,000字を超えたら文字数を出す
  useEffect(() => {
    if (value.length <= TEXT_COUNT_SHOWN_FROM) {
      setCount(0);
      return;
    }
    if (value.length <= COUNT_LATER_FROM) {
      setCount(graphemeCount(value));
      return;
    }
    const timer = setTimeout(() => setCount(graphemeCount(value)), COUNT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [value]);

  const commit = useCallback(async (): Promise<boolean> => {
    if (saving.current) return saving.current;
    const target = targetRef.current;
    if (!dirtyRef.current || !target || !textareaRef.current) return true;
    const text = textareaRef.current.value;
    saving.current = (async () => {
      try {
        const result = await save(target, text);
        if (!result.ok) {
          setError(result.message);
          return false;
        }
        // 確定を待つあいだに書き足した分があれば、書きかけのまま残す
        if (textareaRef.current?.value !== text) return false;
        setDirty(false);
        setError(null);
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return false;
      } finally {
        saving.current = null;
      }
    })();
    return saving.current;
  }, [save]);

  useImperativeHandle(ref, () => ({ commit, hasDraft: () => dirtyRef.current }), [commit]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && (!multiline || (IS_MAC ? e.metaKey : e.ctrlKey))) {
      e.preventDefault();
      void commit().then((ok) => ok && onDone());
    } else if (e.key === "Escape") {
      // 書きかけを捨てて、セルの今の値に戻す
      e.preventDefault();
      setDirty(false);
      setError(null);
      onDone();
    }
  };

  if (column?.type === "choice" && editable && !dirty) {
    const choose = (text: string) => {
      if (saving.current) return;
      const target = { tableId: table.id, row, columnId: column.id };
      const seq = ++loadSeq.current;
      saving.current = save(target, text).then((result) => {
        if (seq === loadSeq.current) {
          if (result.ok) {
            setValue(text);
            setError(null);
          } else setError(result.message);
        }
        if (result.ok && choiceRef.current === document.activeElement) onDone();
        return result.ok;
      }).catch((e: unknown) => {
        if (seq === loadSeq.current) setError(e instanceof Error ? e.message : String(e));
        return false;
      }).finally(() => { saving.current = null; });
    };
    return (
      <aside data-testid="text-panel" className="text-panel has-choices" aria-label={msg.textPanel.panel}>
        <h2 className="text-panel-heading">{msg.textPanel.panel}</h2>
        <select ref={choiceRef} className="text-panel-input" aria-label={msg.textPanel.text}
          value={value} onChange={(e) => choose(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape") onDone(); }}>
          <option value="">{msg.filter.kinds.empty}</option>
          {column.options.map((o) => <option key={o.id} value={o.label}>{o.label}</option>)}
        </select>
        {error && <p className="text-panel-error" role="alert">{error}</p>}
      </aside>
    );
  }

  const over = count > MAX_TEXT_LENGTH;

  return (
    <aside data-testid="text-panel" className={expanded ? "text-panel expanded" : "text-panel"} aria-label={msg.textPanel.panel} data-dirty={dirty || undefined}>
      <h2 className="text-panel-heading">{msg.textPanel.panel}</h2>
      <textarea
        rows={expanded ? 8 : 4}
        ref={textareaRef}
        className="text-panel-input"
        data-testid="text-panel-input"
        aria-label={msg.textPanel.text}
        spellCheck={false}
        readOnly={locked || (!editable && !dirty)}
        value={value}
        onChange={(e) => {
          // 開いた直後の入力を、遅れて届いたセルの値で上書きしない。
          loadSeq.current++;
          setValue(e.target.value);
          setDirty(true);
          setError(null);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => void commit()}
      />
      <button
        type="button"
        className="btn icon text-panel-toggle"
        data-testid="text-panel-toggle"
        aria-label={expanded ? msg.textPanel.collapse : msg.textPanel.expand}
        aria-expanded={expanded}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setExpanded((open) => !open)}
      >
        {expanded ? <ChevronUpIcon size={16} /> : <ChevronDownIcon size={16} />}
      </button>
      {error && (
        <p className="text-panel-error" role="alert">
          {error}
        </p>
      )}
      {((expanded && (editable || dirty)) || count > TEXT_COUNT_SHOWN_FROM) && (
        <div className="text-panel-footer">
          {expanded && (editable || dirty) && <span className="panel-note">{msg.textPanel.editHint(multiline ? (IS_MAC ? "⌘Enter" : "Ctrl+Enter") : "Enter")}</span>}
          {count > TEXT_COUNT_SHOWN_FROM && (
            <span
              className={`text-panel-count${over ? " over" : count > TEXT_COUNT_WARN_FROM ? " warn" : ""}`}
              data-testid="text-panel-count"
            >
              {count.toLocaleString("ja-JP")} / {MAX_TEXT_LENGTH.toLocaleString("ja-JP")}
            </span>
          )}
        </div>
      )}
    </aside>
  );
});
