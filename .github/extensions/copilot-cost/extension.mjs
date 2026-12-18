import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { joinSession, createCanvas } from "@microsoft/copilot-sdk/extension";
import manifest from "./extension.json" with { type: "json" };

import { currentSession, history } from "./history.mjs";
import { amount } from "./credits.mjs";

const assets = new Map([
  ["/", "index.html", "text/html"], ["/app.js", "app.js", "text/javascript"], ["/styles.css", "style.css", "text/css"],
  ["/credits.mjs", "credits.mjs", "text/javascript"], ["/icon.png", "icon.png", "image/png"],
].map(([route, file, type]) => [route, { body: readFileSync(new URL(file, import.meta.url)), type }]));
const servers = new Map();
const [declaration] = manifest.canvases;

async function usage({ session }) {
  const metrics = await session.rpc.usage.getMetrics();
  return {
    ...amount(metrics),
    models: Object.entries(metrics.modelMetrics).map(([model, row]) => ({ model, ...amount(row) })),
  };
}

async function open(ctx) {
  const { instanceId } = ctx;
  servers.get(instanceId)?.close();
  const server = createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.headers.host !== `127.0.0.1:${req.socket.localPort}` || req.method !== "GET") {
      return res.writeHead(403).end();
    }
    const asset = assets.get(req.url.split("?")[0]);
    if (asset) return res.writeHead(200, { "Content-Type": asset.type }).end(asset.body);
    if (req.url !== "/usage" && req.url !== "/history") return res.writeHead(404).end();
    try {
      const result = req.url === "/history" ? history() :
        currentSession(ctx.session.sessionId, await ctx.session.rpc.usage.getMetrics());
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
    } catch (error) {
      console.error("Copilot usage unavailable:", error.message);
      res.writeHead(503).end();
    }
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  servers.set(instanceId, server);
  return { title: declaration.displayName, url: `http://127.0.0.1:${server.address().port}/?canvas=1` };
}

await joinSession({
  canvases: { definitions: [createCanvas({
    ...declaration,
    actions: declaration.actions.map(action => ({ ...action, handler: usage })),
    open,
    onClose({ instanceId }) {
      servers.get(instanceId)?.close();
      servers.delete(instanceId);
    },
  })] },
});
