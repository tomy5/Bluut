"use strict";
// .npmrc で自動導入を止めた peer のうち、使わない Squirrel.Windows だけを許容する。
const { spawnSync } = require("node:child_process");
const result = spawnSync(process.execPath, [process.env.npm_execpath, "ls", "--all", "--package-lock-only", "--json"], {
  encoding: "utf8",
});
if (result.error) throw result.error;
if (result.status !== 0) {
  const { problems, error } = JSON.parse(result.stdout);
  const allowed = "missing: electron-builder-squirrel-windows@26.18.0, required by app-builder-lib@26.18.0";
  if (error?.code !== "ELSPROBLEMS" || problems?.length !== 1 || problems[0] !== allowed) {
    console.error(result.stderr, problems);
    process.exitCode = 1;
  }
}
