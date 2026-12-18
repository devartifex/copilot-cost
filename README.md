# 💸 Copilot Cost

> **Track your GitHub Copilot costs in the CLI statusline, the Copilot app Canvas, and a local web dashboard.**

[![CI](https://github.com/devartifex/copilot-cost/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/devartifex/copilot-cost/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%20%7C%2024-43853d?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Privacy: local only](https://img.shields.io/badge/privacy-local--only-2ea44f)](#privacy)

Watch **AI credits (AIC) and USD** update as you work in the terminal or the Copilot app. Open the dashboard to compare models, find your most expensive sessions, or export a custom date range. Your usage stays on your device.

![Copilot CLI statusline showing $0,29, 29,34 AI credits and input, output and cache tokens](docs/ghcpcli.png)

*Captured from the GitHub Copilot CLI with a sample payload. All screenshots use synthetic data.*

> [!IMPORTANT]
> **Usage value, not your bill.** Plan allowances and billing adjustments can change what you pay. Copilot Cost is a community project, not affiliated with GitHub.

[CLI footer](#cli-footer) · [App Canvas](#app-canvas) · [Local dashboard](#local-dashboard) · [How costs work](#how-costs-work) · [Troubleshooting](#troubleshooting)

---

## 🚀 Quick start

Choose the interface you need. Each works independently.

| I want to… | Start here |
| --- | --- |
| Watch the current session without leaving the terminal | [Install the CLI footer](#cli-footer) |
| See live model costs inside the GitHub Copilot app | [Install the Canvas](#app-canvas) — no CLI build needed |
| Explore past sessions or export a date range | [Run the local dashboard](#local-dashboard) — no settings changes needed |

For the CLI or dashboard, use Git, npm and **Node.js 22.18+ (22.x) or 24.11+ (24.x)**. Build from source on Windows, macOS or Linux:

```sh
git clone https://github.com/devartifex/copilot-cost.git
cd copilot-cost
npm ci
npm run build
npm link
```

`npm link` puts `copilot-cost` on your PATH. To avoid a global link, skip that step and use `node dist/cli.js` instead of `copilot-cost` from the checkout.

## CLI footer

With a current GitHub Copilot CLI installed, run:

```sh
copilot-cost install
copilot-cost doctor
```

Restart Copilot CLI. Open `/statusline`, enable **Custom**, and send a request. The footer shows the session total alongside token counts:

| Format | Example |
| --- | --- |
| `standard` | `$0,29 · 29,34 AIC · 38.2k in / 6.1k out · 15.1k cache` |
| `compact` | `$0,29` |
| `full` | `$0,29 · 29,34 AIC · 23.1k fresh / 12.0k cache rd / 3.1k cache wr / 6.1k out · Σ 44.3k · 900 reason` |

The installer backs up existing settings before changing `statusLine.command` in `~/.copilot/settings.json`. It installs a standalone launcher and renderer in `~/.copilot/bin`. It does not change `experimental` or your shell profile by default. Set `COPILOT_HOME` to use a different Copilot directory.

<details>
<summary>Customize the footer</summary>

Set environment variables **before starting Copilot CLI**. For a dollar-only footer, use `export COPILOT_COST_FORMAT=compact` in Bash or Zsh, or `$env:COPILOT_COST_FORMAT = "compact"` in PowerShell.

| Variable | Values |
| --- | --- |
| `COPILOT_COST_FORMAT` | `standard` (default), `compact`, `full` — [examples](docs/statusline-preview.txt) |
| `COPILOT_COST_METRIC` | `both` (default), `usd` (compact default), `aic` |
| `COPILOT_COST_NO_COLOR` or `NO_COLOR` | Set to `1` to disable ANSI colors |
| `COPILOT_COST_COLOR` | ANSI color code, default `90` |
| `COPILOT_COST_HIDE_ZERO` | Set to `1` to hide the idle footer |

</details>

## App Canvas

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/canvas-dark.png">
  <img src="docs/canvas-light.png" alt="Current session in the Copilot app Canvas: 54 AI credits split across Copilot Fusion, GPT-6.3 Astra and Claude Opus 5.5" width="360" align="right">
</picture>

Use a GitHub Copilot app version that supports custom Canvas extensions.

1. **For this repository**, open the checkout in the app. **For all projects**, install the [Copilot Cost extension folder](.github/extensions/copilot-cost) through the app or copy the entire folder to `~/.copilot/extensions/copilot-cost` (`%USERPROFILE%\.copilot\extensions\copilot-cost` on Windows).
2. Reload extensions in the app. In a session, ask **“Open Copilot Cost”**. If prompted, choose `project:copilot-cost` for the checkout or `user:copilot-cost` for your personal copy.
3. Leave **Current session** selected to follow live costs. The Canvas refreshes every five seconds while visible. Choose a model to isolate its contribution.

Switch the date menu to **All history** or **Custom dates** to explore previous sessions. The Canvas uses the same filters as the dashboard and starts its own local server. You do not need to run `copilot-cost dashboard`.

<br clear="right">

## Local dashboard

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/dashboard-dark.png">
  <img src="docs/dashboard-light.png" alt="Daily costs over 21 days for Copilot Fusion, GPT-6.3 Astra and Claude Opus 5.5" width="100%">
</picture>

```sh
copilot-cost dashboard
```

The dashboard opens in your browser with **All history** selected. To choose a port without launching a browser, run `copilot-cost dashboard --no-open --port 4567` and visit `http://127.0.0.1:4567/`. Press `Ctrl+C` in the terminal to stop the server.

**To investigate a cost spike:**

1. Choose **Last 30 days** or **Custom dates**. Both endpoints are included, in UTC.
2. Use **Daily** to find the peak, then **Every model separately** to compare contributions. Switch to **Cumulative** to see how the total grew.
3. Select a model, sort **Sessions** by **Highest cost**, and open a session to inspect its records. You can also search by name, path or ID.
4. Choose **Export CSV** to download the filtered records. Use **Refresh** to include new activity.

## How costs work

**From token estimates to native credits.** Copilot Cost [launched in May 2026](https://github.com/devartifex/copilot-cost/releases/tag/v0.1.0), before GitHub Copilot CLI reported AI credits natively. The original statusline and dashboard estimated costs from OpenTelemetry token counts and published model prices. Since [v0.4.0](https://github.com/devartifex/copilot-cost/releases/tag/v0.4.0), all three views use the credits Copilot reports directly. No API key, telemetry exporter, or background service is required.

[GitHub values one AI credit at $0.01 USD](https://docs.github.com/en/billing/concepts/product-billing/github-copilot-billing). Copilot reports usage in billionths of a credit (nano-AIU). GitHub applies model rates before reporting credits, so a model switch or price change does not require a local price refresh.

```text
12,500,000,000 nano-AIU ÷ 1,000,000,000 = 12.5 AIC
12.5 AIC × $0.01 = $0.125 → displayed as $0,13
```

All three interfaces use a decimal comma and round USD to cents for display only. Totals and CSV exports use unrounded values. **Usage value is not your invoice.** Included credits, pooling and adjustments can change what you pay. Check [GitHub billing](https://docs.github.com/copilot/how-tos/manage-and-track-spending/monitor-ai-usage) for account totals.

| View | Data source |
| --- | --- |
| CLI footer | `ai_used.total_nano_aiu` from Copilot CLI's status JSON |
| Current session | `session.rpc.usage.getMetrics()` from the Copilot app SDK |
| History | Read-only `session-store.db` records from `assistant_usage_events`, plus retained `session-state/<id>/events.jsonl` files for sessions missing from the index |

History covers **this device only**. Session files use `session.usage_record` when available. If only a `session.shutdown` total remains, it appears on the shutdown date, not as reconstructed requests. Local storage formats can change. Deleted sessions and activity on other devices cannot be recovered.

### Privacy

Both servers bind to loopback only. Copilot Cost does not upload usage or serve prompts and tool outputs as usage records. Session names, paths and IDs can be sensitive. Review screenshots and exports before sharing them.

<details>
<summary>Older installations and OpenTelemetry estimates</summary>

`copilot-cost dashboard --legacy-otel` reads estimates separately from `~/.copilot/otel` or the configured `COPILOT_OTEL_DIR` / `COPILOT_OTEL_FILE_EXPORTER_PATH`. Estimates are never added to reported credits. `copilot-cost install --otel-profile` opts into the legacy shell exporter.

Only legacy estimates use bundled or cached model prices. `copilot-cost refresh-pricing --force` fetches public prices from GitHub Docs without sending usage data.

</details>

## Troubleshooting

| Symptom | What to do |
| --- | --- |
| No footer or an old launcher fails | Run `copilot-cost doctor` to exercise the installed command. Rebuild, run `copilot-cost install`, restart Copilot CLI and check `/statusline` → **Custom**. |
| `? AIC`, `Unavailable` or `partial` | Copilot did not report all credits. Missing amounts are excluded, not estimated from tokens. A reported zero displays as `$0,00`. |
| History says “Session files only” | Use a current Copilot installation and a Node version with built-in SQLite (22.13+). Check that you are using the intended Copilot home. |
| Canvas is missing or outdated | Check that `extension.json` and `extension.mjs` are directly inside the `copilot-cost` extension folder. Reload extensions and reopen the correct provider. |

## 🔄 Update or uninstall

For a source installation, run `git pull --ff-only`, `npm ci` and `npm run build` in the checkout. Run `copilot-cost install` again to refresh the standalone footer. The linked dashboard needs the checkout; the installed footer does not. For a personal Canvas, back up the existing extension, replace the entire folder and reload extensions.

To remove the footer, run `copilot-cost uninstall` **before** `npm unlink -g copilot-cost`. This removes the custom command and any legacy marked exporter block, not your sessions. Restore a previous custom command from the settings backup if needed. Remove the personal Canvas separately through the app.

## 🛠️ Development

```sh
npm ci
npm run lint
npm run build
npm test
npx playwright install chromium
npm run test:e2e
npm run screenshots:demo
```

Playwright exercises the installed footer in an isolated home and the built dashboard in Chromium. To include the live Canvas comparison, set `COPILOT_COST_TEST_CANVAS` to an open Canvas's loopback URL including `?canvas=1` and keep that session idle during the test. The screenshot generator uses only synthetic responses and never connects to a live session.

[Changelog](CHANGELOG.md) · [MIT license](LICENSE)
