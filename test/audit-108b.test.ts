import "./_localstorage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import * as core from "../src/core";
import * as store from "../src/ui/store";
import { local, newDataKey, setDataKey } from "../src/ext/platform";
import { readDue, DUE_TWICE_MS } from "../src/core/priceAlert";
import { ethActivityOf, loadEthHistory } from "../src/core/ethActivity";
import { ACTIVITY_CSV_HEAD, activityCsv } from "../src/core/exportCsv";

// Review of 5 December 2026 (the "360°" audit of 1.0.8): what it asked for, checked here. Keshi 1.0.8.
const read = (p: string) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const PHRASE = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const mine: core.Secrets = { phrase: PHRASE };
const me = core.ethAccountOf(mine).address;
const OTHER = "0x2222222222222222222222222222222222222222";
const H = (b: string) => "0x" + b.repeat(32);
const topic = (a: string) => "0x" + a.slice(2).toLowerCase().padStart(64, "0");
const transfer = (token: string, to: string, amount: bigint) => ({ address: token, topics: [core.TRANSFER_TOPIC, topic(OTHER), topic(to)], data: "0x" + amount.toString(16).padStart(64, "0") });

/** Ethereum (and Flashbots, and Pearl's index) as a table of answers; `down` makes every server unreachable. */
function network(table: Record<string, unknown | ((params: any[]) => unknown)>, opts: { down?: boolean; flashbots?: string; pearl?: (path: string) => Response } = {}) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const u = String(url);
    if (u.startsWith(core.PRIVATE_STATUS)) return new Response(JSON.stringify({ status: opts.flashbots ?? "UNKNOWN" }));
    if (u.startsWith(core.MAINNET.indexer)) {
      calls.push("pearl " + u.slice(core.MAINNET.indexer.length));
      if (!opts.pearl) throw new TypeError("Failed to fetch");
      return opts.pearl(u.slice(core.MAINNET.indexer.length));
    }
    if (opts.down) throw new TypeError("Failed to fetch");
    const q = JSON.parse(String(init?.body ?? "{}"));
    calls.push(q.method);
    const entry = table[q.method];
    const v = typeof entry === "function" ? (entry as (p: any[]) => unknown)(q.params) : entry;
    if (v instanceof Error) return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: v.message } }));
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: v ?? null }));
  });
  return calls;
}
const op = (o: Partial<store.EthOp>): store.EthOp => ({ hash: H("ab"), what: "Send", chain: "Ethereum", from: me, nonce: 5, at: Date.now(), ...o });

beforeEach(async () => {
  setDataKey(newDataKey());
  for (const k of ["ethJournal", "crossings", "lifi", "sent:mainnet", "bridgeChecked"]) await local.remove(k);
});
afterEach(() => vi.unstubAllGlobals());

describe("1.0.8: an earlier Ethereum transaction whose fate is not known holds up the next one", () => {
  it("a transaction in a block is settled, and nothing waits for it", async () => {
    await local.set("ethJournal", [op({})]);
    network({ eth_getTransactionReceipt: { status: "0x1", blockNumber: "0x10" } });
    expect(await store.ethOpenOp(me, "Ethereum")).toBeNull();
    expect((await store.ethJournal(me, false))[0]!.outcome).toBe("confirmed");
  });
  it("one the network has, not yet in a block, is waited for", async () => {
    await local.set("ethJournal", [op({})]);
    network({ eth_getTransactionReceipt: null, eth_getTransactionByHash: { hash: H("ab") } });
    const w = await store.ethOpenOp(me, "Ethereum");
    expect(w?.why).toBe("waiting");
    expect(store.ethWaitText(w!)).toMatch(/still waiting for a block on Ethereum/);
    expect((await store.ethJournal(me, false))[0]!.outcome).toBeUndefined();
  });
  it("a chain that cannot be reached settles nothing: unknown is never read as not sent", async () => {
    await local.set("ethJournal", [op({ at: Date.now() - 3600_000 })]);
    network({}, { down: true });
    const w = await store.ethOpenOp(me, "Ethereum");
    expect(w?.why).toBe("unknown");
    expect(store.ethWaitText(w!)).toMatch(/cannot reach Ethereum/);
    expect((await store.ethJournal(me, false))[0]!.outcome).toBeUndefined();
  });
  it("one nobody has seen is too early to judge for ten minutes", async () => {
    await local.set("ethJournal", [op({})]);
    network({ eth_getTransactionReceipt: null, eth_getTransactionByHash: null, eth_getTransactionCount: "0x9" });
    expect((await store.ethOpenOp(me, "Ethereum"))?.why).toBe("young");
    expect((await store.ethJournal(me, false))[0]!.outcome).toBeUndefined();
  });
  it("after that, dropped when its number is still free, replaced when another took it", async () => {
    const old = Date.now() - store.ETH_SETTLE_MS - 1000;
    await local.set("ethJournal", [op({ at: old })]);
    network({ eth_getTransactionReceipt: null, eth_getTransactionByHash: null, eth_getTransactionCount: "0x5" });
    expect(await store.ethOpenOp(me, "Ethereum")).toBeNull();
    expect((await store.ethJournal(me, false))[0]!.outcome).toBe("dropped");
    await local.set("ethJournal", [op({ at: old })]);
    network({ eth_getTransactionReceipt: null, eth_getTransactionByHash: null, eth_getTransactionCount: "0x6" });
    expect(await store.ethOpenOp(me, "Ethereum")).toBeNull();
    expect((await store.ethJournal(me, false))[0]!.outcome).toBe("replaced");
  });
  it("concerns one address and one chain only", async () => {
    await local.set("ethJournal", [op({ chain: "Arbitrum" }), op({ hash: H("cd"), from: OTHER })]);
    const calls = network({});
    expect(await store.ethOpenOp(me, "Ethereum")).toBeNull();
    expect(calls).toEqual([]);
  });
  it("holds up every Ethereum operation, before anything is prepared or signed", async () => {
    await local.set("ethJournal", [op({})]);
    const calls = network({ eth_getTransactionReceipt: null, eth_getTransactionByHash: { hash: H("ab") } });
    await expect(store.unwrapWeth(mine, 1n)).rejects.toThrow(/still waiting for a block/);
    await expect(store.swap(mine, {} as core.Route, () => {})).rejects.toThrow(/still waiting for a block/);
    expect(calls).not.toContain("eth_sendRawTransaction");
    expect(calls).not.toContain("eth_estimateGas");
    const s = read("../src/ui/store.ts");
    const turn = s.slice(s.indexOf("async function ethTurn<T>"), s.indexOf("/** The record, newest first"));
    expect(turn.indexOf("await ethOpenOp(from, chain)")).toBeGreaterThan(0);
    expect(turn.indexOf("await ethOpenOp(from, chain)")).toBeLessThan(turn.indexOf("return await run()"));
    // The send screen no longer offers to send anyway.
    expect(read("../src/ui/app.tsx")).not.toContain("send a new one anyway");
  });
  it("records each transaction with the operation it belongs to, under a lock shared by every window", () => {
    const s = read("../src/ui/store.ts");
    expect(s).toContain("const entry: EthOp = { hash, nonce, at: Date.now(), ...current };");
    expect(s).toContain("current = { what, chain, from, op: opId() };");
    const journal = s.slice(s.indexOf("core.setSendJournal("), s.indexOf("/** Writes outcomes found"));
    expect(journal).toContain('await exclusive("ethJournal"');
    for (const f of ["export async function addCrossing", "export async function dropCrossing", "export async function recordPurchase", "async function forgetPurchase", "async function rememberSent"]) {
      const body = s.slice(s.indexOf(f), s.indexOf("\n}\n", s.indexOf(f)));
      expect(body, f).toContain("await exclusive(");
    }
  });
});

describe("1.0.8: a refusal Keshi could not check is not a refusal", () => {
  it("tells an unclear answer from a refusal", () => {
    expect(core.ethRefused(new Error("nonce too low"))).toBe(true);
    expect(core.ethRefused(new Error("intrinsic gas too low"))).toBe(true);
    expect(core.ethRefused(new core.EthUnclear("insufficient funds, maybe"))).toBe(false);
  });
  it("says whether a transaction was seen, or that nobody could be asked", async () => {
    const rpc = (fetcher: () => Promise<Response>) => new core.EthRpc(fetcher as unknown as typeof fetch, ["https://rpc.test"]);
    expect(await rpc(async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: null }))).seen(H("ab"))).toBe(false);
    expect(await rpc(async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { hash: H("ab") } }))).seen(H("ab"))).toBe(true);
    expect(await rpc(async () => Promise.reject(new TypeError("Failed to fetch"))).seen(H("ab"))).toBeNull();
    expect(await rpc(async () => Promise.reject(new TypeError("Failed to fetch"))).txState(H("ab"))).toEqual({ state: "unreachable" });
    expect(await rpc(async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: null }))).txState(H("ab"))).toEqual({ state: "open" });
  });
  it("a refusal followed by silence keeps what was written down", async () => {
    const answers = (lookup: "down" | "none") =>
      new core.EthRpc((async (_u: string, init: RequestInit) => {
        const q = JSON.parse(String(init.body));
        if (q.method === "eth_sendRawTransaction") return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { message: "nonce too low" } }));
        if (lookup === "down") throw new TypeError("Failed to fetch");
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: null }));
      }) as unknown as typeof fetch, ["https://rpc.test"]);
    const unclear = await answers("down").send("0x02c0", H("ab")).catch((e) => e);
    expect(unclear).toBeInstanceOf(core.EthUnclear);
    expect(core.ethRefused(unclear)).toBe(false);
    const refused = await answers("none").send("0x02c0", H("ab")).catch((e) => e);
    expect(core.ethRefused(refused)).toBe(true);
  });
});

describe("1.0.8: an Ethereum send is prepared again when it is signed", () => {
  const plan = (fee: bigint, value = 1000n): core.EthSendPlan => ({ tx: { nonce: 0n, gasLimit: 21_000n, maxPriorityFeePerGas: 1n, maxFeePerGas: 1n, to: OTHER, value, data: new Uint8Array(0) }, amount: value, fee });
  const chain = (balance: bigint, sent: string[]) => ({
    eth_getTransactionCount: "0x7",
    eth_estimateGas: "0x5208",
    eth_maxPriorityFeePerGas: "0x3b9aca00",
    eth_getBlockByNumber: { baseFeePerGas: "0x2540be400", number: "0x10" }, // 10 gwei
    eth_chainId: "0x1",
    eth_getCode: "0x",
    eth_getBalance: "0x" + balance.toString(16),
    eth_sendRawTransaction: (p: any[]) => {
      sent.push(p[0]);
      return "0x" + "00".repeat(32);
    },
    eth_getTransactionByHash: { hash: "x" },
  });
  it("refuses when today's fee is above the reviewed ceiling, and nothing is signed", async () => {
    const sent: string[] = [];
    network(chain(10n ** 18n, sent));
    await expect(store.sendEth(mine, plan(21_000n))).rejects.toThrow(store.FEE_ROSE);
    expect(sent).toEqual([]);
  });
  it("refuses when the balance no longer covers it", async () => {
    const sent: string[] = [];
    network(chain(1000n, sent));
    await expect(store.sendEth(mine, plan(10n ** 16n))).rejects.toThrow(/balance changed since you reviewed/);
    expect(sent).toEqual([]);
  });
  it("signs the reviewed recipient and amount with a fresh number and fresh fees", async () => {
    const sent: string[] = [];
    network(chain(10n ** 18n, sent));
    await store.sendEth(mine, plan(10n ** 16n)).catch(() => {});
    expect(sent).toHaveLength(1);
    expect(core.nonceOfRaw(sent[0]!)).toBe(7n); // not the 0 the plan was made with
  });
});

describe("1.0.8: Pearl payments are written down before they leave", () => {
  const rec = (o: Partial<store.SentRecord>): store.SentRecord => ({ txid: "ab".repeat(32), to: "prl1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh", amount: "150000000", serviceFee: "0", inputs: ["cd".repeat(32) + ":0=200000000"], at: Date.now(), unsure: true, ...o });
  const found = () => new Response(JSON.stringify({ txid: "ab".repeat(32), confirmations: 0, vin: [], vout: [] }));
  const missing = () => new Response(JSON.stringify({ error: "Transaction 'x' not found" }), { status: 400 });
  it("one the network has after all is said once, then counts as sent", async () => {
    await local.set("sent:mainnet", [rec({})]);
    network({}, { pearl: found });
    const w = await store.openPearlPayment(core.MAINNET);
    expect(w?.why).toBe("went");
    expect(store.pearlWaitText(w!)).toMatch(/did go out/);
    expect(await store.openPearlPayment(core.MAINNET)).toBeNull();
  });
  it("one the network does not have is too early to judge for a few minutes, then forgotten", async () => {
    await local.set("sent:mainnet", [rec({})]);
    network({}, { pearl: missing });
    expect((await store.openPearlPayment(core.MAINNET))?.why).toBe("young");
    await local.set("sent:mainnet", [rec({ at: Date.now() - store.PEARL_SETTLE_MS - 1000 })]);
    expect(await store.openPearlPayment(core.MAINNET)).toBeNull();
    expect(await local.get("sent:mainnet")).toEqual([]);
  });
  it("a network that cannot be reached settles nothing", async () => {
    await local.set("sent:mainnet", [rec({})]);
    network({}, { pearl: () => new Response("", { status: 503 }) });
    expect((await store.openPearlPayment(core.MAINNET))?.why).toBe("unknown");
  }, 20_000);
  it("never holds up a payment that spends one of the same coins: both cannot be paid", async () => {
    await local.set("sent:mainnet", [rec({})]);
    const calls = network({}, { pearl: missing });
    expect(await store.openPearlPayment(core.MAINNET, { inputs: [{ txid: "cd".repeat(32), vout: 0 }] })).toBeNull();
    expect(calls).toEqual([]);
  });
  it("checks before signing, and writes the record before broadcasting", () => {
    const s = read("../src/ui/store.ts");
    const pay = s.slice(s.indexOf("export async function pay("), s.indexOf("/** What this device sent"));
    expect(pay.indexOf("await openPearlPayment(net, p)")).toBeLessThan(pay.indexOf("core.sign(p, snap, account, net)"));
    expect(pay.indexOf("await rememberSent(net, txid, p, true)")).toBeLessThan(pay.indexOf(".broadcast(hex)"));
    expect(pay).toContain("if (e instanceof core.Rejected) await forgetSent(net, txid)");
  });
});

describe("1.0.8: an arrival is proven on the destination chain, and bound to its own operation", () => {
  const crossing = (o: Partial<store.Crossing>): store.Crossing => ({ txid: "ab".repeat(32), eth: me, amount: 1000n, at: 1, ...o });
  it("a crossing to Ethereum is proven by the WPEARL its transaction delivered, final once Ethereum says so", async () => {
    await store.addCrossing(crossing({}));
    network({ eth_getTransactionReceipt: { status: "0x1", blockNumber: "0x10", logs: [transfer(core.WPRL_CONTRACT, me, 990n)] }, eth_getBlockByNumber: { number: "0x20" } });
    const r = await store.proveCrossing(crossing({}), { phase: "done", ethTx: H("01") });
    expect(r.proof).toEqual({ tx: H("01"), amount: 990n, final: true });
    expect((await store.crossings(me))[0]!.proof?.amount).toBe(990n);
  });
  it("proves nothing with more than was sent, another token, or a transaction already used for another crossing", async () => {
    network({ eth_getTransactionReceipt: { status: "0x1", blockNumber: "0x10", logs: [transfer(core.WPRL_CONTRACT, me, 5000n)] }, eth_getBlockByNumber: { number: "0x20" } });
    expect((await store.proveCrossing(crossing({}), { phase: "done", ethTx: H("01") })).proof).toBeUndefined();
    network({ eth_getTransactionReceipt: { status: "0x1", blockNumber: "0x10", logs: [transfer(core.USDT, me, 900n)] }, eth_getBlockByNumber: { number: "0x20" } });
    expect((await store.proveCrossing(crossing({}), { phase: "done", ethTx: H("01") })).proof).toBeUndefined();
    await store.addCrossing(crossing({ txid: "cd".repeat(32), proof: { tx: H("01"), amount: 900n } }));
    expect(await store.proveCrossing(crossing({}), { phase: "done", ethTx: H("01") })).toEqual({ clash: true });
  });
  it("a return to Pearl is proven by the PRL its Pearl transaction paid to the return address", async () => {
    const to = "prl1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh";
    const back = crossing({ txid: H("ee"), back: true, to });
    await store.addCrossing(back);
    network({}, { pearl: () => new Response(JSON.stringify({ txid: "ff".repeat(32), confirmations: 7, vin: [], vout: [{ n: 0, addresses: [to], value: "995" }, { n: 1, addresses: ["prl1other"], value: "5" }] })) });
    const r = await store.proveCrossing(back, { phase: "done", pearlTx: "ff".repeat(32) });
    expect(r.proof).toEqual({ tx: "ff".repeat(32), amount: 995n, final: true });
  });
  it("a USDT arrival must be this purchase's own", async () => {
    const said: core.LifiStatus = { status: "DONE", receivedAmount: 100n, receivedToken: core.ETH_USDT, receivedChain: 1n, receivingTx: H("0d"), sendingTx: H("01") };
    const rpc = (time: number) =>
      new core.EthRpc((async (_u: string, init: RequestInit) => {
        const q = JSON.parse(String(init.body));
        const result = q.method === "eth_getBlockByNumber" ? { timestamp: "0x" + time.toString(16) } : { status: "0x1", blockNumber: "0x10", logs: [transfer(core.ETH_USDT, me, 99n)] };
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
      }) as unknown as typeof fetch, ["https://rpc.test"]);
    const at = 1_700_000_000_000;
    expect(await store.verifiedArrival(said, me, rpc(at / 1000 + 60), { txHash: H("01"), at })).toEqual({ received: 99n, receivingTx: H("0d") });
    // LI.FI names another source transaction: not this purchase.
    expect(await store.verifiedArrival(said, me, rpc(at / 1000 + 60), { txHash: H("02"), at })).toBeUndefined();
    // Delivered before the purchase was even signed.
    expect(await store.verifiedArrival(said, me, rpc(at / 1000 - 3600), { txHash: H("01"), at })).toBeUndefined();
    // Already the evidence of another purchase.
    await store.recordPurchase({ txHash: H("03"), chain: "arbitrum", amount: 100n, to: "usdt", expected: 99n, at, from: me, receivingTx: H("0d"), received: 99n });
    expect(await store.verifiedArrival(said, me, rpc(at / 1000 + 60), { txHash: H("01"), at })).toBeUndefined();
  });
  it("keeps the bridge's word and the chain's apart on screen and in the notification", () => {
    const app = read("../src/ui/app.tsx");
    expect(app).toContain("WPEARL issued, as PearlBridge reports it. Keshi is checking it on Ethereum.");
    expect(app).toContain("checked on Ethereum");
    expect(app).toContain(" As LI.FI reports it: not matched on Ethereum yet.");
    expect(app).toContain("USDT you hold (a separate swap)");
    expect(core.arrivalText(false, "done")!.message).toMatch(/^PearlBridge reports/);
  });
});

describe("1.0.8: the deposit address comparison is recorded as a pair", () => {
  it("is asked again for another deposit address or another Ethereum address", async () => {
    expect(await store.bridgePairChecked(me, "prl1deposit")).toBe(false);
    await store.markBridgePairChecked(me, "prl1deposit");
    expect(await store.bridgePairChecked(me.toUpperCase().replace("0X", "0x"), "prl1deposit")).toBe(true);
    expect(await store.bridgePairChecked(me, "prl1other")).toBe(false);
    expect(await store.bridgePairChecked(OTHER, "prl1deposit")).toBe(false);
    const app = read("../src/ui/app.tsx");
    expect(app).toContain(".bridgePairChecked(preset.bridgeTo, review.to)");
    expect(app).not.toContain(".then((l) => setFirstCrossing(!l.some((c) => !c.back)))");
  });
});

describe("1.0.8: history and export say what they hold", () => {
  const ME = "0x9858EfFD232B4033E47d90003D41EC34EcaEda94";
  const explorer = (pages: Record<string, unknown>) =>
    (async (u: string) => {
      const key = Object.keys(pages).find((k) => String(u).includes(k));
      const v = key ? pages[key] : { items: [], next_page_params: null };
      if (v instanceof Error) throw v;
      if (typeof v === "number") return new Response("", { status: v });
      return new Response(JSON.stringify(v));
    }) as unknown as typeof fetch;
  const tx = { hash: H("01"), timestamp: new Date(1_760_000_000_000).toISOString(), from: { hash: OTHER }, to: { hash: ME }, value: "1000", status: "ok" };
  it("an answer whose list is not a list, or whose next page is unreadable, is not complete", async () => {
    let h = await loadEthHistory(ME, explorer({ "/transactions": { items: "oops" } }), 2);
    expect(h.partial).toBe(true);
    h = await loadEthHistory(ME, explorer({ "/transactions": { items: [tx], next_page_params: "weird" } }), 2);
    expect(h.partial).toBe(true);
    expect(h.items).toHaveLength(1);
    h = await loadEthHistory(ME, explorer({ "/transactions": { items: [tx, 5, null] } }), 2);
    expect(h.partial).toBe(true);
  });
  it("keeps what was read when a later page fails", async () => {
    let n = 0;
    const f = (async (u: string) => {
      if (String(u).includes("/transactions")) return ++n === 1 ? new Response(JSON.stringify({ items: [tx], next_page_params: { block_number: 1 } })) : new Response("", { status: 404 });
      return new Response(JSON.stringify({ items: [], next_page_params: null }));
    }) as unknown as typeof fetch;
    const h = await loadEthHistory(ME, f, 3);
    expect(h.items).toHaveLength(1);
    expect(h.partial).toBe(true);
  });
  it("a full, well-formed reading is complete", async () => {
    const h = await loadEthHistory(ME, explorer({ "/transactions": { items: [tx], next_page_params: null } }), 2);
    expect(h).toMatchObject({ partial: false, skipped: false });
  });
  it("two tokens with the same name stay apart, and the export names each contract", () => {
    const A = "0x" + "aa".repeat(20), B = "0x" + "bb".repeat(20);
    const leg = (address: string, value: string) => ({ transaction_hash: H("07"), timestamp: new Date(1_760_000_000_000).toISOString(), from: { hash: OTHER }, to: { hash: ME }, total: { value, decimals: "0" }, token: { address, symbol: "PEPE", decimals: "0" } });
    const [a] = ethActivityOf(ME, [], [leg(A, "5"), leg(B, "7")], []);
    expect(a!.main).toEqual({ asset: "PEPE", amount: 5n, decimals: 0, contract: A });
    const lookalike = { address: "0x" + "cc".repeat(20), symbol: "USDT" };
    const [b] = ethActivityOf(ME, [], [{ ...leg(lookalike.address, "9"), token: { ...lookalike, decimals: "0" } }], []);
    const csv = activityCsv([], [b!]).split("\n");
    expect(csv[0]).toBe(ACTIVITY_CSV_HEAD);
    expect(ACTIVITY_CSV_HEAD.endsWith(",asset_contract,other_asset_contract")).toBe(true);
    expect(csv[1]).toContain(",USDT?,9,");
    expect(csv[1]!.endsWith(`,${lookalike.address},`)).toBe(true);
  });
});

describe("1.0.8: a price alert is announced once", () => {
  const r = { side: "above" as const, target: 3, price: 3.1, at: 1_700_000_000_000 };
  it("the same target reached twice within minutes is one event", () => {
    expect(readDue([r, { ...r, at: r.at + 5 * 60_000 }], r.at + 6 * 60_000)).toEqual([r]);
    expect(readDue([r, { ...r, at: r.at + DUE_TWICE_MS + 1 }], r.at + DUE_TWICE_MS + 2)).toHaveLength(2);
    expect(readDue([r, { ...r, side: "below" as const }], r.at + 1)).toHaveLength(2);
  });
});

describe("1.0.8: nothing retired is left behind", () => {
  const retired = read("../RETIRED-FILES.txt").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  it("lists the files removed for good, and none of them is here", () => {
    for (const f of ["src/core/near.ts", "src/core/keshiSwap.ts", "src/core/swapEvm.ts", "src/ext/swaps.ts", "test/keshi-swap-107.test.ts", "test/near-store-107.test.ts", "test/swap-evm-107.test.ts"]) expect(retired).toContain(f);
    for (const f of retired) expect(fs.existsSync(new URL("../" + f, import.meta.url)), f).toBe(false);
  });
  it("stops a release that still has one", () => {
    const rel = read("../release.mjs");
    expect(rel.indexOf('readFileSync("RETIRED-FILES.txt"')).toBeGreaterThan(0);
    expect(rel.indexOf("these files were removed from Keshi")).toBeLessThan(rel.indexOf("execFileSync(process.execPath, [\"node_modules/typescript/bin/tsc\""));
  });
  it("the relay forwards LI.FI only, and the README no longer offers the testnet swap", () => {
    const relay = read("../relay/worker.js");
    expect(relay).not.toMatch(/nearForward|1click|chaindefuser|NEAR_GET|NEAR_POST/);
    expect(relay).toContain('const ALLOWED_PATHS = new Set(["/v1/quote", "/v1/status"]);');
    expect(read("../relay/README.md")).not.toContain("POST /near/v0/quote");
    expect(read("../README.md")).not.toMatch(/Keshi swap \(testnet/);
  });
  it("builds the Store package on GitHub from the tag, with no install scripts", () => {
    const wf = read("../.github/workflows/release.yml");
    expect(wf).toContain('tags: ["v*"]');
    expect(wf).toContain("npm ci --ignore-scripts");
    expect(wf).toContain("npm run release");
    expect(wf).toContain("node verify.mjs");
    expect(wf).toContain('test "${GITHUB_REF_NAME}" = "v$v"');
    expect(read("../.github/workflows/verify.yml")).toContain("npm ci --ignore-scripts");
  });
});

describe("1.0.8: screens", () => {
  it("a page in a tab or a window follows its width; the toolbar popup keeps its size", () => {
    const css = read("../src/ui/styles.css");
    expect(css).toContain("html.tab body { width: 100vw; height: 100vh; }");
    expect(css).toContain("body { width: 380px; height: 600px;");
    for (const f of ["../src/ui/main.tsx", "../src/ui/main.firefox.tsx"]) expect(read(f)).toContain("markFrame();");
    expect(read("../src/ui/frame.ts")).toContain('getViews?.({ type: "popup" })');
  });
  it("each fee on its own line before confirming", () => {
    const app = read("../src/ui/app.tsx");
    for (const t of ['<Row k="PearlBridge fee"', '<Row k="Uniswap pool fee"', '<Row k="Pearl network fee"', '<Row k="Ethereum fees"', "taken from what you receive"]) expect(app, t).toContain(t);
  });
  it("says that counting and the lookups that show the wallet are two things", () => {
    expect(read("../src/ui/terms.tsx")).toContain("Your answer here does not change that.");
    expect(read("../src/ui/app.tsx")).toContain("Counting does not change that");
  });
  it("says what is on Ethereum as it is: USDT without ETH, PRL still confirming", () => {
    const app = read("../src/ui/app.tsx");
    expect(app).toContain('"No ETH for fees yet"');
    expect(app).toContain("Your PRL is not spendable yet: it is still confirming.");
  });
});
