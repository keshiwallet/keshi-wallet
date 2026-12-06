import fs from "node:fs";
import { describe, expect, it } from "vitest";
import * as core from "../src/core";

// 1.0.7: a WPEARL sale on Uniswap can pay out USDT as well as ETH, the bridge shows both, and a finished
// USDT purchase offers to bring the WPEARL home as PRL.

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const ME = "0x1111111111111111111111111111111111111111";
const FEE = { bips: 30n, recipient: "0x6aaf0c62238e5270314cb40906fd7c2b04e80c63" };

function fakeRpc(amountOut: bigint) {
  const sent: { to: string; data: string }[] = [];
  const rpc = {
    tokenBalance: async () => 10n ** 30n,
    allowance: async () => 10n ** 30n,
    ethBalance: async () => 10n ** 30n,
    prepare: async (_from: string, to: string, data: Uint8Array, value = 0n) => {
      sent.push({ to, data: hex(data) });
      return { nonce: 0n, maxPriorityFeePerGas: 1n, maxFeePerGas: 1n, gasLimit: 300_000n, to, value, data };
    },
    send: async () => "0x" + "ab".repeat(32),
    wait: async () => true,
    rawEach: async () => ["0x" + amountOut.toString(16).padStart(64, "0")],
  } as unknown as core.EthRpc;
  return { rpc, sent };
}

const key = new Uint8Array(32);
key[31] = 1;
const route = (out: string, amountOut: bigint): core.Route =>
  ({ tokens: [core.WPRL_CONTRACT, core.WETH, ...(out === core.WETH ? [] : [out])], fees: out === core.WETH ? [10000] : [10000, 500], amountIn: 100_00000000n, amountOut }) as unknown as core.Route;

describe("selling WPEARL on Uniswap", () => {
  it("for USDT: the USDT is swept to the user, Keshi's fee taken, nothing unwrapped", async () => {
    const out = 220_000000n;
    const { rpc, sent } = fakeRpc(out);
    await core.swapRoute(rpc, { address: ME, privateKey: key }, route(core.USDT, out), () => {}, FEE, 100n, false);
    const swap = sent.find((t) => t.to.toLowerCase() === core.UNI_ROUTER.toLowerCase())!;
    const minOut = (out * 9_900n) / 10_000n;
    expect(swap.data).toContain(hex(core.routeData.sweepWithFee(core.USDT, minOut, ME, FEE.bips, FEE.recipient)));
    expect(swap.data).not.toContain(hex(core.routeData.unwrapWithFee(minOut, ME, FEE.bips, FEE.recipient)));
  });

  it("for ETH: the WETH is unwrapped to plain ETH, as before", async () => {
    const out = 10n ** 17n;
    const { rpc, sent } = fakeRpc(out);
    await core.swapRoute(rpc, { address: ME, privateKey: key }, route(core.WETH, out), () => {}, FEE, 100n, true);
    const swap = sent.find((t) => t.to.toLowerCase() === core.UNI_ROUTER.toLowerCase())!;
    expect(swap.data).toContain(hex(core.routeData.unwrapWithFee((out * 9_900n) / 10_000n, ME, FEE.bips, FEE.recipient)));
  });
});

describe("in the app", () => {
  const app = fs.readFileSync(new URL("../src/ui/app.tsx", import.meta.url), "utf8");
  it("the Uniswap sale offers ETH or USDT, and never signs a route for the other one", () => {
    expect(app).toContain('usdt: { token: core.USDT, decimals: 6, label: "USDT" }');
    expect(app).toContain("core.findRoute(rpc, core.WPRL_CONTRACT, UNI_OUT[uniOut].token, grains)");
    expect(app).toContain("if (last !== UNI_OUT[uniOut].token.toLowerCase()) throw");
    expect(app).toContain('await store.swap(secrets, uniSell!, setStep, uniOut === "eth")');
  });
  it("the bridge shows both payouts and offers both sales when the WPEARL arrives", () => {
    expect(app).toContain('<Row k="Or for USDT"');
    expect(app).toContain('venue: "uniswap", out: "usdt" })}>');
    expect(app).toContain('venue: "uniswap", out: "eth" })}>');
  });
  it("a finished USDT purchase opens the bridge on the way home", () => {
    expect(app).toContain('open({ kind: "bridge", dir: "back" })');
    expect(app).toContain('useState<"out" | "back">(presetDir ?? "out")');
  });
});
