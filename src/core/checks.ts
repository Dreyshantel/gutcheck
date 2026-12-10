// The checks and the verdict. Pure functions: data in, plain-language answers
// out, so every threshold is unit-tested.

import type { CgHolder, CgPool, CgTokenInfo } from "../sources/coingecko.ts";
import type { SellTest } from "../sources/jupiter.ts";
import type { MintState } from "../sources/solana.ts";

export type Status = "ok" | "warn" | "bad" | "unknown";
export type Source = "CoinGecko" | "Solana" | "Jupiter";

export interface Check {
  id: string;
  /** The question, as a buyer would ask it. */
  question: string;
  status: Status;
  /** One-line answer. */
  answer: string;
  /** Short phrase for the verdict summary when this check warns, e.g. "brand new". */
  flag: string;
  /** Why it matters, or what the number means. */
  detail: string;
  sources: Source[];
}

export type VerdictLevel = "high-risk" | "caution" | "no-red-flags" | "not-enough-data";

export interface Verdict {
  level: VerdictLevel;
  title: string;
  /** What was found. */
  summary: string;
  /** What it means for the person about to buy, in plain words. */
  advice: string;
}

export const ADVICE: Record<VerdictLevel, string> = {
  "high-risk": "Tokens that look like this often lose buyers their money. If you still buy, only use money you're ready to lose completely.",
  caution: "Read the warnings below before you buy, and start with a small amount.",
  "no-red-flags": "Nothing worrying found. Prices can still fall, so only buy what you can afford to lose.",
  "not-enough-data": "We couldn't check enough. A token nobody can check is a risk in itself.",
};

export interface Inputs {
  info: CgTokenInfo | null;
  mint: MintState | null;
  pools: CgPool[] | null;
  holders: CgHolder[] | null;
  sell: SellTest | null;
  now: number;
}

export const LIMITS = {
  /** Total pool liquidity, USD. */
  liquidityBad: 10_000,
  liquidityWarn: 100_000,
  /** Oldest pool age, hours. */
  ageBadHours: 24,
  ageWarnHours: 24 * 7,
  /** Share held by the top 10 wallets, %. */
  top10Bad: 80,
  top10Warn: 50,
  /** Creator's share, %. */
  devBad: 20,
  devWarn: 5,
  /** Money lost buying then selling straight back, %. */
  roundTripBad: 10,
  roundTripWarn: 3,
  /** Transfer fee, basis points. */
  feeBadBps: 500,
  /** 24h price fall, %. */
  dropBad: -50,
  dropWarn: -25,
  /** "Established": listed on CoinGecko and either verified or with at least this much liquidity. */
  establishedLiquidity: 1_000_000,
} as const;

const usd = (n: number) =>
  n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${n.toFixed(0)}`;
const pct = (n: number, d = 1) => `${n.toFixed(d)}%`;
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export function totalLiquidity(pools: CgPool[]): number {
  return pools.reduce((s, p) => s + p.reserveUsd, 0);
}

/**
 * Listed on CoinGecko, and either verified there or deeply traded: issuer
 * controls are then usually by design (stablecoins, tokenized stocks).
 */
export function isEstablished(info: CgTokenInfo | null, pools: CgPool[] | null): boolean {
  if (!info?.coingeckoCoinId) return false;
  return info.gtVerified || (pools !== null && totalLiquidity(pools) >= LIMITS.establishedLiquidity);
}

export function evaluate(x: Inputs): { checks: Check[]; verdict: Verdict; established: boolean } {
  const established = isEstablished(x.info, x.pools);
  const issuerRisk: Status = established ? "warn" : "bad";
  const issuerNote = established
    ? " This token is listed and verified on CoinGecko, so this is probably on purpose: stablecoins and tokenized stocks are built this way so the company behind them can follow the law. You are trusting that company."
    : "";
  const checks: Check[] = [];

  // 1. Mint authority
  {
    const live = x.mint ? x.mint.mintAuthority !== null : null;
    const cg = x.info?.mintAuthority === "yes" ? true : x.info?.mintAuthority === "no" ? false : null;
    const has = live ?? cg;
    checks.push({
      id: "mint", flag: "more can be minted",
      question: "Can anyone create more of it?",
      status: has === null ? "unknown" : has ? issuerRisk : "ok",
      answer:
        has === null ? "Couldn't check." : has ? "Yes. Someone can still make new tokens whenever they like." : "No. The number of tokens is fixed for good.",
      detail: has
        ? `New tokens can be made out of thin air and sold to buyers, which makes everyone else's tokens worth less.${issuerNote}${x.mint?.mintAuthority ? ` (The wallet that can do this: ${short(x.mint.mintAuthority)}.)` : ""}`
        : "The permission to make new tokens has been given up, so nobody can ever create more.",
      sources: x.mint ? ["Solana"] : ["CoinGecko"],
    });
  }

  // 2. Freeze authority
  {
    const live = x.mint ? x.mint.freezeAuthority !== null : null;
    const cg = x.info?.freezeAuthority === "yes" ? true : x.info?.freezeAuthority === "no" ? false : null;
    const has = live ?? cg;
    const frozenByDefault = x.mint?.defaultFrozen === true;
    checks.push({
      id: "freeze", flag: "tokens can be frozen",
      question: "Can your tokens be frozen?",
      status: has === null ? "unknown" : frozenByDefault ? "bad" : has ? issuerRisk : "ok",
      answer: has === null ? "Couldn't check." : has ? "Yes. Someone can lock the tokens in your wallet." : "No. Nobody can lock your tokens.",
      detail: frozenByDefault
        ? "Every new holder starts out locked, so you may not be able to sell or send what you buy."
        : has
          ? `Locked (frozen) tokens can't be sold or sent. On unknown tokens this is a classic trap: you can buy, but never sell.${issuerNote}`
          : "Nobody has the power to freeze holders' tokens.",
      sources: x.mint ? ["Solana"] : ["CoinGecko"],
    });
  }

  // 3. Permanent delegate (Token-2022)
  {
    const has = x.mint ? x.mint.permanentDelegate !== null : null;
    checks.push({
      id: "delegate", flag: "tokens can be taken from wallets",
      question: "Can someone take tokens out of your wallet?",
      status: has === null ? "unknown" : has ? issuerRisk : "ok",
      answer: has === null ? "Couldn't check." : has ? "Yes. One wallet can move or destroy tokens in anyone's wallet." : "No.",
      detail: has
        ? `This token was built so that one wallet (${short(x.mint!.permanentDelegate!)}) can take or destroy tokens from any holder, without asking.${issuerNote}`
        : "Nobody can move tokens out of your wallet except you.",
      sources: ["Solana"],
    });
  }

  // 4. Transfer fees and transfer rules (Token-2022)
  {
    const m = x.mint;
    let status: Status = "unknown";
    let answer = "Couldn't check.";
    let detail = "";
    if (m) {
      const issues: string[] = [];
      let worst: Status = "ok";
      const bump = (s: Status) => {
        if (s === "bad" || (s === "warn" && worst === "ok")) worst = s;
      };
      if (m.nonTransferable) {
        issues.push("it can't be sent or sold at all");
        bump("bad");
      }
      if (m.transferFeeBps > 0) {
        issues.push(`${pct(m.transferFeeBps / 100, 2)} is taken every time it moves`);
        bump(m.transferFeeBps >= LIMITS.feeBadBps ? "bad" : "warn");
      }
      if (m.transferFeeAuthority) {
        issues.push("someone can add or raise a fee later");
        bump("warn");
      }
      if (m.transferHookProgram) {
        issues.push("extra code runs every time it moves, and could stop you selling");
        bump(issuerRisk);
      }
      status = worst;
      answer = issues.length ? `Yes: ${issues.join("; ")}.` : "No.";
      detail = issues.length
        ? `This token has built-in rules that run whenever you send or sell it.${m.transferHookProgram ? ` (The code: ${short(m.transferHookProgram)}.)` : ""}${worst !== "ok" ? issuerNote : ""}`
        : "No hidden fees, and nothing extra runs when you send or sell it.";
    }
    checks.push({ id: "transfer", flag: "transfer fees or rules", question: "Are there hidden fees or rules on transfers?", status, answer, detail, sources: ["Solana"] });
  }

  // 5. Sell test
  {
    const s = x.sell;
    const honeypot = x.info?.isHoneypot === "yes";
    let status: Status = "unknown";
    let answer = "Couldn't run the test.";
    let detail = "We ask Jupiter, Solana's biggest trading service, what you'd get for buying $100 and then selling it straight back. Nothing is actually bought.";
    if (s?.failure === "no-buy-route") {
      status = "bad";
      answer = "No. There's no way to even buy it.";
      detail = "Jupiter, which searches every Solana exchange, found nowhere to trade this token.";
    } else if (s?.failure === "no-sell-route") {
      status = "bad";
      answer = `No. You could buy $${s.usdIn} of it, but there's no way to sell it back.`;
      detail = "Being able to buy but not sell is how many scam tokens trap people.";
    } else if (s && s.roundTripLossPct !== null) {
      const loss = s.roundTripLossPct;
      status = loss >= LIMITS.roundTripBad ? "bad" : loss >= LIMITS.roundTripWarn ? "warn" : "ok";
      answer = `Yes. $${s.usdIn} in would come back as $${s.usdBack!.toFixed(2)}, losing ${loss < 0.1 ? "under 0.1%" : pct(loss)}.`;
      detail = `${detail} The loss is trading fees plus the price moving against you, both ways${loss >= LIMITS.roundTripWarn ? ". Losing more than 3% usually means very little money behind the token, or a hidden tax" : ""}. This test can't catch every trap, which is why the other checks matter too.`;
    }
    if (honeypot) {
      status = "bad";
      answer = "CoinGecko flags this token as a trap: people may not be able to sell it.";
    }
    checks.push({ id: "sell", flag: "hard to sell back", question: "Can you sell it back?", status, answer, detail, sources: honeypot ? ["CoinGecko", "Jupiter"] : ["Jupiter"] });
  }

  // 6. Liquidity
  {
    const p = x.pools;
    const liq = p ? totalLiquidity(p) : null;
    checks.push({
      id: "liquidity", flag: "little money behind it",
      question: "Is there real money behind it?",
      status: liq === null ? "unknown" : liq < LIMITS.liquidityBad ? "bad" : liq < LIMITS.liquidityWarn ? "warn" : "ok",
      answer: liq === null ? "Couldn't check." : p!.length === 0 ? "No. There's nowhere to trade it." : `${usd(liq)} is available to trade against${p!.length > 1 ? `, across ${p!.length} markets` : ""}.`,
      detail:
        liq === null
          ? ""
          : liq < LIMITS.liquidityWarn
            ? "With so little money behind it, even small sales crash the price, and whoever put the money in can pull it out (a \"rug pull\")."
            : `Plenty of money to buy and sell against. The biggest market is ${p![0]!.name} on ${p![0]!.dex}, with ${usd(p![0]!.reserveUsd)}.`,
      sources: ["CoinGecko"],
    });
  }

  // 7. Age
  {
    const times = (x.pools ?? []).map((p) => (p.createdAt ? Date.parse(p.createdAt) : NaN)).filter(Number.isFinite);
    const first = times.length ? Math.min(...times) : null;
    const hours = first === null ? null : (x.now - first) / 3_600_000;
    const ago = hours === null ? "" : hours < 1 ? "less than an hour" : hours < 48 ? `${Math.round(hours)} hour${Math.round(hours) === 1 ? "" : "s"}` : `${Math.round(hours / 24)} days`;
    checks.push({
      id: "age", flag: "brand new",
      question: "How long has it been trading?",
      status: hours === null ? "unknown" : hours < LIMITS.ageBadHours ? "bad" : hours < LIMITS.ageWarnHours ? "warn" : "ok",
      answer: hours === null ? "Couldn't tell." : `It started trading ${ago} ago.`,
      detail:
        hours !== null && hours < LIMITS.ageWarnHours
          ? "Most scams happen in a token's first days, before anyone can check its history."
          : "Age alone proves nothing, but an older token has a history you can look up.",
      sources: ["CoinGecko"],
    });
  }

  // 8. Holder concentration
  {
    const top10 = x.info?.top10Pct ?? (x.holders && x.holders.length >= 10 ? x.holders.slice(0, 10).reduce((s, h) => s + h.pct, 0) : null);
    const biggest = x.holders?.[0];
    checks.push({
      id: "holders", flag: "a few wallets own most of it",
      question: "Do a few wallets own most of it?",
      status: top10 === null ? "unknown" : top10 >= LIMITS.top10Bad ? issuerRisk : top10 >= LIMITS.top10Warn ? "warn" : "ok",
      answer:
        top10 === null
          ? "Couldn't check."
          : `The 10 biggest wallets hold ${pct(top10)}${x.info?.holderCount ? ` of ${x.info.holderCount.toLocaleString("en-US")} holders` : ""}.`,
      detail:
        top10 === null
          ? ""
          : `If a few big holders sell, the price falls hard.${biggest ? ` The biggest holds ${pct(biggest.pct)}${biggest.label ? ` (${biggest.label})` : ""}.` : ""} Some of these may be exchanges or trading pools, which isn't a risk by itself.${established && top10 >= LIMITS.top10Warn ? " For a token like this they're usually exchanges and the company behind it." : ""}`,
      sources: ["CoinGecko"],
    });
  }

  // 9. Creator holdings
  {
    const dev = x.info?.developerHoldingPct ?? null;
    checks.push({
      id: "creator", flag: "the creator holds a lot",
      question: "Does the creator still hold a lot?",
      status: dev === null ? "unknown" : dev >= LIMITS.devBad ? "bad" : dev >= LIMITS.devWarn ? "warn" : "ok",
      answer: dev === null ? "Unknown." : dev < 0.05 ? "No. The creator holds none of it." : `The creator holds ${pct(dev)} of all the tokens.`,
      detail: dev !== null && dev >= LIMITS.devWarn ? "A creator with a big pile can sell it on buyers at any moment." : "CoinGecko tracks the wallet that created the token.",
      sources: ["CoinGecko"],
    });
  }

  // 10. Selling pressure
  {
    const p = x.pools ?? [];
    const withTx = p.filter((q) => q.buys24h + q.sells24h > 0);
    const buyers = withTx.reduce((s, q) => s + q.buyers24h, 0);
    const sellers = withTx.reduce((s, q) => s + q.sellers24h, 0);
    const change = p.find((q) => q.priceChange24hPct !== null)?.priceChange24hPct ?? null;
    let status: Status = "unknown";
    let answer = "Couldn't check.";
    if (x.pools !== null) {
      if (withTx.length === 0) {
        status = "warn";
        answer = "Nobody has traded it in the last 24 hours.";
      } else {
        const drop = change !== null && change <= LIMITS.dropBad;
        const fall = change !== null && change <= LIMITS.dropWarn;
        const dumping = sellers >= 20 && sellers >= buyers * 2;
        status = drop ? "bad" : fall || dumping ? "warn" : "ok";
        const people = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;
        answer = `In the last day, ${people(sellers)} sold and ${buyers.toLocaleString("en-US")} bought${change !== null ? `; the price is ${change >= 0 ? "up" : "down"} ${pct(Math.abs(change))}` : ""}.`;
      }
    }
    checks.push({
      id: "pressure", flag: "heavy selling",
      question: "Is everyone selling?",
      status,
      answer,
      detail: status === "ok" ? "No sign of a rush to sell in the last day." : status === "unknown" ? "" : "When far more people sell than buy, or the price falls fast, early holders may be cashing out.",
      sources: ["CoinGecko"],
    });
  }

  return { checks, verdict: verdictOf(checks), established };
}

export function verdictOf(checks: Check[]): Verdict {
  const bad = checks.filter((c) => c.status === "bad");
  const warn = checks.filter((c) => c.status === "warn");
  const unknown = checks.filter((c) => c.status === "unknown");
  const list = (cs: Check[]) => cs.map((c) => c.flag).join(", ");
  if (bad.length) {
    const also = warn.length ? ` Also: ${list(warn)}.` : "";
    return { level: "high-risk", title: "High risk", summary: `${bad.length} serious warning${bad.length === 1 ? "" : "s"}: ${list(bad)}.${also}`, advice: ADVICE["high-risk"] };
  }
  if (unknown.length >= 4) {
    return { level: "not-enough-data", title: "Not enough data", summary: `${unknown.length} of ${checks.length} checks couldn't run.`, advice: ADVICE["not-enough-data"] };
  }
  if (warn.length) {
    return { level: "caution", title: "Be careful", summary: `${warn.length} thing${warn.length === 1 ? "" : "s"} to look at: ${list(warn)}.`, advice: ADVICE.caution };
  }
  return { level: "no-red-flags", title: "No red flags found", summary: "All ten checks passed. That isn't a guarantee.", advice: ADVICE["no-red-flags"] };
}
