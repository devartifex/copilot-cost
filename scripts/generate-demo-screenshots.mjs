import { chromium, expect } from "@playwright/test";
import { fileURLToPath } from "node:url";

const asset = name => fileURLToPath(new URL(`../.github/extensions/copilot-cost/${name}`, import.meta.url));
const models = ["Copilot Fusion", "GPT-6.3 Astra", "Claude Opus 5.5"];
const tasks = ["Build search filters", "Review checkout flow", "Document the API", "Fix flaky tests"];
const days = [12, 24, 18, 32, 11, 5, 8, 26, 31, 14, 22, 38, 7, 4, 16, 28, 20, 36, 25, 10, 6];
const rows = days.flatMap((weight, day) => models.map((model, i) => {
  const units = weight * (8 - i * 3 + (day + i) % 4);
  return {
    model, session_id: `demo-${day}`, session_name: tasks[day % tasks.length], cwd: "/demo/shop",
    ts: new Date(Date.UTC(2026, 10, day + 28, 10 + i)).toISOString(),
    status: "complete", input_tokens: units * 64, output_tokens: units * 13,
    cache_read: units * 180, cache_creation: units * 12, usd_cost: units / 200,
  };
}));
const current = rows.slice(-models.length);
const assets = new Map([["/", "index.html"], ["/styles.css", "style.css"], ["/app.js", "app.js"],
  ["/credits.mjs", "credits.mjs"], ["/icon.png", "icon.png"]]);

const browser = await chromium.launch();
try {
  for (const theme of ["light", "dark"]) {
    const page = await browser.newPage({ colorScheme: theme, timezoneId: "UTC", locale: "en-US",
      viewport: { width: 1120, height: 800 }, deviceScaleFactor: 1.5, reducedMotion: "reduce" });
    await page.clock.setFixedTime(new Date("2026-12-18T14:30:00Z"));
    // No live server or filesystem history: fulfill every request from an explicit allowlist.
    await page.route("**/*", route => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/history") return route.fulfill({ json: { rows } });
      if (pathname === "/usage") return route.fulfill({ json: { current: true, rows: current,
        total: { status: "complete", usd: current.reduce((sum, r) => sum + r.usd_cost, 0) } } });
      const file = assets.get(pathname);
      return file ? route.fulfill({ path: asset(file) }) : route.abort();
    });
    for (const view of ["dashboard", "canvas"]) {
      const canvas = view === "canvas";
      if (canvas) await page.setViewportSize({ width: 480, height: 700 });
      await page.goto(`http://demo.invalid/${canvas ? "?canvas=1" : ""}`);
      await expect(page.locator("#heading")).toHaveText(canvas ? "Current session" : "Usage value");
      await expect(page.locator("tbody tr")).toHaveCount(models.length);
      for (const model of models) await expect(page.locator("#legend")).toContainText(model);
      await page.locator("main").screenshot({
        animations: "disabled",
        path: fileURLToPath(new URL(`../docs/${view}-${theme}.png`, import.meta.url)),
      });
    }
    await page.close();
  }
} finally {
  await browser.close();
}
