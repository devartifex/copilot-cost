#!/usr/bin/env node
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = resolve(root, ".github", "extensions", "copilot-cost");
const out = resolve(root, "dashboard-ui", "dist");
mkdirSync(out, { recursive: true });
for (const file of ["app.js", "credits.mjs", "icon.png", "index.html", "style.css"]) {
  copyFileSync(resolve(source, file), resolve(out, file === "style.css" ? "styles.css" : file));
}
