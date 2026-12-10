// Gathers the data for a check from CoinGecko, Solana and Jupiter in
// parallel, and runs the wallet scan.

import type { Config } from "./config.ts";
import { evaluate, totalLiquidity, type Check, type Verdict } from "./core/checks.ts";
import { mapLimit } from "./http.ts";
import { CoinGecko, type CgHolder, type CgPool, type CgSearchHit, type CgTokenInfo } from "./sources/coingecko.ts";
import { sellTest, USDC_MINT, type SellTest } from "./sources/jupiter.ts";
import { isSolanaAddress, mintState, UserFacingError, walletBalances, type MintState } from "./sources/solana.ts";

export interface Report {
  mint: string;
  name: string;
  symbol: string;
  imageUrl: string | null;
  priceUsd: number | null;
  liquidityUsd: number | null;
  gtScore: number | null;
  coingeckoUrl: string;
  established: boolean;
  verdict: Verdict;
  checks: Check[];
  topPools: Pick<CgPool, "name" | "dex" | "reserveUsd" | "volume24hUsd" | "createdAt" | "address">[];
  topHolders: CgHolder[];
  /** Data sources that failed, so the page can say so. */
  missing: string[];
  checkedAt: string;
}

/** Tokens a wallet scan skips: stablecoins and wrapped SOL need no gut check. */
const SKIP_IN_SCAN = new Set([USDC_MINT, "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", "So11111111111111111111111111111111111111112"]);

export interface SearchMatch extends CgSearchHit {
  /** Listed on CoinGecko (has a CoinGecko coin page). */
  listed: boolean;
  holders: number | null;
}

/** Wallet scan limits: tokens priced, tokens fully checked. */
const MAX_PRICED = 150;
const MAX_CHECKED = 20;
/** Only show a holding's USD value when its pools hold at least this much. */
const TRUSTED_VALUE_LIQUIDITY = 10_000;

export class Service {
  private readonly cg: CoinGecko;

  constructor(private readonly cfg: Config) {
    this.cg = new CoinGecko(cfg);
  }

  status() {
    return { ok: true, coingeckoPlan: this.cfg.coingecko.plan, solanaRpc: new URL(this.cfg.solanaRpcUrl).host, sellTestUsd: this.cfg.sellTestUsd };
  }

  async suggestions() {
    const [trending, fresh] = await Promise.all([
      this.cg.poolTokens("trending").catch(() => []),
      this.cg.poolTokens("new").catch(() => []),
    ]);
    const skip = new Set([...SKIP_IN_SCAN]);
    return { trending: trending.filter((t) => !skip.has(t.address)).slice(0, 6), fresh: fresh.slice(0, 6) };
  }

  /** A mint address, or a name/ticker to look up. */
  async resolve(query: string): Promise<{ mint: string } | { matches: SearchMatch[]; sameName: boolean }> {
    const q = query.trim();
    if (isSolanaAddress(q)) return { mint: q };
    if (q.length < 2) throw new UserFacingError("Type at least 2 letters of the name, or paste the token's address.", 400);
    const hits = await this.cg.search(q);
    // Anyone can copy a name: flag which results CoinGecko lists, and put those first.
    const infos = await mapLimit(hits, 4, (h) => this.cg.tokenInfo(h.address));
    const matches: SearchMatch[] = hits.map((h, i) => ({
      ...h,
      listed: Boolean(infos[i]?.coingeckoCoinId),
      holders: infos[i]?.holderCount ?? null,
    }));
    matches.sort((a, b) => Number(b.listed) - Number(a.listed) || b.reserveUsd - a.reserveUsd);
    const names = matches.map((m) => m.symbol.toLowerCase());
    return { matches, sameName: names.length !== new Set(names).size };
  }

  async check(mint: string): Promise<Report> {
    if (!isSolanaAddress(mint)) throw new UserFacingError("That isn't a Solana token address.", 400);
    const settle = async <T>(p: Promise<T>): Promise<T | null> => p.catch(() => null);
    const [info, chain, pools, holders, sell] = await Promise.all([
      settle<CgTokenInfo | null>(this.cg.tokenInfo(mint)),
      settle<MintState | null | "not-a-mint">(mintState(this.cfg.solanaRpcUrl, mint).then((m) => m ?? "not-a-mint")),
      settle<CgPool[]>(this.cg.pools(mint)),
      settle<CgHolder[]>(this.cg.topHolders(mint)),
      settle<SellTest>(sellTest(mint, this.cfg.sellTestUsd)),
    ]);
    if (chain === "not-a-mint") throw new UserFacingError("That address belongs to a wallet or an app, not a token. Paste the token's own address instead.", 400);
    if (!info && !pools?.length && !chain) throw new UserFacingError("Couldn't find this token on CoinGecko or Solana.", 404);

    const missing: string[] = [];
    if (!info) missing.push("CoinGecko token info");
    if (pools === null) missing.push("CoinGecko pools");
    if (!chain) missing.push("Solana mint account");
    if (!sell) missing.push("Jupiter sell test");

    const { checks, verdict, established } = evaluate({ info, mint: chain, pools, holders, sell, now: Date.now() });
    const top = pools?.[0];
    return {
      mint,
      name: info?.name || top?.name.split(" / ")[0] || "Unknown token",
      symbol: info?.symbol || "",
      imageUrl: info?.imageUrl ?? null,
      priceUsd: top?.priceUsd ?? null,
      liquidityUsd: pools ? totalLiquidity(pools) : null,
      gtScore: info?.gtScore ?? null,
      coingeckoUrl: `https://www.geckoterminal.com/solana/tokens/${mint}`,
      established,
      verdict,
      checks,
      topPools: (pools ?? []).slice(0, 5).map(({ name, dex, reserveUsd, volume24hUsd, createdAt, address }) => ({ name, dex, reserveUsd, volume24hUsd, createdAt, address })),
      topHolders: (holders ?? []).slice(0, 10),
      missing,
      checkedAt: new Date().toISOString(),
    };
  }

  /** A wallet's most valuable tokens, checked, riskiest first. */
  async scanWallet(owner: string) {
    const balances = await walletBalances(this.cfg.solanaRpcUrl, owner);
    const held = [...balances.keys()].filter((m) => !SKIP_IN_SCAN.has(m));
    // Value what we can (CoinGecko batch prices), then check the most valuable first.
    const priced = held.slice(0, MAX_PRICED);
    const prices = await this.cg.prices(priced).catch(() => new Map<string, { priceUsd: number; reserveUsd: number | null }>());
    const valueOf = (m: string) => {
      const p = prices.get(m);
      // A price from a near-empty pool is meaningless (it can value dust at billions).
      if (!p || (p.reserveUsd ?? 0) < TRUSTED_VALUE_LIQUIDITY) return null;
      return p.priceUsd * (balances.get(m) ?? 0);
    };
    const mints = [...held].sort((a, b) => (valueOf(b) ?? -1) - (valueOf(a) ?? -1)).slice(0, MAX_CHECKED);
    const reports = await mapLimit(mints, 3, (m) => this.check(m));
    const rank = { "high-risk": 0, "not-enough-data": 1, caution: 2, "no-red-flags": 3 } as const;
    const tokens = mints
      .map((mint, i) => {
        const r = reports[i];
        const amount = balances.get(mint) ?? 0;
        return {
          mint,
          name: r?.name ?? "Unknown token",
          symbol: r?.symbol ?? "",
          imageUrl: r?.imageUrl ?? null,
          amount,
          valueUsd: valueOf(mint),
          verdict: r?.verdict ?? null,
          flags: (r?.checks ?? []).filter((c) => c.status === "bad" || c.status === "warn").map((c) => ({ flag: c.flag, status: c.status })),
        };
      })
      .sort((a, b) => (a.verdict ? rank[a.verdict.level] : 1) - (b.verdict ? rank[b.verdict.level] : 1) || (b.valueUsd ?? -1) - (a.valueUsd ?? -1));
    return {
      owner,
      tokenCount: balances.size,
      scanned: mints.length,
      notScanned: held.length - mints.length,
      stablesSkipped: balances.size - held.length,
      tokens,
    };
  }
}
