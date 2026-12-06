import "./_localstorage";
import { beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import * as core from "../src/core";
import * as store from "../src/ui/store";
import { DUE_MAX_MS, readDue, readReached } from "../src/core/priceAlert";
import { loadEthHistory } from "../src/core/ethActivity";
import { local, newDataKey, setDataKey } from "../src/ext/platform";

const read = (p: string) => fs.readFileSync(new URL(p, import.meta.url), "utf8");
const TX = "ab".repeat(32);
const ETH = "0x" + "11".repeat(20);
beforeEach(() => setDataKey(newDataKey()));

describe("1.0.7: written down before it is sent", () => {
  it("lists a crossing once, and can forget one the network refused", async () => {
    await local.remove("crossings");
    await store.addCrossing({ txid: TX, eth: ETH, amount: 5n, at: 1, unsure: true });
    expect((await store.crossings(ETH)).map((c) => [c.txid, c.unsure])).toEqual([[TX, true]]);
    // The same transaction written again replaces its line: confirmed, and never listed twice.
    await store.addCrossing({ txid: TX, eth: ETH, amount: 5n, at: 1 });
    expect((await store.crossings(ETH)).map((c) => [c.txid, c.unsure])).toEqual([[TX, undefined]]);
    await store.addCrossing({ txid: "cd".repeat(32), eth: ETH, amount: 7n, at: 2 });
    await store.dropCrossing(TX);
    expect((await store.crossings(ETH)).map((c) => c.txid)).toEqual(["cd".repeat(32)]);
  });
  it("records a bridge deposit before the Pearl network sees it, and sends nothing when it cannot", () => {
    const s = read("../src/ui/store.ts");
    const pay = s.slice(s.indexOf("export async function pay("), s.indexOf("/** What this device sent"));
    expect(pay.indexOf("await before(txid)")).toBeGreaterThan(0);
    expect(pay.indexOf("await before(txid)")).toBeLessThan(pay.indexOf(".broadcast(hex)"));
    expect(pay).toMatch(/catch \{\s*throw new Error\("Keshi could not save a record of this payment[^"]*Nothing was sent\."\)/);
    const app = read("../src/ui/app.tsx");
    const confirm = app.slice(app.indexOf("const crossing: Omit<store.Crossing"), app.indexOf("await local.remove(BRIDGE_DRAFT)"));
    expect(confirm).toContain("store.addCrossing({ ...crossing, txid: id, unsure: true })");
    // A clear refusal removes the line; an unclear answer keeps it and says where to look.
    expect(confirm).toContain("e instanceof core.Rejected) await store.dropCrossing(signedId)");
    expect(confirm).toContain("under Your crossings");
    expect(app).toContain("Keshi could not confirm this payment went out. Check Activity before sending again.");
  });
  it("records the return to Pearl before Ethereum sees it", () => {
    const s = read("../src/ui/store.ts");
    const back = s.slice(s.indexOf("async function bridgeBack_("), s.indexOf("export async function bridgeDepositAddress"));
    const burn = back.slice(back.indexOf("requestBurn"));
    expect(burn.indexOf("await addCrossing({ ...record, unsure: true })")).toBeGreaterThan(0);
    expect(burn.indexOf("await addCrossing({ ...record, unsure: true })")).toBeLessThan(burn.indexOf("rpc.send(signed.raw, signed.hash)"));
    expect(burn).toContain("if (core.ethRefused(e)) await dropCrossing(record.txid)");
  });
  it("records the swap of a USDT purchase before Ethereum sees it", () => {
    const u = read("../src/core/uniswap.ts");
    const end = u.slice(u.indexOf("const signedSwap = signEthTx("), u.indexOf("const hash = await rpc.send(signedSwap.raw") + 60);
    expect(end.indexOf("await onSent(signedSwap.hash")).toBeGreaterThan(0);
    expect(end.indexOf("await onSent(signedSwap.hash")).toBeLessThan(end.indexOf("rpc.send(signedSwap.raw"));
    expect(end).toContain("throw new Error(NOT_RECORDED)");
  });
  it("tells a refusal from a lost answer", () => {
    expect(core.ethRefused(new Error("insufficient funds for gas * price + value"))).toBe(true);
    expect(core.ethRefused(new Error("nonce too low"))).toBe(true);
    expect(core.ethRefused(new Error(core.NOT_RECORDED))).toBe(true);
    expect(core.ethRefused(new Error("Failed to fetch"))).toBe(false);
    expect(core.ethRefused(new Error("Ethereum server gave an unreadable answer"))).toBe(false);
    expect(core.ethRefused("x")).toBe(false);
  });
});

describe("1.0.7: the price signed is the price for the amount on screen", () => {
  it("waits for the new price once the amount typed changes, and checks again at signing", () => {
    const app = read("../src/ui/app.tsx");
    expect(app).toContain("const quoteStale = side === \"buy\" ? !!uniBuy && uniBuy.wprl !== grains : !!uniSell && uniSell.amountIn !== grains;");
    const sign = app.slice(app.indexOf("const swapUni = async () => {"), app.indexOf("await store.buyWithEth(secrets, uniBuy!, setStep)"));
    expect(sign).toContain("if (quoteStale || loading) return setError(");
    expect(app).toContain("disabled={busy || quoteStale || !hold");
  });
});

describe("1.0.7: NEAR Intents and the testnet swap are gone", () => {
  it("leaves no code, host or setting of either", () => {
    for (const f of ["../src/core/near.ts", "../src/core/keshiSwap.ts", "../src/core/swapEvm.ts", "../src/ext/swaps.ts"]) expect(fs.existsSync(new URL(f, import.meta.url)), f).toBe(false);
    const manifest = read("../static/manifest.base.json");
    for (const host of ["swap.keshiwallet.com", "robinhood", "chaindefuser"]) expect(manifest).not.toContain(host);
    expect(read("../fees.config.json")).not.toMatch(/near/i);
    const src = ["../src/ui/app.tsx", "../src/ui/store.ts", "../src/ext/background.ts", "../src/core/index.ts"].map(read).join("\n");
    expect(src).not.toMatch(/NEAR_API|NearSheet|KeshiSwap|kswap|runSwaps|swapTick|nearWatch/);
  });
  it("lets the background sign nothing", () => {
    const bg = read("../src/ext/background.ts");
    expect(bg).not.toMatch(/privateKey|signEthTx|core\.sign\(|\.sign\(/);
    expect(bg).toContain("It never signs anything.");
  });
});

describe("1.0.7: a price alert is not lost when its notification cannot be shown", () => {
  const r = { side: "above" as const, target: 3, price: 3.02, at: 1_000_000 };
  it("keeps what is still to show, checked, for six hours", () => {
    expect(readDue(undefined, r.at)).toEqual([]);
    expect(readDue([r, { side: "sideways", target: 3, price: 3, at: 1 }, { ...r, target: -1 }, "x"], r.at + 1000)).toEqual([r]);
    expect(readDue([r], r.at + DUE_MAX_MS + 1)).toEqual([]);
    expect(readDue([1, 2, 3, 4, 5, 6].map((i) => ({ ...r, target: r.target + i, at: r.at + i })), r.at + 10)).toHaveLength(4);
    expect(readReached(r)).toEqual(r);
    expect(readReached({ ...r, price: "3" })).toBeNull();
  });
  it("moves a reached target to the notifications still due before showing it, and forgets it only once shown", () => {
    const bg = read("../src/ext/background.ts");
    const check = bg.slice(bg.indexOf("async function checkPrice"), bg.indexOf("async function showDue"));
    expect(check.indexOf('local.set("priceAlertDue"')).toBeLessThan(check.lastIndexOf("await showDue();"));
    expect(check.indexOf('local.set("priceAlertDue"')).toBeLessThan(check.indexOf('local.remove("priceAlert")'));
    const show = bg.slice(bg.indexOf("async function showDue"), bg.indexOf("function notifyPayout"));
    expect(show).toContain("if (!(await announce(priceAlertText(r.side, r.target, r.price)))) left.push(r);");
    // The browser's own answer decides: an error while creating the notification is "not shown".
    expect(bg).toContain("() => done(!chrome.runtime.lastError)");
    // Settings reads the state again while open, and says what was reached.
    const ui = read("../src/ui/extras.tsx");
    expect(ui).toContain("setInterval(again, 5000)");
    expect(ui).toContain("Reached: Pearl went above");
  });
});

describe("1.0.7: the export says what it covers", () => {
  const item = (i: number) => ({ hash: "0x" + i.toString(16).padStart(64, "0"), timestamp: "2026-11-01T00:00:00Z", from: { hash: "0x" + "22".repeat(20) }, to: { hash: "0x" + "11".repeat(20) }, value: "1", status: "ok", result: "success" });
  it("knows when Ethereum's history went on past what was read", async () => {
    const answer = (more: boolean) => (async (url: string) => new Response(JSON.stringify(String(url).includes("/transactions") && !String(url).includes("internal") ? { items: [item(1)], next_page_params: more ? { page: 2 } : null } : { items: [], next_page_params: null }))) as unknown as typeof fetch;
    expect((await loadEthHistory("0x" + "11".repeat(20), answer(false), 2)).partial).toBe(false);
    expect((await loadEthHistory("0x" + "11".repeat(20), answer(true), 2)).partial).toBe(true);
  });
  it("tries once more when the explorer fails, and shows the rest when only the third list is missing", async () => {
    const A = "0x" + "11".repeat(20);
    const ok = (items: unknown[]) => new Response(JSON.stringify({ items, next_page_params: null }));
    // A server error once, then an answer: the reading succeeds, and no "?" is left hanging on the address.
    const seen: string[] = [];
    let failed = false;
    const flaky = (async (url: string) => {
      seen.push(String(url));
      if (!failed && String(url).endsWith("/transactions")) return (failed = true), new Response("", { status: 500 });
      return ok(String(url).endsWith("/transactions") ? [item(1)] : []);
    }) as unknown as typeof fetch;
    const got = await loadEthHistory(A, flaky, 2);
    expect([got.items.length, got.partial, got.skipped]).toEqual([1, false, false]);
    expect(seen.filter((u) => u.endsWith("/transactions"))).toHaveLength(2);
    for (const u of seen) expect(u).not.toMatch(/[?&]$/);
    // The third list keeps failing: the rest is shown, and said to be incomplete.
    const noInner = (async (url: string) => (String(url).includes("internal-transactions") ? new Response("", { status: 500 }) : ok(String(url).endsWith("/transactions") ? [item(1)] : []))) as unknown as typeof fetch;
    const part = await loadEthHistory(A, noInner, 2);
    expect([part.items.length, part.partial, part.skipped]).toEqual([1, true, true]);
    // The main list keeps failing: nothing is invented, the reading fails with the server's code.
    const down = (async () => new Response("", { status: 500 })) as unknown as typeof fetch;
    await expect(loadEthHistory(A, down, 2)).rejects.toThrow("Ethereum history unavailable (500)");
  });
  it("shows complete, partial or missing for each chain before the download, and warns about amounts", () => {
    const ui = read("../src/ui/extras.tsx");
    for (const t of ["Pearl: complete.", "Pearl: the most recent part only", "Ethereum: complete, as the public explorer Blockscout lists it.", "Ethereum: incomplete (the public explorer gave only part of it", "Ethereum: not in the file, its history could not be read right now.", "Amounts are written in full, even when Hide amounts is on."]) expect(ui).toContain(t);
    expect(ui).not.toContain("whole history");
    const app = read("../src/ui/app.tsx");
    expect(app).toContain('setEthCover("unavailable")');
    expect(app).toContain('setEthCover(h.partial ? "partial" : "complete")');
  });
});

describe("1.0.7: choices stay choices", () => {
  const app = read("../src/ui/app.tsx");
  it("never turns Check Ethereum automatically back on by opening a screen", () => {
    expect(app).not.toContain("saveSettings({ ethereum: true })");
    expect(app.match(/saveSettings\(\{ ethereum: /g)).toEqual(["saveSettings({ ethereum: "]);
    expect(app).toContain("Once off, it stays off until you turn it back on.");
  });
  it("shows no exact amount in a chart's hover text while amounts are hidden", () => {
    expect(app).toContain("title={hidden ? undefined : `${formatPrl(d.total, 4)} PRL in ${d.count} payout");
  });
  it("points to Display for Hide amounts, and never rewrites a wallet's name in the picker", () => {
    expect(app).toContain("Balances are hidden (Settings → Display).");
    expect(app).toContain('<span translate="no">{w.name}</span>\n                <small>{i === active ? "In use" : ""}</small>');
  });
  it("claims only what was checked", () => {
    expect(app).not.toContain("has never been used");
    expect(app).not.toContain("Real yield");
    expect(app).toContain("no payment was found on this wallet's first addresses");
  });
});
