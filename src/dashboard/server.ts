import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import process from "node:process";
import { loadPricing } from "../pricing/loader.js";
import { refreshPricing } from "../pricing/fetcher.js";
import { appendOtelExporterBlock, ensureOtelExporterFile, hasOtelBlock, resolveInstallPaths } from "../install.js";
import { resolveOtelDir, resolveOtelFiles } from "../otel/paths.js";
import { readAllCalls } from "../otel/reader.js";
import { summary, sessions, sessionDetail, timeseries, models, exportCsv } from "../otel/aggregations.js";
import { history } from "../../.github/extensions/copilot-cost/history.mjs";
import { packageRoot } from "../util/package-root.js";

type Range = "7d" | "30d" | "90d" | "all";
type JsonValue = unknown;

const pkgRoot = packageRoot(import.meta.url);
const uiDir = path.join(pkgRoot, "dashboard-ui", "dist");
const packageJson = JSON.parse(readFileSync(path.join(pkgRoot, "package.json"), "utf-8")) as { version?: string };

function send(res: ServerResponse, status: number, body: string | Buffer, contentType: string): void {
  res.writeHead(status, { "Content-Type": contentType, "Cache-Control": "no-store" });
  res.end(body);
}

function json(res: ServerResponse, status: number, value: JsonValue): void {
  send(res, status, JSON.stringify(value), "application/json; charset=utf-8");
}

function serveFile(res: ServerResponse, fileName: string, contentType: string): void {
  const filePath = path.join(uiDir, fileName);
  if (!existsSync(filePath)) {
    json(res, 404, { error: "not found" });
    return;
  }
  send(res, 200, readFileSync(filePath), contentType);
}

function rangeParam(url: URL): Range {
  const value = url.searchParams.get("range");
  return value === "7d" || value === "30d" || value === "90d" || value === "all" ? value : "7d";
}

function readUsage() {
  return process.env.COPILOT_COST_LEGACY_OTEL === "1" ? { rows: readAllCalls(), legacy: true } : history();
}

function health(): Record<string, unknown> {
  const files = resolveOtelFiles(process.env).filter((file) => file.endsWith(".jsonl"));
  const envEnabled = process.env.COPILOT_OTEL_ENABLED === "true" || Boolean(process.env.COPILOT_OTEL_FILE_EXPORTER_PATH);
  const paths = resolveInstallPaths();
  const profileConfigured = hasOtelBlock(paths.profilePath);
  return {
    ok: true,
    otel_enabled: envEnabled || profileConfigured || files.length > 0,
    otel_env_enabled: envEnabled,
    otel_profile_configured: profileConfigured,
    otel_profile_path: paths.profilePath,
    otel_dir: resolveOtelDir(process.env),
    jsonl_files: files.length,
    version: packageJson.version ?? "0.0.0",
  };
}

function allowedLocalOrigins(port: number): Set<string> {
  return new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
}

function allowedLocalHosts(port: number): Set<string> {
  return new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
}

function isMutatingMethod(method: string): boolean {
  return method !== "GET" && method !== "HEAD";
}

function validateRequestHostAndOrigin(req: IncomingMessage, method: string, port: number | undefined): "forbidden host" | "forbidden origin" | null {
  if (!port || !allowedLocalHosts(port).has((req.headers.host ?? "").toLowerCase())) {
    return "forbidden host";
  }
  const origin = req.headers.origin;
  if (isMutatingMethod(method) && origin !== undefined && !allowedLocalOrigins(port).has(origin.toLowerCase())) {
    return "forbidden origin";
  }
  return null;
}

async function handle(req: IncomingMessage, res: ServerResponse, expectedPort: () => number | undefined): Promise<void> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const method = req.method ?? "GET";
  const forbidden = validateRequestHostAndOrigin(req, method, expectedPort() ?? req.socket.localPort);
  if (forbidden) {
    return json(res, 403, { error: forbidden });
  }
  try {
    if (method === "GET" && url.pathname === "/") return serveFile(res, "index.html", "text/html; charset=utf-8");
    if (method === "GET" && url.pathname === "/styles.css") return serveFile(res, "styles.css", "text/css; charset=utf-8");
    if (method === "GET" && url.pathname === "/app.js") return serveFile(res, "app.js", "text/javascript; charset=utf-8");
    if (method === "GET" && url.pathname === "/credits.mjs") return serveFile(res, "credits.mjs", "text/javascript; charset=utf-8");
    if (method === "GET" && url.pathname === "/icon.png") return serveFile(res, "icon.png", "image/png");
    if (method === "GET" && url.pathname === "/history") return json(res, 200, readUsage());
    if (method === "GET" && url.pathname === "/api/health") return json(res, 200, health());
    if (method === "GET" && url.pathname === "/api/pricing") return json(res, 200, loadPricing());
    if (method === "POST" && url.pathname === "/api/refresh-pricing") {
      await refreshPricing({ force: true });
      return json(res, 200, loadPricing());
    }
    if (method === "POST" && url.pathname === "/api/install-otel") {
      const paths = resolveInstallPaths();
      const exporterPath = ensureOtelExporterFile(paths.home);
      const action = appendOtelExporterBlock(paths.profilePath, paths.profileKind);
      return json(res, 200, { ok: true, profile_path: paths.profilePath, exporter_path: exporterPath, action });
    }

    if (url.pathname.startsWith("/api/")) {
      const calls = readUsage().rows;
      if (method === "GET" && url.pathname === "/api/summary") return json(res, 200, summary(calls));
      if (method === "GET" && url.pathname === "/api/sessions") return json(res, 200, sessions(calls));
      const sessionMatch = /^\/api\/sessions\/([^/]+)$/.exec(url.pathname);
      if (method === "GET" && sessionMatch?.[1]) return json(res, 200, sessionDetail(calls, decodeURIComponent(sessionMatch[1])));
      if (method === "GET" && url.pathname === "/api/timeseries") return json(res, 200, timeseries(calls, rangeParam(url)));
      if (method === "GET" && url.pathname === "/api/models") return json(res, 200, models(calls));
      if (method === "GET" && url.pathname === "/api/export.csv") {
        return send(res, 200, exportCsv(calls), "text/csv; charset=utf-8");
      }
    }
    return json(res, 404, { error: "not found" });
  } catch (error) {
    console.error("Dashboard request failed:", error instanceof Error ? error.message : error);
    return json(res, 500, { error: "Internal server error" });
  }
}

export type DashboardServer = http.Server & { setExpectedPort(port: number): void };

export function makeServer(host = "127.0.0.1", port = 4567): DashboardServer {
  if (host !== "127.0.0.1" && host !== "localhost") {
    throw new Error("dashboard only supports local binds (127.0.0.1)");
  }
  let expectedPort = port === 0 ? undefined : port;
  const server = http.createServer((req, res) => {
    void handle(req, res, () => expectedPort);
  }) as DashboardServer;
  server.setExpectedPort = (actualPort: number): void => {
    expectedPort = actualPort;
  };
  return server;
}

function openBrowser(url: string): void {
  const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  const child = spawn(command, args, { detached: true, stdio: "ignore" });
  child.unref();
}

const MAX_PORT_ATTEMPTS = 20;

async function listenWithFallback(
  server: http.Server,
  host: string,
  port: number,
  { allowFallback }: { allowFallback: boolean },
): Promise<number> {
  const tried: number[] = [];
  let attempt = 0;
  let currentPort = port;
  while (true) {
    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (error: NodeJS.ErrnoException): void => {
          server.removeListener("listening", onListening);
          reject(error);
        };
        const onListening = (): void => {
          server.removeListener("error", onError);
          resolve();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(currentPort, host);
      });
      const address = server.address();
      return typeof address === "object" && address ? address.port : currentPort;
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      const inUse = err.code === "EADDRINUSE" || err.code === "EACCES";
      if (!allowFallback || !inUse || currentPort === 0 || attempt >= MAX_PORT_ATTEMPTS - 1) {
        if (inUse && allowFallback) {
          throw new Error(
            `dashboard: could not bind to any port after trying ${[...tried, currentPort].join(", ")}`,
          );
        }
        throw error;
      }
      tried.push(currentPort);
      console.warn(`dashboard: port ${currentPort} in use, trying ${currentPort + 1}`);
      attempt += 1;
      currentPort += 1;
    }
  }
}

export async function run(host = "127.0.0.1", port = 4567): Promise<void> {
  const server = makeServer(host, port);
  const actualPort = await listenWithFallback(server, host, port, { allowFallback: true });
  server.setExpectedPort(actualPort);
  console.log(`dashboard: http://${host}:${actualPort}/`);
}

export async function cmdDashboard(opts: { port?: number; host?: string; noOpen?: boolean } = {}): Promise<void> {
  const host = opts.host ?? "127.0.0.1";
  const requestedPort = opts.port ?? 4567;
  const explicitPort = opts.port !== undefined;
  const server = makeServer(host, requestedPort);
  const actualPort = await listenWithFallback(server, host, requestedPort, { allowFallback: !explicitPort });
  server.setExpectedPort(actualPort);
  const url = `http://${host}:${actualPort}/`;
  console.log(`dashboard: ${url}`);
  if (!opts.noOpen) openBrowser(url);
}
