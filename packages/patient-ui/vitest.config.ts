import react from "@vitejs/plugin-react";
import { defineProject } from "vitest/config";

export default defineProject({
  plugins: [react()],
  test: {
    name: "patient-ui",
    environment: "jsdom",
    globals: true,
    css: false,
    testTimeout: 20_000,
    setupFiles: ["../../scripts/vitest-setup-dom.ts"],
  },
});
