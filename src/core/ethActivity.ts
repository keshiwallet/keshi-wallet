// What moved on the wallet's Ethereum address: ETH in and out, WPEARL from the
// bridge, swaps on Uniswap, WETH unwrapped. Read from Blockscout's public API
// (no account, no key) and shown in Activity next to the Pearl payments.

import { WPRL_CONTRACT } from "./bridge";
import { UNI_ROUTER, WETH } from "./uniswap";

const BLOCKSCOUT = "https://eth.blockscout.com/api/v2";
const ZERO = "0x0000000000000000000000000000000000000000";

export type EthKind = "received" | "sent" | "swap" | "bridge-in" | "bridge-out" | "unwrap" | "wrap" | "contract";

export interface EthLeg {
  /** ETH, WPEARL, WETH, USDT, or the token's symbol. */
  asset: string;
  /** Signed: positive came in, negative went out. */
  amount: bigint;
  decimals: number;
  /** The token's contract (lowercase), for every token: two tokens with the same name stay apart (1.0.8). None for ETH. */
  contract?: string;
}

export interface EthActivity {
  hash: string;
  /** Unix seconds; 0 while pending. */
  time: number;
  kind: EthKind;
  /** The main movement, shown big. */
  main: EthLeg;
  /** The other side of a swap, shown small. */
  other?: EthLeg;
  /** Who it came from or went to, when it is a plain transfer. */
  counterparty?: string;
  failed?: boolean;
  /** An unknown token that arrived uninvited: the Ethereum version of a dust payment. */
  flag?: "airdrop";
}

/** Tokens Keshi knows and shows by name. Anything else that arrives on its own is treated as spam until proven otherwise. */
export const KNOWN_TOKENS = new Set([WPRL_CONTRACT, WETH, "0xdAC17F958D2ee523a2206206994597C13D831ec7", "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"].map((a) => a.toLowerCase()));

const lc = (s: unknown) => String(s ?? "").toLowerCase();
const when = (t: unknown) => (t ? Math.floor(new Date(String(t)).getTime() / 1000) || 0 : 0);
/** The names Keshi gives the contracts it knows. A name comes from the contract's address, never from what a token calls itself. */
const NAMED: Record<string, string> = {
  [WPRL_CONTRACT.toLowerCase()]: "WPEARL",
  [WETH.toLowerCase()]: "WETH",
  "0xdac17f958d2ee523a2206206994597c13d831ec7": "USDT",
  "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48": "USDC",
};
/** Names another contract may not wear as they are: shown with a question mark, so it is never priced, badged or added up as the real asset. */
const RESERVED = /^(eth|weth|prl|pearl|wprl|wpearl|usdt|usdc)$/i;
export const symbolOf = (t: any): string => {
  const known = NAMED[lc(t?.token?.address)];
  if (known) return known;
  const s = String(t?.token?.symbol ?? "TOKEN").trim().slice(0, 12) || "TOKEN";
  return RESERVED.test(s) ? `${s}?` : s;
};

/**
 * Turns Blockscout's three lists (transactions, token transfers, internal
 * transactions) into one entry per transaction, from the address's point of view.
 */
export function ethActivityOf(address: string, txs: any[], transfers: any[], internals: any[]): EthActivity[] {
  const me = lc(address), router = lc(UNI_ROUTER), weth = lc(WETH), wprl = lc(WPRL_CONTRACT);
  const byHash = new Map<string, { time: number; legs: EthLeg[]; to: string; from: string; failed: boolean; counter?: string; unknownIn?: boolean }>();
  const at = (hash: string, time: number) => {
    let g = byHash.get(hash);
    if (!g) byHash.set(hash, (g = { time, legs: [], to: "", from: "", failed: false }));
    if (!g.time && time) g.time = time;
    return g;
  };
  const add = (g: { legs: EthLeg[] }, leg: EthLeg) => {
    // Grouped by contract, not by name (1.0.8): a look-alike is never added to the real token.
    const same = g.legs.find((l) => l.asset === leg.asset && l.contract === leg.contract);
    if (same) same.amount += leg.amount;
    else g.legs.push(leg);
  };
  for (const t of txs) {
    const hash = String(t?.hash ?? "");
    if (!hash) continue;
    const g = at(hash, when(t.timestamp));
    g.to = lc(t?.to?.hash);
    g.from = lc(t?.from?.hash);
    g.failed = t?.status === "error" || t?.result === "error";
    const value = BigInt(String(t?.value ?? "0"));
    if (value > 0n && !g.failed) {
      if (g.to === me && g.from !== me) add(g, { asset: "ETH", amount: value, decimals: 18 });
      if (g.from === me && g.to !== me) add(g, { asset: "ETH", amount: -value, decimals: 18 });
    }
    if (g.from === me) g.counter = g.to;
    else if (g.to === me) g.counter = g.from;
  }
  for (const t of transfers) {
    const hash = String(t?.transaction_hash ?? "");
    const value = BigInt(String(t?.total?.value ?? "0"));
    if (!hash || value <= 0n) continue;
    const g = at(hash, when(t.timestamp));
    const decimals = Number(t?.total?.decimals ?? t?.token?.decimals ?? 18);
    const asset = symbolOf(t);
    const contract = /^0x[0-9a-f]{40}$/.test(lc(t?.token?.address)) ? lc(t?.token?.address) : undefined;
    const from = lc(t?.from?.hash), to = lc(t?.to?.hash);
    if (to === me && from !== me) {
      add(g, { asset, amount: value, decimals, contract });
      if (!KNOWN_TOKENS.has(lc(t?.token?.address))) g.unknownIn = true;
    }
    if (from === me && to !== me) add(g, { asset, amount: -value, decimals, contract });
    if (lc(t?.token?.address) === wprl) {
      if (from === ZERO) g.counter = "bridge-in";
      if (to === ZERO) g.counter = "bridge-out";
    }
    if (!g.counter) g.counter = to === me ? from : to;
  }
  for (const t of internals) {
    const hash = String(t?.transaction_hash ?? "");
    const value = BigInt(String(t?.value ?? "0"));
    if (!hash || value <= 0n || t?.success === false) continue;
    const g = at(hash, when(t.timestamp));
    const from = lc(t?.from?.hash), to = lc(t?.to?.hash);
    if (to === me && from !== me) add(g, { asset: "ETH", amount: value, decimals: 18 });
    if (from === me && to !== me) add(g, { asset: "ETH", amount: -value, decimals: 18 });
  }
  const out: EthActivity[] = [];
  for (const [hash, g] of byHash) {
    const legs = g.legs.filter((l) => l.amount !== 0n);
    const ins = legs.filter((l) => l.amount > 0n), outs = legs.filter((l) => l.amount < 0n);
    let kind: EthKind;
    let main: EthLeg | undefined, other: EthLeg | undefined;
    if (g.counter === "bridge-in") {
      kind = "bridge-in";
      main = ins.find((l) => l.asset === "WPEARL") ?? ins[0];
    } else if (g.counter === "bridge-out") {
      kind = "bridge-out";
      main = outs.find((l) => l.asset === "WPEARL") ?? outs[0];
    } else if ((g.to === router && legs.length) || (ins.length && outs.length)) {
      kind = "swap";
      main = outs[0] ?? ins[0];
      other = outs[0] ? ins[0] : undefined;
    } else if (g.to === weth && ins.length === 1 && ins[0]!.asset === "ETH" && legs.length === 1) {
      kind = "unwrap";
      main = ins[0];
    } else if (g.to === weth && outs.length === 1 && outs[0]!.asset === "ETH" && legs.length === 1) {
      kind = "wrap";
      main = outs[0];
    } else if (ins.length) {
      kind = "received";
      main = ins[0];
    } else if (outs.length) {
      kind = "sent";
      main = outs[0];
    } else if (g.from === me && g.failed) {
      // A transaction of ours that failed: nothing moved, but the fee was spent. A plain permission (approve) is left out.
      kind = "contract";
      main = { asset: "ETH", amount: 0n, decimals: 18 };
    } else continue;
    if (!main) continue;
    const counterparty = g.counter && g.counter.startsWith("0x") ? g.counter : undefined;
    // An unknown token that came in through a transaction we did not send: an airdrop, almost always a lure.
    const flag = g.unknownIn && g.from !== me && kind === "received" ? ("airdrop" as const) : undefined;
    out.push({ hash, time: g.time, kind, main, other, counterparty, failed: g.failed || undefined, flag });
  }
  out.sort((a, b) => (b.time || Infinity) - (a.time || Infinity));
  return out;
}

type Fetch = typeof fetch;
/** How long before the one retry of a request the explorer failed. */
const RETRY_MS = 700;

/**
 * `more`: the list went on past the pages read. Since 1.0.8 it also says when the list is not known to be whole:
 * an answer whose shape is wrong, entries that cannot be read, or a later page that failed. What was read before
 * is kept; only a first page that cannot be read at all fails the list.
 */
async function page(fetcher: Fetch, path: string, maxPages: number, more?: { more: boolean }): Promise<any[]> {
  const items: any[] = [];
  const unsure = () => more && (more.more = true);
  let next: Record<string, unknown> | null = null;
  for (let i = 0; i < maxPages; i++) {
    // Null values are left out: the explorer refuses a field it does not expect, and "null" as text is one.
    const q: string = new URLSearchParams(next ? Object.fromEntries(Object.entries(next).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => [k, String(v)])) : {}).toString();
    // No "?" or "&" left hanging at the end of the address when there is nothing to add.
    const url: string = `${BLOCKSCOUT}${path}${q ? (path.includes("?") ? "&" : "?") + q : ""}`;
    const ask = (): Promise<Response> => fetcher(url, { headers: { accept: "application/json" }, cache: "no-store" });
    let j: any;
    try {
      // The public explorer sometimes answers with a server error for a moment: one more try before giving up (1.0.7).
      let res: Response | null = await ask().catch(() => null);
      if (!res || res.status >= 500) {
        await new Promise((r) => setTimeout(r, RETRY_MS));
        res = await ask();
      }
      if (res.status === 404 && i === 0) return items; // an address Blockscout has never seen: nothing happened there yet
      if (!res.ok) throw new Error(`Ethereum history unavailable (${res.status})`);
      j = await res.json();
    } catch (e) {
      // A later page that fails leaves what was read, said to be incomplete; a first page that fails fails the list.
      if (i === 0) throw e;
      unsure();
      break;
    }
    // A list must be a list: anything else is not "nothing happened", it is an answer Keshi cannot vouch for.
    if (!j || typeof j !== "object" || !Array.isArray(j.items)) {
      if (i === 0) throw new Error("Ethereum history unreadable");
      unsure();
      break;
    }
    const good = j.items.filter((x: unknown) => x && typeof x === "object");
    if (good.length !== j.items.length) unsure();
    items.push(...good);
    const np = j.next_page_params;
    if (np !== null && np !== undefined && (typeof np !== "object" || Array.isArray(np))) {
      unsure();
      break;
    }
    next = np ?? null;
    if (!next) break;
    // The last page allowed was read and the server still names a next one: older entries were left out.
    if (i === maxPages - 1) unsure();
  }
  return items;
}

/** The address's Ethereum history, newest first. `maxPages` × 50 entries per list at most. */
export async function loadEthActivity(address: string, fetcher: Fetch = (...a) => fetch(...a), maxPages = 4): Promise<EthActivity[]> {
  return (await loadEthHistory(address, fetcher, maxPages)).items;
}

/**
 * The same, and whether it is all of it (1.0.7): `partial` when one of the lists went on past the pages read, or
 * (1.0.8) could not be read whole. `skipped`: one list could not be read at all; the others are still shown. Only
 * when neither the transactions nor the token transfers can be read is there no history.
 */
export async function loadEthHistory(address: string, fetcher: Fetch = (...a) => fetch(...a), maxPages = 4): Promise<{ items: EthActivity[]; partial: boolean; skipped: boolean }> {
  const cut = { more: false };
  let skipped = 0;
  let first: unknown;
  const lost = <T,>(p: Promise<T[]>): Promise<T[] | null> =>
    p.catch((e) => {
      skipped++;
      first ??= e;
      return null;
    });
  const [txs, transfers, internals] = await Promise.all([
    lost(page(fetcher, `/addresses/${address}/transactions`, maxPages, cut)),
    lost(page(fetcher, `/addresses/${address}/token-transfers?type=ERC-20`, maxPages, cut)),
    // The third list (ETH paid out by contracts, such as the ETH of a swap) is the one the explorer fails most (1.0.7).
    lost(page(fetcher, `/addresses/${address}/internal-transactions`, maxPages, cut)),
  ]);
  if (txs === null && transfers === null) throw first instanceof Error ? first : new Error("Ethereum history unavailable");
  return { items: ethActivityOf(address, txs ?? [], transfers ?? [], internals ?? []), partial: cut.more || skipped > 0, skipped: skipped > 0 };
}

export const ETH_KIND_LABEL: Record<EthKind, string> = {
  received: "Received on Ethereum",
  sent: "Sent on Ethereum",
  swap: "Swapped",
  "bridge-in": "Bridge arrived on Ethereum",
  "bridge-out": "Sent back to Pearl",
  unwrap: "Turned WETH into ETH",
  wrap: "Turned ETH into WETH",
  contract: "Ethereum transaction",
};
