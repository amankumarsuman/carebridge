import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "i18n",
    environment: "jsdom",
    globals: true,
    setupFiles: ["../../scripts/vitest-setup-dom.ts"],
  },
});
