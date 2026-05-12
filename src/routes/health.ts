import { FastifyInstance } from "fastify";
import { checkDbHealth }   from "../db/client.js";
import { config }          from "../config.js";

const START = Date.now();

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get("/health", async (_req, reply) => {
    const dbOk = await checkDbHealth();
    reply.code(dbOk ? 200 : 503).send({
      service:  config.service.name,
      version:  config.service.version,
      status:   dbOk ? "UP" : "DEGRADED",
      db:       dbOk ? "UP" : "DOWN",
      uptime_s: Math.floor((Date.now() - START) / 1000),
    });
  });
}
