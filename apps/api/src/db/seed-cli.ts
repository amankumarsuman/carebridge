import { loadConfig, loadDotenv } from "../config";
import { createDatabase } from "./client";
import { seedDemoData } from "./demo/seed";

loadDotenv();
const config = loadConfig();
const database = await createDatabase(config.DATABASE_URL);
await database.migrate();
const result = await seedDemoData(database.db, config);
await database.close();
console.log(`Demo data ready: ${result.organizations} organizations, ${result.users} users.`);
