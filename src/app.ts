// src/app.ts
import Fastify, { FastifyInstance } from "fastify";
import sensible                      from "@fastify/sensible";
import { logger }                    from "./utils/logger.js";
import { coverageRoutes }            from "./routes/check.js";
import { checkDbHealth }             from "./db/client.js";
import { config }                    from "./config.js";

const START_TIME = Date.now();

export function buildApp(): FastifyInstance {
  const app = Fastify({
    logger:             false,
    trustProxy:         true,
    disableRequestLogging: false,
    genReqId: () => Math.random().toString(36).slice(2),
  });

  app.addHook("onRequest", (req, _reply, done) => {
    logger.debug({ method: req.method, url: req.url }, "Request");
    done();
  });

  app.register(sensible);
  app.register(coverageRoutes);

  // Health
  app.get("/health", async (_req, reply) => {
    const dbOk = await checkDbHealth();
    reply.code(dbOk ? 200 : 503).send({
      status:   dbOk ? "UP" : "DEGRADED",
      db:       dbOk ? "UP" : "DOWN",
      uptime_s: Math.floor((Date.now() - START_TIME) / 1000),
      version:  config.service.version,
    });
  });

  return app;
}
