import { defineConfig, devices } from "@playwright/test";

const appUrl = "http://127.0.0.1:5389";

export default defineConfig({
  testDir: "./tests/browser-smoke",
  fullyParallel: false,
  workers: 1,
  timeout: 15_000,
  expect: { timeout: 7_000 },
  reporter: "list",
  outputDir: "test-results/browser-smoke",
  preserveOutput: "always",
  use: {
    ...devices["Desktop Chrome"],
    viewport: { width: 390, height: 844 },
    baseURL: appUrl,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 7_000,
    navigationTimeout: 8_000,
  },
  webServer: {
    command:
      "NODE_ENV=development VITE_DEV_BROWSER_AUTH=true VITE_API_URL=http://127.0.0.1:5399 ./node_modules/.bin/vite --host 127.0.0.1 --port 5389 --strictPort",
    cwd: "apps/miniapp",
    url: appUrl,
    reuseExistingServer: false,
    timeout: 15_000,
  },
});
