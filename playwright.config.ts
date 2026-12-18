import { defineConfig } from "@playwright/test";

const port = 4773;
const testHome = ".test-home/e2e";

export default defineConfig({
  testDir: "tests-e2e",
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "retain-on-failure",
  },
  webServer: {
    command: `npm run build --silent && node dist/cli.js dashboard --no-open --host 127.0.0.1 --port ${port}`,
    url: `http://127.0.0.1:${port}/api/health`,
    timeout: 60_000,
    reuseExistingServer: false,
    env: {
      ...process.env,
      HOME: testHome,
      COPILOT_HOME: `${testHome}/.copilot`,
      COPILOT_COST_LEGACY_OTEL: "0",
    },
  },
});
