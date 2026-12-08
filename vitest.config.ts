import { defineConfig } from "vitest/config";

// Root config uses Vitest "projects" so one `npm test` runs every workspace
// with the right environment (node for api/contracts/i18n, jsdom for React packages).
export default defineConfig({
  test: {
    projects: [
      "packages/contracts",
      "packages/i18n",
      "packages/ui",
      "packages/demo-data",
      "packages/portal-kit",
      "packages/patient-ui",
      "apps/api",
    ],
  },
});
