import { test, expect } from "@playwright/test";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";

const home = path.resolve(".test-home/e2e");
const copilot = path.join(home, ".copilot");
const oldDay = "2025-01-02";
const today = new Date().toISOString().slice(0, 10);

test.beforeEach(() => {
  rmSync(home, { recursive: true, force: true });
  mkdirSync(copilot, { recursive: true });
});
test.afterAll(() => rmSync(home, { recursive: true, force: true }));

test("installed statusLine command uses native credits, not model prices or token counts", () => {
  const env = { ...process.env, HOME: home, USERPROFILE: home, COPILOT_HOME: copilot,
    SHELL: "/bin/sh", COPILOT_COST_FORMAT: "standard", COPILOT_COST_METRIC: "both", COPILOT_COST_NO_COLOR: "1" };
  const run = (...args: string[]) => execFileSync(process.execPath, ["dist/cli.js", ...args], { env, encoding: "utf8" });
  const checkout = path.join(home, "temporary-checkout");
  cpSync("dist", path.join(checkout, "dist"), { recursive: true });
  cpSync("package.json", path.join(checkout, "package.json"));
  execFileSync(process.execPath, [path.join(checkout, "dist", "cli.js"), "install"], { env });
  rmSync(checkout, { recursive: true, force: true });
  const settings = () => JSON.parse(readFileSync(path.join(copilot, "settings.json"), "utf8"));
  const { command } = settings().statusLine;
  const render = (nano: number | null) => execFileSync(command, [], {
    env, shell: process.platform === "win32", encoding: "utf8",
    input: JSON.stringify({ ai_used: { total_nano_aiu: nano }, model: { id: "auto" },
      cost: { total_ai_credits: 100 }, context_window: { total_input_tokens: 999999 } }),
  }).trim();
  expect(render(12_345_000_000)).toContain("$0,12 · 12,35 AIC");
  expect(render(0)).toContain("$0,00 · 0,00 AIC");
  expect(render(null)).toContain("? AIC");
  expect(existsSync(path.join(copilot, "otel"))).toBe(false);
  expect(existsSync(path.join(home, ".profile"))).toBe(false);
  expect(run("doctor")).toContain("OK: shim executable");
  const renderer = path.join(copilot, "bin", "copilot-cost-statusline.mjs");
  rmSync(renderer);
  const broken = spawnSync(process.execPath, ["dist/cli.js", "doctor"], { env, encoding: "utf8" });
  expect(broken.status).toBe(1);
  expect(broken.stdout + broken.stderr).toContain("FAIL: sample render");
  run("install");
  expect(render(130_000_000)).toContain("$0,00 · 0,13 AIC");
  run("uninstall", "--yes");
  expect(existsSync(renderer)).toBe(false);
  expect(settings().statusLine).toBeUndefined();
  expect(existsSync(command)).toBe(false);
});

test("filters native history, charts, session calls and downloaded rows together", async ({ page }) => {
  const db = new DatabaseSync(path.join(copilot, "session-store.db"));
  db.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, summary TEXT, cwd TEXT);
    CREATE TABLE assistant_usage_events (id INTEGER PRIMARY KEY, session_id TEXT, created_at TEXT, model TEXT,
      total_nano_aiu INTEGER, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER,
      cache_write_tokens INTEGER, reasoning_tokens INTEGER, duration_ms INTEGER);
    INSERT INTO sessions VALUES ('one','Build dashboard','/demo'), ('two','Review','/demo');
    INSERT INTO assistant_usage_events VALUES
      (1,'one','${oldDay}T00:00:00Z','auto',12500000000,100,8,70,10,0,200),
      (2,'one','${oldDay}T23:59:59Z','new-model',25000000000,100,8,70,10,0,100),
      (3,'two','${today}T00:00:00Z','auto',100000000000,10,1,0,0,0,10);`);
  db.close();
  for (const id of ["one", "archive"]) {
    const dir = path.join(copilot, "session-state", id);
    mkdirSync(dir, { recursive: true });
    const record = JSON.stringify({ id, type: "session.usage_record", timestamp: `${oldDay}T12:00:00Z`,
      data: { usage: { model: "auto", copilotUsage: { totalNanoAiu: 12_500_000_000 } } } });
    writeFileSync(path.join(dir, "events.jsonl"), [record, record, JSON.stringify({
      type: "session.shutdown", timestamp: `${oldDay}T13:00:00Z`, data: { totalNanoAiu: 12_500_000_000 },
    })].join("\n"));
  }
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Copilot Cost");
  await expect(page.locator("#total")).toHaveText("$1,50");
  await expect(page.locator("#count")).toHaveText("3");
  await expect(page.locator("#chart rect")).toHaveCount(3);
  await page.getByText("Cumulative", { exact: true }).click();
  await expect(page.locator("#chart polygon")).toHaveCount(2);
  await page.selectOption("#split", "total");
  await expect(page.locator("#chart polygon")).toHaveCount(1);
  await page.selectOption("#split", "all");
  await expect(page.locator("#chart polygon")).toHaveCount(2);
  await page.locator("#cursor").press("End");
  await expect(page.locator("#tooltip")).toContainText("$1,50");
  await page.selectOption("#days", "1");
  await expect(page.locator("#total")).toHaveText("$1,00");
  await page.selectOption("#days", "custom");
  await page.fill("#from", oldDay);
  await page.fill("#to", oldDay);
  await expect(page.locator("#total")).toHaveText("$0,50");
  await page.getByRole("button", { name: "auto", exact: true }).click();
  await expect(page.locator("#total")).toHaveText("$0,25");
  await page.fill("#search", "Build");
  await expect(page.locator("#input")).toHaveText("20");
  await page.getByRole("button", { name: "Build dashboard" }).click();
  await expect(page.getByRole("dialog")).toContainText("one · $0,13");
  await expect(page.locator("#calls tr")).toHaveCount(1);
  await page.keyboard.press("Escape");
  const download = page.waitForEvent("download");
  await page.click("#export");
  const csv = readFileSync(await (await download).path(), "utf8");
  expect(csv.trim().split("\n")).toHaveLength(2);
  expect(csv).toContain('"0.125"');
  await page.setViewportSize({ width: 350, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(350);
});

test("reports unavailable usage and read errors without substituting sample data", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("No usage reported");
  const dir = path.join(copilot, "session-state", "unpriced");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "events.jsonl"), JSON.stringify({ type: "session.usage_record",
    timestamp: new Date().toISOString(), data: { usage: { model: "auto", aiCreditsStatus: "unavailable" } } }));
  await page.click("#refresh");
  await expect(page.locator("#total")).toHaveText("Unavailable");
  writeFileSync(path.join(copilot, "session-store.db"), "not a database");
  const response = await page.request.get("/history");
  expect(response.status()).toBe(500);
  expect(await response.json()).toEqual({ error: "Internal server error" });
  await page.click("#refresh");
  await expect(page.locator("#status")).toContainText("Could not load usage");
  await expect(page.locator("#report")).toBeHidden();
});

test("live app Canvas agrees with the installed renderer and supports historical drill-down", async ({ page }) => {
  const url = process.env.COPILOT_COST_TEST_CANVAS;
  test.skip(!url, "Requires a running Copilot app Canvas");
  if (!url || new URL(url).hostname !== "127.0.0.1") throw new Error("Expected a loopback Canvas");
  await page.setViewportSize({ width: 360, height: 800 });
  const response = page.waitForResponse(r => new URL(r.url()).pathname === "/usage");
  await page.goto(url);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Copilot Cost");
  const { total, rows } = await (await response).json();
  expect(total.status).toBe("complete");
  expect(total.credits).toBeGreaterThan(0);
  await expect(page.locator("#total")).toHaveText(`$${total.usd.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  const rendered = execFileSync(process.execPath, ["dist/cli.js", "render"], {
    env: { ...process.env, HOME: home, COPILOT_HOME: copilot, COPILOT_COST_FORMAT: "compact", COPILOT_COST_METRIC: "usd", COPILOT_COST_NO_COLOR: "1" },
    input: JSON.stringify({ ai_used: { total_nano_aiu: Math.round(total.credits * 1e9) } }), encoding: "utf8",
  });
  expect(rendered.trim()).toBe(`$${total.usd.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  await page.selectOption("#days", "all");
  await expect(page.locator("#chart rect").first()).toBeVisible();
  await page.selectOption("#split", "all");
  await page.fill("#search", rows[0].session_id);
  await expect(page.locator("#total")).toHaveText(rendered.trim());
  await page.click("#sessions");
  await page.locator("tbody .link").first().click();
  await expect(page.getByRole("dialog")).toContainText(rows[0].session_id);
  await page.click("#close");
  await page.selectOption("#days", "current");
  await expect(page.locator("#heading")).toHaveText("Current session");
  await expect(page.locator("#total")).toHaveText(rendered.trim());
});
