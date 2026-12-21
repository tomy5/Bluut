// ブラウザの Undo に 1 回分の編集として残す。入力欄の onChange でソースを更新する。
export function replaceCode(field: HTMLTextAreaElement, start: number, end: number, text: string) {
  field.setSelectionRange(start, end);
  if (!document.execCommand("insertText", false, text)) {
    field.setRangeText(text, start, end, "end");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

const indent = "  ";

export function editCode(field: HTMLTextAreaElement, action: "enter" | "indent" | "outdent" | "comment") {
  const { value, selectionStart: start, selectionEnd: end, selectionDirection } = field;
  const from = value.slice(0, start).lastIndexOf("\n") + 1;
  if (action === "enter") {
    const before = value.slice(from, start);
    const leading = /^[ \t]*/.exec(before)![0];
    const open = before.trimEnd().endsWith("{");
    const next = "\n" + leading + (open ? indent : "");
    const close = open && value[end] === "}";
    replaceCode(field, start, end, close ? next + "\n" + leading : next);
    if (close) field.setSelectionRange(start + next.length, start + next.length);
    return;
  }
  if (action === "indent" && start === end) {
    replaceCode(field, start, end, indent);
    return;
  }

  // 選択範囲が次の行の先頭で終わるとき、その行は変更しない。
  const last = value.indexOf("\n", end > start ? end - 1 : end);
  const to = last < 0 ? value.length : last;
  const lines = value.slice(from, to).split("\n");
  const uncomment = action === "comment" && lines.some(line => line.trim()) && lines.every(line => !line.trim() || line.trimStart().startsWith("//"));
  let offset = from;
  let left = start;
  let right = end;
  const block = lines.map(line => {
    const at = action === "comment" ? /^[ \t]*/.exec(line)![0].length : 0;
    const pos = offset + at;
    offset += line.length + 1;
    if (action === "comment" && !line.trim() && lines.length > 1) return line;
    const insert = action === "indent" ? indent : action === "comment" && !uncomment ? "// " : "";
    const remove = action === "outdent" ? /^(?:\t| {1,2})?/.exec(line)![0].length
      : uncomment ? /^\/\/ ?/.exec(line.slice(at))?.[0].length ?? 0 : 0;
    // 字下げの途中にある選択端は、削除した空白の手前まで戻す。
    if (pos <= start) left += insert.length - Math.min(start - pos, remove);
    if (pos <= end) right += insert.length - Math.min(end - pos, remove);
    return line.slice(0, at) + insert + line.slice(at + remove);
  }).join("\n");
  if (block === value.slice(from, to)) return;
  replaceCode(field, from, to, block);
  field.setSelectionRange(left, right, selectionDirection);
}

const pairs = new Map([["(", ")"], ["[", "]"], ["{", "}"], ['"', '"'], ["'", "'"], ["`", "`"]]);

export function pairCode(field: HTMLTextAreaElement, key: string): boolean {
  const { value, selectionStart: start, selectionEnd: end } = field;
  const next = value[end];
  if (start === end && key === "Backspace" && next && pairs.get(value[start - 1]!) === next) {
    replaceCode(field, start - 1, end + 1, "");
    return true;
  }
  if (key.length !== 1 || value[start - 1] === "\\") return false;
  if (start === end && key === next && ")]}'\"`".includes(key)) {
    field.setSelectionRange(end + 1, end + 1);
    return true;
  }
  const close = pairs.get(key);
  if (!close || (start === end && next && !/[\s)\]};,]/.test(next))) return false;
  if (start === end && key === close && /[\w$]/.test(value[start - 1] ?? "")) return false;
  replaceCode(field, start, end, key + value.slice(start, end) + close);
  field.setSelectionRange(start + 1, end + 1);
  return true;
}
