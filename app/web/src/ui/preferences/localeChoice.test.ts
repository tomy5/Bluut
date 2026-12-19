import { describe, expect, it } from "vitest";
import { chooseLocale } from "./localeChoice";

describe("起動したときの言語", () => {
  it.each([
    ["de", "de-AT"], ["it", "it-CH"], ["ko", "ko-KR"], ["es", "es-MX"],
  ] as const)("%s は地域付きの言語、保存した選択、URL のいずれからも選べる", (id, tag) => {
    expect(chooseLocale("", null, ["pt-BR", tag, "en-US"]).locale).toBe(id);
    expect(chooseLocale("", id, ["ja-JP"]).locale).toBe(id);
    expect(chooseLocale(`?lang=${id}`, "ja", ["en-US"]).locale).toBe(id);
  });

  it("起動の言語：URL の ?lang= → 覚えている言語 → ブラウザの言語（合わなければ英語）", () => {
    const all = ["ja", "en", "zh", "fr", "de", "it", "ko", "es"];
    expect(chooseLocale("?lang=zh", "ja", ["ja"])).toEqual({ locale: "zh", choices: all });
    expect(chooseLocale("?lang=pt", "ja", ["ja"]).locale).toBe("ja");
    expect(chooseLocale("", "ja", ["en-US"])).toEqual({ locale: "ja", choices: all });
    expect(chooseLocale("", null, ["fr-FR"]).locale).toBe("fr");
    expect(chooseLocale("", null, ["pt-BR"]).locale).toBe("en");
    // 覚えている値が言語でなければ使わない
    expect(chooseLocale("", "pt", ["zh-CN"]).locale).toBe("zh");
  });
});
