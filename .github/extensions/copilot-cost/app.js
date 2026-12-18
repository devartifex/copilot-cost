import { formatCredits, money } from "./credits.mjs";

const el = id => document.getElementById(id);
const value = row => !row.known ? "Unavailable" : money(row.usd_cost) + (row.partial ? " (partial)" : "");
const day = ms => new Date(ms).toISOString().slice(0, 10);
const params = new URLSearchParams(location.search);
const canvas = params.has("canvas");
if (["light", "dark"].includes(params.get("theme"))) document.documentElement.dataset.colorMode = params.get("theme");
const date = value => new Date(value).toLocaleDateString("en-US", {
  timeZone: "UTC", month: "short", day: "numeric"
});
const number = new Intl.NumberFormat("it-IT", { notation: "compact", maximumFractionDigits: 2 });
const cursor = el("cursor");
const chart = el("chart");
let data, groups, points, pending, source;
let cumulative = false;
let mode = "models";
let limit = 15;

function total() {
  return { usd_cost: 0, known: false, partial: false, input_tokens: 0, output_tokens: 0, cache_tokens: 0 };
}

function add(sum, row) {
  sum.known ||= row.status !== "unavailable";
  sum.partial ||= row.status === "unavailable" || row.status === "partial";
  sum.usd_cost += row.usd_cost;
  sum.input_tokens += row.input_tokens;
  sum.output_tokens += row.output_tokens;
  sum.cache_tokens += row.cache_read + row.cache_creation;
}

function filter() {
  if (!source) return;
  const range = el("days").value;
  const custom = range === "custom";
  const end = custom ? el("to").value : day(Date.now());
  const start = custom ? el("from").value : range === "all" || source.current
    ? source.first : day(Date.now() - (Number(range) - 1) * 86400000);
  const selected = el("model").value;
  const search = source.current ? "" : el("search").value.trim().toLowerCase();
  const models = new Map(), sessions = new Map(), daily = new Map();
  const totals = total();
  el("report").hidden = true;
  el("export").disabled = true;
  if (custom && (!start || !end || start > end || start < source.first || end > day(Date.now()))) {
    el("status").textContent = "Choose a valid date range within recorded history.";
    return;
  }
  const rows = source.rows.filter(row => {
    const date = row.ts.slice(0, 10);
    return (source.current || (date >= start && date <= end)) && (!selected || row.model === selected) &&
      (!search || [row.session_id, row.session_name, row.cwd].some(v => v?.toLowerCase().includes(search)));
  });
  if (!rows.length && !(source.current && source.total.usd !== null && !selected)) {
    el("status").textContent = source.rows.length ? "No usage matches these filters." : "No usage reported yet. Refresh after a Copilot request.";
    return;
  }
  for (let time = Date.parse(start); time <= Date.parse(end); time += 86400000) daily.set(day(time), new Map());
  for (const row of rows) {
    const model = models.get(row.model) ?? { ...total(), model: row.model };
    const session = sessions.get(row.session_id) ?? { ...total(), id: row.session_id, name: row.session_name || row.session_id, last: row.ts, rows: [] };
    for (const sum of [totals, model, session]) add(sum, row);
    model.token_volume = model.input_tokens + model.output_tokens + model.cache_tokens;
    session.rows.push(row);
    if (row.ts > session.last) session.last = row.ts;
    sessions.set(row.session_id, session);
    models.set(row.model, model);
    const bucket = daily.get(row.ts.slice(0, 10));
    if (bucket) bucket.set(row.model, (bucket.get(row.model) ?? 0) + row.usd_cost);
  }
  if (source.current && !selected) {
    totals.usd_cost = source.total.usd ?? 0;
    totals.known = source.total.usd !== null;
    totals.partial = source.total.status === "partial";
  }
  data = { totals, rows, daily: [...daily], sessionCount: sessions.size,
    sessions: [...sessions.values()].sort((a, b) => b.last.localeCompare(a.last)),
    models: [...models.values()].sort((a, b) => b.usd_cost - a.usd_cost) };
  el("heading").textContent = source.legacy ? "Estimated cost" : source.current ? "Current session" : "Usage value";
  el("split").disabled = models.size <= 1;
  el("report").hidden = false;
  el("export").disabled = !rows.length;
  draw();
  const notes = [source.current ? "Live session" : "This device", `Refreshed ${source.updated}`];
  if (source.legacy) notes.push("OTel estimates only, not reported credits");
  if (source.eventsOnly) notes.push("Session files only. Use Node 22.13+ and a current Copilot store for indexed history.");
  if (totals.partial) notes.push("Missing credits excluded from totals and charts");
  if (rows.some(r => r.source === "shutdown")) notes.push("Includes session totals dated at shutdown");
  el("status").textContent = notes.join(" · ");
}

function svg(parent, tag, attrs, text = "") {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.textContent = text;
  parent.append(node);
  return node;
}

function groupCosts() {
  const models = data.models;
  const split = source.current || models.length <= 1 ? "all" : el("split").value;
  const top = split === "top" && models.length > 5 ? 4 : models.length;
  groups = models.slice(0, top).map(m => ({ name: m.model, cost: m.usd_cost, label: value(m) }));
  if (top < models.length) {
    groups.push({ name: "Other models", cost: models.slice(top).reduce((sum, m) => sum + m.usd_cost, 0) });
  }
  groups.forEach((group, i) => group.color = i < 5 ? `var(--series${i})` : `hsl(${(i * 137.5) % 360} 58% 48%)`);
  const indices = new Map(models.map((m, i) => [m.model, Math.min(i, top)]));
  const running = groups.map(() => 0);
  points = data.daily.map(([day, items]) => {
    const costs = groups.map(() => 0);
    for (const [model, cost] of items) costs[indices.get(model)] += cost;
    costs.forEach((cost, i) => running[i] += cost);
    return { day, costs, running: [...running], total: costs.reduce((a, b) => a + b, 0) };
  });
}

function keyRow(parent, group, value) {
  const row = document.createElement("div");
  const dot = document.createElement("i");
  dot.style.backgroundColor = group.color;
  const label = document.createElement("span");
  label.textContent = group.name;
  const amount = document.createElement("b");
  amount.textContent = value;
  row.append(dot, label, amount);
  parent.append(row);
  return row;
}

function distribution() {
  const total = data.totals.usd_cost;
  const ring = el("donut");
  ring.replaceChildren();
  el("legend").replaceChildren();
  el("modelCount").textContent = data.models.length;
  el("modelLabel").textContent = data.models.length === 1 ? "model" : "models";
  const circle = { cx: 60, cy: 60, r: 50, fill: "none", "stroke-width": 16, pathLength: 100 };
  svg(ring, "circle", { ...circle, stroke: "var(--line)" });
  let offset = 0;
  for (const group of groups) {
    const share = total ? 100 * group.cost / total : 0;
    if (share) {
      svg(ring, "circle", { ...circle, transform: "rotate(-90 60 60)", stroke: group.color,
        "stroke-dasharray": `${share} 100`, "stroke-dashoffset": -offset });
      offset += share;
    }
    const row = keyRow(el("legend"), group, group.label ?? money(group.cost));
    const percent = document.createElement("small");
    percent.textContent = !total ? "—" : share > 0 && share < 1 ? "<1%" : `${Math.round(share)}%`;
    row.append(percent);
  }
}

function inspect(show) {
  const index = Number(cursor.value);
  const point = points[index];
  const values = cumulative ? point.running : point.costs;
  const heading = `${cumulative ? "Through " : ""}${date(point.day)} · ${money(values.reduce((a, b) => a + b, 0))}`;
  const tooltip = el("tooltip");
  tooltip.hidden = !show;
  el("guide").style.visibility = show ? "visible" : "hidden";
  const labels = [heading];
  tooltip.replaceChildren(heading);
  if (el("split").value !== "total") values.forEach((value, i) => {
    if (!value) return;
    labels.push(`${groups[i].name}: ${money(value)}`);
    keyRow(tooltip, groups[i], money(value));
  });
  cursor.setAttribute("aria-valuetext", labels.join(", "));
  if (!show) return;
  const x = cursor.offsetLeft + cursor.offsetWidth * (index + .5) / points.length;
  el("guide").setAttribute("transform", `translate(${x},0)`);
  tooltip.style.left = `${Math.max(0, Math.min(x + 10, chart.clientWidth - tooltip.offsetWidth))}px`;
}

function trend() {
  if (!points?.length || el("report").hidden || source.current) return;
  const width = chart.clientWidth;
  if (!width) return;
  chart.replaceChildren();
  el("daily").setAttribute("aria-pressed", !cumulative);
  el("cumulative").setAttribute("aria-pressed", cumulative);
  const max = cumulative ? data.totals.usd_cost : Math.max(...points.map(p => p.total));
  const unit = 10 ** Math.floor(Math.log10((max || 1) / 4));
  const step = Math.max(0.01, [1, 2, 2.5, 5, 10].find(n => 4 * n * unit >= (max || 1)) * unit);
  const axis = money;
  const left = 10 + Math.max(...[1, 2, 3, 4].map(i => axis(step * i).length)) * 7;
  const size = (width - left - 3) / points.length;
  const y = cost => 171 - 160 * cost / (step * 4);
  const x = i => left + (i + .5) * size;
  cursor.style.left = `${left}px`;
  cursor.style.width = `calc(100% - ${left + 3}px)`;
  for (let i = 0; i <= 4; i++) {
    const height = y(i * step);
    svg(chart, "line", { x1: left, x2: width - 3, y1: height, y2: height, stroke: "var(--line)", "stroke-dasharray": i ? "3 3" : "none" });
    svg(chart, "text", { x: left - 8, y: height + 4, "text-anchor": "end" }, axis(i * step));
  }
  const ticks = Math.min(points.length - 1, Math.max(1, Math.floor((width - left - 45) / 68)));
  for (let i = 0; i <= ticks; i++) {
    const index = ticks ? Math.round((points.length - 1) * i / ticks) : 0;
    svg(chart, "text", { x: Math.max(left + 18, Math.min(width - 21, x(index))), y: 193, "text-anchor": "middle" }, date(points[index].day));
  }
  const base = points.map(() => 0);
  const combined = el("split").value === "total";
  const series = combined ? [{ cost: data.totals.usd_cost, color: "var(--series0)" }] : groups;
  series.forEach((group, j) => {
    const bottom = base.map((v, i) => `${x(i)},${y(v)}`);
    const top = points.map((point, i) => {
      const values = cumulative ? point.running : point.costs;
      const value = combined ? values.reduce((a, b) => a + b, 0) : values[j];
      const before = y(base[i]);
      base[i] += value;
      const after = y(base[i]);
      if ((!cumulative || points.length === 1) && value) {
        const w = Math.min(size * .8, 54);
        svg(chart, "rect", { x: x(i) - w / 2, y: after, width: w, height: before - after, fill: group.color });
      }
      return `${x(i)},${after}`;
    });
    if (cumulative && group.cost) {
      svg(chart, "polygon", { points: [...top, ...bottom.reverse()].join(" "), fill: group.color, opacity: .62 });
      svg(chart, "polyline", { points: top.join(" "), fill: "none", stroke: group.color, "stroke-width": 2 });
    }
  });
  svg(chart, "line", { id: "guide", y1: 5, y2: 171, stroke: "currentColor", "stroke-dasharray": "4 3" });
  inspect(cursor.matches(":focus-visible"));
}

function breakdown() {
  const models = mode === "models";
  el("models").setAttribute("aria-pressed", models);
  el("sessions").setAttribute("aria-pressed", !models);
  el("label").textContent = models ? "Model" : "Session";
  el("metric").textContent = models ? "Tokens" : "Last active";
  const body = document.querySelector("tbody");
  body.replaceChildren();
  const items = [...data[mode]];
  const tokens = item => item.input_tokens + item.output_tokens + item.cache_tokens;
  if (el("sort").value === "tokens") items.sort((a, b) => tokens(b) - tokens(a));
  if (el("sort").value === "cost") items.sort((a, b) => b.usd_cost - a.usd_cost);
  if (el("sort").value === "name") items.sort((a, b) => (a.name ?? a.model).localeCompare(b.name ?? b.model));
  for (const item of items.slice(0, limit)) {
    const row = body.insertRow();
    const button = document.createElement("button");
    button.className = "link";
    button.textContent = models ? item.model : item.name;
    button.onclick = () => {
      if (!models) return details(item);
      el("model").value = item.model;
      if (!source.current) mode = "sessions";
      filter();
    };
    row.insertCell().append(button);
    row.insertCell().textContent = models ? number.format(item.token_volume) : date(item.last);
    row.insertCell().textContent = value(item);
  }
  el("more").hidden = limit >= data[mode].length;
}

function draw() {
  groupCosts();
  const peak = points.reduce((a, b) => b.total > a.total ? b : a);
  cursor.max = points.length - 1;
  cursor.value = points.indexOf(peak);
  el("total").textContent = value(data.totals);
  const credits = data.totals.known && !source.legacy ? `${formatCredits(data.totals.usd_cost * 100)} AIC` : "";
  el("period").textContent = [credits, source.current ? "" : `${points[0].day} – ${points.at(-1).day} · UTC`].filter(Boolean).join(" · ");
  el("peak").textContent = peak.total ? `Highest daily cost: ${money(peak.total)} on ${date(peak.day)}` : "No reported spend for this period";
  for (const key of ["input", "output", "cache"]) el(key).textContent = number.format(data.totals[`${key}_tokens`]);
  el("count").textContent = data.sessionCount.toLocaleString();
  distribution();
  trend();
  breakdown();
}

function details(item) {
  el("title").textContent = item.name;
  el("identity").textContent = `${item.id} · ${value(item)} · ${item.rows[0].cwd || ""}`;
  el("calls").replaceChildren();
  for (const row of item.rows) {
    const tr = el("calls").insertRow();
    const known = row.status !== "unavailable";
    for (const text of [row.ts.slice(0, 19).replace("T", " ") + (row.source === "shutdown" ? " (total)" : ""),
      row.model, row.input_tokens, row.cache_read + row.cache_creation, row.output_tokens,
      known && !source.legacy ? formatCredits(row.usd_cost * 100) : "—", known ? money(row.usd_cost) : "—"]) {
      tr.insertCell().textContent = text;
    }
  }
  document.querySelector("dialog").showModal();
}

async function refresh() {
  pending?.abort();
  const request = pending = new AbortController();
  el("refresh").disabled = true;
  const current = el("days").value === "current";
  document.body.classList.toggle("current", current);
  el("dates").hidden = el("days").value !== "custom";
  if (!source || !!source.current !== current) {
    source = null;
    el("report").hidden = true;
    el("export").disabled = true;
    el("status").textContent = "Reading AI credits…";
  }
  try {
    const response = await fetch(current ? "/usage" : "/history", { signal: request.signal });
    if (!response.ok) throw new Error(`Usage unavailable (${response.status})`);
    const result = await response.json();
    if (request !== pending) return;
    source = result;
    const today = day(Date.now());
    source.first = source.rows.reduce((first, r) => r.ts < first ? r.ts.slice(0, 10) : first, today);
    source.updated = new Date().toLocaleTimeString();
    const selected = el("model").value;
    const names = [...new Set(source.rows.map(r => r.model))].sort();
    el("model").replaceChildren(new Option("All models", ""), ...names.map(name => new Option(name, name)));
    if (names.includes(selected)) el("model").value = selected;
    if (!current) {
      for (const input of [el("from"), el("to")]) {
        input.min = source.first;
        input.max = today;
        if (!input.value) input.value = input.id === "from" ? source.first : today;
      }
    }
    filter();
  } catch (error) {
    if (request.signal.aborted) return;
    console.error(error);
    el("report").hidden = true;
    source = null;
    el("export").disabled = true;
    el("status").textContent = `Could not load usage. ${error.message}. Try Refresh.`;
  } finally {
    if (request === pending) el("refresh").disabled = false;
  }
}

cursor.onpointermove = event => {
  if (event.buttons) return;
  cursor.value = Math.floor(event.offsetX / cursor.clientWidth * points.length);
  inspect(true);
};
cursor.oninput = cursor.onfocus = () => inspect(true);
cursor.onpointerleave = cursor.onblur = () => inspect(false);
cursor.onkeydown = event => { if (event.key === "Escape") inspect(false); };
new ResizeObserver(trend).observe(chart);
for (const name of ["daily", "cumulative"]) {
  el(name).onclick = () => { cumulative = name === "cumulative"; trend(); };
}
for (const name of ["models", "sessions"]) {
  el(name).onclick = () => { mode = name; limit = 15; breakdown(); };
}
el("more").onclick = () => { limit += 15; breakdown(); };
if (canvas) el("days").prepend(new Option("Current session", "current"));
el("days").value = canvas ? "current" : "all";
el("days").onchange = () => {
  limit = 15;
  const current = el("days").value === "current";
  if (current || source?.current) {
    mode = "models";
    el("model").value = "";
    el("search").value = "";
  }
  el("dates").hidden = el("days").value !== "custom";
  if (source && !!source.current === current) filter();
  else refresh();
};
for (const id of ["model", "from", "to", "search", "split"]) el(id).oninput = () => { limit = 15; filter(); };
el("sort").onchange = breakdown;
el("close").onclick = () => document.querySelector("dialog").close();
el("export").onclick = () => {
  const fields = ["session_id", "ts", "model", "input_tokens", "cache_read", "cache_creation", "output_tokens", "status", "usd_cost", "source"];
  const csv = [fields.join(","), ...data.rows.map(row => fields.map(field => {
    const raw = row.status === "unavailable" && field === "usd_cost" ? "" : String(row[field] ?? "");
    return `"${raw.replace(/^[=+@-]/, "'$&").replaceAll('"', '""')}"`;
  }).join(","))].join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  link.download = "copilot-usage.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
el("refresh").onclick = refresh;
if (canvas) setInterval(() => {
  if (el("days").value === "current" && !el("refresh").disabled && !document.hidden) refresh();
}, 5000);
refresh();
