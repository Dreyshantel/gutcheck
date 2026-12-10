// Solana RPC: a mint's on-chain settings (who can mint, freeze or move
// holders' tokens, transfer fees) read live, and a wallet's token balances.

import { fetchJson, HttpError } from "../http.ts";

/** An error whose message is safe and useful to show the user. */
export class UserFacingError extends Error {
  constructor(
    message: string,
    readonly statusCode = 503,
  ) {
    super(message);
  }
}

const BUSY =
  "The Solana RPC is busy (rate limited). Try again in a minute; the site owner can set SOLANA_RPC_URL to a dedicated RPC such as Helius.";

const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isSolanaAddress(s: string): boolean {
  return BASE58.test(s);
}

interface TokenAccountsResult {
  value: {
    account: {
      data: { parsed: { info: { mint: string; tokenAmount: { uiAmount: number | null } } } };
    };
  }[];
}

interface RpcResponse<T> {
  result?: T;
  error?: { code?: number; message: string };
}

/** One JSON-RPC call, with errors turned into messages a user can act on. */
async function rpc<T>(rpcUrl: string, method: string, params: unknown[], ttl: number): Promise<T> {
  let res: RpcResponse<T>;
  try {
    res = await fetchJson<RpcResponse<T>>(rpcUrl, {
      method: "POST",
      ttl,
      body: { jsonrpc: "2.0", id: 1, method, params },
    });
  } catch (err) {
    if (err instanceof HttpError && err.status === 429) throw new UserFacingError(BUSY);
    throw new UserFacingError("Couldn't reach the Solana RPC. Try again in a minute.");
  }
  if (res.error) {
    if (res.error.code === 429 || /too many/i.test(res.error.message)) throw new UserFacingError(BUSY);
    throw new UserFacingError(`Solana RPC error: ${res.error.message.slice(0, 160)}`);
  }
  return res.result as T;
}

/**
 * Mint -> balance (UI units) for every non-zero token account the wallet owns.
 * `ttl` 0 reads fresh balances (before a trade).
 */
export async function walletBalances(rpcUrl: string, owner: string, ttl = 30): Promise<Map<string, number>> {
  if (!isSolanaAddress(owner)) throw new UserFacingError("Not a valid Solana address", 400);
  const out = new Map<string, number>();
  for (const programId of [TOKEN_2022_PROGRAM, TOKEN_PROGRAM]) {
    const res = await rpc<TokenAccountsResult>(
      rpcUrl,
      "getTokenAccountsByOwner",
      [owner, { programId }, { encoding: "jsonParsed", commitment: "confirmed" }],
      ttl,
    );
    for (const acc of res?.value ?? []) {
      const info = acc.account.data.parsed.info;
      const amt = info.tokenAmount.uiAmount ?? 0;
      if (amt > 0) out.set(info.mint, (out.get(info.mint) ?? 0) + amt);
    }
  }
  return out;
}

export interface MintState {
  program: "spl-token" | "token-2022";
  decimals: number;
  supply: number;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  /** Token-2022: someone who can move or burn tokens in any holder's account. */
  permanentDelegate: string | null;
  /** Token-2022: current transfer fee in basis points, and who can change it. */
  transferFeeBps: number;
  transferFeeAuthority: string | null;
  /** Token-2022: a program that runs on every transfer (can block transfers). */
  transferHookProgram: string | null;
  transferHookAuthority: string | null;
  /** Token-2022: transfers are disabled. */
  nonTransferable: boolean;
  /** Token-2022: new token accounts start frozen. */
  defaultFrozen: boolean;
}

interface ParsedMint {
  value: {
    owner: string;
    data: { parsed?: { type?: string; info?: Record<string, unknown> }; program?: string };
  } | null;
}

/** Read a mint account live. Null if the address isn't a token mint. */
export async function mintState(rpcUrl: string, mint: string): Promise<MintState | null> {
  if (!isSolanaAddress(mint)) throw new UserFacingError("Not a valid Solana address", 400);
  const res = await rpc<ParsedMint>(rpcUrl, "getAccountInfo", [mint, { encoding: "jsonParsed", commitment: "confirmed" }], 60);
  return parseMint(res?.value ?? null);
}

export function parseMint(value: ParsedMint["value"]): MintState | null {
  if (!value || (value.owner !== TOKEN_PROGRAM && value.owner !== TOKEN_2022_PROGRAM)) return null;
  const parsed = value.data.parsed;
  if (parsed?.type !== "mint" || !parsed.info) return null;
  const info = parsed.info;
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  const ext = new Map<string, Record<string, unknown>>();
  for (const e of (info.extensions as { extension: string; state?: Record<string, unknown> }[] | undefined) ?? []) {
    ext.set(e.extension, e.state ?? {});
  }
  const fee = ext.get("transferFeeConfig");
  const newer = (fee?.newerTransferFee ?? {}) as Record<string, unknown>;
  const decimals = Number(info.decimals ?? 0);
  return {
    program: value.owner === TOKEN_2022_PROGRAM ? "token-2022" : "spl-token",
    decimals,
    supply: Number(info.supply ?? 0) / 10 ** decimals,
    mintAuthority: str(info.mintAuthority),
    freezeAuthority: str(info.freezeAuthority),
    permanentDelegate: str(ext.get("permanentDelegate")?.delegate),
    transferFeeBps: Number(newer.transferFeeBasisPoints ?? 0) || 0,
    transferFeeAuthority: str(fee?.transferFeeConfigAuthority),
    transferHookProgram: str(ext.get("transferHook")?.programId),
    transferHookAuthority: str(ext.get("transferHook")?.authority),
    nonTransferable: ext.has("nonTransferable"),
    defaultFrozen: ext.get("defaultAccountState")?.accountState === "frozen",
  };
}
