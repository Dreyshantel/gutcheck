import { describe, expect, it } from "vitest";
import { evaluate, LIMITS, verdictOf, type Check, type Inputs } from "../src/core/checks.ts";
import type { CgPool, CgTokenInfo } from "../src/sources/coingecko.ts";
import type { MintState } from "../src/sources/solana.ts";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

const info = (o: Partial<CgTokenInfo> = {}): CgTokenInfo => ({
  address: "Mint1111111111111111111111111111111111111111",
  name: "Test",
  symbol: "TST",
  decimals: 6,
  imageUrl: null,
  coingeckoCoinId: null,
  websites: [],
  twitter: null,
  gtScore: 50,
  gtVerified: false,
  holderCount: 5000,
  top10Pct: 30,
  mintAuthority: "no",
  freezeAuthority: "no",
  isHoneypot: "no",
  developerHoldingPct: 0,
  ...o,
});

const mint = (o: Partial<MintState> = {}): MintState => ({
  program: "spl-token",
  decimals: 6,
  supply: 1e9,
  mintAuthority: null,
  freezeAuthority: null,
  permanentDelegate: null,
  transferFeeBps: 0,
  transferFeeAuthority: null,
  transferHookProgram: null,
  transferHookAuthority: null,
  nonTransferable: false,
  defaultFrozen: false,
  ...o,
});

const pool = (o: Partial<CgPool> = {}): CgPool => ({
  address: "Pool",
  name: "TST / SOL",
  dex: "raydium",
  reserveUsd: 500_000,
  volume24hUsd: 100_000,
  createdAt: daysAgo(90),
  priceChange24hPct: 1,
  buys24h: 300,
  sells24h: 280,
  buyers24h: 150,
  sellers24h: 140,
  priceUsd: 0.01,
  ...o,
});

const sell = { usdIn: 100, usdBack: 99.4, roundTripLossPct: 0.6, buyRoute: ["Raydium"], sellRoute: ["Raydium"], failure: null };

const base = (o: Partial<Inputs> = {}): Inputs => ({ info: info(), mint: mint(), pools: [pool()], holders: [], sell, now: NOW, ...o });
const byId = (checks: Check[], id: string) => checks.find((c) => c.id === id)!;

describe("verdict", () => {
  it("a healthy token passes every check", () => {
    const r = evaluate(base());
    expect(r.checks.every((c) => c.status === "ok")).toBe(true);
    expect(r.verdict.level).toBe("no-red-flags");
    expect(r.verdict.summary).toMatch(/isn't a guarantee/);
    expect(r.verdict.advice).toMatch(/afford to lose/);
  });

  it("any serious warning makes it high risk, and lists the minor ones too", () => {
    const r = evaluate(base({ pools: [pool({ createdAt: daysAgo(0.1), reserveUsd: 50_000 })] }));
    expect(r.verdict.level).toBe("high-risk");
    expect(r.verdict.summary).toBe("1 serious warning: brand new. Also: little money behind it.");
  });

  it("warnings without serious ones mean be careful", () => {
    const r = evaluate(base({ info: info({ top10Pct: 60 }) }));
    expect(r.verdict.level).toBe("caution");
    expect(r.verdict.summary).toBe("1 thing to look at: a few wallets own most of it.");
  });

  it("says when there isn't enough data", () => {
    const r = evaluate({ info: null, mint: null, pools: null, holders: null, sell: null, now: NOW });
    expect(r.verdict.level).toBe("not-enough-data");
  });

  it("verdictOf counts bad before unknowns", () => {
    const c = (status: Check["status"]): Check => ({ id: "x", flag: "f", question: "q?", status, answer: "", detail: "", sources: [] });
    expect(verdictOf([c("bad"), c("unknown"), c("unknown"), c("unknown"), c("unknown")]).level).toBe("high-risk");
  });
});

describe("issuer controls", () => {
  it("mint, freeze and permanent delegate are serious on an unknown token", () => {
    const r = evaluate(base({ mint: mint({ mintAuthority: "Auth", freezeAuthority: "Auth", permanentDelegate: "Deleg8te1111111111111111111111111111111111" }) }));
    expect(byId(r.checks, "mint").status).toBe("bad");
    expect(byId(r.checks, "freeze").status).toBe("bad");
    expect(byId(r.checks, "delegate").status).toBe("bad");
    expect(byId(r.checks, "delegate").answer).toMatch(/can move or destroy tokens in anyone's wallet/);
  });

  it("are only a warning on an established token (listed on CoinGecko, $1M+ liquidity or verified)", () => {
    const r = evaluate(
      base({
        info: info({ coingeckoCoinId: "paypal-usd", top10Pct: 85 }),
        mint: mint({ mintAuthority: "Auth", freezeAuthority: "Auth" }),
        pools: [pool({ reserveUsd: LIMITS.establishedLiquidity })],
      }),
    );
    expect(r.established).toBe(true);
    expect(byId(r.checks, "mint").status).toBe("warn");
    expect(byId(r.checks, "freeze").status).toBe("warn");
    expect(byId(r.checks, "holders").status).toBe("warn");
    expect(r.verdict.level).toBe("caution");
  });

  it("a CoinGecko-listed, verified tokenized stock with thin pools is established; listing alone isn't", () => {
    const controls = mint({ mintAuthority: "A", freezeAuthority: "A", permanentDelegate: "D" });
    const thin = [pool({ reserveUsd: 80_000 })];
    const xstock = evaluate(base({ info: info({ coingeckoCoinId: "mcdonald-s-xstock", gtVerified: true }), mint: controls, pools: thin }));
    expect(xstock.established).toBe(true);
    expect(xstock.verdict.level).toBe("caution");
    const listedOnly = evaluate(base({ info: info({ coingeckoCoinId: "some-meme" }), mint: controls, pools: thin }));
    expect(listedOnly.established).toBe(false);
    expect(listedOnly.verdict.level).toBe("high-risk");
  });

  it("prefers the live Solana reading over CoinGecko's", () => {
    const r = evaluate(base({ info: info({ mintAuthority: "yes" }), mint: mint({ mintAuthority: null }) }));
    expect(byId(r.checks, "mint").status).toBe("ok");
    expect(byId(r.checks, "mint").sources).toEqual(["Solana"]);
  });

  it("falls back to CoinGecko when the chain read fails", () => {
    const r = evaluate(base({ info: info({ freezeAuthority: "yes" }), mint: null }));
    expect(byId(r.checks, "freeze").status).toBe("bad");
    expect(byId(r.checks, "freeze").sources).toEqual(["CoinGecko"]);
  });

  it("accounts that start frozen are serious even on an established token", () => {
    const r = evaluate(base({ info: info({ coingeckoCoinId: "x" }), mint: mint({ freezeAuthority: "A", defaultFrozen: true }), pools: [pool({ reserveUsd: 5e6 })] }));
    expect(byId(r.checks, "freeze").status).toBe("bad");
  });
});

describe("transfer rules (Token-2022)", () => {
  it("a small fee warns, a 5%+ fee is serious, disabled transfers are serious", () => {
    expect(byId(evaluate(base({ mint: mint({ program: "token-2022", transferFeeBps: 100 }) })).checks, "transfer").status).toBe("warn");
    const big = byId(evaluate(base({ mint: mint({ program: "token-2022", transferFeeBps: 500 }) })).checks, "transfer");
    expect(big.status).toBe("bad");
    expect(big.answer).toMatch(/5\.00% is taken every time it moves/);
    expect(byId(evaluate(base({ mint: mint({ program: "token-2022", nonTransferable: true }) })).checks, "transfer").status).toBe("bad");
  });

  it("a fee that can be changed later is a warning", () => {
    const c = byId(evaluate(base({ mint: mint({ program: "token-2022", transferFeeAuthority: "A" }) })).checks, "transfer");
    expect(c.status).toBe("warn");
    expect(c.answer).toMatch(/someone can add or raise a fee later/);
  });

  it("a transfer program is serious on an unknown token", () => {
    expect(byId(evaluate(base({ mint: mint({ program: "token-2022", transferHookProgram: "Hook111111111111111111111111111111111111111" }) })).checks, "transfer").status).toBe("bad");
  });
});

describe("sell test", () => {
  const status = (s: Inputs["sell"], i = info()) => byId(evaluate(base({ sell: s, info: i })).checks, "sell");

  it("grades the round-trip loss", () => {
    expect(status({ ...sell, roundTripLossPct: LIMITS.roundTripWarn - 0.1 }).status).toBe("ok");
    expect(status({ ...sell, usdBack: 99.97, roundTripLossPct: 0.03 }).answer).toBe("Yes. $100 in would come back as $99.97, losing under 0.1%.");
    expect(status({ ...sell, roundTripLossPct: LIMITS.roundTripWarn }).status).toBe("warn");
    expect(status({ ...sell, usdBack: 88, roundTripLossPct: 12 }).status).toBe("bad");
    expect(status({ ...sell, usdBack: 88, roundTripLossPct: 12 }).answer).toBe("Yes. $100 in would come back as $88.00, losing 12.0%.");
  });

  it("no sell route is serious", () => {
    const c = status({ ...sell, usdBack: null, roundTripLossPct: null, sellRoute: [], failure: "no-sell-route" });
    expect(c.status).toBe("bad");
    expect(c.answer).toMatch(/no way to sell it back/);
  });

  it("CoinGecko's honeypot flag overrides a clean quote", () => {
    const c = status(sell, info({ isHoneypot: "yes" }));
    expect(c.status).toBe("bad");
    expect(c.sources).toContain("CoinGecko");
  });

  it("is unknown when Jupiter couldn't be reached", () => {
    expect(status(null).status).toBe("unknown");
  });
});

describe("market checks", () => {
  const check = (o: Partial<Inputs>, id: string) => byId(evaluate(base(o)).checks, id);

  it("liquidity thresholds, summed across pools", () => {
    expect(check({ pools: [pool({ reserveUsd: 5_000 }), pool({ reserveUsd: 4_000 })] }, "liquidity").status).toBe("bad");
    expect(check({ pools: [pool({ reserveUsd: 60_000 }), pool({ reserveUsd: 50_000 })] }, "liquidity").status).toBe("ok");
    expect(check({ pools: [] }, "liquidity").answer).toBe("No. There's nowhere to trade it.");
  });

  it("age uses the oldest pool", () => {
    expect(check({ pools: [pool({ createdAt: daysAgo(0.5) }), pool({ createdAt: daysAgo(3) })] }, "age").status).toBe("warn");
    expect(check({ pools: [pool({ createdAt: daysAgo(0.02) })] }, "age").answer).toBe("It started trading less than an hour ago.");
    expect(check({ pools: [pool({ createdAt: daysAgo(30) })] }, "age").answer).toBe("It started trading 30 days ago.");
  });

  it("holder concentration and creator share", () => {
    expect(check({ info: info({ top10Pct: 85 }) }, "holders").status).toBe("bad");
    expect(check({ info: info({ developerHoldingPct: 25 }) }, "creator").status).toBe("bad");
    expect(check({ info: info({ developerHoldingPct: 6 }) }, "creator").status).toBe("warn");
    expect(check({ info: info({ developerHoldingPct: null }) }, "creator").status).toBe("unknown");
  });

  it("selling pressure: a crash is serious, a sell-off warns, no trades warns", () => {
    expect(check({ pools: [pool({ priceChange24hPct: -60 })] }, "pressure").status).toBe("bad");
    expect(check({ pools: [pool({ sellers24h: 60, buyers24h: 20 })] }, "pressure").status).toBe("warn");
    expect(check({ pools: [pool({ buys24h: 0, sells24h: 0 })] }, "pressure").answer).toBe("Nobody has traded it in the last 24 hours.");
    expect(check({ pools: [pool({ sellers24h: 1, buyers24h: 1, priceChange24hPct: -0.3 })] }, "pressure").answer).toBe("In the last day, 1 person sold and 1 bought; the price is down 0.3%.");
  });
});
