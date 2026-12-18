import { useCallback, useRef, useState, type RefObject } from "react";
import type { GridView } from "../../grid/GridView";
import type { FindBarHandle } from "./FindBar";

export function useFindBar(grid: RefObject<GridView | null>) {
  /** 検索の欄（開いていなければ null）。replace は開いたときに置換の欄も開くか */
  const [findBar, setFindBar] = useState<{ replace: boolean } | null>(null);
  const findRef = useRef<FindBarHandle>(null);
  /** 検索の欄が使う表（いつも同じ関数にして、検索欄の effect を余計に動かさない） */
  const getGrid = useCallback(() => grid.current, [grid]);
  /** 検索の欄を開く。replace（置換のショートカット）なら、開いている欄の置換の段を開け閉めする */
  const openFind = (replace: boolean) => {
    if (!findBar) setFindBar({ replace });
    else if (replace) findRef.current?.toggleReplace();
    else findRef.current?.focus(false);
  };
  const closeFind = () => {
    setFindBar(null);
    grid.current?.focus();
  };

  return {
    findBar, findRef, getGrid, openFind, closeFind,
  };
}
