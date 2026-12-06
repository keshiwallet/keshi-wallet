import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { Bridge, WPRL_CONTRACT } from "../src/core/bridge";
import { ethActivityOf, symbolOf } from "../src/core/ethActivity";

// 1.0.8: PearlBridge renamed its token WPEARL (December 2026). Same contract, same API.
const app = fs.readFileSync(new URL("../src/ui/app.tsx", import.meta.url), "utf8");
const USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
const FAKE = "0x1111111111111111111111111111111111111111";
const ME = "0x9858EfFD232B4033E47d90003D41EC34EcaEda94";
const OTHER = "0x3f1aB2C3d4E5F60718293A4b5C6d7E8F9A0b9a2c";

describe("the token's name", () => {
  it("is WPEARL on every screen, and the old ticker is gone from what is shown", () => {
    for (const f of ["../src/ui/app.tsx", "../src/ui/extras.tsx", "../src/ui/zh.ts", "../src/ui/zhMore.ts", "../src/core/zhNotify.ts", "../src/ui/store.ts"]) {
      const s = fs.readFileSync(new URL(f, import.meta.url), "utf8").replace('o.what.replace(/\\bwPRL\\b/g, "WPEARL")', "");
      expect(s, f).not.toContain("wPRL");
    }
    expect(app).toContain('symbol: "WPEARL", decimals: 8');
  });
  it("is given to the real contract whatever the explorer calls it", () => {
    for (const symbol of ["wPRL", "WPRL", "WPEARL", "anything"]) expect(symbolOf({ token: { address: WPRL_CONTRACT, symbol } })).toBe("WPEARL");
    expect(symbolOf({ token: { address: USDT.toLowerCase(), symbol: "Tether" } })).toBe("USDT");
  });
  it("is refused to another contract that wears it", () => {
    for (const symbol of ["WPEARL", "wPRL", "wprl", "PRL", "PEARL", "ETH", "WETH", "USDT", "usdc", " USDT "]) {
      const got = symbolOf({ token: { address: FAKE, symbol } });
      expect(got.endsWith("?"), symbol).toBe(true);
      expect(["WPEARL", "PRL", "ETH", "WETH", "USDT", "USDC"]).not.toContain(got);
    }
    expect(symbolOf({ token: { address: FAKE, symbol: "DOGE" } })).toBe("DOGE");
  });
  it("never adds a look-alike to the real asset in the same transaction", () => {
    const leg = (address: string, symbol: string, value: string) => ({ transaction_hash: "0xa", timestamp: new Date(1_760_000_000_000).toISOString(), from: { hash: OTHER }, to: { hash: ME }, total: { value, decimals: "8" }, token: { address, symbol, decimals: "8" } });
    const [a] = ethActivityOf(ME, [], [leg(WPRL_CONTRACT, "WPEARL", "100"), leg(FAKE, "WPEARL", "999999")], []);
    // Before 1.0.8 the two were one leg of 1,000,099: the look-alike was counted as the real token.
    expect(a!.main).toEqual({ asset: "WPEARL", amount: 100n, decimals: 8, contract: WPRL_CONTRACT.toLowerCase() });
  });
  it("is still read on records written under the old ticker", () => {
    expect(app).toContain('{o.what.replace(/\\bwPRL\\b/g, "WPEARL")} · {o.chain}');
  });
});

describe("PearlBridge's status", () => {
  const quote = { amountGrains: "10000000000", feeGrains: "50000000", netGrains: "9950000000" };
  const bridge = (contracts: Record<string, string | undefined>) =>
    new Bridge((async (u: any) => new Response(JSON.stringify(String(u).includes("/status") ? { paused: false, contracts, fees: {}, limits: {}, confirmations: {} } : quote))) as typeof fetch);
  it("is accepted under the new key, the old key, or both", async () => {
    for (const c of [{ wpearl: WPRL_CONTRACT }, { wprl: WPRL_CONTRACT }, { wprl: WPRL_CONTRACT, wpearl: WPRL_CONTRACT.toLowerCase() }]) await expect(bridge(c).quote(10000000000n)).resolves.toBeTruthy();
  });
  it("is refused when the new key names another contract, even if the old key is right", async () => {
    await expect(bridge({ wpearl: FAKE, wprl: WPRL_CONTRACT }).quote(10000000000n)).rejects.toThrow("unexpected WPEARL contract");
    await expect(bridge({}).quote(10000000000n)).rejects.toThrow("unexpected WPEARL contract");
  });
});
