# GutCheck

**Check a Solana token before you buy it.** Paste a token address (or type a name) and get a plain-language verdict in a few seconds: can more be minted, can your tokens be frozen or taken, can you actually sell it back, how much money is in its pools, how old it is, who owns it, and whether everyone is selling.

Or connect your wallet and GutCheck checks every token you already hold, riskiest first. Most wallets are full of scam airdrops, and GutCheck tells you which ones not to touch.

It also works where people find tokens: every check is a **Solana Blink**, so it can run inside X and Blink-aware wallets, and every result has a share link whose preview shows the verdict.

Built for the CoinGecko API × Superteam **Long Tail** hackathon, Consumer Apps track.

- **Live app:** https://gutcheck-49qc.onrender.com
- **Demo video (2:34):** https://youtu.be/9ufuaLUNsIc

![A token check: verdict and the ten checks](docs/check.jpg)
![Wallet scan: every token in a wallet, riskiest first](docs/wallet.jpg)

## Who it's for

Anyone about to buy a Solana token they found on X, Telegram or a trending list, who wants a straight answer to "is this a trap?" without reading ten tabs of explorers and charts. The hard data work happens on the server; the user sees ten questions with plain answers and a single verdict.

**Made for people new to crypto.** No jargon in the answers ("Can your tokens be frozen? Yes. Someone can lock the tokens in your wallet."), a "What's a token address, and where do I find it?" helper under the search box, search by name for people without an address, a plain "what this means for you" line under every verdict, and nothing to sign or connect to run a check.

## The ten checks

| Question | How it's answered | Serious when |
|---|---|---|
| Can anyone create more of it? | Mint authority, **read live from the Solana mint account** | Someone can still mint |
| Can your tokens be frozen? | Freeze authority (and Token-2022 default-frozen accounts), live from Solana | Someone can freeze holders |
| Can someone take tokens out of your wallet? | Token-2022 permanent delegate, live from Solana | A delegate is set |
| Are there hidden fees or rules on transfers? | Token-2022 transfer fee, fee authority, transfer hook, non-transferable flag | Fee ≥ 5%, a transfer program, or transfers disabled |
| Can you sell it back? | **Jupiter sell test**: a quote to buy $100, then a quote to sell exactly those tokens back. No trade is made. Plus CoinGecko's honeypot flag | No sell route, ≥ 10% round-trip loss, or flagged honeypot |
| How much money is in its trading pools? | Sum of pool reserves from CoinGecko | Under $10K (warning under $100K) |
| How long has it been trading? | Oldest pool's creation time from CoinGecko | Under 24 hours (warning under 7 days) |
| Do a few wallets own most of it? | Top-10 holder share and top holders from CoinGecko | 80%+ (warning 50%+) |
| Does the creator still hold a lot? | Creator wallet's share from CoinGecko | 20%+ (warning 5%+) |
| Is everyone selling? | 24h buyers vs sellers and price change across pools, from CoinGecko | Price down 50%+ (warning: down 25%+ or sellers ≥ 2× buyers) |

**Verdict:** any serious warning → **High risk**; any warning → **Be careful**; four or more checks that couldn't run → **Not enough data**; otherwise **No red flags found** (never "safe": a clean result isn't a guarantee). Each verdict comes with one line on what it means for the buyer, e.g. *"Read the warnings below before you buy, and start with a small amount."*

**Established tokens.** Stablecoins and tokenized assets keep mint and freeze authority on purpose (USDC, PYUSD, xStocks), and their biggest holders are exchanges. When a token is listed on CoinGecko *and* is either verified there or has at least $1M in pools, those issuer controls and holder concentration are shown as warnings with an explanation, not as serious warnings. Everything else is unchanged.

Every threshold lives in one place, [`src/core/checks.ts`](src/core/checks.ts) (`LIMITS`), and is unit-tested.

## How CoinGecko API is used

GutCheck is built on CoinGecko's onchain API for Solana. Every market check comes from it:

| Endpoint | Used for |
|---|---|
| `GET /onchain/networks/solana/tokens/{address}/info` | Name, symbol, image, CoinGecko listing, trust score, **mint and freeze authority, honeypot flag, holder count, top-10 share and creator holdings** |
| `GET /onchain/networks/solana/tokens/{address}/top_holders` | The biggest holders, with labels, shown under each report |
| `GET /onchain/networks/solana/tokens/{address}/pools` | Liquidity, pool age, 24h buyers and sellers, price change, and the biggest pools |
| `GET /onchain/search/pools?network=solana` | Finding a token by name or ticker |
| `GET /onchain/simple/networks/solana/token_price/{addresses}` | Valuing a wallet's tokens in batches of 30, so the scan checks the most valuable ones first |
| `GET /onchain/networks/solana/trending_pools` and `/new_pools` | "Trending" and "Just launched" suggestions on the home page |

CoinGecko's mint and freeze fields are used as a fallback; when the Solana RPC answers, the live chain reading wins (see below). Responses are cached briefly (1 to 10 minutes) so a busy page costs few API calls. CoinGecko is credited next to the data it provides, following the [attribution guide](https://brand.coingecko.com/resources/attribution-guide).

Without an API key the app runs on GeckoTerminal, CoinGecko's public onchain API; only the top-holders list needs a key.

## How Solana is used

- **Live mint checks.** For every token, GutCheck reads the mint account straight from Solana RPC (`getAccountInfo`, `jsonParsed`): mint authority, freeze authority, supply, and the Token-2022 extensions that can hurt a buyer: permanent delegate, transfer fee and fee authority, transfer hook, non-transferable, and default-frozen accounts. These are fresher than any indexed data.
- **Sell test through Jupiter.** Jupiter routes across Solana's DEXes (Raydium, Orca, Meteora, Pump and more). GutCheck asks it for a $100 buy quote and then a quote to sell exactly those tokens back, which shows whether there is a way out and what it costs. No trade is made.
- **Wallet scan.** Connect Phantom, Solflare or Backpack (or paste any address). GutCheck reads every token account the wallet owns, from both the classic SPL Token and Token-2022 programs (`getTokenAccountsByOwner`), values them with CoinGecko prices, and checks the 20 most valuable. It is read-only: GutCheck never asks for a signature, and never holds keys or funds.
- **Solana Actions and Blinks** (spec v2.4). [`/actions.json`](https://gutcheck-49qc.onrender.com/actions.json) maps the home page and every share link `/t/<token>` to the Actions API, so a GutCheck link becomes a Blink in X and Blink-aware wallets. The first card has a "paste a token address" box; pressing **Check** chains (a `post` action, no transaction) to a card with the verdict image, the summary, a box to check another token and a link to the full report. Try it at [**/blink**](https://gutcheck-49qc.onrender.com/blink): Dialect's public Blink viewer (dial.to) is paused and the Blinks Inspector (blinks.xyz) is offline, so GutCheck ships its own small Blink viewer ([`public/blink.js`](public/blink.js)). It runs exactly the requests a Blink client makes: `GET /actions.json`, `GET` the action, `POST` the input, then follows the chained `next` action, with a log of every request and response.

![The GutCheck Blink's verdict card](docs/blink.png)

## Run it

Needs Node 22 or newer.

```bash
git clone https://github.com/Dreyshantel/gutcheck.git
cd gutcheck
npm install
cp .env.example .env      # optional: add a CoinGecko API key and a Solana RPC URL
npm start                 # http://localhost:3300
```

It runs with no keys at all (keyless CoinGecko and the public Solana RPC), with lower rate limits and no top-holders list.

```bash
npm test                  # 37 unit tests: every check and threshold, verdicts, mint parsing, the sell test, the Blink, share pages, images
npm run typecheck
```

### Settings

| Variable | Default | What it does |
|---|---|---|
| `COINGECKO_API_KEY` | (empty) | CoinGecko API key. Empty: keyless GeckoTerminal. |
| `COINGECKO_PLAN` | `pro` | `pro` for Analyst and other paid keys, `demo` for a free Demo key. |
| `SOLANA_RPC_URL` | public mainnet RPC | Any Solana mainnet RPC; a free Helius URL is recommended for a hosted site. |
| `SELL_TEST_USD` | `100` | Size of the buy-then-sell quote. |
| `KEEP_AWAKE_UNTIL` | `2026-12-23T23:59:59Z` | On Render, the app requests its own `/api/health` every 10 minutes so the free instance doesn't sleep, until this date (or `never`, or `off`). |
| `PUBLIC_URL` | (auto) | Public address used in Blink and preview links. Set automatically on Render; otherwise taken from the request. |
| `PORT` | `3300` | HTTP port. |

### Deploy

[`render.yaml`](render.yaml) is a Render Blueprint: New → Blueprint → pick the repo, then fill in `COINGECKO_API_KEY` and `SOLANA_RPC_URL`.

## API

| Route | Returns |
|---|---|
| `GET /api/check/{mint}` | The full report: verdict, ten checks with sources, top pools and holders |
| `GET /api/resolve?q=` | A mint for an address, or matching tokens for a name or ticker |
| `GET /api/wallet/{address}` | Wallet scan: the most valuable tokens, checked, riskiest first |
| `GET /api/suggestions` | Trending and just-launched tokens |
| `GET /actions.json` | Solana Actions rules: which page URLs are Blinks |
| `GET`, `POST /api/actions/check[/{mint}]` | The Blink: intro card, and the verdict card for a token |
| `GET /api/card/{mint}.png` | The verdict as an image (1200×630, or `?shape=square` 1000×1000) |
| `GET /t/{mint}` | Share page: the report, with link-preview tags showing the verdict |
| `GET /blink[?t={mint}]` | GutCheck's Blink in a minimal Actions client |
| `GET /api/status` | Which CoinGecko plan and Solana RPC are in use |

## Project layout

```
src/core/checks.ts       the ten checks, thresholds and verdict (pure, unit-tested)
src/sources/coingecko.ts CoinGecko onchain API: token info, holders, pools, search, prices
src/sources/solana.ts    Solana RPC: live mint account and Token-2022 extensions, wallet tokens
src/sources/jupiter.ts   Jupiter buy-then-sell quote test
src/service.ts           runs the sources in parallel and builds reports and wallet scans
src/actions.ts           Solana Actions (Blink), share pages with link previews
src/card.ts              verdict images (SVG drawn, rendered to PNG with resvg and the bundled Inter font)
src/server.ts            HTTP routes, input checks and rate limits
public/                  the web page (no build step)
test/                    Vitest unit tests
```

## Limits

- A quote-based sell test can't catch every trap: a token can quote fine and still block your sell on chain. That's why the on-chain checks sit next to it, and why the verdict never says "safe".
- Top-holder lists include pools, exchanges and burn addresses, so a high top-10 share isn't always a risk; the detail text says so.
- The wallet scan checks up to 20 tokens per wallet (the most valuable ones). Stablecoins and wrapped SOL are skipped.
- Token values are shown only when the token's pools hold at least $10K, because a price from an empty pool can value dust at millions.
- X shows Blinks only for sites registered with Dialect's Actions registry; until then a GutCheck link on X shows the verdict as a normal link preview, and the Blink runs in GutCheck's own viewer at `/blink` and in Blink-aware clients.

## Built during the hackathon

GutCheck is a new project, started on 10 December 2026 in a new repository. All of its code was written during the hackathon.

## Licence

MIT. Information only, not financial advice.
