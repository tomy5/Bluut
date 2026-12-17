import { describe, expect, it } from "vitest";
import type { MatchMode } from "../../shared/protocol";
import { compileSearch, foldWidth, regexDanger, type Matcher } from "./matcher";

function matcher(query: string, regex = false, matchMode: MatchMode = "contains"): Matcher {
  const compiled = compileSearch({ query, regex, matchMode });
  if (!compiled.ok) throw new Error(compiled.message);
  return compiled.matcher;
}

describe("foldWidth", () => {
  it("全角の英数字・記号と全角の空白を半角にし、文字の数は変えない", () => {
    expect(foldWidth("ＡＢＣ１２３！　ｘ")).toBe("ABC123! x");
    expect(foldWidth("東京ﾃｽﾄ")).toBe("東京ﾃｽﾄ");
    const text = "ａ1東";
    expect(foldWidth(text)).toHaveLength(text.length);
  });
});

describe("compileSearch（ふつうの検索）", () => {
  it("大文字と小文字、全角と半角を区別しない", () => {
    const m = matcher("abc");
    expect(m.test("xxABCxx")).toBe(true);
    expect(m.test("ａｂｃ")).toBe(true);
    expect(matcher("ＡＢ").test("zab")).toBe(true);
    expect(m.test("ab c")).toBe(false);
  });

  it("正規表現の記号もそのままの文字として探す", () => {
    expect(matcher("a.c").test("abc")).toBe(false);
    expect(matcher("a.c").test("xa.cx")).toBe(true);
    expect(matcher("(1)").test("第(1)章")).toBe(true);
    expect(matcher("2026-12/06").test("x2026-12/06")).toBe(true);
  });

  it("置換は当たる所をすべて置き換え、元の文字（全角のまま）を残す。$1 はそのままの文字", () => {
    expect(matcher("ab").replace("ＡＢ-ab-x", "Z")).toBe("Z-Z-x");
    expect(matcher("東京").replace("東京都の東京駅", "大阪")).toBe("大阪都の大阪駅");
    expect(matcher("a").replace("abc", "$1")).toBe("$1bc");
    expect(matcher("q").replace("abc", "z")).toBeNull();
  });

  it("空の文字と長すぎる文字は探さない", () => {
    expect(compileSearch({ query: "", regex: false }).ok).toBe(false);
    expect(compileSearch({ query: "a".repeat(1001), regex: false }).ok).toBe(false);
  });
});

describe("compileSearch（正規表現）", () => {
  it("正規表現で探す。^ と $ はセルの中の行ごと", () => {
    expect(matcher("^1\\d{3}$", true).test("1200")).toBe(true);
    expect(matcher("^1\\d{3}$", true).test("12000")).toBe(false);
    expect(matcher("^b", true).test("a\nb")).toBe(true);
    expect(matcher("ABC", true).test("abc")).toBe(true);
  });

  it("書き間違えた正規表現は、日本語の理由を返す", () => {
    const r = compileSearch({ query: "(abc", regex: true });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/^正規表現の書き方に誤りがあります/);
  });

  it("$1・$<名前>・$&・$$ と \\n・\\t を置き換える文字の中で使える", () => {
    expect(matcher("(\\d+)-(\\d+)", true).replace("03-1234", "$2/$1")).toBe("1234/03");
    expect(matcher("(?<y>\\d{4})", true).replace("2026年", "[$<y>]")).toBe("[2026]年");
    expect(matcher("b", true).replace("abc", "<$&>$$")).toBe("a<b>$c");
    expect(matcher(",", true).replace("a,b", "\\n")).toBe("a\nb");
    expect(matcher(",", true).replace("a,b", "\\t")).toBe("a\tb");
    // 括弧がない番号は、そのままの文字
    expect(matcher("b", true).replace("abc", "$1")).toBe("a$1c");
  });

  it("当たった所の文字は、全角のまま元の文字から取る", () => {
    expect(matcher("(\\w+)", true).replace("ＡＢ 東", "[$1]")).toBe("[ＡＢ] 東");
  });

  it("長さ 0 の当たり（x* など）でも止まらず、文字の置き換えと同じ結果になる", () => {
    expect(matcher("x*", true).replace("abc", "-")).toBe("abc".replace(/x*/gu, "-"));
    expect(matcher("(?:)", true).replace("😀a", "-")).toBe("-😀-a-");
  });

  it("繰り返しの中に繰り返しがある式は、探す前に止める", () => {
    for (const q of ["(a+)+", "(.*)*", "(\\d+)*$", "((ab)+)+", "(?:a*){2,}", "(?<x>a+)+"]) {
      const r = compileSearch({ query: q, regex: true });
      expect(r.ok, q).toBe(false);
      if (!r.ok) expect(r.message).toMatch(/繰り返しの中にまた繰り返し/);
    }
  });
});

describe("セル単位の一致方法", () => {
  it.each([
    ["contains", "X-中-X"],
    ["prefix", "X-中-ab"],
    ["suffix", "ＡＢ-中-X"],
    ["exact", null],
  ] as const)("同じ語が両端にあるとき %s の一致部分だけ置換する", (mode, replacement) => {
    const m = matcher("ab", false, mode);
    expect(m.test("ＡＢ-中-ab")).toBe(replacement !== null);
    expect(m.replace("ＡＢ-中-ab", "X")).toBe(replacement);
    expect(m.replace("Ａｂ", "X")).toBe("X");
    expect(m.test("前ab後")).toBe(mode === "contains");
  });

  it.each([
    ["(?:)", "😀aX"],
    ["a*", "😀X"],
    ["(?!.)", "😀aX"],
  ])("正規表現 %s はサロゲートペアの途中をセルの境界とみなさない", (query, expected) => {
    const suffix = matcher(query, true, "suffix");
    expect(suffix.test("😀a")).toBe(true);
    expect(suffix.replace("😀a", "X")).toBe(expected);
    const exact = matcher(query, true, "exact");
    expect(exact.test("😀a")).toBe(false);
    expect(exact.replace("😀a", "X")).toBeNull();
  });

  it("部分一致でも絵文字の途中のゼロ幅一致を検索・置換しない", () => {
    const end = matcher("(?!.)", true);
    expect(end.replace("😀a", "X")).toBe("😀aX");
    expect(end.replace("a😀\n😀", "X")).toBe("a😀X\n😀X");
    expect(matcher("\\B", true).test("a😀b")).toBe(false);
    const inside = matcher("(?!$)(?!.)", true);
    expect(inside.test("😀a")).toBe(false);
    expect(inside.replace("😀a", "X")).toBeNull();
  });

  it("正規表現の行頭・行末とセルの両端を区別する", () => {
    const text = "前\n東京\n後";
    expect(matcher("^東京$", true, "contains").test(text)).toBe(true);
    for (const mode of ["prefix", "suffix", "exact"] as const) {
      expect(matcher("^東京$", true, mode).test(text)).toBe(false);
      expect(matcher("東京", true, mode).replace(text, "大阪")).toBeNull();
    }
    expect(matcher("東京", true, "suffix").test("東京\n")).toBe(false);
  });

  it("正規表現の選択肢全体に境界を適用し、キャプチャと元の文字幅を保つ", () => {
    expect(matcher("A|B", true, "prefix").test("xB")).toBe(false);
    expect(matcher("A|B", true, "suffix").test("Ax")).toBe(false);
    expect(matcher("(A|AB)", true, "exact").replace("ＡＢ", "[$1]")).toBe("[ＡＢ]");
    expect(matcher("(a+)", true, "prefix").replace("ＡＡ-a", "[$1]")).toBe("[ＡＡ]-a");
    expect(matcher("(a+)", true, "suffix").replace("ＡＡ-a", "[$1]")).toBe("ＡＡ-[a]");
  });
});

describe("regexDanger", () => {
  it("上限のある繰り返し・ふつうの繰り返し・文字の組の中の記号は止めない", () => {
    for (const q of ["a+b+", "(ab)+", "(a+){1,3}", "[(+)]+", "\\(a+\\)+", "(a|b)*", "(?=a+)b", "(a+)?", "a{2,5}"]) {
      expect(regexDanger(q), q).toBeNull();
    }
  });
});
