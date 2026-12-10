import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearCache } from "../src/http.ts";
import { sellTest, USDC_MINT } from "../src/sources/jupiter.ts";

const MINT = "TokenMint1111111111111111111111111111111111";

beforeEach(() => clearCache());
afterEach(() => vi.unstubAllGlobals());

function stubJupiter(sellAnswer: "ok" | "no-route") {
  const calls: URL[] = [];
  vi.stubGlobal("fetch", async (input: string) => {
    const u = new URL(input);
    calls.push(u);
    const buying = u.searchParams.get("inputMint") === USDC_MINT;
    if (buying) {
      return Response.json({ inAmount: "100000000", outAmount: "5000000000", priceImpactPct: "0.001", routePlan: [{ swapInfo: { label: "Raydium" } }] });
    }
    if (sellAnswer === "no-route") return new Response('{"error":"Could not find any route"}', { status: 400 });
    return Response.json({ inAmount: u.searchParams.get("amount"), outAmount: "93500000", priceImpactPct: "0.02", routePlan: [{ swapInfo: { label: "Meteora DLMM" } }] });
  });
  return calls;
}

describe("sell test", () => {
  it("buys $100 of quotes, sells exactly the tokens received, and reports the round-trip loss", async () => {
    const calls = stubJupiter("ok");
    const r = await sellTest(MINT, 100);
    expect(calls[1]!.searchParams.get("amount")).toBe("5000000000");
    expect(r).toMatchObject({ usdBack: 93.5, buyRoute: ["Raydium"], sellRoute: ["Meteora DLMM"], failure: null });
    expect(r.roundTripLossPct).toBeCloseTo(6.5);
  });

  it("reports a missing sell route instead of failing", async () => {
    stubJupiter("no-route");
    const r = await sellTest(MINT, 100);
    expect(r).toMatchObject({ failure: "no-sell-route", usdBack: null, roundTripLossPct: null });
  });
});
