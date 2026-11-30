import { describe, expect, it } from "vitest";
import * as btc from "@scure/btc-signer";
import { schnorr } from "@noble/curves/secp256k1.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { MAINNET, TESTNET, btcNet, swapClaimTx, swapCoinMatches, swapDeadlinesProblem, swapHash, swapPub, swapRefundTx, swapVault, SWAP_MIN_GAP_S, SWAP_MIN_OPEN_S, type SwapTerms } from "../src/core";

// Same keys, secret and deadline as keshi-swap/testnet-tool/vectors.mjs, whose
// transactions were judged by Pearl's own script engine.
const buyer = hexToBytes("11".repeat(32));
const seller = hexToBytes("22".repeat(32));
const secret = new TextEncoder().encode("keshi-swap-secret-32-bytes-long!");
const T = 1_795_000_000;
const terms: SwapTerms = { hash: swapHash(secret), buyerPub: swapPub(buyer), sellerPub: swapPub(seller), refundTime: T };
const coin = { txid: "ab".repeat(32), vout: 1, value: 100_000_000n };
const to = btc.p2tr(swapPub(buyer), undefined, btcNet(TESTNET)).address!;
const read = (hex: string) => btc.Transaction.fromRaw(hexToBytes(hex), { allowUnknownInputs: true, allowUnknownOutputs: true });

describe("Keshi swap: the Pearl vault", () => {
  const v = swapVault(terms, TESTNET);

  it("uses the hash shared with the other chain", () => {
    expect(bytesToHex(terms.hash)).toBe("0a0c128b0648dc64ee61bbb744d019832dbfd2bc62986ff217df461019bcc839");
  });

  it("builds the scripts Pearl's engine accepted, byte for byte", () => {
    expect(bytesToHex(v.claimScript)).toBe("82012088a820" + bytesToHex(terms.hash) + "8820" + bytesToHex(terms.buyerPub) + "ac");
    expect(bytesToHex(v.refundScript)).toBe("04c086fd6ab17520" + bytesToHex(terms.sellerPub) + "ac");
  });

  it("is an ordinary taproot address, different on each network and for each term", () => {
    expect(v.address.startsWith("tprl1p")).toBe(true);
    expect(swapVault(terms, MAINNET).address.startsWith("prl1p")).toBe(true);
    const others = [
      { ...terms, refundTime: T + 1 },
      { ...terms, hash: swapHash(new Uint8Array(32)) },
      { ...terms, buyerPub: swapPub(hexToBytes("33".repeat(32))) },
      { ...terms, sellerPub: swapPub(hexToBytes("33".repeat(32))) },
    ].map((t) => swapVault(t, TESTNET).address);
    expect(new Set([v.address, ...others]).size).toBe(5);
  });

  it("refuses unusable terms", () => {
    expect(() => swapVault({ ...terms, hash: new Uint8Array(31) }, TESTNET)).toThrow();
    expect(() => swapVault({ ...terms, buyerPub: terms.sellerPub }, TESTNET)).toThrow();
    expect(() => swapVault({ ...terms, refundTime: 150_000 }, TESTNET)).toThrow(); // a block height
    expect(() => swapVault({ ...terms, refundTime: 2 ** 32 }, TESTNET)).toThrow();
    expect(() => swapVault({ ...terms, refundTime: T + 0.5 }, TESTNET)).toThrow();
  });

  it("claim: signature, secret, script, proof - with no time lock", () => {
    const { hex } = swapClaimTx({ vault: v, buyerPriv: buyer, secret, coin, to, fee: 2000n }, TESTNET);
    const tx = read(hex);
    const w = tx.getInput(0).finalScriptWitness!;
    expect(w.length).toBe(4);
    expect(w[0]!.length).toBe(64);
    expect(bytesToHex(w[1]!)).toBe(bytesToHex(secret));
    expect(bytesToHex(w[2]!)).toBe(bytesToHex(v.claimScript));
    expect(w[3]!.length).toBe(33 + 32);
    expect(tx.lockTime).toBe(0);
    expect(tx.getOutput(0).amount).toBe(coin.value - 2000n);
    expect(tx.outputsLength).toBe(1);
  });

  it("claim signature is valid for the buyer's key only", () => {
    const { hex } = swapClaimTx({ vault: v, buyerPriv: buyer, secret, coin, to, fee: 2000n }, TESTNET);
    const sig = read(hex).getInput(0).finalScriptWitness![0]!;
    // Rebuild the message the engine checks.
    const tx = new btc.Transaction({ allowUnknownInputs: true });
    tx.addInput({ txid: coin.txid, index: coin.vout, sequence: 0xfffffffe, witnessUtxo: { script: v.script, amount: coin.value }, tapLeafScript: [v.claimLeaf] });
    tx.addOutputAddress(to, coin.value - 2000n, btcNet(TESTNET));
    const msg = (tx as any).preimageWitnessV1(0, [v.script], 0, [coin.value], undefined, v.claimScript, 0xc0);
    expect(schnorr.verify(sig, msg, terms.buyerPub)).toBe(true);
    expect(schnorr.verify(sig, msg, terms.sellerPub)).toBe(false);
  });

  it("claim: wrong secret or wrong key never produces a transaction", () => {
    const bad = new TextEncoder().encode("not-the-secret-not-the-secret-!!");
    expect(() => swapClaimTx({ vault: v, buyerPriv: buyer, secret: bad, coin, to, fee: 2000n }, TESTNET)).toThrow(/secret/);
    expect(() => swapClaimTx({ vault: v, buyerPriv: buyer, secret: secret.subarray(0, 31), coin, to, fee: 2000n }, TESTNET)).toThrow(/secret/);
    expect(() => swapClaimTx({ vault: v, buyerPriv: seller, secret, coin, to, fee: 2000n }, TESTNET)).toThrow();
    expect(() => swapClaimTx({ vault: v, buyerPriv: buyer, secret, coin: { ...coin, value: 2000n }, to, fee: 2000n }, TESTNET)).toThrow(/fee/);
  });

  it("refund: carries the deadline as its lock time and keeps the lock active", () => {
    const { hex } = swapRefundTx({ vault: v, sellerPriv: seller, coin, to, fee: 2000n }, TESTNET);
    const tx = read(hex);
    expect(tx.lockTime).toBe(T);
    expect(tx.getInput(0).sequence).toBe(0xfffffffe);
    const w = tx.getInput(0).finalScriptWitness!;
    expect(w.length).toBe(3);
    expect(bytesToHex(w[1]!)).toBe(bytesToHex(v.refundScript));
    expect(() => swapRefundTx({ vault: v, sellerPriv: buyer, coin, to, fee: 2000n }, TESTNET)).toThrow();
  });

  it("checks a vault seen on-chain against the agreed terms", () => {
    const ok = { address: v.address, value: 50_000_000n, confirmations: 1 };
    expect(swapCoinMatches(terms, TESTNET, ok, 50_000_000n)).toBeNull();
    expect(swapCoinMatches(terms, TESTNET, { ...ok, value: 49_999_999n }, 50_000_000n)).toMatch(/less/);
    expect(swapCoinMatches(terms, TESTNET, { ...ok, confirmations: 0 }, 50_000_000n)).toMatch(/confirmed/);
    expect(swapCoinMatches({ ...terms, refundTime: T - 3600 }, TESTNET, ok, 50_000_000n)).toMatch(/terms/);
    expect(swapCoinMatches(terms, MAINNET, ok, 50_000_000n)).toMatch(/terms/);
  });

  it("only accepts deadlines that leave both sides time", () => {
    const now = 1_790_000_000;
    expect(swapDeadlinesProblem(now + 8 * 3600, now + 3 * 3600, now)).toBeNull();
    expect(swapDeadlinesProblem(now + SWAP_MIN_OPEN_S + SWAP_MIN_GAP_S, now + SWAP_MIN_OPEN_S, now)).toBeNull();
    expect(swapDeadlinesProblem(now + 8 * 3600, now + SWAP_MIN_OPEN_S - 1, now)).toMatch(/too soon/);
    expect(swapDeadlinesProblem(now + 3 * 3600 + SWAP_MIN_GAP_S - 1, now + 3 * 3600, now)).toMatch(/too close/);
    expect(swapDeadlinesProblem(now + 3 * 3600, now + 8 * 3600, now)).toMatch(/too close/);
  });
});
