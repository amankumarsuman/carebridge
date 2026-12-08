import { buildApp } from "./app";
import { loadConfig, loadDotenv } from "./config";
import { createDatabase } from "./db/client";
import type * as SeedModule from "./db/demo/seed";

loadDotenv();
const config = loadConfig();
const database = await createDatabase(config.DATABASE_URL);

if (config.AUTO_MIGRATE) await database.migrate();

if (config.AUTO_SEED_DEMO) {
  // Computed specifier keeps demo seeding out of the production bundle.
  const seedModule = "./db/demo/seed";
  const { seedDemoData } = (await import(/* @vite-ignore */ seedModule)) as typeof SeedModule;
  await seedDemoData(database.db, config);
}

const app = await buildApp({ config, db: database.db, ping: database.ping });

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "shutting down");
  await app.close();
  await database.close();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ host: config.API_HOST, port: config.API_PORT });
app.log.info(`database: ${database.kind}${config.AUTO_SEED_DEMO ? " (demo data seeded)" : ""}`);
