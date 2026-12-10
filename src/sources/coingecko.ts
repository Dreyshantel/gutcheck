// CoinGecko onchain API for Solana: token info and security fields, top
// holders, a token's pools (liquidity, age, trading activity) and search.

import type { Config } from "../config.ts";
import { fetchJson, HttpError } from "../http.ts";

const NET = "solana";

export interface CgTokenInfo {
  address: string;
  name: string;
  symbol: string;
  decimals: number | null;
  imageUrl: string | null;
  coingeckoCoinId: string | null;
  websites: string[];
  twitter: string | null;
  /** CoinGecko's GeckoTerminal trust score, 0-100. */
  gtScore: number | null;
  gtVerified: boolean;
  holderCount: number | null;
  /** Share of supply held by the 10 largest holders, %. */
  top10Pct: number | null;
  /** "yes" | "no" | null, as CoinGecko reports them. */
  mintAuthority: string | null;
  freezeAuthority: string | null;
  isHoneypot: string | null;
  developerHoldingPct: number | null;
}

export interface CgHolder {
  address: string;
  label: string | null;
  pct: number;
  valueUsd: number | null;
}

export interface CgPool {
  address: string;
  name: string;
  dex: string;
  reserveUsd: number;
  volume24hUsd: number;
  createdAt: string | null;
  priceChange24hPct: number | null;
  buys24h: number;
  sells24h: number;
  buyers24h: number;
  sellers24h: number;
  priceUsd: number | null;
}

export interface CgSearchHit {
  address: string;
  symbol: string;
  name: string;
  reserveUsd: number;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export class CoinGecko {
  constructor(private readonly cfg: Config) {}

  private get<T>(path: string, ttl: number): Promise<T> {
    return fetchJson<T>(`${this.cfg.coingecko.onchainBase}${path}`, { headers: this.cfg.coingecko.headers, ttl });
  }

  get plan() {
    return this.cfg.coingecko.plan;
  }

  /** Token metadata plus CoinGecko's security fields. Null if CoinGecko doesn't know the token. */
  async tokenInfo(mint: string): Promise<CgTokenInfo | null> {
    let res: { data?: { attributes?: Record<string, unknown> } };
    try {
      res = await this.get(`/networks/${NET}/tokens/${mint}/info`, 300);
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return null;
      throw e;
    }
    const a = res.data?.attributes;
    if (!a) return null;
    const holders = (a.holders ?? {}) as { count?: unknown; distribution_percentage?: Record<string, unknown> | null };
    const yn = (v: unknown) => (typeof v === "string" && v ? v.toLowerCase() : null);
    return {
      address: String(a.address ?? mint),
      name: String(a.name ?? ""),
      symbol: String(a.symbol ?? ""),
      decimals: num(a.decimals),
      imageUrl: typeof a.image_url === "string" && a.image_url !== "missing.png" ? a.image_url : null,
      coingeckoCoinId: typeof a.coingecko_coin_id === "string" ? a.coingecko_coin_id : null,
      websites: Array.isArray(a.websites) ? a.websites.filter((w): w is string => typeof w === "string") : [],
      twitter: typeof a.twitter_handle === "string" ? a.twitter_handle : null,
      gtScore: num(a.gt_score),
      gtVerified: a.gt_verified === true,
      holderCount: num(holders.count),
      top10Pct: num(holders.distribution_percentage?.top_10),
      mintAuthority: yn(a.mint_authority),
      freezeAuthority: yn(a.freeze_authority),
      isHoneypot: yn(a.is_honeypot),
      developerHoldingPct: num(a.developer_holding_percentage),
    };
  }

  /** Largest holders (needs an API key). Empty if unavailable. */
  async topHolders(mint: string): Promise<CgHolder[]> {
    if (this.plan === "public") return [];
    const res = await this.get<{ data?: { attributes?: { holders?: Record<string, unknown>[] } } }>(
      `/networks/${NET}/tokens/${mint}/top_holders`,
      600,
    );
    return (res.data?.attributes?.holders ?? []).map((h) => ({
      address: String(h.address ?? ""),
      label: typeof h.label === "string" ? h.label : null,
      pct: num(h.percentage) ?? 0,
      valueUsd: num(h.value),
    }));
  }

  /** The token's pools, most liquid first. */
  async pools(mint: string): Promise<CgPool[]> {
    const res = await this.get<{ data?: { attributes: Record<string, unknown>; relationships?: Record<string, { data?: { id?: string } }> }[] }>(
      `/networks/${NET}/tokens/${mint}/pools?page=1`,
      60,
    );
    const out: CgPool[] = [];
    for (const p of res.data ?? []) {
      const a = p.attributes;
      const tx = ((a.transactions as Record<string, Record<string, unknown>> | undefined) ?? {}).h24 ?? {};
      const baseIsToken = p.relationships?.base_token?.data?.id === `${NET}_${mint}`;
      out.push({
        address: String(a.address ?? ""),
        name: String(a.name ?? ""),
        dex: p.relationships?.dex?.data?.id ?? "unknown",
        reserveUsd: num(a.reserve_in_usd) ?? 0,
        volume24hUsd: num((a.volume_usd as Record<string, unknown> | undefined)?.h24) ?? 0,
        createdAt: typeof a.pool_created_at === "string" ? a.pool_created_at : null,
        priceChange24hPct: baseIsToken ? num((a.price_change_percentage as Record<string, unknown> | undefined)?.h24) : null,
        // Buy/sell counts are from the base token's side: only use them when our token is the base.
        buys24h: baseIsToken ? (num(tx.buys) ?? 0) : 0,
        sells24h: baseIsToken ? (num(tx.sells) ?? 0) : 0,
        buyers24h: baseIsToken ? (num(tx.buyers) ?? 0) : 0,
        sellers24h: baseIsToken ? (num(tx.sellers) ?? 0) : 0,
        priceUsd: num(baseIsToken ? a.base_token_price_usd : a.quote_token_price_usd),
      });
    }
    return out.sort((x, y) => y.reserveUsd - x.reserveUsd);
  }

  /** Find Solana tokens by name or ticker, through pool search. */
  async search(query: string): Promise<CgSearchHit[]> {
    const q = new URLSearchParams({ query, network: NET, include: "base_token", page: "1" });
    const res = await this.get<{
      data?: { attributes: Record<string, unknown>; relationships?: Record<string, { data?: { id?: string } }> }[];
      included?: { id: string; attributes: Record<string, unknown> }[];
    }>(`/search/pools?${q}`, 120);
    const tokens = new Map((res.included ?? []).map((t) => [t.id, t.attributes]));
    const best = new Map<string, CgSearchHit>();
    for (const p of res.data ?? []) {
      const id = p.relationships?.base_token?.data?.id;
      const t = id ? tokens.get(id) : undefined;
      if (!id || !t) continue;
      const address = id.replace(`${NET}_`, "");
      const reserveUsd = num(p.attributes.reserve_in_usd) ?? 0;
      const prev = best.get(address);
      best.set(address, {
        address,
        symbol: String(t.symbol ?? ""),
        name: String(t.name ?? ""),
        reserveUsd: (prev?.reserveUsd ?? 0) + reserveUsd,
      });
    }
    return [...best.values()].sort((a, b) => b.reserveUsd - a.reserveUsd).slice(0, 8);
  }

  /** Tokens from Solana's trending or newest pools, for "try one" suggestions. */
  async poolTokens(kind: "trending" | "new"): Promise<(CgSearchHit & { createdAt: string | null })[]> {
    const path = kind === "trending" ? `/networks/${NET}/trending_pools?page=1` : `/networks/${NET}/new_pools?page=1`;
    const res = await this.get<{
      data?: { attributes: Record<string, unknown>; relationships?: Record<string, { data?: { id?: string } }> }[];
    }>(path, 120);
    const seen = new Set<string>();
    const out: (CgSearchHit & { createdAt: string | null })[] = [];
    for (const p of res.data ?? []) {
      const id = p.relationships?.base_token?.data?.id;
      if (!id) continue;
      const address = id.replace(`${NET}_`, "");
      if (seen.has(address)) continue;
      seen.add(address);
      const name = String(p.attributes.name ?? "").split(" / ")[0] ?? "";
      out.push({
        address,
        symbol: name,
        name,
        reserveUsd: num(p.attributes.reserve_in_usd) ?? 0,
        createdAt: typeof p.attributes.pool_created_at === "string" ? p.attributes.pool_created_at : null,
      });
    }
    return out.slice(0, 8);
  }

  /** USD price and total pool liquidity for many tokens, 30 per call. */
  async prices(mints: string[]): Promise<Map<string, { priceUsd: number; reserveUsd: number | null }>> {
    const out = new Map<string, { priceUsd: number; reserveUsd: number | null }>();
    for (let i = 0; i < mints.length; i += 30) {
      const chunk = mints.slice(i, i + 30);
      const res = await this.get<{
        data?: { attributes?: { token_prices?: Record<string, string | null>; total_reserve_in_usd?: Record<string, string | null> } };
      }>(`/simple/networks/${NET}/token_price/${chunk.join(",")}?include_total_reserve_in_usd=true`, 60);
      const a = res.data?.attributes ?? {};
      for (const m of chunk) {
        const price = num(a.token_prices?.[m] ?? a.token_prices?.[m.toLowerCase()]);
        if (price === null) continue;
        out.set(m, { priceUsd: price, reserveUsd: num(a.total_reserve_in_usd?.[m] ?? a.total_reserve_in_usd?.[m.toLowerCase()]) });
      }
    }
    return out;
  }
}
