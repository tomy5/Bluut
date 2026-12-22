"use strict";
const fs = require("node:fs");
const path = require("node:path");

function createDisplayState(screen, userData) {
  const file = path.join(userData, "last-display.json");
  let lastId;
  try {
    lastId = JSON.parse(fs.readFileSync(file, "utf8")).id;
  } catch {
    // 初回起動や設定が壊れた場合はメイン画面を使う。
  }

  function bounds() {
    const display = screen.getAllDisplays().find(d => d.id === lastId) ?? screen.getPrimaryDisplay();
    const area = display.workArea;
    const width = Math.min(1280, area.width);
    const height = Math.min(832, area.height);
    return {
      x: area.x + Math.floor((area.width - width) / 2),
      y: area.y + Math.floor((area.height - height) / 2),
      width, height,
      minWidth: Math.min(700, width), minHeight: Math.min(440, height),
    };
  }

  function track(win) {
    function remember() {
      if (win.isDestroyed() || win.isMinimized()) return;
      const { id } = screen.getDisplayMatching(win.getBounds());
      if (id === lastId || id === -1) return;
      lastId = id;
      try {
        fs.writeFileSync(file, JSON.stringify({ id }));
      } catch {
        // 設定を保存できない場合もブックの操作は続けられる。
      }
    }
    win.on("focus", remember);
    win.on("moved", () => { if (win.isFocused()) remember(); });
    win.on("blur", remember);
  }

  return { bounds, track };
}

module.exports = { createDisplayState };
