import * as fs   from "fs";
import * as path from "path";
import * as dotenv from "dotenv";
dotenv.config();

import { createPool, closePool, query } from "./client.js";
import { logger } from "../utils/logger.js";

async function migrate(): Promise<void> {
  createPool();

  await query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      filename   TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const dir   = path.join(__dirname, "migrations");
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".sql")).sort();

  for (const file of files) {
    const applied = await query(
      "SELECT 1 FROM _migrations WHERE filename = $1", [file]
    );
    if ((applied.rowCount ?? 0) > 0) {
      logger.info({ file }, "Already applied — skipping");
      continue;
    }
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    await query(sql);
    await query("INSERT INTO _migrations (filename) VALUES ($1)", [file]);
    logger.info({ file }, "Migration applied");
  }

  await closePool();
  logger.info("All migrations complete");
}

migrate().catch(err => {
  logger.error({ err }, "Migration failed");
  process.exit(1);
});
