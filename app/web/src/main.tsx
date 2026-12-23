import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App";
import "./ui/app.css";
import { loadPalette } from "./ui/preferences/palettes";
import { applyColorSchemeToPage, loadColorScheme } from "./ui/preferences/colorScheme";
import { applyLocaleToPage, loadLocaleChoice } from "./ui/preferences/localeChoice";
import { locale, setLocale } from "./shared/i18n";

// テーマを、表を描く前に決める（表の色は src/grid/theme.ts が持つ）
applyColorSchemeToPage(loadColorScheme(), loadPalette());
// 表の等幅フォント（アプリに入れた Noto Sans Mono）を先に読み込み始める。Canvas に描くだけでは読み込まれないため。
// 読み込み終えたら表が描き直す（GridView の onFontsLoaded）ので、待たずに画面を出す
void document.fonts?.load('13px "Noto Sans Mono"').catch(() => {});

const root = document.getElementById("root");
if (!root) throw new Error("#root が見つかりません");

// 表示言語を決めてから描く（日本語以外は文言を読み込んでから。読み込めなければ日本語のまま）
const localeChoice = loadLocaleChoice();
void setLocale(localeChoice.locale)
  .catch(() => {})
  .finally(() => {
    applyLocaleToPage(locale);
    createRoot(root).render(
      <StrictMode>
        <App localeChoices={localeChoice.choices} />
      </StrictMode>,
    );
  });

// 本番のビルドでは Service Worker を登録し、一度開いたらネットにつながっていなくても開けるようにする（PWA）。
// 開発中（npm run dev）は、取り置きで古い画面が出ないよう登録しない
if (import.meta.env.PROD && !window.bluutFiles && "serviceWorker" in navigator) {
  const base = import.meta.env.BASE_URL;
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register(`${base}sw.js`, { scope: base })
      // 遷移開始時に閉じかけていたタブを、画面の読み込み後にもう一度確認する。
      .then((registration) => registration.active?.postMessage("bluut:collect-caches"))
      .catch((error: unknown) => console.warn("Service Worker を登録できませんでした", error));
  });
}
