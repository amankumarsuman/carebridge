import { loadConfig, loadDotenv } from "../config";
import { createDatabase } from "./client";

loadDotenv();
const config = loadConfig();
const database = await createDatabase(config.DATABASE_URL);
await database.migrate();
await database.close();
console.log(`Migrations applied (${database.kind}).`);
