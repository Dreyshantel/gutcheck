import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import rateLimit from "@fastify/rate-limit";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { Service } from "./service.ts";
import { isSolanaAddress, UserFacingError } from "./sources/solana.ts";

const address = z.string().trim().refine(isSolanaAddress, "That isn't a Solana address.");

export async function buildApp(service: Service) {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" }, disableRequestLogging: true });
  await app.register(rateLimit, { max: 120, timeWindow: "1 minute" });
  await app.register(fastifyStatic, { root: fileURLToPath(new URL("../public", import.meta.url)) });

  app.get("/api/health", async () => ({ ok: true }));
  app.get("/api/status", async () => service.status());

  app.get("/api/suggestions", async () => service.suggestions());

  // A name, ticker or address: returns either the mint or a list of matches.
  app.get("/api/resolve", { config: { rateLimit: { max: 40, timeWindow: "1 minute" } } }, async (req) => {
    const { q } = z.object({ q: z.string().max(100) }).parse(req.query);
    return service.resolve(q);
  });

  app.get("/api/check/:mint", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const { mint } = z.object({ mint: address }).parse(req.params);
    return service.check(mint);
  });

  app.get("/api/wallet/:owner", { config: { rateLimit: { max: 6, timeWindow: "1 minute" } } }, async (req) => {
    const { owner } = z.object({ owner: address }).parse(req.params);
    return service.scanWallet(owner);
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof z.ZodError) return reply.status(400).send({ error: err.issues.map((i) => i.message).join("; ") });
    if (err instanceof UserFacingError) return reply.status(err.statusCode).send({ error: err.message });
    const e = err as { statusCode?: number; message?: string };
    if (e.statusCode && e.statusCode < 500) return reply.status(e.statusCode).send({ error: e.message });
    app.log.error(err);
    return reply.status(502).send({ error: "A data source failed. Try again in a moment." });
  });
  return app;
}
