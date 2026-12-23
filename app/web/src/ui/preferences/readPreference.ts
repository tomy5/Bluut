/** 改名前の設定は初回の読み込み時に引き継ぐ。旧版を開いているタブのために元の値は残す。 */
export function readPreference(storage: Pick<Storage, "getItem"> & Partial<Pick<Storage, "setItem">> | null, key: `bluut.${string}`): string | null {
  if (!storage) return null;
  const current = storage.getItem(key);
  if (current !== null) return current;
  const previous = storage.getItem(key.replace(/^bluut\./, "frogel."));
  if (previous !== null) {
    try {
      storage.setItem?.(key, previous);
    } catch {
      // 容量不足などで保存できなくても、読み取った設定を使う。
    }
  }
  return previous;
}
