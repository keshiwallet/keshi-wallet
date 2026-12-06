import { HDKey } from "@scure/bip32";
import { mnemonicToSeedSync } from "@scure/bip39";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import { cleanPhrase } from "./keys";
import { remoteText } from "./network";

// The small part of Ethereum that Keshi needs to hold WPEARL and send it back
// through the bridge: one account from the same recovery phrase, token
// balances, and signing two kinds of contract call. Nothing else.

export const ETH_CHAIN_ID = 1n;
const RPCS = ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org"];

/**
 * Flashbots Protect: swaps go straight to block builders instead of the public waiting room,
 * so bots cannot see a swap coming and trade around it ("sandwich"). A swap that would fail is
 * not included, so it costs nothing. Free, no account. Only swaps take this route: plain sends,
 * permissions and bridge returns have nothing a bot could take, and stay visible to the public
 * servers that work out the next transaction number.
 */
export const PRIVATE_RPC = "https://rpc.flashbots.net/fast";
/** Status of a transaction sent through Flashbots Protect, while it is still private. */
export const PRIVATE_STATUS = "https://protect.flashbots.net/tx/";
let privateSend = true;
/** Settings > Privacy > "Send Ethereum transactions privately". On by default. */
export const setPrivateEthSend = (on: boolean): void => {
  privateSend = on;
};
export const privateEthSend = (): boolean => privateSend;
/** Lowest tip on Ethereum: Flashbots drops transactions that tip nothing. */
const MIN_TIP = 10_000_000n; // 0.01 gwei

/**
 * Swaps sent privately and not yet in a block, by sender: public servers cannot see them, so the
 * next transaction number is worked out here too. Kept in memory, and copied to the browser's session
 * storage by the app (see keepPrivatePending), so closing and reopening Keshi does not forget them.
 */
const privatePending = new Map<string, { hash: string; nonce: bigint; at: number }>();
let savePending: ((json: string) => void) | null = null;
const persistPending = () => {
  const out: Record<string, { hash: string; nonce: string; at: number }> = {};
  for (const [k, v] of privatePending) out[k] = { hash: v.hash, nonce: v.nonce.toString(), at: v.at };
  try {
    savePending?.(JSON.stringify(out));
  } catch {
    /* best effort */
  }
};
/** Restore the private swaps still waiting (from the session copy) and keep that copy up to date from now on. */
export function keepPrivatePending(saved: string | undefined | null, save: (json: string) => void): void {
  try {
    const j = saved ? JSON.parse(saved) : {};
    for (const [k, v] of Object.entries<any>(j))
      if (/^0x[0-9a-f]{40}$/.test(k) && /^0x[0-9a-f]{64}$/.test(String(v?.hash)) && /^\d+$/.test(String(v?.nonce)) && Number.isFinite(v?.at) && Date.now() - v.at < 15 * 60_000 && !privatePending.has(k))
        privatePending.set(k, { hash: v.hash, nonce: BigInt(v.nonce), at: v.at });
  } catch {
    /* a damaged copy is ignored */
  }
  savePending = save;
  persistPending();
}

/** The nonce written in a signed EIP-1559 transaction (0x02 ‖ rlp([chainId, nonce, …])). */
export function nonceOfRaw(raw: string): bigint | null {
  try {
    const b = hexToBytes(raw.replace(/^0x/, ""));
    if (b[0] !== 2) return null;
    let i = 1;
    const head = b[i]!;
    i += head >= 0xf8 ? 1 + (head - 0xf7) : 1; // list header
    const item = (): Uint8Array => {
      const h = b[i]!;
      if (h < 0x80) return b.slice(i, ++i);
      if (h <= 0xb7) {
        const v = b.slice(i + 1, i + 1 + (h - 0x80));
        i += 1 + (h - 0x80);
        return v;
      }
      const n = h - 0xb7;
      let len = 0;
      for (let k = 0; k < n; k++) len = len * 256 + b[i + 1 + k]!;
      const v = b.slice(i + 1 + n, i + 1 + n + len);
      i += 1 + n + len;
      return v;
    };
    item(); // chain id
    const n = item();
    return n.length ? BigInt("0x" + bytesToHex(n)) : 0n;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------- account */

export interface EthAccount {
  address: string; // checksummed
  privateKey: Uint8Array;
}

export function checksumAddress(hex40: string): string {
  const lower = hex40.toLowerCase().replace(/^0x/, "");
  const hash = bytesToHex(keccak_256(new TextEncoder().encode(lower)));
  let out = "0x";
  for (let i = 0; i < 40; i++) out += parseInt(hash[i]!, 16) >= 8 ? lower[i]!.toUpperCase() : lower[i]!;
  return out;
}

export function addressFromPrivateKey(priv: Uint8Array): string {
  const pub = secp256k1.getPublicKey(priv, false).slice(1);
  return checksumAddress(bytesToHex(keccak_256(pub).slice(12)));
}

/**
 * Standard Ethereum account m/44'/60'/0'/0/n: for account 0 the same one MetaMask
 * shows first for this phrase, and for account n its "Account n+1".
 */
export function ethAccountFromPhrase(phrase: string, account = 0): EthAccount {
  if (!Number.isInteger(account) || account < 0 || account >= 0x80000000) throw new Error("Invalid account number");
  const node = HDKey.fromMasterSeed(mnemonicToSeedSync(cleanPhrase(phrase), "")).derive(`m/44'/60'/0'/0/${account}`);
  const privateKey = node.privateKey!;
  return { address: addressFromPrivateKey(privateKey), privateKey };
}

/* ----------------------------------------------------------------- RLP */

type Rlp = Uint8Array | Rlp[];

const beBytes = (n: bigint): Uint8Array => {
  if (n === 0n) return new Uint8Array(0);
  let h = n.toString(16);
  if (h.length % 2) h = "0" + h;
  return hexToBytes(h);
};

function rlpLen(len: number, offset: number): Uint8Array {
  if (len <= 55) return Uint8Array.of(offset + len);
  const l = beBytes(BigInt(len));
  return concatBytes(Uint8Array.of(offset + 55 + l.length), l);
}

export function rlp(item: Rlp): Uint8Array {
  if (item instanceof Uint8Array) {
    if (item.length === 1 && item[0]! < 0x80) return item;
    return concatBytes(rlpLen(item.length, 0x80), item);
  }
  const body = concatBytes(...item.map(rlp));
  return concatBytes(rlpLen(body.length, 0xc0), body);
}

/* ------------------------------------------------------------ call data */

const word = (n: bigint): Uint8Array => hexToBytes(n.toString(16).padStart(64, "0"));
const addrWord = (a: string): Uint8Array => hexToBytes(a.slice(2).toLowerCase().padStart(64, "0"));
const selector = (sig: string): Uint8Array => keccak_256(new TextEncoder().encode(sig)).slice(0, 4);

export const callData = {
  balanceOf: (owner: string) => concatBytes(selector("balanceOf(address)"), addrWord(owner)),
  allowance: (owner: string, spender: string) => concatBytes(selector("allowance(address,address)"), addrWord(owner), addrWord(spender)),
  approve: (spender: string, amount: bigint) => concatBytes(selector("approve(address,uint256)"), addrWord(spender), word(amount)),
  transfer: (to: string, amount: bigint) => concatBytes(selector("transfer(address,uint256)"), addrWord(to), word(amount)),
  /** WETH only: turn wrapped ETH back into plain ETH. */
  withdraw: (amount: bigint) => concatBytes(selector("withdraw(uint256)"), word(amount)),
  requestBurn: (amount: bigint, pearlAddress: string) => {
    const text = new TextEncoder().encode(pearlAddress);
    const padded = new Uint8Array(Math.ceil(text.length / 32) * 32);
    padded.set(text);
    return concatBytes(selector("requestBurn(uint256,string)"), word(amount), word(64n), word(BigInt(text.length)), padded);
  },
};

/* -------------------------------------------------------- transactions */

export interface EthTx {
  nonce: bigint;
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: bigint;
  gasLimit: bigint;
  to: string;
  value: bigint;
  data: Uint8Array;
}

let sendJournal: ((hash: string, nonce: number | null) => Promise<void>) | null = null;
/** Lets the wallet keep a lasting record of what it signs: called by `EthRpc.send` before anything goes out. */
export const setSendJournal = (fn: typeof sendJournal) => void (sendJournal = fn);

/** Sign an EIP-1559 transaction for Ethereum mainnet, or for another EVM chain when `chainId` is given. Returns the raw transaction and its hash. */
export function signEthTx(tx: EthTx, privateKey: Uint8Array, chainId: bigint = ETH_CHAIN_ID): { raw: string; hash: string } {
  const fields: Rlp[] = [beBytes(chainId), beBytes(tx.nonce), beBytes(tx.maxPriorityFeePerGas), beBytes(tx.maxFeePerGas), beBytes(tx.gasLimit), hexToBytes(tx.to.slice(2)), beBytes(tx.value), tx.data, []];
  const digest = keccak_256(concatBytes(Uint8Array.of(2), rlp(fields)));
  const sig = secp256k1.sign(digest, privateKey, { prehash: false, format: "recovered" });
  const recovery = sig[0]!;
  const r = BigInt("0x" + bytesToHex(sig.slice(1, 33)));
  const s = BigInt("0x" + bytesToHex(sig.slice(33, 65)));
  const signed = concatBytes(Uint8Array.of(2), rlp([...fields, beBytes(BigInt(recovery)), beBytes(r), beBytes(s)]));
  return { raw: "0x" + bytesToHex(signed), hash: "0x" + bytesToHex(keccak_256(signed)) };
}

/* ------------------------------------------------------------------ RPC */

const hex = (n: bigint) => "0x" + n.toString(16);

const GWEI = 1_000_000_000n;
/** Ceilings on what the wallet will sign for Ethereum fees, whatever a server says. */
export const MAX_TIP = 5n * GWEI;
export const MAX_BASE_FEE = 150n * GWEI;
export const MAX_GAS = 900_000n;

/** The delegate behind an EIP-7702 code ("0xef0100" + 20 bytes), or null for anything else. */
export function delegationOf(code: string): string | null {
  const c = String(code ?? "").toLowerCase();
  return /^0xef0100[0-9a-f]{40}$/.test(c) ? "0x" + c.slice(8) : null;
}

/** keccak256("Transfer(address,address,uint256)"): the event every ERC-20 emits when tokens move. */
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

/** Said when the record of a transaction cannot be written on this device: the transaction is then not sent. */
export const NOT_RECORDED = "Keshi could not save a record of this transaction on this device, so it was not sent. Free some space in your browser or restart it, then try again. Nothing was sent.";
/**
 * An answer that leaves open whether a transaction went out (1.0.8): a refusal Keshi could not check against the
 * network, or a private route that did not answer. Never taken for a refusal: whatever was written down stays.
 */
export class EthUnclear extends Error {}
/** An answer that is about the transaction itself (its fee, number or balance): it did not go out. Anything else leaves it unknown. */
export const ethRefused = (e: unknown): boolean =>
  e instanceof Error && !(e instanceof EthUnclear) && (e.message === NOT_RECORDED || /insufficient|nonce|underpriced|exceeds|revert|fee|intrinsic gas|gas required/i.test(e.message));

/** Where a transaction stands (1.0.8). "unreachable": no server answered, which says nothing about the transaction. */
export type EthTxState = { state: "confirmed" | "failed"; block: bigint } | { state: "open" } | { state: "unreachable" };

export class EthRpc {
  constructor(
    private fetcher: typeof fetch = (...a) => fetch(...a),
    private urls: string[] = RPCS,
  ) {}

  private async call(method: string, params: unknown[]): Promise<any> {
    let last: unknown;
    for (const url of this.urls) {
      try {
        const res = await this.fetcher(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
        const j = await res.json();
        if (j && j.error) throw new Error(remoteText("Ethereum", j.error.message));
        // Only a well-formed answer to this very request counts: a gateway error page or a half answer must not pass for a result.
        if (!res.ok || !j || typeof j !== "object" || String(j.id) !== "1" || !("result" in j)) throw new Error("Ethereum server gave an unreadable answer");
        return j.result;
      } catch (e) {
        last = e;
        // A refusal from the network itself (not a connection problem) will not improve on another server.
        if (e instanceof Error && /revert|insufficient|nonce|underpriced|exceeds/i.test(e.message)) break;
      }
    }
    throw last instanceof Error ? last : new Error("Could not reach Ethereum");
  }

  async ethBalance(address: string): Promise<bigint> {
    return BigInt(await this.call("eth_getBalance", [address, "latest"]));
  }
  /**
   * The contract this address delegates to under EIP-7702, or null. Keshi never signs such a
   * delegation, so one on the wallet's own address means it was set elsewhere with the same
   * key: whatever that contract allows can then move the address's funds.
   */
  async delegation(address: string): Promise<string | null> {
    const code = String((await this.call("eth_getCode", [address, "latest"])) ?? "0x").toLowerCase();
    return delegationOf(code);
  }
  /** Time of the latest block, in seconds. */
  async latestTime(): Promise<number> {
    const b = await this.call("eth_getBlockByNumber", ["latest", false]);
    const t = Number(BigInt(b?.timestamp ?? "0x0"));
    if (!Number.isSafeInteger(t) || t <= 0) throw new Error("Ethereum server gave an unreadable answer");
    return t;
  }
  /** Current price of gas, in wei. */
  async gasPrice(): Promise<bigint> {
    return BigInt(await this.call("eth_gasPrice", []));
  }
  /** The lowest gas price any of the servers reports: a hostile server can only make fees look cheaper, never dearer. */
  async gasPriceMin(): Promise<bigint> {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_gasPrice", params: [] });
    const answers = await Promise.allSettled(
      this.urls.map(async (url) => {
        const j = await (await this.fetcher(url, { method: "POST", headers: { "content-type": "application/json" }, body })).json();
        if (!j || j.error || typeof j.result !== "string") throw new Error("bad");
        return BigInt(j.result);
      }),
    );
    const prices = answers.flatMap((a) => (a.status === "fulfilled" && a.value > 0n ? [a.value] : []));
    if (!prices.length) throw new Error("Could not read this network's current fee. Try again in a moment.");
    return prices.reduce((m, p) => (p < m ? p : m));
  }
  private async read(to: string, data: Uint8Array): Promise<bigint> {
    const r = await this.call("eth_call", [{ to, data: "0x" + bytesToHex(data) }, "latest"]);
    return r && r !== "0x" ? BigInt(r) : 0n;
  }
  /** Raw result of a read-only contract call, as a 0x hex string. */
  async raw(to: string, data: Uint8Array): Promise<string> {
    return String((await this.call("eth_call", [{ to, data: "0x" + bytesToHex(data) }, "latest"])) ?? "0x");
  }
  /**
   * The same read asked of every server on its own, with the answers that came back.
   * Used for prices before a swap: one dishonest server cannot then lower the price
   * the user is protected by.
   */
  async rawEach(to: string, data: Uint8Array): Promise<string[]> {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data: "0x" + bytesToHex(data) }, "latest"] });
    const answers = await Promise.allSettled(
      this.urls.map(async (url) => {
        const j = await (await this.fetcher(url, { method: "POST", headers: { "content-type": "application/json" }, body })).json();
        if (j.error) throw new Error(remoteText("Ethereum", j.error.message));
        return String(j.result ?? "0x");
      }),
    );
    return answers.flatMap((a) => (a.status === "fulfilled" ? [a.value] : []));
  }
  /** Whether an address holds contract code (a smart contract rather than a person's wallet). */
  async isContract(address: string): Promise<boolean> {
    const code = String((await this.call("eth_getCode", [address, "latest"])) ?? "0x");
    return code !== "0x" && code !== "0x0" && code.length > 2;
  }
  tokenBalance(token: string, owner: string): Promise<bigint> {
    return this.read(token, callData.balanceOf(owner));
  }
  allowance(token: string, owner: string, spender: string): Promise<bigint> {
    return this.read(token, callData.allowance(owner, spender));
  }

  /**
   * The smallest and largest amount (in grains) the bridge contract accepts,
   * read from the contract itself: its website's API does not publish them.
   * `max` 0 means no upper limit.
   */
  async bridgeBounds(controller: string): Promise<{ min: bigint; max: bigint }> {
    // An empty answer is not a zero: it would silently turn the checks off.
    const read = async (sig: string) => {
      const r = await this.raw(controller, selector(sig));
      if (!/^0x[0-9a-fA-F]{64}/.test(r)) throw new Error("Could not read the bridge's limits. Nothing was sent; try again in a moment.");
      return BigInt(r.slice(0, 66));
    };
    const [min, max] = await Promise.all([read("minDepositAmount()"), read("maxDepositAmount()")]);
    return { min, max };
  }

  /**
   * Fill in nonce, gas and fees for a contract call. `limits` loosens the Ethereum
   * ceilings for other chains: Arbitrum counts gas differently, and BNB Chain
   * reports a zero base fee, so its gas price is used instead.
   */
  async prepare(from: string, to: string, data: Uint8Array, value = 0n, limits: { maxGas?: bigint; zeroBaseFee?: boolean; minGas?: bigint; maxGasPrice?: bigint; minTip?: bigint; maxTip?: bigint; chainId?: bigint } = {}): Promise<EthTx> {
    const [publicNonce, gas, tip, block, chainId, code] = await Promise.all([
      this.call("eth_getTransactionCount", [from, "pending"]),
      this.call("eth_estimateGas", [{ from, to, data: "0x" + bytesToHex(data), ...(value > 0n ? { value: hex(value) } : {}) }]),
      this.call("eth_maxPriorityFeePerGas", []).catch(() => "0x3b9aca00"),
      this.call("eth_getBlockByNumber", ["latest", false]),
      this.call("eth_chainId", []),
      this.call("eth_getCode", [from, "latest"]).catch(() => {
        throw new Error("Could not check your Ethereum address for a delegation (EIP-7702). Nothing was sent; try again in a moment.");
      }),
    ]);
    // An address that delegates to a contract (EIP-7702, set elsewhere with the same key) is not one Keshi signs for:
    // whatever that contract allows could move the funds, before or after this transaction. Checked fresh, every time.
    const delegate = delegationOf(String(code ?? "0x"));
    if (delegate) throw new Error(`Your Ethereum address delegates to a contract (${delegate.slice(0, 10)}…, EIP-7702), which Keshi never set. Keshi does not sign while it does: remove the delegation with the wallet that set it. Nothing was sent.`);
    // The server must be on the chain this transaction is for: a server answering for another chain (misconfigured or
    // hostile) would give a nonce and fees that mean nothing here, and the signed transaction names the chain anyway.
    const expected = limits.chainId ?? ETH_CHAIN_ID;
    let actual: bigint;
    try {
      actual = BigInt(chainId);
    } catch {
      throw new Error("Ethereum server did not say which chain it serves");
    }
    if (actual !== expected) throw new Error(`Ethereum server serves chain ${actual}, not ${expected}. Nothing was sent.`);
    // A private swap still waiting has taken a number the public servers cannot see yet.
    let nonce = BigInt(publicNonce);
    const pending = this.urls === RPCS ? privatePending.get(from.toLowerCase()) : undefined;
    if (pending && Date.now() - pending.at < 15 * 60_000 && pending.nonce >= nonce) {
      // Flashbots may have given up on it (after about 25 blocks): then its number is free again, or the next
      // transaction would wait behind a gap. Any other answer, or no answer, keeps the number taken.
      const status = await this.fetcher(PRIVATE_STATUS + pending.hash, { method: "GET" })
        .then((r) => r.json())
        .then((j: any) => String(j?.status ?? ""))
        .catch(() => "");
      if (status === "FAILED" || status === "CANCELLED") {
        privatePending.delete(from.toLowerCase());
        persistPending();
      } else nonce = pending.nonce + 1n;
    }
    // These numbers come from a public server. They are bounded here so that
    // a wrong or hostile answer cannot burn the user's ETH as fees.
    const base = BigInt(block?.baseFeePerGas ?? "0x0");
    const estimate = BigInt(gas);
    const maxGas = limits.maxGas ?? MAX_GAS;
    if (estimate > maxGas) throw new Error("This transaction would use an abnormal amount of gas. Nothing was sent.");
    // 20% of margin over the estimate, but never past the ceiling itself: the most a transaction can cost stays bounded.
    let gasLimit = (estimate * 12n) / 10n;
    if (gasLimit > maxGas) gasLimit = maxGas;
    // A gas limit suggested by a server is honoured only within the wallet's own ceiling.
    if (limits.minGas && gasLimit < limits.minGas) gasLimit = limits.minGas > maxGas ? maxGas : limits.minGas;
    const tooExpensive = "This network's fees are far above normal right now. Nothing was sent; try again later.";
    if (base <= 0n && limits.zeroBaseFee) {
      // Chains without a base fee: pay the going gas price, with a small margin. Every server is asked
      // and the lowest answer is used, so one dishonest server cannot inflate the fee.
      const price = await this.gasPriceMin();
      if (price <= 0n) throw new Error("Could not read this network's current fee. Try again in a moment.");
      if (price > (limits.maxGasPrice ?? MAX_BASE_FEE)) throw new Error(tooExpensive);
      return { nonce, gasLimit, maxPriorityFeePerGas: price, maxFeePerGas: (price * 12n) / 10n, to, value, data };
    }
    if (base <= 0n) throw new Error("Could not read Ethereum's current fee. Try again in a moment.");
    if (base > (limits.maxGasPrice ?? MAX_BASE_FEE)) throw new Error(limits.maxGasPrice ? tooExpensive : "Ethereum fees are extremely high right now. Nothing was sent; try again later.");
    let priority = BigInt(tip);
    const maxTip = limits.maxTip ?? MAX_TIP;
    if (priority > maxTip) priority = maxTip;
    if (limits.minTip && priority < limits.minTip) priority = limits.minTip;
    if (this.urls === RPCS && priority < MIN_TIP) priority = MIN_TIP;
    const maxFee = base * 2n + priority;
    if (limits.maxGasPrice && maxFee > limits.maxGasPrice * 2n) throw new Error(tooExpensive);
    return { nonce, gasLimit, maxPriorityFeePerGas: priority, maxFeePerGas: maxFee, to, value, data };
  }

  /**
   * Broadcast a signed transaction. With `hash` (worked out locally when
   * signing), an "already known" answer counts as sent: it means an earlier
   * attempt did reach the network, and the caller must wait for it rather
   * than sign a second one.
   */
  /** Ethereum mainnet with the private route on: swaps go through Flashbots Protect. */
  private get viaPrivate(): boolean {
    return privateSend && this.urls === RPCS;
  }

  /**
   * `swap`: a trade, sent through Flashbots when the private route is on (`from`: its sender, so the
   * next transaction gets the next number). A trade never falls back to the public waiting room,
   * where bots could trade around it: if Flashbots does not answer, nothing is sent.
   */
  async send(raw: string, hash?: string, swap = false, from?: string): Promise<string> {
    // Written down before it leaves (1.0.6): the hash and number of every signed transaction, so that one whose
    // answer is lost on the way back can still be found. Since 1.0.7 a record that cannot be saved stops the send:
    // a transaction Keshi could not find again afterwards is not sent at all.
    if (hash && sendJournal) {
      const n = nonceOfRaw(raw);
      try {
        await sendJournal(hash.toLowerCase(), n === null ? null : Number(n));
      } catch {
        throw new Error(NOT_RECORDED);
      }
    }
    if (swap && this.viaPrivate) {
      const remember = (h: string) => {
        const nonce = nonceOfRaw(raw);
        if (from && nonce !== null) {
          privatePending.set(from.toLowerCase(), { hash: h.toLowerCase(), nonce, at: Date.now() });
          persistPending();
        }
        return h;
      };
      try {
        const res = await this.fetcher(PRIVATE_RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_sendRawTransaction", params: [raw] }) });
        const j: any = await res.json();
        if (j?.error) {
          const msg = remoteText("Ethereum", j.error.message);
          if (hash && /already known|known transaction|already imported/i.test(msg)) return remember(hash);
          // A refusal about the transaction itself (fee, nonce, balance) would be the same on a public server.
          if (/insufficient|nonce|underpriced|exceeds|revert|fee/i.test(msg)) throw new Error(msg);
        } else {
          const answered = String(j?.result ?? "").toLowerCase();
          if (/^0x[0-9a-f]{64}$/.test(answered) && (!hash || answered === hash.toLowerCase())) return remember(hash ?? answered);
        }
      } catch (e) {
        if (e instanceof Error && /insufficient|nonce|underpriced|exceeds|revert|fee/i.test(e.message)) throw e;
      }
      // The answer may have been lost on the way back: if Flashbots has the trade, it is sent.
      if (hash && (await this.knows(hash))) return remember(hash);
      // Not seen anywhere: most likely nothing went out, but a lost answer cannot be told from a refusal, so the
      // number stays reserved for a while and the user is told to wait rather than send again at once.
      if (hash) remember(hash);
      throw new EthUnclear("Flashbots, which keeps your swap away from trading bots, did not answer. The swap most likely did not go out, but that cannot be confirmed yet: wait a few minutes and check your Ethereum address before trying again, or turn off private swaps in Settings > Privacy.");
    }
    try {
      const answered = String(await this.call("eth_sendRawTransaction", [raw])).toLowerCase();
      // "Sent" means the network named this transaction back: a null or odd answer is not an acceptance.
      if (!/^0x[0-9a-f]{64}$/.test(answered)) throw new Error("Ethereum server gave an unreadable answer");
      if (hash && answered !== hash.toLowerCase()) throw new Error("Ethereum server named a different transaction");
      return hash ?? answered;
    } catch (e) {
      if (hash && e instanceof Error && /already known|known transaction|already imported/i.test(e.message)) return hash;
      // "Nonce too low" or a dropped connection can mean this very transaction already went out: ask before reporting a failure.
      if (hash) {
        const seen = await this.seen(hash);
        if (seen === true) return hash;
        // Nobody could be asked (1.0.8): a refusal is then not taken as the last word, and nothing written down is dropped.
        if (seen === null && ethRefused(e))
          throw new EthUnclear("Ethereum turned this transaction down, but Keshi could not check whether the same one is already out. Check your Ethereum activity in a few minutes before trying again.");
      }
      throw e;
    }
  }

  /**
   * Where a transaction stands (1.0.8): in a block (and whether it succeeded), not in a block, or unknown because no
   * server answered. A server that cannot be reached is never read as "not there".
   */
  async txState(hash: string): Promise<EthTxState> {
    let r: any;
    try {
      r = await this.call("eth_getTransactionReceipt", [hash]);
    } catch {
      return { state: "unreachable" };
    }
    if (!r) return { state: "open" };
    let block = 0n;
    try {
      block = BigInt(r.blockNumber ?? "0x0");
    } catch {
      /* a receipt without a readable block number still says how it ended */
    }
    return { state: BigInt(r.status ?? "0x0") === 1n ? "confirmed" : "failed", block };
  }

  /** When a block was made, in Unix seconds, or null when no server says. */
  async blockTime(block: bigint): Promise<number | null> {
    try {
      const b = await this.call("eth_getBlockByNumber", [hex(block), false]);
      const t = Number(BigInt(b?.timestamp ?? "0x0"));
      return t > 0 ? t : null;
    } catch {
      return null;
    }
  }

  /** How many transactions of this address are in blocks: the next number it will use. */
  async usedNonce(address: string): Promise<bigint> {
    return BigInt(await this.call("eth_getTransactionCount", [address, "latest"]));
  }

  /** The newest block Ethereum treats as final (about 13 minutes behind), or null when no server says. */
  async finalizedBlock(): Promise<bigint | null> {
    try {
      const b = await this.call("eth_getBlockByNumber", ["finalized", false]);
      return b?.number ? BigInt(b.number) : null;
    } catch {
      return null;
    }
  }

  /** How a mined transaction ended: true if it succeeded, false if it was reverted, null while it is not in a block. */
  async outcome(hash: string): Promise<boolean | null> {
    const r = await this.call("eth_getTransactionReceipt", [hash]).catch(() => null);
    return r ? BigInt(r.status ?? "0x0") === 1n : null;
  }

  /**
   * How much of `token` a mined transaction delivered to `to`, read from the Transfer events in its receipt:
   * the chain's own account of an arrival, not a server's summary. Null when the transaction is not in a block,
   * failed, or delivered nothing to that address.
   */
  async tokenDelivered(hash: string, token: string, to: string): Promise<bigint | null> {
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) return null;
    const r = await this.call("eth_getTransactionReceipt", [hash]).catch(() => null);
    if (!r || BigInt(r.status ?? "0x0") !== 1n || !Array.isArray(r.logs)) return null;
    const topicTo = "0x" + to.toLowerCase().slice(2).padStart(64, "0");
    let sum = 0n;
    for (const log of r.logs.slice(0, 1000)) {
      if (String(log?.address ?? "").toLowerCase() !== token.toLowerCase()) continue;
      const topics: unknown[] = Array.isArray(log.topics) ? log.topics : [];
      if (String(topics[0] ?? "").toLowerCase() !== TRANSFER_TOPIC || String(topics[2] ?? "").toLowerCase() !== topicTo) continue;
      if (!/^0x[0-9a-fA-F]{64}$/.test(String(log.data ?? ""))) continue;
      sum += BigInt(String(log.data));
    }
    return sum > 0n ? sum : null;
  }

  /** Whether a transaction is already in a block. */
  async mined(hash: string): Promise<boolean> {
    return !!(await this.call("eth_getTransactionReceipt", [hash]).catch(() => null));
  }

  /** Whether the network has seen a transaction (waiting or mined). */
  async knows(hash: string): Promise<boolean> {
    return (await this.seen(hash)) === true;
  }

  /**
   * Whether the network has seen a transaction (1.0.8): true (waiting or mined), false (a server answered that it
   * has not), or null when no server could be asked, which must never be read as "not sent".
   */
  async seen(hash: string): Promise<boolean | null> {
    let answered = false;
    try {
      if (await this.call("eth_getTransactionByHash", [hash])) return true;
      answered = true;
    } catch {
      /* asked below */
    }
    // A private transaction is invisible to public servers until it is in a block.
    if (this.urls !== RPCS) return answered ? false : null;
    try {
      const j: any = await (await this.fetcher(PRIVATE_STATUS + hash, { method: "GET" })).json();
      if (j?.status === "PENDING" || j?.status === "INCLUDED") return true;
    } catch {
      /* the public answer stands */
    }
    return answered ? false : null;
  }

  /** Wait until a transaction is mined. Resolves true on success, false if it failed. */
  async wait(hash: string, timeoutMs = 240_000, everyMs = 4000): Promise<boolean> {
    const h = hash.toLowerCase();
    const mine = [...privatePending.entries()].find(([, p]) => p.hash === h);
    const done = () => {
      if (mine && privatePending.get(mine[0])?.hash === h) {
        privatePending.delete(mine[0]);
        persistPending();
      }
    };
    // Flashbots keeps trying a private swap for about 25 blocks (5 minutes): wait for its answer.
    const end = Date.now() + (mine ? Math.max(timeoutMs, 7 * 60_000) : timeoutMs);
    for (let round = 1; Date.now() < end; round++) {
      const r = await this.call("eth_getTransactionReceipt", [hash]).catch(() => null);
      if (r) {
        done();
        return BigInt(r.status ?? "0x0") === 1n;
      }
      // A private swap that Flashbots gave up on will never be mined: say so instead of waiting.
      if (mine && round % 3 === 0) {
        const j: any = await this.fetcher(PRIVATE_STATUS + hash, { method: "GET" }).then((res) => res.json()).catch(() => null);
        if (j?.status === "FAILED" || j?.status === "CANCELLED") {
          done();
          throw new Error("Flashbots did not include this swap, usually because the price moved or it would have failed. Nothing was swapped and it cost nothing. You can try again.");
        }
      }
      await new Promise((ok) => setTimeout(ok, everyMs));
    }
    throw new Error("Ethereum has not confirmed the transaction yet. Do not send it again: it can still go through. Check your Ethereum address in a few minutes.");
  }
}

export const maxEthCost = (tx: EthTx): bigint => tx.gasLimit * tx.maxFeePerGas;

/** Never ask for less ETH than this for a set of Ethereum transactions: running short costs a second top-up. */
export const MIN_ETH_FOR_FEES = 500_000_000_000_000n; // 0.0005 ETH

/**
 * ETH to keep for sending WPEARL back through the bridge (permission step, then
 * the return itself), with room for the gas price to triple. Null when the
 * gas price cannot be read.
 */
/** The most ETH the "ETH for fees" purchase will ever aim for: a hostile fee reading cannot turn it into a large buy. */
export const MAX_BRIDGE_BACK_ETH = 10_000_000_000_000_000n; // 0.01 ETH
export async function bridgeBackEthNeeded(rpc: EthRpc): Promise<bigint | null> {
  try {
    const gas = await rpc.gasPriceMin();
    if (gas <= 0n) return null;
    const need = gas * 3n * (70_000n + 200_000n);
    const bounded = need > MAX_BRIDGE_BACK_ETH ? MAX_BRIDGE_BACK_ETH : need;
    return bounded > MIN_ETH_FOR_FEES ? bounded : MIN_ETH_FOR_FEES;
  } catch {
    return null;
  }
}
export const formatEth = (wei: bigint, decimals = 5): string => {
  const s = wei.toString().padStart(19, "0");
  return `${s.slice(0, -18)}.${s.slice(-18, -18 + decimals)}`;
};

/* ------------------------------------------------- sending ETH and tokens */

const errMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Ethereum send: the transaction to sign, what the recipient gets, and the most it can cost in fees. */
export interface EthSendPlan {
  tx: EthTx;
  amount: bigint;
  fee: bigint;
}

/**
 * Prepare a plain transfer from the wallet's Ethereum address: ETH (`token`
 * omitted) or an ERC-20 token. With `"max"`, ETH leaves exactly enough for the
 * fee; a token sends the whole balance. Checks the balances first so that a
 * send that cannot go through is refused before anything is signed.
 */
export async function planEthSend(rpc: EthRpc, from: string, to: string, amount: bigint | "max", balances: { eth: bigint; token?: bigint }, token?: string): Promise<EthSendPlan> {
  if (token) {
    const have = balances.token ?? 0n;
    const value = amount === "max" ? have : amount;
    if (value <= 0n) throw new Error("Enter an amount");
    if (value > have) throw new Error("You do not hold that much");
    const tx = await rpc.prepare(from, token, callData.transfer(to, value)).catch((e) => {
      throw /insufficient funds/i.test(errMessage(e)) ? new Error("NO_ETH_FOR_FEE") : e;
    });
    const fee = maxEthCost(tx);
    if (balances.eth < fee) throw new Error("NO_ETH_FOR_FEE");
    return { tx, amount: value, fee };
  }
  if (amount !== "max" && amount > balances.eth) throw new Error("You do not hold that much ETH");
  // The gas is estimated with the real amount when it is known: a contract may do more work when it receives ETH.
  const probe = await rpc.prepare(from, to, new Uint8Array(0), amount === "max" ? 0n : amount).catch((e) => {
    throw /insufficient funds/i.test(errMessage(e)) ? new Error("NO_ETH_FOR_FEE") : e;
  });
  const fee = maxEthCost(probe);
  let value = amount === "max" ? balances.eth - fee : amount;
  if (amount === "max" && value <= 0n) throw new Error("NO_ETH_FOR_FEE");
  if (amount === "max") {
    // Estimated again with the real amount: a contract recipient may need more gas when it receives ETH.
    const real = await rpc.prepare(from, to, new Uint8Array(0), value).catch(() => probe);
    const fee2 = maxEthCost(real);
    if (fee2 > fee) {
      value = balances.eth - fee2;
      if (value <= 0n) throw new Error("NO_ETH_FOR_FEE");
      return { tx: { ...real, value }, amount: value, fee: fee2 };
    }
  }
  if (value <= 0n) throw new Error("Enter an amount");
  if (value + fee > balances.eth) throw new Error(value > balances.eth ? "You do not hold that much ETH" : "NO_ETH_FOR_FEE");
  return { tx: { ...probe, value }, amount: value, fee };
}
