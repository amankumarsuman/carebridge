// Plain ESM on purpose: Vite loads vite.config.ts through Node, which cannot import TypeScript
// from a workspace package. Types live in vite.d.mts.
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite";

/**
 * Shared Vite config for every portal so ports, env loading and file watching
 * behave the same everywhere. `.env` is read from the repository root.
 */
export function definePortalViteConfig({ port, appDir }) {
  const watch = process.env["CHOKIDAR_USEPOLLING"] === "true" ? { usePolling: true } : undefined;
  return defineConfig({
    plugins: [react()],
    envDir: resolve(appDir, "../.."),
    server: { port, strictPort: true, host: process.env["VITE_HOST"] ?? "localhost", watch },
    preview: { port, strictPort: true },
    build: { sourcemap: true },
  });
}
