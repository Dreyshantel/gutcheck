import { describe, expect, it } from "vitest";
import { parseMint } from "../src/sources/solana.ts";

const T22 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const SPL = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

describe("parseMint", () => {
  it("reads a classic SPL mint with renounced authorities", () => {
    const m = parseMint({ owner: SPL, data: { parsed: { type: "mint", info: { decimals: 5, supply: "8800000000000000", mintAuthority: null, freezeAuthority: null } } } });
    expect(m).toMatchObject({ program: "spl-token", decimals: 5, supply: 88_000_000_000, mintAuthority: null, permanentDelegate: null, transferFeeBps: 0 });
  });

  it("reads Token-2022 extensions (shape from a real PYUSD response)", () => {
    const m = parseMint({
      owner: T22,
      data: {
        parsed: {
          type: "mint",
          info: {
            decimals: 6,
            supply: "1000000",
            mintAuthority: "MintAuth",
            freezeAuthority: "FreezeAuth",
            extensions: [
              { extension: "permanentDelegate", state: { delegate: "Deleg" } },
              { extension: "transferFeeConfig", state: { newerTransferFee: { transferFeeBasisPoints: 25 }, transferFeeConfigAuthority: "FeeAuth" } },
              { extension: "transferHook", state: { authority: "HookAuth", programId: null } },
              { extension: "defaultAccountState", state: { accountState: "frozen" } },
            ],
          },
        },
      },
    });
    expect(m).toMatchObject({
      program: "token-2022",
      mintAuthority: "MintAuth",
      freezeAuthority: "FreezeAuth",
      permanentDelegate: "Deleg",
      transferFeeBps: 25,
      transferFeeAuthority: "FeeAuth",
      transferHookProgram: null,
      transferHookAuthority: "HookAuth",
      defaultFrozen: true,
      nonTransferable: false,
    });
  });

  it("rejects accounts that aren't mints", () => {
    expect(parseMint(null)).toBeNull();
    expect(parseMint({ owner: "11111111111111111111111111111111", data: {} })).toBeNull();
    expect(parseMint({ owner: SPL, data: { parsed: { type: "account", info: {} } } })).toBeNull();
  });
});
