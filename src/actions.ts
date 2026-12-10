// Solana Actions (Blinks), spec v2.4, plus verdict images and share pages.
//
// The Blink is read-only: it never asks for a signature. Its first card has a
// "paste a token address" box; pressing Check chains (type "post") to a card
// with the verdict image and summary, a box to check another token, and a
// link to the full report.

import type { ActionGetResponse, ActionPostResponse, ActionsJson, LinkedAction, NextAction } from "@solana/actions-spec";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { introSvg, reportSvg, toPng, type CardShape } from "./card.ts";
import type { Report, Service } from "./service.ts";
import { isSolanaAddress, UserFacingError } from "./sources/solana.ts";

const ACTION_VERSION = "2.4";
const SOLANA_MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";

/** CORS and protocol headers every Actions client (wallets, X, dial.to) expects. */
export const ACTIONS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,PUT,OPTIONS",
  "access-control-allow-headers": "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Action-Version, X-Blockchain-Ids",
  "access-control-expose-headers": "X-Action-Version, X-Blockchain-Ids",
  "x-action-version": ACTION_VERSION,
  "x-blockchain-ids": SOLANA_MAINNET,
};

const mintParam = z.string().trim().refine(isSolanaAddress, "That doesn't look like a Solana token address.");

/** Public origin, e.g. https://gutcheck-49qc.onrender.com (behind Render's proxy). */
export function originOf(req: FastifyRequest): string {
  const fixed = process.env.PUBLIC_URL?.trim() || process.env.RENDER_EXTERNAL_URL?.trim();
  if (fixed) return fixed.replace(/\/+$/, "");
  const proto = String(req.headers["x-forwarded-proto"] ?? req.protocol).split(",")[0]!.trim();
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "localhost").split(",")[0]!.trim();
  return `${proto}://${host}`;
}

const checkInput = (origin: string, label: string): LinkedAction => ({
  type: "post",
  label,
  href: `${origin}/api/actions/check?mint={mint}`,
  parameters: [{ type: "text", name: "mint", label: "Paste a token address (CA)", required: true, pattern: "^[1-9A-HJ-NP-Za-km-z]{32,44}$", patternDescription: "A Solana token address: a long code of letters and numbers" }],
});

/** One token's Blink card. */
export function reportAction(r: Report, origin: string): NextAction {
  const flagged = r.checks.filter((c) => c.status === "bad" || c.status === "warn");
  const passed = r.checks.filter((c) => c.status === "ok").length;
  const name = r.symbol || r.name;
  return {
    type: "action",
    icon: `${origin}/api/card/${r.mint}.png?shape=square&v=${encodeURIComponent(r.checkedAt.slice(0, 16))}`,
    title: `${r.verdict.title}: ${name}`,
    description: `${r.verdict.summary} ${r.verdict.advice} (${passed} of ${r.checks.length} checks passed${flagged.length ? `; flagged: ${flagged.map((c) => c.flag).join(", ")}` : ""}.) Data from CoinGecko, Solana and Jupiter. Not financial advice.`,
    label: "Check another token",
    links: {
      actions: [
        checkInput(origin, "Check another token"),
        { type: "external-link", label: "Open the full report", href: `${origin}/api/actions/open/${r.mint}` },
      ],
    },
  };
}

function introAction(origin: string): ActionGetResponse {
  return {
    type: "action",
    icon: `${origin}/api/card/intro.png?shape=square`,
    title: "GutCheck: check a Solana token before you buy it",
    description:
      "Paste any Solana token address. GutCheck answers ten questions in plain words (can more be made, can your tokens be frozen or taken, can you sell it back, is there real money behind it, who owns it) and gives a verdict. Nothing to sign. Data from CoinGecko, Solana and Jupiter.",
    label: "Check",
    links: { actions: [checkInput(origin, "Check")] },
  };
}

/** PNG cache: a card is the same for a few minutes, and Blinks fetch it often. */
const pngCache = new Map<string, { at: number; png: Buffer }>();
const PNG_TTL_MS = 5 * 60_000;

function cachedPng(key: string, make: () => string): Buffer {
  const hit = pngCache.get(key);
  if (hit && Date.now() - hit.at < PNG_TTL_MS) return hit.png;
  const png = toPng(make());
  if (pngCache.size > 500) pngCache.clear();
  pngCache.set(key, { at: Date.now(), png });
  return png;
}

const escAttr = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function registerActions(app: FastifyInstance, service: Service, indexHtml: string) {
  const sendActions = (reply: FastifyReply, body: unknown) => reply.headers(ACTIONS_HEADERS).send(body);
  const shape = (q: unknown): CardShape => ((q as { shape?: string })?.shape === "square" ? "square" : "wide");

  // Which page URLs are Blinks: the home page, and every share link /t/<mint>.
  app.get("/actions.json", async (_req, reply) => {
    const body: ActionsJson = {
      rules: [
        { pathPattern: "/t/*", apiPath: "/api/actions/check/*" },
        { pathPattern: "/", apiPath: "/api/actions/check" },
      ],
    };
    return sendActions(reply, body);
  });

  app.options("/actions.json", async (_req, reply) => reply.headers(ACTIONS_HEADERS).send());
  app.options("/api/actions/*", async (_req, reply) => reply.headers(ACTIONS_HEADERS).send());

  app.get("/api/actions/check", async (req, reply) => sendActions(reply, introAction(originOf(req))));

  app.get("/api/actions/check/:mint", async (req, reply) => {
    const { mint } = z.object({ mint: mintParam }).parse(req.params);
    const origin = originOf(req);
    try {
      return sendActions(reply, reportAction(await service.check(mint), origin));
    } catch (e) {
      const intro = introAction(origin);
      return sendActions(reply, { ...intro, error: { message: e instanceof UserFacingError ? e.message : "Couldn't check that token right now." } });
    }
  });

  // Check (from the first card or "Check another token"): chain to that token's card.
  app.post("/api/actions/check", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const q = req.query as { mint?: string };
    const body = (req.body ?? {}) as { data?: { mint?: string } };
    const raw = String(body.data?.mint ?? q.mint ?? "").trim();
    if (!isSolanaAddress(raw)) {
      return reply.status(400).headers(ACTIONS_HEADERS).send({ message: "That doesn't look like a Solana token address. It's a long code of letters and numbers." });
    }
    try {
      const r = await service.check(raw);
      const res: ActionPostResponse = { type: "post", message: `${r.verdict.title}: ${r.symbol || r.name}`, links: { next: { type: "inline", action: reportAction(r, originOf(req)) } } };
      return sendActions(reply, res);
    } catch (e) {
      const message = e instanceof UserFacingError ? e.message : "Couldn't check that token right now. Try again in a minute.";
      return reply.status(e instanceof UserFacingError && e.statusCode < 500 ? 400 : 502).headers(ACTIONS_HEADERS).send({ message });
    }
  });

  // "Open the full report".
  app.post("/api/actions/open/:mint", async (req, reply) => {
    const { mint } = z.object({ mint: mintParam }).parse(req.params);
    const res: ActionPostResponse = { type: "external-link", externalLink: `${originOf(req)}/t/${mint}` };
    return sendActions(reply, res);
  });

  // Verdict images.
  app.get("/api/card/intro.png", async (req, reply) => {
    const s = shape(req.query);
    return reply.headers({ ...ACTIONS_HEADERS, "content-type": "image/png", "cache-control": "public, max-age=86400" }).send(cachedPng(`intro:${s}`, () => introSvg(s)));
  });
  app.get("/api/card/:file", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    const { file } = z.object({ file: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}\.png$/, "Unknown image") }).parse(req.params);
    const mint = file.slice(0, -4);
    const s = shape(req.query);
    const r = await service.check(mint);
    return reply
      .headers({ ...ACTIONS_HEADERS, "content-type": "image/png", "cache-control": "public, max-age=300" })
      .send(cachedPng(`${mint}:${s}:${r.verdict.level}:${r.checks.map((c) => c.status[0]).join("")}`, () => reportSvg(r, s)));
  });

  // Pages, with link-preview tags so a shared link shows the verdict.
  const page = (req: FastifyRequest, meta: { title: string; description: string; image: string; url: string }) => {
    const tags = [
      `<meta property="og:type" content="website" />`,
      `<meta property="og:site_name" content="GutCheck" />`,
      `<meta property="og:title" content="${escAttr(meta.title)}" />`,
      `<meta property="og:description" content="${escAttr(meta.description)}" />`,
      `<meta property="og:image" content="${escAttr(meta.image)}" />`,
      `<meta property="og:image:width" content="1200" />`,
      `<meta property="og:image:height" content="630" />`,
      `<meta property="og:url" content="${escAttr(meta.url)}" />`,
      `<meta name="twitter:card" content="summary_large_image" />`,
      `<meta name="twitter:title" content="${escAttr(meta.title)}" />`,
      `<meta name="twitter:description" content="${escAttr(meta.description)}" />`,
      `<meta name="twitter:image" content="${escAttr(meta.image)}" />`,
    ].join("\n  ");
    void req;
    return indexHtml.replace("</head>", `  ${tags}\n</head>`);
  };

  app.get("/", async (req, reply) => {
    const origin = originOf(req);
    return reply.type("text/html; charset=utf-8").send(
      page(req, {
        title: "GutCheck: check a Solana token before you buy it",
        description: "Paste any Solana token. Ten plain answers and a verdict in seconds: can it be minted, frozen or taken, can you sell it back, and who owns it.",
        image: `${origin}/api/card/intro.png`,
        url: `${origin}/`,
      }),
    );
  });

  // The Blink viewer: a minimal Actions client for GutCheck's own Blink.
  const blinkHtml = loadPage("blink.html");
  app.get("/blink", async (req, reply) => {
    const origin = originOf(req);
    const mint = (req.query as { t?: string }).t;
    const image = mint && isSolanaAddress(mint) ? `${origin}/api/card/${mint}.png` : `${origin}/api/card/intro.png`;
    return reply.type("text/html; charset=utf-8").send(
      blinkHtml.replace("</head>", `  <meta property="og:title" content="GutCheck as a Solana Blink" />\n  <meta property="og:image" content="${escAttr(image)}" />\n  <meta name="twitter:card" content="summary_large_image" />\n</head>`),
    );
  });

  app.get("/t/:mint", async (req, reply) => {
    const { mint } = z.object({ mint: mintParam }).parse(req.params);
    const origin = originOf(req);
    let title = "GutCheck token check";
    let description = "Check a Solana token before you buy it.";
    try {
      const r = await service.check(mint);
      title = `${r.verdict.title}: ${r.symbol || r.name} | GutCheck`;
      description = `${r.verdict.summary} ${r.verdict.advice}`;
    } catch {
      // Still serve the page; the app shows the error.
    }
    return reply.type("text/html; charset=utf-8").send(page(req, { title, description, image: `${origin}/api/card/${mint}.png`, url: `${origin}/t/${mint}` }));
  });
}

export function loadPage(name: string): string {
  return readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8");
}

export function loadIndexHtml(): string {
  return readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
}
