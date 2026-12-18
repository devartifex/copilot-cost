import { defineConfig } from "tsup";

export default defineConfig({
  entry: { cli: "src/cli.ts", statusline: "src/statusline.ts" },
  format: ["esm"],
  target: "node18",
  outDir: "dist",
  clean: true,
  splitting: false,
  shims: true,
  banner: { js: "#!/usr/bin/env node" },
});
