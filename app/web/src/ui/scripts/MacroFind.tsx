import { useRef, type RefObject } from "react";
import { msg } from "../../shared/i18n";
import { ArrowUpIcon, ArrowDownIcon, CloseIcon } from "../components/icons";

type Props = {
  source: string;
  input: RefObject<HTMLTextAreaElement | null>;
  query: string;
  cursor: number;
  mark: (offset: number) => void;
  change: (value: string | null) => void;
};

export function MacroFind({ source, input, query, change, cursor, mark }: Props) {
  const search = useRef<HTMLInputElement>(null);
  const text = source.replace(/\r\n?/g, "\n");
  const offsets: number[] = [];
  if (query) {
    for (let i = text.indexOf(query); i >= 0; i = text.indexOf(query, i + query.length)) offsets.push(i);
  }
  const t = msg.find;
  function close() {
    change(null);
    input.current?.focus();
  }
  function jump(back: boolean) {
    const field = input.current;
    if (!field || !offsets.length) return;
    const after = offsets.findIndex(at => at >= (back ? field.selectionStart : field.selectionEnd));
    const next = ((after === -1 ? offsets.length : after) + offsets.length - (back ? 1 : 0)) % offsets.length;
    const pos = offsets[next]!;
    mark(pos);
    search.current?.focus();
    field.setSelectionRange(pos, pos + query.length);
  }
  return <div className="macro-find">
    <input ref={search} data-local-escape="" autoFocus data-testid="macro-find" aria-label={t.query} value={query} placeholder={t.placeholder}
      onFocus={e => e.currentTarget.select()}
      onChange={e => change(e.target.value)}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        } else if (e.key === "Enter") {
          e.preventDefault();
          jump(e.shiftKey);
        }
      }} />
    <span>{query && t.count(offsets.includes(cursor) ? String(offsets.indexOf(cursor) + 1) : null, String(offsets.length), false)}</span>
    <button className="btn" disabled={!offsets.length} aria-label={t.previous} title={t.previous} onClick={() => jump(true)}><ArrowUpIcon /></button>
    <button className="btn" disabled={!offsets.length} aria-label={t.next} title={t.next} onClick={() => jump(false)}><ArrowDownIcon /></button>
    <button className="btn" aria-label={t.close} title={t.close} onClick={close}><CloseIcon size={14}/></button>
  </div>;
}
