/**
 * Applies pending SQL migrations. Runs as the one-shot `migrate` service in
 * docker compose before the API and worker start.
 */
import { fileURLToPath } from "node:url";

import { migrate } from "drizzle-orm/postgres-js/migrator";

import { createDb } from "./client.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const { db, close } = createDb(databaseUrl, { max: 1 });
try {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)) });
  console.log("Migrations applied");
} finally {
  await close();
}
