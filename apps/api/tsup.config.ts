import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/server.ts", "src/db/migrate-cli.ts", "src/db/create-admin-cli.ts"],
  format: ["esm"],
  target: "node22",
  platform: "node",
  sourcemap: true,
  clean: true,
  // Workspace packages ship TypeScript source, so they must be bundled in.
  // The demo-data package is intentionally NOT referenced by production entry points.
  noExternal: [/^@carebridge\//],
});
