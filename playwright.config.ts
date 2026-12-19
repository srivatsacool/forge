import { defineConfig } from "@playwright/test";
const baseURL = "http://127.0.0.1:4173";
export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.ts",
  workers: 1,
  timeout: 90000,
  use: {
    baseURL,
    channel: "chrome",
    actionTimeout: 12000,
    navigationTimeout: 35000,
    viewport: { width: 1366, height: 768 },
    deviceScaleFactor: 1,
    trace: { mode: "retain-on-failure", screenshots: false },
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "pnpm preview",
    url: baseURL,
    reuseExistingServer: false,
  },
});
