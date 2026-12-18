import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, chmodSync, copyFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import process, { stdin as input, stdout as output } from "node:process";
import { createInterface } from "node:readline/promises";
import { packageRoot } from "./util/package-root.js";

export const OTEL_BEGIN = "# >>> copilot-cost OTel exporter >>>";
export const OTEL_END = "# <<< copilot-cost OTel exporter <<<";

export interface InstallPaths {
  home: string;
  copilotDir: string;
  binDir: string;
  shimPath: string;
  rendererPath: string;
  settingsPath: string;
  profilePath: string;
  profileKind: "posix" | "powershell";
}

type JsonObject = Record<string, unknown>;

function currentHome(): string {
  return process.env.HOME || homedir();
}

function isWindows(): boolean {
  return process.platform === "win32";
}

function pricingCachePath(home = currentHome()): string {
  return path.join(home, ".copilot", "cost-cache", "pricing.yaml");
}

function pricingCacheDir(home = currentHome()): string {
  return path.dirname(pricingCachePath(home));
}

function otelDir(home = currentHome()): string {
  return path.join(home, ".copilot", "otel");
}

function copilotLogsDir(home = currentHome()): string {
  return path.join(home, ".copilot", "logs");
}

export type StatusLineFlag = "enabled" | "disabled" | "unknown";

export function detectStatusLineFeatureFlag(home = currentHome()): { state: StatusLineFlag; logFile?: string } {
  const dir = copilotLogsDir(home);
  if (!existsSync(dir)) return { state: "unknown" };
  const candidates = readdirSync(dir)
    .filter((name) => name.startsWith("process-") && name.endsWith(".log"))
    .map((name) => ({ name, path: path.join(dir, name), mtimeMs: statSync(path.join(dir, name)).mtimeMs }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const candidate of candidates.slice(0, 3)) {
    let content: string;
    try {
      content = readFileSync(candidate.path, "utf-8");
    } catch {
      continue;
    }
    const matches = content.match(/"STATUS_LINE"\s*:\s*"(true|false)"/g);
    if (!matches || matches.length === 0) continue;
    const last = matches[matches.length - 1] ?? "";
    const value = last.match(/"(true|false)"/)?.[1];
    if (value === "true") return { state: "enabled", logFile: candidate.path };
    if (value === "false") return { state: "disabled", logFile: candidate.path };
  }
  return { state: "unknown" };
}

function otelExporterPath(home = currentHome()): string {
  return path.join(otelDir(home), "copilot-otel.jsonl");
}

export function ensureOtelExporterFile(home = currentHome()): string {
  const target = otelExporterPath(home);
  mkdirSync(path.dirname(target), { recursive: true });
  if (!existsSync(target)) writeFileSync(target, "", "utf-8");
  return target;
}

export function resolveInstallPaths(env: NodeJS.ProcessEnv = process.env): InstallPaths {
  const home = env.HOME || homedir();
  const copilotDir = path.resolve(env.COPILOT_HOME || path.join(home, ".copilot"));
  const shell = path.basename(env.SHELL || "");
  const profileKind = !shell && isWindows() ? "powershell" : "posix";
  const powerShellProfileDir =
    env.PSModulePath?.split(path.delimiter)
      .map((entry) => path.normalize(entry))
      .find((entry) => path.basename(entry).toLowerCase() === "modules" && path.basename(path.dirname(entry)).toLowerCase() === "powershell");
  const profileName = shell.includes("zsh") ? ".zshrc" : shell.includes("bash") ? ".bashrc" : ".profile";
  return {
    home,
    copilotDir,
    binDir: path.join(copilotDir, "bin"),
    shimPath: path.join(copilotDir, "bin", isWindows() ? "copilot-cost.cmd" : "copilot-cost"),
    rendererPath: path.join(copilotDir, "bin", "copilot-cost-statusline.mjs"),
    settingsPath: path.join(copilotDir, "settings.json"),
    profilePath:
      profileKind === "powershell"
        ? path.join(powerShellProfileDir ? path.dirname(powerShellProfileDir) : path.join(home, "Documents", "PowerShell"), "Microsoft.PowerShell_profile.ps1")
        : path.join(home, profileName),
    profileKind,
  };
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

export function otelBlock(profileKind: "posix" | "powershell" = resolveInstallPaths().profileKind): string {
  const lines =
    profileKind === "powershell"
      ? [
          OTEL_BEGIN,
          "$env:COPILOT_OTEL_ENABLED = 'true'",
          "$env:COPILOT_OTEL_EXPORTER_TYPE = 'file'",
          "$env:COPILOT_OTEL_FILE_EXPORTER_PATH = Join-Path $HOME '.copilot/otel/copilot-otel.jsonl'",
          OTEL_END,
        ]
      : [
          OTEL_BEGIN,
          "export COPILOT_OTEL_ENABLED=true",
          "export COPILOT_OTEL_EXPORTER_TYPE=file",
          'export COPILOT_OTEL_FILE_EXPORTER_PATH="$HOME/.copilot/otel/copilot-otel.jsonl"',
          OTEL_END,
        ];
  return lines.join("\n");
}

function readJsonObject(filePath: string): JsonObject {
  if (!existsSync(filePath)) return {};
  const parsed = JSON.parse(readFileSync(filePath, "utf-8")) as unknown;
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as JsonObject) : {};
}

function timestamp(): string {
  return new Date().toISOString().replace(/\D/g, "");
}

function backupExistingNonEmpty(filePath: string): void {
  if (existsSync(filePath) && statSync(filePath).size > 0) {
    copyFileSync(filePath, `${filePath}.bak.${timestamp()}`);
  }
}

async function confirm(question: string, yes?: boolean): Promise<boolean> {
  if (yes) return true;
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input, output });
  try {
    const answer = (await rl.question(`${question} [y/N] `)).trim().toLowerCase();
    return answer === "y" || answer === "yes";
  } finally {
    rl.close();
  }
}

export function hasOtelBlock(profilePath: string): boolean {
  return existsSync(profilePath) && readFileSync(profilePath, "utf-8").includes(OTEL_BEGIN);
}

export function appendOtelExporterBlock(profilePath = resolveInstallPaths().profilePath, profileKind = resolveInstallPaths().profileKind): "appended" | "already-present" {
  mkdirSync(path.dirname(profilePath), { recursive: true });
  const existing = existsSync(profilePath) ? readFileSync(profilePath, "utf-8") : "";
  if (existing.includes(OTEL_BEGIN)) return "already-present";
  backupExistingNonEmpty(profilePath);
  const prefix = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
  writeFileSync(profilePath, `${existing}${prefix}${otelBlock(profileKind)}\n`, "utf-8");
  return "appended";
}

export function removeOtelExporterBlock(profilePath = resolveInstallPaths().profilePath): boolean {
  if (!existsSync(profilePath)) return false;
  const existing = readFileSync(profilePath, "utf-8");
  const pattern = new RegExp(`\\n?${OTEL_BEGIN.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^]*?${OTEL_END.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\n?`, "m");
  if (!pattern.test(existing)) return false;
  backupExistingNonEmpty(profilePath);
  writeFileSync(profilePath, existing.replace(pattern, "\n").replace(/\n{3,}/g, "\n\n"), "utf-8");
  return true;
}

function writeShim({ binDir, shimPath, rendererPath }: InstallPaths): void {
  mkdirSync(binDir, { recursive: true });
  copyFileSync(path.join(packageRoot(import.meta.url), "dist", "statusline.js"), rendererPath);
  const body = isWindows()
    ? `@echo off\r\n"${process.execPath}" "${rendererPath}"\r\n`
    : `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(rendererPath)}\n`;
  writeFileSync(shimPath, body, "utf-8");
  if (!isWindows()) chmodSync(shimPath, 0o755);
}

function installSettings(settingsPath: string, shimPath: string): "updated" | "already-configured" {
  mkdirSync(path.dirname(settingsPath), { recursive: true });
  const settings = readJsonObject(settingsPath);
  const next = { type: "command", command: shimPath, padding: 1 };
  const statusLineMatches = JSON.stringify(settings.statusLine ?? null) === JSON.stringify(next);
  if (statusLineMatches) return "already-configured";
  if (existsSync(settingsPath)) {
    copyFileSync(settingsPath, `${settingsPath}.bak.${timestamp()}`);
  }
  settings.statusLine = next;
  writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, "utf-8");
  return "updated";
}

export async function cmdInstall(opts: { yes?: boolean; otelProfile?: boolean } = {}): Promise<number> {
  const paths = resolveInstallPaths();
  mkdirSync(paths.copilotDir, { recursive: true });
  writeShim(paths);
  const settingsAction = installSettings(paths.settingsPath, paths.shimPath);

  let otelAction: "appended" | "already-present" | "skipped" = "skipped";
  if (opts.otelProfile) {
    ensureOtelExporterFile(paths.home);
    otelAction = appendOtelExporterBlock(paths.profilePath, paths.profileKind);
  }

  console.log([
    "copilot-cost installed:",
    `  shim: ${paths.shimPath}`,
    `  settings: ${paths.settingsPath} (${settingsAction}; statusLine)`,
    "  restart Copilot CLI; enable Custom under /statusline if hidden",
    ...(opts.otelProfile ? [`  otel env: ${otelAction}; restart your shell`] : []),
    "  dashboard: run copilot-cost dashboard when you want the local dashboard",
    "  verify: run copilot-cost doctor after restarting",
  ].join("\n"));
  return 0;
}

export async function cmdUninstall(opts: { yes?: boolean } = {}): Promise<number> {
  const paths = resolveInstallPaths();
  if (existsSync(paths.settingsPath)) {
    const settings = readJsonObject(paths.settingsPath);
    const statusLine = settings.statusLine as { command?: unknown } | undefined;
    if (statusLine && statusLine.command === paths.shimPath) {
      delete settings.statusLine;
      writeFileSync(paths.settingsPath, `${JSON.stringify(settings, null, 2)}\n`, "utf-8");
    }
  }
  removeOtelExporterBlock(paths.profilePath);
  if (existsSync(paths.shimPath)) rmSync(paths.shimPath, { force: true });
  rmSync(paths.rendererPath, { force: true });

  const cacheDir = pricingCacheDir(paths.home);
  if (existsSync(cacheDir) && (opts.yes || (process.stdin.isTTY && (await confirm(`Remove cache directory ${cacheDir}?`, opts.yes))))) {
    rmSync(cacheDir, { recursive: true, force: true });
  }
  console.log("copilot-cost uninstalled");
  return 0;
}

function okLine(label: string, ok: boolean, detail: string, fail = true): boolean {
  const status = ok ? "OK" : fail ? "FAIL" : "WARN";
  console.log(`${status}: ${label}${detail ? ` - ${detail}` : ""}`);
  return ok || !fail;
}

function samplePayload(): unknown {
  return {
    session_id: "synthetic-doctor-session",
    ai_used: { total_nano_aiu: 12500000000 },
    session_name: "Doctor smoke test",
    cwd: "/demo/workspace",
    model: { id: "claude-sonnet-4.5", display_name: "Claude Sonnet 4.5" },
    context_window: {
      total_input_tokens: 12000,
      total_output_tokens: 2400,
      total_cache_read_tokens: 3200,
      total_cache_write_tokens: 800,
      total_reasoning_tokens: 0,
      context_window_size: 200000,
      used_percentage: 9.2,
    },
    cost: { total_premium_requests: 3, total_api_duration_ms: 4200 },
  };
}

export async function cmdDoctor(): Promise<number> {
  const paths = resolveInstallPaths();
  let failed = false;
  const settings = existsSync(paths.settingsPath) ? readJsonObject(paths.settingsPath) : null;
  const statusLine = settings?.statusLine as { command?: unknown } | undefined;
  if (!okLine("settings statusLine", Boolean(settings && statusLine?.command === paths.shimPath), `${paths.settingsPath}; expected command ${paths.shimPath}`)) failed = true;

  const store = path.join(paths.copilotDir, "session-store.db");
  okLine("usage history", existsSync(store), `${store}; Copilot records usage automatically`, false);
  const statusLineFlag = detectStatusLineFeatureFlag(paths.home);
  if (statusLineFlag.state === "disabled") {
    okLine(
      "copilot statusline feature",
      false,
      `Copilot CLI feature flag STATUS_LINE=false in ${statusLineFlag.logFile ?? copilotLogsDir(paths.home)}. This may be from an older CLI session; update to the latest Copilot CLI and restart it. Current versions do not require "experimental": true for statusLine.`,
      false,
    );
  } else {
    okLine(
      "copilot statusline feature",
      true,
      statusLineFlag.state === "enabled" ? "Copilot CLI feature flag STATUS_LINE=true" : "Copilot CLI feature flag STATUS_LINE not observed yet; start Copilot CLI once to populate logs",
      false,
    );
  }
  const executable = existsSync(paths.shimPath) && (isWindows() || (statSync(paths.shimPath).mode & 0o111) !== 0);
  if (!okLine("shim executable", executable, paths.shimPath)) failed = true;
  if (executable && statusLine?.command === paths.shimPath) {
    const result = spawnSync(isWindows() ? "cmd.exe" : paths.shimPath,
      isWindows() ? ["/d", "/c", ".\\copilot-cost.cmd"] : [], {
        cwd: paths.binDir, input: JSON.stringify(samplePayload()), encoding: "utf8", timeout: 5000,
        windowsHide: true,
        env: { ...process.env, COPILOT_COST_FORMAT: "compact", COPILOT_COST_METRIC: "both", COPILOT_COST_NO_COLOR: "1" },
      });
    const rendered = result.stdout?.trim();
    const ok = result.status === 0 && rendered === "$0,13 · 12,50 AIC";
    const detail = ok ? rendered : `${result.error?.message || result.stderr?.trim() || rendered || "no output"}; run copilot-cost install`;
    if (!okLine("sample render", ok, detail)) failed = true;
  }
  const dashboardDir = path.resolve(packageRoot(import.meta.url), "dashboard-ui", "dist");
  const missingDashboardFiles = ["index.html", "app.js", "credits.mjs", "icon.png", "styles.css"].filter((file) => !existsSync(path.join(dashboardDir, file)));
  okLine(
    "dashboard readiness",
    missingDashboardFiles.length === 0,
    missingDashboardFiles.length === 0
      ? "run copilot-cost dashboard to start the local-only dashboard"
      : `${dashboardDir} missing ${missingDashboardFiles.join(", ")}; run npm run build before local development dashboard`,
    false,
  );
  return failed ? 1 : 0;
}
