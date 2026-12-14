// 列の型のアイコン（React の SVG）と、型を選ぶ一覧。形は src/grid/paint/typeIcons.ts で決め、表の見出しと同じものを使う。
// 型を変えるときの確かめ方（値・日付・時刻が消えるときは先に聞く）も、見出しのメニューと「列の設定」で同じにする。

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { COLUMN_TYPES, TYPE_LABELS, type ColumnMeta, type ColumnType, type CurrencyCode } from "../../shared/schema";
import type { TypeChangePreview } from "../../shared/protocol";
import { typeIconLabel, typeIconSpec, type TypeIconKind } from "../../grid/paint/typeIcons";
import { ActionButton } from "./ActionButton";
import type { ConfirmRequest } from "./Modal";
import { msg } from "../../shared/i18n";

const nf = new Intl.NumberFormat("ja-JP");

export function TypeIcon({ kind, currency, size = 18 }: { kind: TypeIconKind; currency?: CurrencyCode; size?: number }) {
  const spec = typeIconSpec(kind, currency);
  // 「自動」も他の型とラベルの開始位置をそろえる。
  if (!spec) return <i aria-hidden="true" style={{ flex: `0 0 ${size}px` }} />;
  return (
    <svg
      className="type-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {spec.kind === "path" ? (
        <>
          {spec.paths.map((d) => <path key={d} d={d} />)}
          {spec.filledPath && <path d={spec.filledPath} fill="currentColor" stroke="none" />}
        </>
      ) : (
        <>
          {spec.outline && <path d={spec.outline} />}
          <text
            x={12}
            y={12}
            fontSize={spec.fontSize}
            fontWeight={700}
            textAnchor="middle"
            dominantBaseline="central"
            fill="currentColor"
            stroke="none"
          >
            {spec.text}
          </text>
        </>
      )}
    </svg>
  );
}

export type TypeChangeOps = {
  previewTypeChange(columnId: string, type: ColumnType): Promise<TypeChangePreview>;
  changeType(columnId: string, type: ColumnType): void;
  confirm(request: ConfirmRequest): void;
};

/**
 * 列の型を変える。値が読めず空になる行や、日付や時刻が消える行があるときは、先に数と例を出して確かめる。
 * 何も失われなければ、そのまま変える
 */
export async function requestTypeChange(column: ColumnMeta, type: ColumnType, ops: TypeChangeOps): Promise<void> {
  const preview = await ops.previewTypeChange(column.id, type);
  if (preview.failures === 0 && preview.timesDropped === 0 && preview.datesDropped === 0 && preview.rounded === 0) {
    ops.changeType(column.id, type);
    return;
  }
  const message: ReactNode = (
    <>
      {preview.failures > 0 && (
        <>
          <p>
            {msg.typeChange.failures(nf.format(preview.failures), TYPE_LABELS[type])}
          </p>
          <p className="examples">{msg.typeChange.examples(preview.examples.map((e) => msg.typeChange.example(nf.format(e.row), e.value)).join(msg.typeChange.exampleSeparator))}</p>
        </>
      )}
      {preview.rounded > 0 && (
        // 小数の桁が多い数は、空にせず丸める
        <p>{msg.typeChange.rounded(nf.format(preview.rounded))}</p>
      )}
      {preview.timesDropped > 0 && (
        // 日時を日付にする：時刻は消えるが、日付は残る
        <p>{msg.typeChange.timesDropped(nf.format(preview.timesDropped))}</p>
      )}
      {preview.datesDropped > 0 && <p>{msg.typeChange.datesDropped(nf.format(preview.datesDropped))}</p>}
      <p>{msg.typeChange.undoable}</p>
    </>
  );
  ops.confirm({
    title: msg.typeChange.title,
    message,
    confirmLabel: msg.typeChange.confirm(TYPE_LABELS[type]),
    danger: true,
    onConfirm: () => ops.changeType(column.id, type),
  });
}

/**
 * 型を選ぶ一覧（アイコンと名前）。今の型に印を付ける。↑↓で移り、Enter・Space で選ぶ。
 * 型がまだ決まっていない列は「自動」を今の型として出す。onFormula を渡すと、最後に「数式」（計算列にする）を出す。
 * 計算列は「数式」を今の型とし、ほかの型は選べない（型は数式の結果で決まる）
 */
export function TypeChoices({
  column,
  undecided,
  disabled = false,
  autoFocus = false,
  onChoose,
  onFormula,
}: {
  column: ColumnMeta;
  undecided: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  onChoose: (type: ColumnType) => void;
  onFormula?: () => void;
}) {
  const isFormula = column.formula !== undefined;
  const current: TypeIconKind = isFormula ? "formula" : undecided ? "auto" : column.type;
  const kinds: TypeIconKind[] = [...(undecided && !isFormula ? (["auto"] as const) : []), ...COLUMN_TYPES, ...(onFormula || isFormula ? (["formula"] as const) : [])];
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (autoFocus) ref.current?.querySelector<HTMLElement>("[aria-checked=true]")?.focus();
  }, [autoFocus]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const buttons = [...(ref.current?.querySelectorAll<HTMLElement>("[role=radio]:not(:disabled)") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    const next = buttons[(at + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length];
    next?.focus();
  };

  return (
    <div className="type-choices" role="radiogroup" aria-label={msg.typeChange.group} ref={ref} onKeyDown={onKeyDown}>
      {kinds.map((kind) => {
        // 計算列では、ほかの型は選べない（理由は、マウスを乗せるか押すと出す）
        const locked = isFormula && kind !== "formula";
        return (
          <Fragment key={kind}>
            {kind === "formula" && <hr aria-hidden="true" />}
            <ActionButton
              name={typeIconLabel(kind)}
              aria-label={typeIconLabel(kind, column.format.currency)}
              reason={locked ? msg.typeChange.formulaReason : null}
              role="radio"
              aria-checked={kind === current}
              className={`type-choice${kind === current ? " current" : ""}`}
              disabled={disabled}
              title={locked ? msg.typeChange.formulaReason : undefined}
              tabIndex={kind === current ? 0 : -1}
              onClick={() => {
                if (kind === "auto" || kind === current) return;
                if (kind === "formula") onFormula?.();
                else onChoose(kind);
              }}
            >
              <TypeIcon kind={kind} currency={column.format.currency} />
              <span>{typeIconLabel(kind)}</span>
            </ActionButton>
            {kind === "auto" && <hr aria-hidden="true" />}
          </Fragment>
        );
      })}
    </div>
  );
}

/** 列の見出しの型のアイコンを押したときに出す、型を選ぶメニュー */
export function TypeMenu({
  column,
  undecided,
  anchor,
  ops,
  onClose,
  onFormula,
}: {
  column: ColumnMeta;
  undecided: boolean;
  anchor: { left: number; top: number };
  ops: TypeChangeOps;
  onClose: () => void;
  /** 「数式」を選んだ（列の設定で数式を書く） */
  onFormula?: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(anchor);

  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setPosition({
      left: Math.max(8, Math.min(anchor.left, window.innerWidth - box.width - 8)),
      top: Math.max(8, Math.min(anchor.top, window.innerHeight - box.height - 8)),
    });
  }, [anchor]);

  // 外を押したら閉じる
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="type-menu"
      role="dialog"
      aria-label={msg.typeChange.ofColumn(column.name)}
      data-testid="type-menu"
      style={{ left: position.left, top: position.top }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="type-menu-title">{msg.typeChange.ofColumn(column.name)}</div>
      <TypeChoices
        column={column}
        undecided={undecided}
        autoFocus
        onChoose={(type) => {
          onClose();
          void requestTypeChange(column, type, ops);
        }}
        {...(onFormula && {
          onFormula: () => {
            onClose();
            onFormula();
          },
        })}
      />
      {column.formula !== undefined && <p className="type-menu-note">{msg.typeChange.formulaReason}</p>}
    </div>
  );
}
