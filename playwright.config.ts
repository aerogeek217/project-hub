import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3000";
export default defineConfig({
  testDir: "tests",
  testMatch: "*.spec.ts",
  // GitHub's Mac has three cores, for which Playwright would run one test at a time. The names show
  // as the tests end, so that a run which is cut off still says what failed.
  ...(process.env.CI ? { workers: 2, reporter: "list" } : {}),
  use: {
    baseURL,
    launchOptions: {
      executablePath: existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined,
    },
  },
  webServer: {
    command: "pnpm dev",
    url: baseURL,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
  },
});
