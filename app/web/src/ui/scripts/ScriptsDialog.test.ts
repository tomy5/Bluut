import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import type { RecoveryDraft } from "../../shared/recovery";
import { ScriptsDialog } from "./ScriptsDialog";

afterEach(() => { vi.unstubAllGlobals(); });

function render(initialDraft: RecoveryDraft | undefined) {
  vi.stubGlobal("innerWidth", 1024);
  vi.stubGlobal("innerHeight", 768);
  return renderToStaticMarkup(createElement(ScriptsDialog, {
    mode: "macros", tables: [], initialDraft,
    scripts: { functions: "", macros: [
      { name: "Module1", source: "function one() {}" },
      { name: "Module2", source: "function two() {}" },
    ] },
    windowState: { minimized: false, minimize: vi.fn(), restore: vi.fn() },
    onApply: vi.fn(), onRun: vi.fn(), onClose: vi.fn(),
  }));
}

it("復旧したモジュールは元の位置で改名と未完成のコードを保持する", () => {
  const html = render({ index: 1, name: "Edited", source: "function partial(" });
  expect(html).toContain('<option value="1" selected="">');
  expect(html).toContain('value="Edited"');
  expect(html).toContain("function partial(</textarea>");
  expect(html).toContain('data-draft="true"');
});

it.each([-1, 10])("新規または元の位置がない下書き（%i）は空欄でも既存のコードに置き換えない", index => {
  const html = render({ index, name: "", source: "" });
  expect(html).toContain('<option value="-1" selected="">');
  expect(html).toMatch(/data-testid="macro-name"[^>]*value=""/);
  expect(html).toMatch(/<textarea[^>]*><\/textarea>/);
  expect(html).toContain('data-draft="true"');
});

it("下書きなしで開くと最初のモジュールが未編集で表示される", () => {
  const html = render(undefined);
  expect(html).toContain("function one() {}</textarea>");
  expect(html).not.toContain("data-draft=");
});
