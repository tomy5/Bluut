import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";
import type { GridView } from "../../grid/GridView";
import { single } from "../../grid/layout/selection";
import type { FindQuery, MatchMode, ReplacePreviewResult, ReplaceResult, TableInfo } from "../../shared/protocol";
import type { EngineClient } from "../engineClient";
import { indexOfCell, stepFrom } from "./findNav";
import { ActionButton } from "../components/ActionButton";
import { ArrowDownIcon, ArrowUpIcon, ChevronDownIcon, ChevronRightIcon, CloseIcon } from "../components/icons";
import type { ConfirmRequest } from "../components/Modal";
import { IS_MAC, formatShortcut, matchesShortcut, SHORTCUTS, withShortcut } from "../commands/shortcuts";
import { msg } from "../../shared/i18n";

const nf = new Intl.NumberFormat("ja-JP");

/** 打つのが止まってから探し始めるまで（ms） */
const SEARCH_DELAY = 120;
/** 探すのにこれより長くかかったら「探しています…」を出す（ms） */
const SHOW_BUSY_AFTER = 300;
/** すべて置換で、これ以上のセルに一致したら変更予定を確かめる */
export const CONFIRM_REPLACE_CELLS = 10_000;


export type FindBarHandle = {
  /** 検索欄にフォーカスし、文字を選ぶ。replace なら置換の欄も開いて、そちらにフォーカスする */
  focus(replace: boolean): void;
  /** 置換のショートカット：置換の段が閉じていれば開いてフォーカスし、開いていれば閉じて検索欄へ */
  toggleReplace(): void;
  /** 次・前の見つけたセルへ */
  step(dir: 1 | -1): void;
};

type Found = { rows: Uint32Array; cols: Uint32Array; total: number; capped: boolean };

type Props = {
  engine: EngineClient;
  table: TableInfo;
  grid: () => GridView | null;
  /** 初めに置換の欄も開くか */
  initialReplace: boolean;
  handleRef: Ref<FindBarHandle>;
  /** 入力中のセルを確定する（型に合わなければ false） */
  commitEdit: () => Promise<boolean>;
  onReplaced: (result: Extract<ReplaceResult | ReplacePreviewResult, { ok: true }>, all: boolean) => void;
  onError: (message: string) => void;
  confirm: (request: ConfirmRequest) => void;
  onClose: () => void;
  /** 置換できない理由（行と列を入れ替えた表示のあいだ）。あれば置換のボタンは、押すと理由を出す */
  readOnly?: string | null;
};

/** 開いている間だけ覚えておく、前回の探す文字（閉じて開き直したときに残す） */
let lastQuery: FindQuery = { query: "", regex: false };
let lastReplacement = "";

/**
 * 表の右上に出す、検索と置換の欄（VSCode と同じ形）。
 * 探すのはエンジンが少しずつ行い、見つけたセルは表に塗る。打つたびに探し直し、表が変わったときも探し直す
 */
export function FindBar({ engine, table, grid, initialReplace, handleRef, commitEdit, onReplaced, onError, confirm, onClose, readOnly = null }: Props) {
  const [query, setQuery] = useState(lastQuery.query);
  const [matchMode, setMatchMode] = useState<MatchMode>(lastQuery.matchMode ?? "contains");
  const [regex, setRegex] = useState(lastQuery.regex);
  const [replacement, setReplacement] = useState(lastReplacement);
  const [showReplace, setShowReplace] = useState(initialReplace);
  const [found, setFound] = useState<Found | null>(null);
  const [current, setCurrent] = useState(-1);
  const [problem, setProblem] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [replacing, setReplacing] = useState<number | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const replacementVersion = useRef(0);
  const activeReplace = useRef<AbortController | null>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  /**
   * 次の結果が届いたときに、選ぶセルをどう動かすか。
   * "query"：探す文字が変わった（今のセルから先のいちばん近いセルへ）、after：置換したセルの次へ、null：動かさない（表が変わっただけ）
   */
  const moveOnResult = useRef<"query" | { after: { row: number; col: number } } | null>("query");
  // 同じ条件に戻っても、途中で別の検索を挟んだら別世代。件数と置換要求は同じ世代から取る。
  const search = useRef<{ tableId: string; query: FindQuery; result: Promise<Found | null> } | null>(null);
  const [stale, setStale] = useState(false);

  lastQuery = { query, regex, matchMode };
  lastReplacement = replacement;

  /** i 番目の見つけたセルを選んで、見えるところまでスクロールする */
  const goTo = useCallback(
    (list: Found, i: number) => {
      setCurrent(i);
      if (i >= 0) grid()?.select(single(list.rows[i]!, list.cols[i]!));
    },
    [grid],
  );

  // 探す文字・探し方・表が変わったら探し直す
  const tableId = table.id;
  const prevTableId = useRef(tableId);
  useLayoutEffect(() => {
    if (prevTableId.current !== tableId) {
      prevTableId.current = tableId;
      moveOnResult.current = "query";
    }
    if (query === "") {
      setFound(null);
      setCurrent(-1);
      setProblem(null);
      setSearching(false);
      setStale(false);
      void engine.request({ type: "cancelFind" });
      return;
    }
    let resolve!: (list: Found | null) => void;
    const result = new Promise<Found | null>((done) => { resolve = done; });
    const generation = { tableId, query: { query, regex, matchMode }, result };
    search.current = generation;
    const settle = (list: Found | null) => {
      setStale(false);
      setFound(list);
      resolve(list);
    };
    setStale(true);
    let busyTimer: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(() => {
      busyTimer = setTimeout(() => search.current === generation && setSearching(true), SHOW_BUSY_AFTER);
      // 選ぶセルを動かすときは、起点から最初に見つけたセルを、全部を探し終える前に選ぶ
      const move = moveOnResult.current;
      const anchor = grid()?.selection.anchor ?? { row: 0, col: 0 };
      const from = move === "query" ? anchor : move ? { ...move.after, after: true } : undefined;
      engine
        .request({ type: "find", tableId, query: generation.query, ...(from && { from }) }, undefined, (cell) => {
          if (search.current !== generation || moveOnResult.current !== move) return;
          grid()?.select(single(cell.row, cell.col));
        })
        .then((r) => {
          if (search.current !== generation) return;
          clearTimeout(busyTimer);
          setSearching(false);
          if (r.status !== "done") {
            setProblem(r.status === "error" ? r.message : null);
            setCurrent(-1);
            settle(null);
            return;
          }
          setProblem(null);
          const list: Found = { rows: r.rows, cols: r.cols, total: r.total, capped: r.capped };
          settle(list);
          const anchor = grid()?.selection.anchor ?? { row: 0, col: 0 };
          const move = moveOnResult.current;
          moveOnResult.current = null;
          if (move === "query") goTo(list, stepFrom(list, anchor, 1, true));
          else if (move) goTo(list, stepFrom(list, move.after, 1));
          else setCurrent(indexOfCell(list, anchor));
        })
        .catch((e: unknown) => {
          if (search.current !== generation) return;
          clearTimeout(busyTimer);
          setSearching(false);
          setProblem(e instanceof Error ? e.message : String(e));
          settle(null);
        });
    }, SEARCH_DELAY);
    return () => {
      search.current = null;
      resolve(null);
      clearTimeout(timer);
      clearTimeout(busyTimer);
    };
    // 表の内容が変わったら（revision）探し直す
  }, [engine, tableId, table.revision, query, regex, matchMode, grid, goTo]);

  // 見つけたセルを表に塗る。閉じたら消し、探している途中の検索もやめる
  useEffect(() => {
    grid()?.setFindMarks(found ? { rows: found.rows, cols: found.cols, current } : null);
  }, [found, current, grid]);
  useEffect(
    () => () => {
      grid()?.setFindMarks(null);
      void engine.request({ type: "cancelFind" }).catch(() => undefined);
    },
    [engine, grid],
  );

  useEffect(() => () => activeReplace.current?.abort(), [tableId]);

  /** 次・前の見つけたセルへ（今選んでいるセルから数える） */
  const step = useCallback(
    (dir: 1 | -1) => {
      const list = found;
      if (!list || list.total === 0) return;
      const anchor = grid()?.selection.anchor ?? { row: 0, col: 0 };
      goTo(list, stepFrom(list, anchor, dir));
    },
    [grid, goTo, found],
  );

  /** 置換の段を開け閉めする。開いたら置換の欄へ、閉じたら検索欄へフォーカスする */
  const showReplaceRef = useRef(showReplace);
  showReplaceRef.current = showReplace;
  const toggleReplace = useCallback(() => {
    const open = !showReplaceRef.current;
    setShowReplace(open);
    setTimeout(() => (open ? replaceInput.current : findInput.current)?.select(), 0);
  }, []);

  useImperativeHandle(
    handleRef,
    () => ({
      focus(replace) {
        if (replace) {
          setShowReplace(true);
          // 開いたあとの欄にフォーカスする
          setTimeout(() => replaceInput.current?.select(), 0);
        } else {
          findInput.current?.select();
        }
      },
      toggleReplace,
      step,
    }),
    [step, toggleReplace],
  );

  useEffect(() => {
    if (initialReplace) replaceInput.current?.select();
    else findInput.current?.select();
    // 開いたときだけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 編集確定中・検索待ち中のどちらで条件が変わっても、別の検索結果で置換を再開しない。
  const waitFresh = async () => {
    const generation = search.current;
    if (!generation || !(await commitEdit())) return null;
    const list = await generation.result;
    return list ? { generation, list } : null;
  };

  /** 今選んでいるセルが当たっていれば置き換え、次の見つけたセルへ。当たっていなければ次の見つけたセルへ移るだけ */
  const replaceOne = async () => {
    if (replacing !== null) return;
    if (readOnly) return onError(readOnly);
    const fresh = await waitFresh();
    if (!fresh || fresh.generation !== search.current) return;
    const { generation, list } = fresh;
    const anchor = grid()?.selection.anchor ?? { row: 0, col: 0 };
    if (indexOfCell(list, anchor) < 0) {
      step(1);
      return;
    }
    try {
      const r = await engine.request({ type: "replaceCell", tableId: generation.tableId, row: anchor.row, col: anchor.col, query: generation.query, replacement });
      if (!r.ok) return onError(r.message);
      moveOnResult.current = { after: anchor };
      onReplaced(r, false);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    }
  };

  const replaceAll = async () => {
    if (replacing !== null || query === "") return;
    if (readOnly) return onError(readOnly);
    const version = replacementVersion.current;
    const fresh = await waitFresh();
    if (!fresh || fresh.list.total === 0) return;
    const { generation, list } = fresh;
    const current = () => generation === search.current && version === replacementVersion.current;
    const run = async (preview: boolean) => {
      // 確認ダイアログを表示したまま表や条件が変わることもある。
      if (activeReplace.current || !current()) return;
      const controller = new AbortController();
      activeReplace.current = controller;
      setPreviewing(preview);
      setReplacing(0);
      try {
        const r = await engine.request(
          { type: preview ? "previewReplaceAll" : "replaceAll", tableId: generation.tableId, query: generation.query, replacement },
          (done, total) => setReplacing(total > 0 ? Math.floor((done / total) * 100) : 0),
          undefined,
          controller.signal,
        );
        if (preview && (!current() || controller.signal.aborted)) return;
        if (!r.ok) {
          if (!r.cancelled) onError(r.message);
          return;
        }
        if ("examples" in r && r.applied > 0) {
          const labels = msg.changePreview;
          const skipped = r.rejected + r.tooLong;
          confirm({
            title: msg.find.replaceAll,
            message: (
              <>
                <p>{msg.find.replaceAllConfirm(msg.find.cells(nf.format(r.applied), false), IS_MAC ? "⌘Z" : "Ctrl+Z")}</p>
                {table.filter && <p>{labels.visible}</p>}
                {skipped > 0 && <p>{labels.skipped} ({nf.format(skipped)})</p>}
                <table className="change-preview" data-testid="replace-preview">
                  <thead>
                    <tr>
                      <th scope="col">{labels.row}</th><th scope="col">{labels.column}</th>
                      <th scope="col">{labels.before}</th><th scope="col">{labels.after}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.examples.map(({ row, col, before, after }) => (
                      <tr key={row + ":" + col}>
                        <td>{nf.format(row + 1)}</td>
                        <td>{table.columns[col]?.name}</td>
                        <td>{before}</td>
                        <td>{after || "(" + msg.dataCheck.empty + ")"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ),
            confirmLabel: msg.find.replaceConfirmLabel,
            onConfirm: () => void run(false),
          });
        } else {
          onReplaced(r, true);
        }
      } catch (e) {
        onError(e instanceof Error ? e.message : String(e));
      } finally {
        activeReplace.current = null;
        setReplacing(null);
      }
    };
    await run(list.capped || list.total >= CONFIRM_REPLACE_CELLS);
  };

  /** 検索欄・置換の欄で共通のキー */
  const commonKeys = (e: KeyboardEvent<HTMLInputElement>): boolean => {
    const native = e.nativeEvent;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return true;
    }
    // 置換のショートカット（置換の段の開け閉め）は、App のショートカットの処理が toggleReplace を呼ぶ（ここで受けると2回開け閉めになる）
    if (matchesShortcut(native, SHORTCUTS.find)) {
      e.preventDefault();
      findInput.current?.select();
      return true;
    }
    if (matchesShortcut(native, SHORTCUTS.findNext) || matchesShortcut(native, SHORTCUTS.findPrevious)) {
      e.preventDefault();
      step(matchesShortcut(native, SHORTCUTS.findPrevious) ? -1 : 1);
      return true;
    }
    return false;
  };

  let count: string;
  if (searching) count = msg.find.searching;
  else if (!found) count = "";
  else if (found.total === 0) count = msg.find.notFound;
  else count = msg.find.count(current >= 0 ? nf.format(current + 1) : null, nf.format(found.total), found.capped);

  return (
    <div className="find-bar" role="search" aria-label={msg.find.region} data-testid="find-bar">
      <button
        type="button"
        className="find-toggle-replace"
        aria-label={showReplace ? msg.find.closeReplace : msg.find.openReplace}
        title={withShortcut(showReplace ? msg.find.closeReplace : msg.find.openReplace, "replace")}
        aria-expanded={showReplace}
        onClick={() => setShowReplace((v) => !v)}
      >
        {showReplace ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
      </button>
      <div className="find-rows">
        <div className="find-row">
          <div className={`find-field${problem ? " invalid" : ""}`}>
            <input
              ref={findInput}
              type="text"
              value={query}
              placeholder={msg.find.placeholder}
              aria-label={msg.find.query}
              title={regex ? msg.find.regexHint : msg.find.hint}
              spellCheck={false}
              data-testid="find-input"
              onChange={(e) => {
                moveOnResult.current = "query";
                setQuery(e.target.value);
              }}
              onKeyDown={(e) => {
                if (commonKeys(e)) return;
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  step(e.shiftKey ? -1 : 1);
                }
              }}
            />
            <button
              type="button"
              className={`find-option${regex ? " on" : ""}`}
              aria-pressed={regex}
              aria-label={msg.find.regex}
              title={msg.find.regex}
              data-testid="find-regex"
              onClick={() => {
                moveOnResult.current = "query";
                setRegex((v) => !v);
                findInput.current?.focus();
              }}
            >
              .*
            </button>
          </div>
          <select
            className="find-match-mode"
            aria-label={msg.find.matchMode}
            data-testid="find-match-mode"
            value={matchMode}
            disabled={replacing !== null}
            onChange={(e) => {
              moveOnResult.current = "query";
              setMatchMode(e.target.value as MatchMode);
              findInput.current?.focus();
            }}
          >
            {(["contains", "prefix", "suffix", "exact"] as const).map((mode) => (
              <option key={mode} value={mode}>{msg.find.modes[mode]}</option>
            ))}
          </select>
          <span className="find-count" data-testid="find-count" aria-live="polite">
            {count}
          </span>
          <button
            type="button"
            className="find-button"
            aria-label={msg.find.previous}
            title={msg.find.previousTitle(formatShortcut(SHORTCUTS.findPrevious))}
            disabled={!found || found.total === 0}
            onClick={() => step(-1)}
          >
            <ArrowUpIcon size={14} />
          </button>
          <button
            type="button"
            className="find-button"
            aria-label={msg.find.next}
            title={msg.find.nextTitle(formatShortcut(SHORTCUTS.findNext))}
            disabled={!found || found.total === 0}
            onClick={() => step(1)}
          >
            <ArrowDownIcon size={14} />
          </button>
          <button type="button" className="find-button" aria-label={msg.find.close} title={msg.find.closeTitle} onClick={onClose}>
            <CloseIcon size={14} />
          </button>
        </div>
        {showReplace && (
          <div className="find-row">
            <div className="find-field">
              <input
                ref={replaceInput}
                type="text"
                value={replacement}
                placeholder={msg.find.replacePlaceholder}
                aria-label={msg.find.replacement}
                title={regex ? msg.find.replacementRegexHint : undefined}
                spellCheck={false}
                data-testid="replace-input"
                onChange={(e) => {
                  replacementVersion.current++;
                  setReplacement(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (commonKeys(e)) return;
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    if (IS_MAC ? e.metaKey : e.ctrlKey) void replaceAll();
                    else void replaceOne();
                  }
                }}
              />
            </div>
            {replacing !== null && replacing < 100 ? (
              <button type="button" className="find-text-button" data-testid="replace-cancel" onClick={() => activeReplace.current?.abort()}>
                {msg.filter.cancel}
              </button>
            ) : (
              <ActionButton
                name={msg.find.replaceOne}
                reason={readOnly}
                className="find-text-button"
                title={readOnly ?? msg.find.replaceOneTitle}
                disabled={!readOnly && (!found || found.total === 0 || stale || replacing !== null)}
                data-testid="replace-one"
                onClick={() => void replaceOne()}
              >
                {msg.find.replaceOne}
              </ActionButton>
            )}
            <ActionButton
              name={msg.find.replaceAll}
              reason={readOnly}
              className="find-text-button"
              title={readOnly ?? msg.find.replaceAllTitle(IS_MAC ? "⌘Enter" : "Ctrl+Enter", IS_MAC ? "⌘Z" : "Ctrl+Z")}
              disabled={!readOnly && (query === "" || problem !== null || stale || !found || found.total === 0 || replacing !== null)}
              data-testid="replace-all"
              onClick={() => void replaceAll()}
            >
              {replacing === null ? msg.find.replaceAll : previewing ? msg.changePreview.checking : msg.find.replacing(replacing)}
            </ActionButton>
          </div>
        )}
        {problem && (
          <p className="find-problem" role="alert" data-testid="find-problem">
            {problem}
          </p>
        )}
        {!problem && found && found.total === 0 && !searching && <p className="find-hint">{regex ? msg.find.regexHint : msg.find.hint}</p>}
        {table.filter && (
          <p className="find-filtered" data-testid="find-filtered">
            {msg.find.filteredOnly}
          </p>
        )}
      </div>
    </div>
  );
}
