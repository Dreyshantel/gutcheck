// Runtime configuration, read once from the environment.

import { parseKeepAwake, type KeepAwake } from "./keepawake.ts";

export type CoinGeckoPlan = "pro" | "demo" | "public";

export interface Config {
  port: number;
  coingecko: {
    plan: CoinGeckoPlan;
    /** Base for onchain (DEX) endpoints. */
    onchainBase: string;
    headers: Record<string, string>;
  };
  solanaRpcUrl: string;
  /** Size of the "can you sell it back?" test, in USD. */
  sellTestUsd: number;
  keepAwake: KeepAwake;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const apiKey = env.COINGECKO_API_KEY?.trim() || undefined;
  const requested = (env.COINGECKO_PLAN ?? "pro").trim().toLowerCase();
  const plan: CoinGeckoPlan = !apiKey ? "public" : requested === "demo" ? "demo" : "pro";

  const headers: Record<string, string> = { accept: "application/json" };
  let onchainBase: string;
  if (plan === "pro") {
    onchainBase = "https://pro-api.coingecko.com/api/v3/onchain";
    headers["x-cg-pro-api-key"] = apiKey!;
  } else if (plan === "demo") {
    onchainBase = "https://api.coingecko.com/api/v3/onchain";
    headers["x-cg-demo-api-key"] = apiKey!;
  } else {
    // Keyless: GeckoTerminal, CoinGecko's public onchain API (same paths
    // without the /onchain prefix). Top holders need a key.
    onchainBase = "https://api.geckoterminal.com/api/v2";
  }

  return {
    port: clampInt(env.PORT, 3300, 1, 65535),
    coingecko: { plan, onchainBase, headers },
    solanaRpcUrl: env.SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com",
    sellTestUsd: clampInt(env.SELL_TEST_USD, 100, 5, 10_000),
    keepAwake: parseKeepAwake(env),
  };
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
