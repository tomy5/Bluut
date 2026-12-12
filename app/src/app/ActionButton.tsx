// 使えないときに、押すと理由を出すボタン。
//
// disabled にすると、押してもキーで移ろうとしても何も起きず、理由はマウスを当てて待たないと読めない。
// そこで aria-disabled にし、押しても操作はせず、代わりに理由を下の欄に出す（ショートカットキーで打ったときと同じ）

import { createContext, useContext, type ComponentProps } from "react";

/** 使えない理由を出す関数（name は操作の名前）。App が、下の欄の知らせにつなぐ */
export const ShowReason = createContext<(name: string, reason: string) => void>(() => {});

export function ActionButton({
  name,
  reason,
  onClick,
  onMouseDown,
  ...rest
}: ComponentProps<"button"> & {
  /** 理由の前に付ける操作の名前 */
  name: string;
  /** 使えない理由。あれば onClick を呼ばない */
  reason: string | null | undefined;
}) {
  const showReason = useContext(ShowReason);
  return (
    <button
      type="button"
      {...rest}
      aria-disabled={reason ? true : undefined}
      // 使えないボタンを押しても、表やセルの入力からフォーカスを奪わない
      onMouseDown={reason ? (e) => e.preventDefault() : onMouseDown}
      onClick={reason ? () => showReason(name, reason) : onClick}
    />
  );
}
