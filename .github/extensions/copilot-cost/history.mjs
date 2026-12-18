import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { createRequire, isBuiltin } from "node:module";
import { join } from "node:path";

import { amount } from "./credits.mjs";

function call(id, key, ts, model, charge, tokens, duration = 0, source = "usage") {
  const read = tokens.cacheReadTokens ?? 0;
  const write = tokens.cacheWriteTokens ?? 0;
  const cost = amount(charge);
  return {
    dedup_key: key, session_id: id, ts: new Date(ts).toISOString(), model: model || "unknown",
    input_tokens: Math.max(0, (tokens.inputTokens ?? 0) - read - write),
    cache_read: read, cache_creation: write, output_tokens: tokens.outputTokens ?? 0,
    reasoning: tokens.reasoningTokens ?? 0, duration_ms: duration ?? 0,
    usd_cost: cost.usd ?? 0, status: cost.status, source,
  };
}

export function currentSession(id, metrics) {
  const rows = Object.entries(metrics.modelMetrics).map(([model, entry]) =>
    call(id, model, metrics.sessionStartTime, model, entry, entry.usage, 0, "session"));
  return { current: true, total: amount(metrics), rows };
}

function indexedCalls(file) {
  if (!existsSync(file) || !isBuiltin("node:sqlite")) return [];
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const columns = db.prepare("PRAGMA table_info(assistant_usage_events)").all();
    if (!columns.some(column => column.name === "total_nano_aiu")) return [];
    const rows = db.prepare(`
      SELECT u.id, u.session_id, u.created_at, u.model, u.total_nano_aiu, u.input_tokens,
             u.output_tokens, u.cache_read_tokens, u.cache_write_tokens, u.reasoning_tokens,
             u.duration_ms, s.summary, s.cwd
      FROM assistant_usage_events u LEFT JOIN sessions s ON u.session_id = s.id
      ORDER BY u.id`).all();
    return rows.map(row => ({
      ...call(row.session_id, `usage:${row.id}`, row.created_at.includes(" ") ? row.created_at.replace(" ", "T") + "Z" : row.created_at,
        row.model, { totalNanoAiu: row.total_nano_aiu }, {
          inputTokens: row.input_tokens, outputTokens: row.output_tokens, cacheReadTokens: row.cache_read_tokens,
          cacheWriteTokens: row.cache_write_tokens, reasoningTokens: row.reasoning_tokens,
        }, row.duration_ms),
      session_name: row.summary, cwd: row.cwd,
    }));
  } finally {
    db.close();
  }
}

const eventCache = new Map();

function eventCalls(file, id) {
  const { size, mtimeMs } = statSync(file);
  const cached = eventCache.get(file);
  if (cached?.size === size && cached.mtimeMs === mtimeMs) return cached.rows;
  const calls = new Map();
  let shutdown;
  let inherited = false;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!/"type"\s*:\s*"session\.(usage_record|shutdown)"/.test(line.slice(0, 200))) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      continue; // A writer may still be appending the last record.
    }
    if (!event.data || !Number.isFinite(Date.parse(event.timestamp))) continue;
    if (event.type === "session.shutdown" && (event.data.totalNanoAiu > 0 || Object.keys(event.data.modelMetrics ?? {}).length)) {
      shutdown = event;
    }
    if (event.type !== "session.usage_record") continue;
    const u = event.data.usage;
    if (!u) continue;
    const owner = u.accounting?.sourceSessionId;
    if (owner && owner !== id) {
      inherited = true;
      continue;
    }
    const key = `${id}:${u.accounting?.sequence ?? event.id ?? calls.size}`;
    calls.set(key, call(id, key, event.timestamp, u.model,
      { totalNanoAiu: u.copilotUsage?.totalNanoAiu, aiCreditsStatus: u.aiCreditsStatus }, u, u.duration));
  }
  // Shutdown is a cumulative snapshot, never an additional charge.
  let rows = [...calls.values()];
  if (!rows.length && !inherited && shutdown?.data.totalNanoAiu != null) {
    const { data, timestamp } = shutdown;
    const models = Object.entries(data.modelMetrics ?? {});
    if (models.length && models.reduce((sum, [, m]) => sum + m.totalNanoAiu, 0) === data.totalNanoAiu) {
      rows = models.map(([model, m]) => call(id, `${id}:${model}`, timestamp, model,
        { ...m, aiCreditsStatus: m.aiCreditsStatus ?? data.aiCreditsStatus }, m.usage ?? {}, 0, "shutdown"));
    } else {
      rows = [call(id, id, timestamp, "unknown", data, {}, data.totalApiDurationMs, "shutdown")];
    }
  }
  eventCache.set(file, { size, mtimeMs, rows });
  return rows;
}

export function history() {
  const home = process.env.COPILOT_HOME || join(process.env.HOME || homedir(), ".copilot");
  const store = join(home, "session-store.db");
  const rows = indexedCalls(store);
  const indexed = new Set(rows.map(row => row.session_id));
  const dir = join(home, "session-state");
  if (existsSync(dir)) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || indexed.has(entry.name)) continue;
      const file = join(dir, entry.name, "events.jsonl");
      if (existsSync(file)) rows.push(...eventCalls(file, entry.name));
    }
  }
  return { rows, eventsOnly: existsSync(store) && !indexed.size };
}
