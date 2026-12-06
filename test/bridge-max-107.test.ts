import fs from "node:fs";
import { describe, expect, it } from "vitest";

// 1.0.7: Max in Bridge and Swap, a first-crossing check that can actually be done from the popup,
// and the bridge form kept 15 minutes.
const app = fs.readFileSync(new URL("../src/ui/app.tsx", import.meta.url), "utf8");

describe("Bridge", () => {
  it("offers Max in both directions, worked out at the fastest fee so any speed fits", () => {
    expect(app).toContain('core.plan(snap, net, snap.changeAddr.address, "max", Math.max(...rates), bridgeService)');
    expect(app).toContain("return setAmount(exactPrl(hold.wprl));");
    expect(app).toContain("setAmount(exactPrl(core.mostWithFee(most.amount + most.serviceFee, bridgeService)));");
    expect(app).toContain('{maxing ? "…" : "Max"}');
  });
  it("still pays exactly the amount the bridge checked: Max only fills the field", () => {
    expect(app).toContain('if (preset.bridgeTo && (value === "max" || value !== parsePrl(preset.amount ?? "")))');
    expect(app).toContain("if (preset.bridgeTo && review.amount !== parsePrl(preset.amount ?? \"\"))");
  });
  it("keeps the first-crossing check, and gives what is needed to do it", () => {
    expect(app).toContain('if (preset.bridgeTo && firstCrossing && !compared) return setError("Compare the deposit address with pearlbridge.xyz first. Nothing was sent.");');
    expect(app).toContain("Copy my Ethereum address");
    expect(app).toContain("Copy this deposit address");
    expect(app).toContain("href={core.BRIDGE_SITE}");
  });
  it("restores only the two fields of a fresh draft of the same wallet, never a check or a payment", () => {
    expect(app).toContain("Date.now() - d.at > BRIDGE_DRAFT_MS");
    expect(app).toContain("if (d.own !== own) return;");
    expect(app).toContain("!core.isEthAddress(d.eth)");
    expect(app).toContain("await local.remove(BRIDGE_DRAFT)");
  });
});

describe("Swap", () => {
  it("offers Max: all the WPEARL, or the ETH left after the fee reserve", () => {
    expect(app).toContain("const spare = hold.eth - reserve;");
    expect(app).toContain('setAmount(core.formatUnits(spare, 18, 6).replace(/,/g, ""));');
  });
});

import * as c from "../src/core";
const PHRASE = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const account = c.accountFromPhrase(PHRASE, c.MAINNET);
const a0 = account.derive(false, 0), chg = account.derive(true, 0);
const deposit = account.derive(false, 7).address;
const coin = (value: bigint, n: number): c.Utxo => ({ txid: n.toString(16).padStart(64, "0"), vout: 0, value, address: a0.address, confirmations: 10, coinbase: false }) as c.Utxo;
const snapOf = (utxos: c.Utxo[]): c.Snapshot =>
  ({ utxos, addresses: [{ address: a0.address, change: false, index: 0, used: true }], changeAddr: chg, receive: a0, balance: 0n, pending: 0n, immature: 0n, activity: [], updated: 0 }) as unknown as c.Snapshot;

describe("the Max amount of a bridge", () => {
  const service: c.Service = { address: account.derive(false, 9).address, bps: 10, cap: 3_00000000n, label: "0.1%" } as c.Service;
  for (const coins of [[6_58460280n], [3_00000000n, 2_00000000n, 1_58460280n], [900_00000000n, 4000_00000000n]]) {
    it(`can be paid at every speed, from ${coins.length} coin(s), and never spends more than the wallet holds`, () => {
      const snap = snapOf(coins.map((v, i) => coin(v, i + 1)));
      const total = coins.reduce((s, v) => s + v, 0n);
      const most = c.plan(snap, c.MAINNET, chg.address, "max", 12, service);
      for (const rate of [1, 3, 12]) {
        const budget = most.amount + most.serviceFee;
        const amount = c.mostWithFee(budget, service);
        expect(amount + c.commission(amount, service)).toBeLessThanOrEqual(budget);
        expect(amount + 1n + c.commission(amount + 1n, service)).toBeGreaterThan(budget);
        const p = c.plan(snap, c.MAINNET, deposit, amount, rate, service);
        expect(p.amount).toBe(amount);
        // Nearly everything goes: what stays behind or pays the network is under 0.001 PRL.
        expect(total - p.amount - p.serviceFee).toBeLessThan(5_000n);
        expect(p.amount + p.fee + p.serviceFee + p.change).toBe(total);
        expect(p.serviceFee).toBeLessThanOrEqual(most.serviceFee);
      }
    });
  }
});

describe("selling for USDT on Uniswap", () => {
  it("goes back to ETH, and says so, when Uniswap has no USDT price", () => {
    expect(app).toContain('if (side === "sell" && uniOut === "usdt" && uq.status !== "fulfilled") {');
    expect(app).toContain("Showing the sale for ETH instead.");
  });
});
