// src/index.ts
import { config }      from "./config.js";
import { logger }      from "./utils/logger.js";
import { createPool, closePool } from "./db/client.js";
import { buildApp }    from "./app.js";

async function main(): Promise<void> {
  logger.info({ service: config.service.name, port: config.service.port }, "Starting");

  createPool();
  logger.info({ host: config.db.host, db: config.db.database }, "DB pool created");

  const app = buildApp();
  await app.listen({ port: config.service.port, host: "0.0.0.0" });
  logger.info(`Coverage Service ready on http://localhost:${config.service.port}`);
  logger.info("Try: /demo");

  const shutdown = async (sig: string): Promise<void> => {
    logger.info({ sig }, "Shutdown");
    await app.close();
    await closePool();
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT",  () => void shutdown("SIGINT"));

  process.on("uncaughtException", (err) => {
    logger.fatal({ err }, "Uncaught exception");
    process.exit(1);
  });
}

main().catch(err => {
  logger.fatal({ err }, "Startup failed");
  process.exit(1);
});
