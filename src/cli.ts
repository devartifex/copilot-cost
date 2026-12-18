import { Command } from "commander";
import process from "node:process";
import { refreshPricing } from "./pricing/fetcher.js";
import { renderCommand } from "./render.js";
import { cmdInstall, cmdUninstall, cmdDoctor } from "./install.js";
import { cmdDashboard } from "./dashboard/server.js";

function exitWith(code: number): void {
  if (code !== 0) process.exitCode = code;
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const program = new Command();
  program.name("copilot-cost").exitOverride();
  program.command("render", { isDefault: true }).action(renderCommand);
  program
    .command("refresh-pricing")
    .option("--force", "refresh even if cache is fresh")
    .action(async (opts: { force?: boolean }) => {
      const pricingPath = await refreshPricing({ force: Boolean(opts.force) });
      console.log(`pricing ready: ${pricingPath}`);
    });
  program
    .command("install")
    .option("--yes", "accepted for compatibility; install does not prompt")
    .option("--otel-profile", "also configure the legacy OTel exporter")
    .option("--no-otel-profile", "leave the shell profile unchanged (default)")
    .action(async (opts: { otelProfile?: boolean }) => exitWith(await cmdInstall({ otelProfile: opts.otelProfile === true })));
  program
    .command("uninstall")
    .option("--yes", "accept prompts")
    .action(async (opts: { yes?: boolean }) => exitWith(await cmdUninstall({ yes: Boolean(opts.yes) })));
  program.command("doctor").action(async () => exitWith(await cmdDoctor()));
  program
    .command("dashboard")
    .option("--port <number>", "port to listen on", (value) => Number.parseInt(String(value), 10))
    .option("--host <host>", "host to listen on")
    .option("--no-open", "do not open the dashboard in a browser")
    .option("--legacy-otel", "show estimated OTel history instead of reported credits")
    .action(async (opts: { port?: number; host?: string; open?: boolean; legacyOtel?: boolean }) => {
      if (opts.legacyOtel) process.env.COPILOT_COST_LEGACY_OTEL = "1";
      await cmdDashboard({ port: opts.port, host: opts.host, noOpen: opts.open === false });
    });
  try {
    await program.parseAsync(argv, { from: "user" });
  } catch (error) {
    if (typeof error === "object" && error && "code" in error) {
      const commanderError = error as { code?: string; exitCode?: number; message?: string };
      const code = commanderError.code ?? "";
      if (code === "commander.helpDisplayed" || code === "commander.help" || code === "commander.version") {
        return;
      }
      if (code.startsWith("commander.")) {
        exitWith(commanderError.exitCode ?? 1);
        return;
      }
    }
    throw error;
  }
}

void main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`copilot-cost: ${message}`);
  process.exitCode = 1;
});
