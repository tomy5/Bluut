"use strict";
const { build, Platform, Arch } = require("electron-builder");
const { version } = require("../web/package.json");

async function packageWindows() {
  if (!require("node:fs").existsSync("../web/dist/index.html")) throw new Error("Build app/web/dist first");
  require("./prepare-help.cjs");
  for (const target of ["nsis", "portable"]) {
    const installer = target === "nsis";
    await build({
      targets: Platform.WINDOWS.createTarget([target], Arch.x64),
      publish: "never",
      config: {
        appId: "io.github.tomy5.bluut",
        productName: "Bluut",
        extraMetadata: { version, bluutTarget: target },
        directories: { output: "../../out/win-x64/" + target },
        files: [
          "main.cjs", "files.cjs", "help.cjs", "display.cjs", "updates.cjs", "preload.cjs",
          { from: "../web/dist", to: "web", filter: ["**/*", "!sw.js", "!docs/**/*", "!images/**/*"] },
        ],
        extraResources: [
          { from: "../../out/desktop-help", to: "help" },
          { from: "../../LICENSE", to: "LICENSE" },
          { from: "../../NOTICE", to: "NOTICE" },
        ],
        win: {
          icon: "../web/dist/icon-512.png",
          artifactName: installer ? "Bluut-Setup-x64.exe" : "Bluut-Portable-x64.exe",
          signExecutable: false,
        },
        nsis: { oneClick: true, perMachine: false, allowElevation: false },
        publish: installer ? [{ provider: "github", owner: "tomy5", repo: "bluut" }] : null,
      },
    });
  }
}
packageWindows().catch(error => { console.error(error); process.exitCode = 1; });
