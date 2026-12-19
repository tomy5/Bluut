import { afterEach, describe, expect, it } from "vitest";
import { msg, READY_LOCALES, setLocale } from "../../shared/i18n";
import { matchesQuery, type Command } from "./commandSearch";
import { formatShortcut, iconButtonTip, shortcutTip, matchesInsertShortcut, matchesShortcut, SHORTCUTS, type Shortcut } from "./shortcuts";

const key = (code: string, opts: { meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean; key?: string } = {}) => ({
  code,
  key: opts.key ?? code,
  metaKey: !!opts.meta,
  ctrlKey: !!opts.ctrl,
  altKey: !!opts.alt,
  shiftKey: !!opts.shift,
});

describe("matchesShortcut", () => {
  it("Mac は ⌘、Windows は Ctrl を見る", () => {
    expect(matchesShortcut(key("KeyS", { meta: true }), SHORTCUTS.save, true)).toBe(true);
    expect(matchesShortcut(key("KeyS", { ctrl: true }), SHORTCUTS.save, true)).toBe(false);
    expect(matchesShortcut(key("KeyS", { ctrl: true }), SHORTCUTS.save, false)).toBe(true);
    expect(matchesShortcut(key("KeyS", { meta: true }), SHORTCUTS.save, false)).toBe(false);
  });

  it("修飾キーが多くても少なくても合わない", () => {
    expect(matchesShortcut(key("KeyS", { meta: true, shift: true }), SHORTCUTS.save, true)).toBe(false);
    expect(matchesShortcut(key("KeyS", { meta: true, shift: true }), SHORTCUTS.saveAs, true)).toBe(true);
    expect(matchesShortcut(key("KeyS", { meta: true, alt: true }), SHORTCUTS.download, true)).toBe(true);
    expect(matchesShortcut(key("KeyG", { meta: true }), SHORTCUTS.addRows, true)).toBe(false);
  });

  it("⌥ で文字が変わっても、キーの位置（code）で合う", () => {
    expect(matchesShortcut(key("KeyG", { meta: true, alt: true, key: "©" }), SHORTCUTS.addRows, true)).toBe(true);
  });

  it("左右のパネルと行・列の縞を数字の 1〜4 で切り替え、修飾キーが足りないときは反応しない", () => {
    for (const [shortcut, digit] of [
      [SHORTCUTS.toggleSidebar, "1"],
      [SHORTCUTS.togglePanelCollapsed, "2"],
      [SHORTCUTS.rowStripes, "3"],
      [SHORTCUTS.columnStripes, "4"],
    ] as const) {
      const code = `Digit${digit}`;
      expect(matchesShortcut(key(code, { meta: true, alt: true }), shortcut, true)).toBe(true);
      expect(matchesShortcut(key(code, { ctrl: true, alt: true }), shortcut, false)).toBe(true);
      expect(matchesShortcut(key(code, { meta: true }), shortcut, true)).toBe(false);
      expect(matchesShortcut(key(code, { ctrl: true }), shortcut, false)).toBe(false);
      expect(formatShortcut(shortcut, true)).toBe(`⌥⌘${digit}`);
      expect(formatShortcut(shortcut, false)).toBe(`Ctrl+Alt+${digit}`);
    }
  });

  it("矢印は key で合う。Windows の拡大は Ctrl+=", () => {
    expect(matchesShortcut(key("ArrowDown", { meta: true, alt: true }), SHORTCUTS.nextTable, true)).toBe(true);
    expect(matchesShortcut(key("Equal", { ctrl: true }), SHORTCUTS.zoomIn, false)).toBe(true);
    expect(matchesShortcut(key("NumpadAdd", { ctrl: true }), SHORTCUTS.zoomIn, false)).toBe(false);
  });

  it("Control と ＋ は挿入、⌘ と ＋ は拡大", () => {
    const plus = { key: "+", shift: true };
    expect(matchesShortcut(key("Equal", { ...plus, meta: true }), SHORTCUTS.zoomIn, true)).toBe(true);
    expect(matchesShortcut(key("Equal", { ...plus, ctrl: true }), SHORTCUTS.zoomIn, false)).toBe(false);
    expect(matchesInsertShortcut(key("Equal", { ...plus, ctrl: true }))).toBe(true);
    expect(matchesInsertShortcut(key("Semicolon", { ...plus, ctrl: true }))).toBe(true);
    expect(matchesInsertShortcut(key("NumpadAdd", { ctrl: true }))).toBe(true);
    expect(matchesInsertShortcut(key("Equal", { ...plus, meta: true }))).toBe(false);
    expect(matchesInsertShortcut(key("Equal", { ctrl: true }))).toBe(false);
    for (const reported of [";", ":", "＋", "Unidentified"]) {
      const jis = key("Semicolon", { ctrl: true, shift: true, key: reported });
      expect(matchesInsertShortcut(jis, true)).toBe(true);
      expect(matchesInsertShortcut(jis, false)).toBe(false);
    }
    expect(matchesInsertShortcut(key("Semicolon", { ctrl: true, key: ";" }), true)).toBe(false);
    expect(matchesShortcut(key("Equal", plus), SHORTCUTS.zoomIn, false)).toBe(false);
    expect(matchesShortcut(key("Equal", { ...plus, ctrl: true, alt: true }), SHORTCUTS.zoomIn, false)).toBe(false);
  });

  it("今日の日付は Mac が ⌥⌘;、Windows が Ctrl+;。今の日時は Mac が ⌥⌘:、Windows が Ctrl+:（日本語・英語キーボードのどちらでも）", () => {
    // Mac：今日の日付（⌥ で文字が変わってもキーの位置で合う）
    expect(matchesShortcut(key("Semicolon", { meta: true, alt: true, key: "…" }), SHORTCUTS.insertToday, true)).toBe(true);
    expect(matchesShortcut(key("Semicolon", { meta: true, key: ";" }), SHORTCUTS.insertToday, true)).toBe(false);
    // Mac：今の日時。日本語キーボードは「:」のキー（Quote）、英語キーボードは Shift+;
    expect(matchesShortcut(key("Quote", { meta: true, alt: true, key: "æ" }), SHORTCUTS.insertNow, true)).toBe(true);
    expect(matchesShortcut(key("Semicolon", { meta: true, alt: true, shift: true, key: "Ú" }), SHORTCUTS.insertNow, true)).toBe(true);
    expect(matchesShortcut(key("Quote", { meta: true, key: ":" }), SHORTCUTS.insertNow, true)).toBe(false);
    expect(formatShortcut(SHORTCUTS.insertToday, true)).toBe("⌥⌘;");
    expect(formatShortcut(SHORTCUTS.insertNow, true)).toBe("⌥⌘:");
    // Windows：Ctrl+; と Ctrl+:（日本語は「:」のキー、英語は Shift+;）
    expect(matchesShortcut(key("Semicolon", { ctrl: true, key: ";" }), SHORTCUTS.insertToday, false)).toBe(true);
    expect(matchesShortcut(key("Quote", { ctrl: true, key: ":" }), SHORTCUTS.insertNow, false)).toBe(true);
    expect(matchesShortcut(key("Semicolon", { ctrl: true, shift: true, key: ":" }), SHORTCUTS.insertNow, false)).toBe(true);
    expect(matchesShortcut(key("Semicolon", { ctrl: true, alt: true, key: ";" }), SHORTCUTS.insertToday, false)).toBe(false);
    expect(formatShortcut(SHORTCUTS.insertToday, false)).toBe("Ctrl+;");
    expect(formatShortcut(SHORTCUTS.insertNow, false)).toBe("Ctrl+:");
    // 拡大と重ならない：Mac の ⌘; は拡大、Windows の Ctrl+; は今日の日付
    expect(matchesShortcut(key("Semicolon", { meta: true, key: ";" }), SHORTCUTS.zoomIn, true)).toBe(true);
    expect(matchesShortcut(key("Semicolon", { ctrl: true, key: ";" }), SHORTCUTS.zoomIn, false)).toBe(false);
    expect(matchesShortcut(key("Semicolon", { meta: true, alt: true, shift: true, key: "Ú" }), SHORTCUTS.zoomIn, true)).toBe(false);
  });

  it("やり直すは Windows では Ctrl+Y でもよい。Mac では ⌘Y は使わない", () => {
    expect(matchesShortcut(key("KeyY", { ctrl: true }), SHORTCUTS.redo, false)).toBe(true);
    expect(matchesShortcut(key("KeyZ", { ctrl: true, shift: true }), SHORTCUTS.redo, false)).toBe(true);
    expect(matchesShortcut(key("KeyY", { meta: true }), SHORTCUTS.redo, true)).toBe(false);
  });
});

describe("formatShortcut", () => {
  it("Mac は記号を ⇧⌥⌘ の順に並べる", () => {
    expect(formatShortcut(SHORTCUTS.save, true)).toBe("⌘S");
    expect(formatShortcut(SHORTCUTS.deleteRows, true)).toBe("⇧⌥⌘G");
    expect(formatShortcut(SHORTCUTS.nextTable, true)).toBe("⌥⌘↓");
    expect(formatShortcut(SHORTCUTS.zoomIn, true)).toBe("⌘+");
    expect(formatShortcut(SHORTCUTS.zoomReset, true)).toBe("⌘0");
  });

  it("Windows は Ctrl+Alt+Shift+キー。Windows だけのキーがあればそれを出す", () => {
    expect(formatShortcut(SHORTCUTS.deleteRows, false)).toBe("Ctrl+Alt+Shift+G");
    expect(formatShortcut(SHORTCUTS.zoomOut, false)).toBe("Ctrl+-");
    expect(formatShortcut(SHORTCUTS.redo, false)).toBe("Ctrl+Y");
    expect(formatShortcut(SHORTCUTS.redo, true)).toBe("⇧⌘Z");
  });

  it.each([true, false])("別名キーも含めて1つの押し方が複数の操作に一致しない。Mac=%s", (mac) => {
    const shortcuts: [string, Shortcut][] = Object.entries(SHORTCUTS);
    for (const [id, shortcut] of shortcuts) {
      const variants = [shortcut, ...(shortcut.also ?? [])];
      if (!mac && shortcut.windows) variants.push(shortcut.windows);
      for (const binding of variants) {
        if (binding.macOnly && !mac) continue;
        for (const code of binding.keys) {
          for (const shift of binding.anyShift ? [true, false] : [!!binding.shift]) {
            const event = key(code, { meta: mac && !!binding.mod, ctrl: !mac && !!binding.mod, alt: !!binding.alt, shift });
            const hits = shortcuts.filter(([, s]) => matchesShortcut(event, s, mac)).map(([name]) => name);
            expect(hits, `${id} / ${code}`).toEqual([id]);
          }
        }
      }
    }
  });
});

describe("matchesQuery", () => {
  const command: Command = { id: "addRows", group: "行", label: "下に行を追加", keywords: "ふやす insert", run: () => {} };

  it("空なら全部に合う", () => {
    expect(matchesQuery(command, "")).toBe(true);
    expect(matchesQuery(command, "   ")).toBe(true);
  });

  it("空白で区切った言葉がすべて、まとまり・名前・探す言葉のどこかに含まれれば合う", () => {
    expect(matchesQuery(command, "行を追加")).toBe(true);
    expect(matchesQuery(command, "行 ふやす")).toBe(true);
    expect(matchesQuery(command, "行 削除")).toBe(false);
  });

  it("全角・半角と大文字・小文字を区別しない", () => {
    expect(matchesQuery(command, "ＩＮＳＥＲＴ")).toBe(true);
    expect(matchesQuery(command, "Insert")).toBe(true);
  });
});

describe("ボタンの説明（マウスを当てたときに出す文）", () => {
  const save = formatShortcut(SHORTCUTS.save);

  it("メニューにはキーだけを表示し、未割り当てなら何も表示しない", () => {
    expect(shortcutTip("save")).toBe(save);
    expect(shortcutTip(undefined)).toBeUndefined();
  });

  it("アイコンだけのボタン：名前とキーを1行目に、説明を2行目に出す。説明が名前と同じなら繰り返さない", () => {
    expect(iconButtonTip({ name: "保存", note: "ファイルに保存", shortcut: "save" })).toBe(`保存（${save}）\nファイルに保存`);
    expect(iconButtonTip({ name: "元に戻す：セルの編集", note: "元に戻す：セルの編集" })).toBe("元に戻す：セルの編集");
  });

  afterEach(() => setLocale("ja"));

  it.each(READY_LOCALES)("%s：使えない操作でも理由とキーを表示し、括弧は言語に合わせる", async (id) => {
    await setLocale(id);
    const name = msg.commands.save;
    const reason = msg.commands.reasons.loading;
    const title = id === "ja" || id === "zh" ? `${name}（${save}）` : `${name} (${save})`;
    expect(iconButtonTip({ name, reason, note: "説明", shortcut: "save" })).toBe(`${title}\n${reason}`);
  });

  it("割り当てのない操作は理由だけを補う", () => {
    expect(iconButtonTip({ name: "保存", reason: "使えません", note: "説明" })).toBe("保存\n使えません");
  });
});
