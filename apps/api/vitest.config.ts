import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "api",
    environment: "node",
    globals: true,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Each file boots its own in-memory Postgres (PGlite); keep files isolated.
    pool: "forks",
  },
});
