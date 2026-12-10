import { sql } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";

import type { AppDeps } from "../app.ts";

export const healthRoutes: FastifyPluginAsync<AppDeps> = async (app, { db, redis }) => {
  app.get("/health", async (_request, reply) => {
    const [database, queue] = await Promise.allSettled([db.execute(sql`select 1`), redis.ping()]);
    const ok = database.status === "fulfilled" && queue.status === "fulfilled";
    return reply.code(ok ? 200 : 503).send({
      status: ok ? "ok" : "degraded",
      postgres: database.status === "fulfilled" ? "up" : "down",
      redis: queue.status === "fulfilled" ? "up" : "down",
    });
  });
};
