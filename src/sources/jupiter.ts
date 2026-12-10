// Jupiter (Solana's swap aggregator): the "can you sell it back?" test.
// We ask for a quote to buy a small USD amount of the token with USDC, then a
// quote to sell exactly those tokens back. No trade happens: these are quotes.

import { fetchJson, HttpError } from "../http.ts";

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const USDC_DECIMALS = 6;
const QUOTE_URL = "https://lite-api.jup.ag/swap/v1/quote";
const SLIPPAGE_BPS = 100;

interface JupQuote {
  inAmount: string;
  outAmount: string;
  priceImpactPct: string;
  routePlan: { swapInfo: { label?: string } }[];
}

export interface SellTest {
  usdIn: number;
  /** USDC you'd get back after buying then immediately selling. */
  usdBack: number | null;
  /** Share of the money lost on the round trip, %. Null if no sell route. */
  roundTripLossPct: number | null;
  buyRoute: string[];
  sellRoute: string[];
  /** Why the test couldn't finish, in plain words. */
  failure: "no-buy-route" | "no-sell-route" | null;
}

async function quote(inputMint: string, outputMint: string, amount: bigint): Promise<JupQuote | null> {
  const q = new URLSearchParams({
    inputMint,
    outputMint,
    amount: amount.toString(),
    slippageBps: String(SLIPPAGE_BPS),
    swapMode: "ExactIn",
  });
  try {
    const res = await fetchJson<JupQuote>(`${QUOTE_URL}?${q}`, { ttl: 30, retries: 1 });
    return Number(res.outAmount) > 0 ? res : null;
  } catch (e) {
    // Jupiter answers 400 when there is no route (e.g. "Could not find any route").
    if (e instanceof HttpError && e.status === 400) return null;
    throw e;
  }
}

const labels = (q: JupQuote) => [...new Set(q.routePlan.map((r) => r.swapInfo.label ?? "unknown"))];

export async function sellTest(mint: string, usd: number): Promise<SellTest> {
  const usdcIn = BigInt(Math.round(usd * 10 ** USDC_DECIMALS));
  const buy = await quote(USDC_MINT, mint, usdcIn);
  if (!buy) return { usdIn: usd, usdBack: null, roundTripLossPct: null, buyRoute: [], sellRoute: [], failure: "no-buy-route" };
  const sell = await quote(mint, USDC_MINT, BigInt(buy.outAmount));
  if (!sell) {
    return { usdIn: usd, usdBack: null, roundTripLossPct: null, buyRoute: labels(buy), sellRoute: [], failure: "no-sell-route" };
  }
  const usdBack = Number(sell.outAmount) / 10 ** USDC_DECIMALS;
  return {
    usdIn: usd,
    usdBack,
    roundTripLossPct: Math.max(0, (1 - usdBack / usd) * 100),
    buyRoute: labels(buy),
    sellRoute: labels(sell),
    failure: null,
  };
}
