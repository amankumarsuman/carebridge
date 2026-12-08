import { z } from "zod";

/**
 * In a browser, switch Zod to interpreted parsing. Zod otherwise probes `new Function()` while schemas are
 * built, and a page with a strict Content-Security-Policy (no `unsafe-eval`) reports that probe as a
 * violation even though the error is caught. This module must be evaluated before any schema is created,
 * so `index.ts` exports it first. The API (no `document`) keeps the faster compiled parsing.
 */
if (typeof (globalThis as { document?: unknown }).document !== "undefined") {
  z.config({ jitless: true });
}

export {};
