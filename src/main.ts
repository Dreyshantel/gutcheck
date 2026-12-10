import { loadConfig } from "./config.ts";
import { startKeepAwake } from "./keepawake.ts";
import { buildApp } from "./server.ts";
import { Service } from "./service.ts";

const cfg = loadConfig();
const app = await buildApp(new Service(cfg));
await app.listen({ port: cfg.port, host: "0.0.0.0" });
startKeepAwake(cfg.keepAwake, app.log);
app.log.info(`GutCheck on http://localhost:${cfg.port} (CoinGecko plan: ${cfg.coingecko.plan})`);
