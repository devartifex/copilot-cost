import process from "node:process";
import { amount, formatCredits, money } from "../.github/extensions/copilot-cost/credits.mjs";

type JsonObject = Record<string, unknown>;

export async function renderCommand(): Promise<void> {
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
    console.log(renderPayload(JSON.parse(Buffer.concat(chunks).toString("utf-8"))));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(`💰 ⚠ bad payload: ${message}`);
  }
}

function asObject(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : {};
}

function intValue(source: JsonObject, key: string): number {
  const value = source[key];
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

function numValue(source: JsonObject, key: string): number | null {
  const value = source[key];
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function strValue(source: JsonObject, key: string): string | null {
  const value = source[key];
  if (value === undefined || value === null || value === "") return null;
  return String(value);
}

function short(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function firstNumber(source: JsonObject, keys: string[]): number | null {
  for (const key of keys) {
    const value = numValue(source, key);
    if (value !== null) return value;
  }
  return null;
}

function payloadAmount(root: JsonObject) {
  if ("ai_used" in root) {
    const used = asObject(root.ai_used);
    return amount({ totalNanoAiu: numValue(used, "total_nano_aiu"), aiCreditsStatus: used.ai_credits_status ?? used.status });
  }
  const cost = asObject(root.cost);
  const credits = firstNumber(cost, [
    "total_ai_credits",
    "total_aic",
    "ai_credits",
    "aic",
    "total_cost_ai_credits",
  ]) ?? firstNumber(root, [
    "total_ai_credits",
    "total_aic",
    "ai_credits",
    "aic",
  ]);
  return { credits, usd: credits === null ? null : credits / 100, status: credits === null ? "unavailable" : "complete" };
}

function formatAic(aic: number | null, model: string | null): string {
  if (aic !== null) return `${formatCredits(aic)} AIC`;
  return model ? `? AIC (${model})` : "? AIC";
}

function metricParts(metric: string, usd: number | null, aicText: string): string[] {
  const normalized = metric.trim().toLowerCase();
  if (usd === null || ["aic", "credits", "ai_credits"].includes(normalized)) return [aicText];
  const usdText = money(usd);
  return normalized === "both" || normalized === "all" ? [usdText, aicText] : [usdText];
}

export function renderPayload(payload: unknown): string {
  const root = asObject(payload);
  const cw = asObject(root.context_window);
  const totalInput = intValue(cw, "total_input_tokens");
  const output = intValue(cw, "total_output_tokens");
  const cacheRead = intValue(cw, "total_cache_read_tokens");
  const cacheWrite = intValue(cw, "total_cache_write_tokens");

  const { credits: aic, usd, status } = payloadAmount(root);
  if (process.env.COPILOT_COST_HIDE_ZERO && !aic && !totalInput && !output) return "";
  const fmt = process.env.COPILOT_COST_FORMAT ?? "standard";
  const metric = process.env.COPILOT_COST_METRIC ?? (fmt === "compact" || fmt === "minimal" ? "usd" : "both");
  const reasoning = intValue(cw, "total_reasoning_tokens");
  const fresh = Math.max(totalInput - cacheRead - cacheWrite, 0);
  const model = strValue(asObject(root.model), "id");
  const costParts = metricParts(metric, usd, formatAic(aic, model));
  if (status === "partial") costParts.push("partial");

  let body: string;
  if (fmt === "compact" || fmt === "minimal") {
    body = costParts.join(" · ");
  } else if (fmt === "full" || fmt === "verbose") {
    const parts = [
      costParts.join(" · "),
      `${short(fresh)} fresh / ${short(cacheRead)} cache rd / ${short(cacheWrite)} cache wr / ${short(output)} out`,
      `Σ ${short(totalInput + output)}`,
    ];
    if (reasoning) parts.push(`${short(reasoning)} reason`);
    body = parts.join(" · ");
  } else {
    const parts = [...costParts, `${short(totalInput)} in / ${short(output)} out`];
    if (cacheRead || cacheWrite) parts.push(`${short(cacheRead + cacheWrite)} cache`);
    body = parts.join(" · ");
  }

  if (process.env.COPILOT_COST_NO_COLOR || process.env.NO_COLOR) {
    return body;
  }
  const color = process.env.COPILOT_COST_COLOR ?? "90";
  return `\u001b[${color}m${body}\u001b[0m`;
}
