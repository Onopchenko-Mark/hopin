import { defineConfig, devices } from "@playwright/test";

// Runs against the stack in compose.yaml, which must already be up
export default defineConfig({
  testDir: "tests",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Several browsers at once on a CI runner that also hosts the stack
  workers: process.env.CI ? 2 : undefined,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never" }]]
    : [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://localhost:${process.env.FRONTEND_PORT ?? 13000}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Everyone stands in downtown Toronto, where the map opens
    geolocation: { latitude: 43.6532, longitude: -79.3832 },
    permissions: ["geolocation"],
  },
});
