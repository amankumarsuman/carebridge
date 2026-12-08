import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";

// Demo account password is generated into .env by `npm run setup`.
if (existsSync(".env")) process.loadEnvFile(".env");

const PORTALS = [
  { name: "api", command: "npm run dev:api", url: "http://localhost:4000/ready" },
  { name: "patient", command: "npm run dev:patient", url: "http://localhost:5173" },
  { name: "physician", command: "npm run dev:physician", url: "http://localhost:5174" },
  { name: "laboratory", command: "npm run dev:laboratory", url: "http://localhost:5175" },
  { name: "pharmacy", command: "npm run dev:pharmacy", url: "http://localhost:5176" },
  { name: "admin", command: "npm run dev:admin", url: "http://localhost:5177" },
];

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    // Uses the system Microsoft Edge so no browser download is needed. Set E2E_CHANNEL=chrome to switch.
    ...devices["Desktop Chrome"],
    channel: process.env["E2E_CHANNEL"] ?? "msedge",
    locale: "en-US",
    trace: "retain-on-failure",
  },
  webServer: PORTALS.map((server) => ({
    command: server.command,
    // The portals run with the TEST banner, as in the test deployment, so every layout check covers it.
    env: { ...(process.env as Record<string, string>), VITE_ENV_LABEL: "TEST" },
    url: server.url,
    reuseExistingServer: true,
    timeout: 120_000,
  })),
});
