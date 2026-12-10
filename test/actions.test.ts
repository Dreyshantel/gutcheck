import { describe, expect, it } from "vitest";
import { buildApp } from "../src/server.ts";
import { drawable, introSvg, reportSvg, toPng, wrap } from "../src/card.ts";
import { evaluate } from "../src/core/checks.ts";
import { loadConfig } from "../src/config.ts";
import type { Report, Service } from "../src/service.ts";

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const NOW = Date.parse("2026-12-10T12:00:00Z");

function fakeReport(): Report {
  const { checks, verdict, established } = evaluate({
    info: null,
    mint: { program: "spl-token", decimals: 6, supply: 1e9, mintAuthority: "A", freezeAuthority: null, permanentDelegate: null, transferFeeBps: 0, transferFeeAuthority: null, transferHookProgram: null, transferHookAuthority: null, nonTransferable: false, defaultFrozen: false },
    pools: [],
    holders: [],
    sell: null,
    now: NOW,
  });
  return {
    mint: MINT, name: "Test Token 🚀", symbol: "TEST", imageUrl: null, priceUsd: null, liquidityUsd: 0, gtScore: null,
    coingeckoUrl: "", established, verdict, checks, topPools: [], topHolders: [], missing: [], checkedAt: new Date(NOW).toISOString(),
  };
}

// The HTTP layer with a stub service: no network.
async function app() {
  const stub = { check: async (m: string) => ({ ...fakeReport(), mint: m }), status: () => ({}), suggestions: async () => ({}), resolve: async () => ({}), scanWallet: async () => ({}) };
  void loadConfig;
  return buildApp(stub as unknown as Service);
}

describe("Solana Actions (Blink)", () => {
  it("serves actions.json mapping share links and the home page to the Actions API, with CORS", async () => {
    const res = await (await app()).inject({ method: "GET", url: "/actions.json" });
    expect(res.headers["access-control-allow-origin"]).toBe("*");
    expect(res.json()).toEqual({
      rules: [
        { pathPattern: "/t/*", apiPath: "/api/actions/check/*" },
        { pathPattern: "/", apiPath: "/api/actions/check" },
      ],
    });
  });

  it("GET returns a v2.4 action with a token-address input and the protocol headers", async () => {
    const res = await (await app()).inject({ method: "GET", url: "/api/actions/check", headers: { host: "gc.test", "x-forwarded-proto": "https" } });
    expect(res.headers["x-action-version"]).toBe("2.4");
    expect(res.headers["x-blockchain-ids"]).toBe("solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp");
    const body = res.json();
    expect(body).toMatchObject({ type: "action", label: "Check", icon: "https://gc.test/api/card/intro.png?shape=square" });
    expect(body.links.actions[0]).toMatchObject({ type: "post", href: "https://gc.test/api/actions/check?mint={mint}", parameters: [{ name: "mint", required: true }] });
  });

  it("POST chains to the token's verdict card without asking for a signature", async () => {
    const res = await (await app()).inject({
      method: "POST",
      url: "/api/actions/check?mint=x",
      headers: { host: "gc.test", "x-forwarded-proto": "https" },
      payload: { account: "86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY", data: { mint: MINT } },
    });
    const body = res.json();
    expect(body.type).toBe("post");
    expect(body).not.toHaveProperty("transaction");
    const next = body.links.next;
    expect(next.type).toBe("inline");
    expect(next.action.title).toBe("High risk: TEST");
    expect(next.action.icon).toMatch(new RegExp(`^https://gc.test/api/card/${MINT}\\.png\\?shape=square`));
    expect(next.action.links.actions.map((a: { type: string }) => a.type)).toEqual(["post", "external-link"]);
  });

  it("POST with a bad address answers 400 with a plain message", async () => {
    const res = await (await app()).inject({ method: "POST", url: "/api/actions/check", payload: { account: "x", data: { mint: "not-an-address" } } });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toMatch(/doesn't look like a Solana token address/);
  });

  it("'Open the full report' returns an external link to the share page", async () => {
    const res = await (await app()).inject({ method: "POST", url: `/api/actions/open/${MINT}`, headers: { host: "gc.test", "x-forwarded-proto": "https" }, payload: { account: "x" } });
    expect(res.json()).toEqual({ type: "external-link", externalLink: `https://gc.test/t/${MINT}` });
  });
});

describe("share pages and images", () => {
  it("a share link carries link-preview tags with the verdict", async () => {
    const res = await (await app()).inject({ method: "GET", url: `/t/${MINT}`, headers: { host: "gc.test", "x-forwarded-proto": "https" } });
    expect(res.headers["content-type"]).toMatch(/text\/html/);
    expect(res.body).toContain(`<meta property="og:title" content="High risk: TEST | GutCheck" />`);
    expect(res.body).toContain(`<meta property="og:image" content="https://gc.test/api/card/${MINT}.png" />`);
    expect(res.body).toContain(`<meta name="twitter:card" content="summary_large_image" />`);
  });

  it("verdict cards render to PNG at the right sizes", async () => {
    const res = await (await app()).inject({ method: "GET", url: `/api/card/${MINT}.png` });
    expect(res.headers["content-type"]).toBe("image/png");
    const png = res.rawPayload;
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
    const square = toPng(reportSvg(fakeReport(), "square"));
    expect(square.readUInt32BE(16)).toBe(1000);
    expect(toPng(introSvg("wide")).readUInt32BE(20)).toBe(630);
  });

  it("drops characters the font can't draw and wraps text", () => {
    expect(drawable("Test Token 🚀", 30)).toBe("Test Token");
    expect(drawable("A very long token name indeed", 10)).toBe("A very lo…");
    expect(wrap("one two three four five", 9, 2)).toEqual(["one two", "three…"]);
  });
});
