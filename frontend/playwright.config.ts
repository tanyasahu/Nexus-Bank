import { defineConfig, devices } from "@playwright/test";

const PORT = process.env.PORT ?? "3000";
const BASE_URL = process.env.BASE_URL ?? `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? "github" : "html",
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  ],
  // Runs the production build, not `next dev`: on this OneDrive-synced
  // folder, `next dev`'s file watcher can hang indefinitely at "Starting..."
  // (same root cause as the NestJS watch-mode flakiness noted in
  // .claude/memory/session-log.md). `npm run build` must be run manually
  // before `npx playwright test` — it is NOT run here, since re-building on
  // every test run would be far slower than necessary for a stable app.
  // Expects the backend API to already be running separately (see
  // docker-compose.yml + backend/README) for specs that hit real endpoints;
  // UI-only specs (e.g. design-token rendering) don't need it.
  webServer: {
    command: "npm run start",
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
