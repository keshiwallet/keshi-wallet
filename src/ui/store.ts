import * as core from "../core";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { isExtension, local, session, getSettings, setDataKey, newDataKey, label, syncMinerAlert, type MinerWatch, type Settings, type Site } from "../ext/platform";
import { noteWallet } from "../ext/stats";

// Everything the screens need from the wallet engine, in one place.

type Locks = { request: <T>(name: string, ...rest: unknown[]) => Promise<T> };
const webLocks = (): Locks | undefined => (globalThis as { navigator?: { locks?: Locks } }).navigator?.locks;
const queues = new Map<string, Promise<unknown>>();
/**
 * Runs `run` alone for one stored list (1.0.8): a record read, changed and written back is never overwritten by
 * another Keshi window (or the background) doing the same at that moment. The browser's own lock is shared by every
 * Keshi window; without it, one queue per page does the same within the page.
 */
export function exclusive<T>(name: string, run: () => Promise<T>): Promise<T> {
  const locks = webLocks();
  if (locks?.request) return locks.request<T>(`keshi-store-${name}`, () => run());
  const next = (queues.get(name) ?? Promise.resolve()).then(run, run);
  queues.set(name, next.catch(() => {}));
  return next;
}

export interface Unlocked {
  secrets: core.Secrets;
  expires: number;
}

export async function hasWallet(): Promise<boolean> {
  return !!(await local.get("vault"));
}

/**
 * Every entry a phrase brings in: its first account, then the accounts it has
 * already used on the Pearl network when `restoring` (an account other wallets
 * created and paid to, which would otherwise stay invisible). `found` lists the
 * numbers of those accounts; null when the network could not be asked.
 */
export async function phraseEntries(name: string, phrase: string, restoring: boolean): Promise<{ entries: core.WalletEntry[]; found: number[] | null }> {
  const clean = core.cleanPhrase(phrase);
  const derivation = await core.resolveDerivation(clean);
  const entries: core.WalletEntry[] = [{ name, phrase: clean, derivation }];
  const found = restoring ? await core.usedAccounts(clean, derivation) : [];
  for (const account of found ?? []) entries.push({ name: `${name} · Account ${account + 1}`, phrase: clean, derivation, account });
  return { entries, found };
}

export async function createWallet(phrase: string, password: string, restoring = false): Promise<core.Secrets> {
  if (await hasWallet()) throw new Error("A wallet already exists on this device");
  const { entries } = await phraseEntries("Wallet 1", phrase, restoring);
  const first = entries[0]!;
  const secrets: core.Secrets = { phrase: first.phrase!, derivation: first.derivation, wallets: entries, dataKey: newDataKey() };
  await local.set("vault", await core.lockVault(secrets, password));
  await remember(secrets);
  void noteWallet(restoring ? "restored" : "created");
  return secrets;
}

export const CODE_NEEDED = "Enter the 6-digit code from your authenticator app";

interface Tries {
  n: number;
  until: number;
}

/** Wrong passwords slow the next attempt down: 30 seconds after five misses, doubling each time, up to an hour. */
async function failedAttempt(): Promise<void> {
  const t = (await local.get<Tries>("tries")) ?? { n: 0, until: 0 };
  const n = t.n + 1;
  const wait = n >= 5 ? Math.min(3_600_000, 30_000 * 2 ** (n - 5)) : 0;
  await local.set("tries", { n, until: Date.now() + wait });
}

/** Refuses while a wrong-password delay is running. */
async function notLockedOut(): Promise<void> {
  const tries = await local.get<Tries>("tries");
  if (tries && tries.until > Date.now()) throw new Error(`Too many wrong passwords. Try again in ${Math.ceil((tries.until - Date.now()) / 1000)} seconds.`);
}

/**
 * Opens the vault to prove the password, for screens that ask for it again while
 * the wallet is unlocked (show the recovery phrase, change a setting). Same
 * wrong-password delay as unlocking: these screens must not allow guessing either.
 */
async function provePassword(file: core.VaultFile, password: string): Promise<core.Secrets> {
  await notLockedOut();
  try {
    return await core.openVault(file, password);
  } catch (e) {
    await failedAttempt();
    throw e;
  }
}

/** The vault's content, after the password (and the authenticator code, when set) are checked, with the wrong-password delay. */
export async function revealSecrets(password: string, code = ""): Promise<core.Secrets> {
  const file = await local.get<core.VaultFile>("vault");
  if (!file) throw new Error("No wallet on this device");
  const secrets = await provePassword(file, password);
  if (secrets.totp) {
    if (!code) throw new Error(CODE_NEEDED);
    if (!core.verifyTotp(secrets.totp, code)) {
      await failedAttempt();
      throw new Error("Wrong code");
    }
  }
  await local.remove("tries");
  return secrets;
}

export async function unlock(password: string, code = ""): Promise<core.Secrets> {
  const file = await local.get<core.VaultFile>("vault");
  if (!file) throw new Error("No wallet on this device");
  const tries = await local.get<Tries>("tries");
  if (tries && tries.until > Date.now()) throw new Error(`Too many wrong passwords. Try again in ${Math.ceil((tries.until - Date.now()) / 1000)} seconds.`);
  let secrets: core.Secrets;
  try {
    secrets = await core.openVault(file, password);
  } catch (e) {
    await failedAttempt();
    throw e;
  }
  if (secrets.totp) {
    if (!code) throw new Error(CODE_NEEDED);
    if (!core.verifyTotp(secrets.totp, code)) {
      await failedAttempt();
      throw new Error("Wrong code");
    }
  }
  await local.remove("tries");
  // Older vaults: add the data key and move to the stronger password stretching.
  if (!secrets.dataKey || file.n < core.VAULT_N) {
    secrets = { ...secrets, dataKey: secrets.dataKey ?? newDataKey() };
    await local.set("vault", await core.lockVault(secrets, password));
  }
  setDataKey(secrets.dataKey);
  secrets = await withNames(secrets);
  await remember(secrets);
  return secrets;
}

/* Wallet names the user chose. Kept encrypted next to the vault, so that a
   rename needs no password; they are also written into the vault the next
   time it is saved. The index is stable except when a wallet is removed, and
   removeWallet rewrites this list then. */
const NAMES = "walletNames";

async function withNames(s: core.Secrets): Promise<core.Secrets> {
  const names = (await local.get<Record<string, string>>(NAMES).catch(() => undefined)) ?? {};
  if (!Object.keys(names).length) return s;
  return { ...s, wallets: core.walletsOf(s).map((w, i) => (names[i] ? { ...w, name: names[i]! } : w)) };
}

/** Give wallet number `index` a new name. */
export async function renameWallet(secrets: core.Secrets, index: number, raw: string): Promise<core.Secrets> {
  const name = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 24);
  if (!name) throw new Error("Enter a name");
  if (index < 0 || index >= core.walletsOf(secrets).length) throw new Error("Unknown wallet");
  const names = (await local.get<Record<string, string>>(NAMES)) ?? {};
  names[index] = name;
  await local.set(NAMES, names);
  const next = await withNames(secrets);
  await remember(next);
  return next;
}

/**
 * Change what the vault holds. The change is applied to the vault as it is
 * stored now, not to a copy a window may have held for a while: a stale window
 * can therefore never drop a wallet, the two-step setting or an exchange key
 * that another window added. Returns the vault's new content.
 */
export async function saveSecrets(change: (stored: core.Secrets) => core.Secrets, password: string): Promise<core.Secrets> {
  const file = await local.get<core.VaultFile>("vault");
  if (!file) throw new Error("No wallet on this device");
  const stored = await provePassword(file, password); // proves the password before re-encrypting
  await local.remove("tries");
  const next = await withNames(change(stored));
  if (core.walletsOf(next).length < core.walletsOf(stored).length) throw new Error("This change would remove a wallet. Nothing was saved.");
  const kept: core.Secrets = { ...next, dataKey: stored.dataKey ?? next.dataKey };
  await local.set("vault", await core.lockVault(kept, password));
  await remember(kept);
  return kept;
}

/** Slide the auto-lock forward while the wallet is being used. */
let touched = 0;
export async function touch(): Promise<void> {
  if (Date.now() - touched < 30_000) return;
  touched = Date.now();
  const u = await session.get<Unlocked>("unlocked");
  if (u && u.expires > Date.now()) await remember(u.secrets);
}

export async function remember(secrets: core.Secrets): Promise<void> {
  setDataKey(secrets.dataKey);
  const s = await getSettings();
  await session.set("unlocked", { secrets, expires: Date.now() + s.autoLockMinutes * 60_000 } satisfies Unlocked);
}

export async function resume(): Promise<core.Secrets | null> {
  const u = await session.get<Unlocked>("unlocked");
  if (!u || u.expires < Date.now()) {
    await lock();
    return null;
  }
  await remember(u.secrets);
  return u.secrets;
}

/** Whether the session is still open, without extending it. */
export async function stillUnlocked(): Promise<boolean> {
  const u = await session.get<Unlocked>("unlocked");
  return !!u && u.expires > Date.now();
}

export async function lock(): Promise<void> {
  setDataKey(null);
  await session.remove("unlocked");
}

/** Cached data is kept per wallet and per network. */
const snapKey = (secrets: core.Secrets, net: core.Network) => `snap:${net.id}:${label(core.accountOf(secrets, net).derive(false, 0).address)}`;

export async function loadCached(secrets: core.Secrets, net: core.Network): Promise<core.Snapshot | undefined> {
  return local.get<core.Snapshot>(snapKey(secrets, net));
}

/** Thrown when the indexer says it is behind the chain: its figures would be incomplete, not wrong, so the last snapshot stays on screen. */
export class IndexerBehind extends Error {}

export async function refresh(secrets: core.Secrets, net: core.Network): Promise<core.Snapshot> {
  const account = core.accountOf(secrets, net);
  const pq = await quantumAddress(secrets, net);
  const indexer = new core.Indexer(net);
  // An indexer that says it is still catching up would show an incomplete wallet: keep the last complete picture instead.
  const status = await indexer.status().catch(() => null);
  if (status && !status.inSync) throw new IndexerBehind("The Pearl indexer is still catching up with the network. Showing the last figures Keshi read; try again in a few minutes.");
  const snap = await core.scan(account, indexer, pq ? [{ address: pq.address, change: false, index: 0, tapRoot: pq.merkleRoot }] : []);
  // Mark coins that carry tokens or inscriptions so they are never spent as money.
  const mine = (await local.get<string[]>("inscriptions:" + net.id)) ?? [];
  snap.protectedOutpoints = [...mine];
  snap.protectionChecked = net.id !== "mainnet";
  if (net.id === "mainnet") {
    try {
      const idx = new core.TokenIndex();
      const holders = [...new Set(snap.utxos.map((u) => u.address))];
      const lists = await Promise.all(holders.map((a) => idx.protectedOutpoints(a)));
      snap.protectedOutpoints.push(...lists.flat());
      snap.protectionChecked = true;
    } catch {
      // The index did not answer. Keep what it said last time about the coins that
      // are still here, rather than starting from nothing: a coin known to carry
      // a token stays protected. The fallback rule in core.spendable still
      // protects small coins, and the user is told the check is incomplete.
      const previous = await loadCached(secrets, net).catch(() => undefined);
      const still = new Set(snap.utxos.map((u) => `${u.txid}:${u.vout}`));
      for (const o of previous?.protectedOutpoints ?? []) if (still.has(o) && !snap.protectedOutpoints.includes(o)) snap.protectedOutpoints.push(o);
    }
  }
  await local.set(snapKey(secrets, net), snap);
  const used = snap.addresses.filter((a) => a.used).map((a) => a.address);
  const watched = [...new Set([...used, snap.receive.address, account.derive(false, 0).address])];
  // Baseline for "PRL received" notifications: total ever received right now.
  let total = 0n;
  try {
    const idx = new core.Indexer(net);
    for (const a of watched.slice(0, 25)) {
      const info = await idx.address(a, false);
      total += info.received + (info.unconfirmed > 0n ? info.unconfirmed : 0n);
    }
    await local.set("watch", { network: net.id, addresses: watched, received: total });
  } catch {
    /* notifications simply start on the next refresh */
  }
  return snap;
}

/* ------------------------------------------------ quantum-ready address */

export interface StoredPq {
  address: string;
  leafScript: string;
  merkleRoot: string;
  controlBlock: string;
  xmssPublicKey: string;
}
const pqKey = (secrets: core.Secrets, net: core.Network) => `pq:${net.id}:${label(core.accountOf(secrets, net).derive(false, 0).address)}`;

/** The wallet's quantum-ready address, if the user has created it. */
export async function quantumAddress(secrets: core.Secrets, net: core.Network): Promise<StoredPq | undefined> {
  if (secrets.key) return undefined; // a wallet made of one imported key has no seed to derive from
  return local.get<StoredPq>(pqKey(secrets, net));
}

/**
 * Create the wallet's quantum-ready address: the first address's key, plus a
 * post-quantum key derived from the same recovery phrase. Takes a second or two.
 */
export async function createQuantumAddress(secrets: core.Secrets, net: core.Network): Promise<StoredPq> {
  const existing = await quantumAddress(secrets, net);
  if (existing) return existing;
  const stored = deriveQuantumAddress(secrets, net);
  await local.set(pqKey(secrets, net), stored);
  return stored;
}

/** The wallet's quantum-ready address, worked out from the phrase (a second or two) without saving it. */
function deriveQuantumAddress(secrets: core.Secrets, net: core.Network): StoredPq {
  if (secrets.key) throw new Error("This wallet was imported from a private key. Quantum-ready addresses need a recovery phrase.");
  const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  const internal = core.accountOf(secrets, net).derive(false, 0).pubkey;
  const pq = core.derivePqAddress(secrets.phrase, internal, net, false, 0, secrets.derivation ?? "standard", core.accountNumber(secrets));
  return { address: pq.address, leafScript: hex(pq.leafScript), merkleRoot: hex(pq.merkleRoot), controlBlock: hex(pq.controlBlock), xmssPublicKey: hex(pq.xmssPublicKey) };
}

/**
 * Look for a quantum-ready address made with Keshi 1.0.3 or earlier, for example after restoring the phrase on a new
 * device. Pearl retired that address design in its own wallet (pearld 1.5.5) ahead of a different post-quantum address
 * type, so Keshi no longer offers to create one. An address that was used is kept, so its PRL stay in the balance and
 * can be spent as usual; an unused one is not kept. Returns the address when it was used.
 */
export async function findOldQuantumAddress(secrets: core.Secrets, net: core.Network): Promise<StoredPq | null> {
  const existing = await quantumAddress(secrets, net);
  if (existing) return existing;
  // Worked out first and kept only once the indexer says it was used: closing Keshi meanwhile leaves nothing behind.
  const made = deriveQuantumAddress(secrets, net);
  const info = await new core.Indexer(net).address(made.address, false);
  if (!(info.txCount > 0 || info.balance > 0n || info.unconfirmed !== 0n)) return null;
  await local.set(pqKey(secrets, net), made);
  return made;
}

/**
 * `before` (1.0.7) is called with the transaction's ID once it is signed and before the network sees it: what must be
 * written down for this payment to be found again (a bridge crossing) is written there. If it fails, nothing is sent.
 *
 * Since 1.0.8 every payment is itself written down before it leaves, marked as not confirmed until the network
 * names it back. A later payment that does not spend any of the same coins is refused while an earlier one is in
 * that state and the network cannot say what became of it (`openPearlPayment`): an answer lost on the way back
 * never leads to paying twice. A payment that spends the same coins cannot be paid twice, so it is never held up.
 */
export async function pay(secrets: core.Secrets, net: core.Network, snap: core.Snapshot, p: core.Plan, before?: (txid: string) => Promise<void>): Promise<string> {
  const account = core.accountOf(secrets, net);
  const open = await openPearlPayment(net, p);
  if (open) throw new Error(pearlWaitText(open));
  const { hex, txid } = core.sign(p, snap, account, net);
  try {
    await rememberSent(net, txid, p, true);
    if (before) await before(txid);
  } catch {
    throw new Error("Keshi could not save a record of this payment on this device, so it was not sent. Free some space in your browser or restart it, then try again. Nothing was sent.");
  }
  let answered: string;
  try {
    answered = await new core.Indexer(net).broadcast(hex);
  } catch (e) {
    // A clear refusal: nothing left, so the record goes. Any other failure keeps it, marked as not confirmed.
    if (e instanceof core.Rejected) await forgetSent(net, txid).catch(() => {});
    throw e;
  }
  // The transaction ID is worked out here; a server naming another one did not send this payment.
  if (answered.toLowerCase() !== txid) throw new Error("The network answered with a different transaction. Check Activity before sending again.");
  await rememberSent(net, txid, p).catch(() => {});
  return txid;
}

/** What this device sent: who was paid and how much, as the user approved it. Kept encrypted, the last 100. */
export interface SentRecord {
  txid: string;
  to: string;
  amount: string;
  serviceAddress?: string;
  serviceFee: string;
  /** The coins this device spent ("txid:vout=value") and the change it kept: a speed-up is rebuilt from these, never from the network's copy. */
  inputs?: string[];
  change?: string;
  changeAddress?: string;
  /** When it was signed (1.0.8). */
  at?: number;
  /** Written down before it left (1.0.8) and not yet named back by the network: it may or may not have gone out. */
  unsure?: boolean;
}

/** How long a payment the network does not know is still treated as possibly on its way. Pearl relays a payment in seconds. */
export const PEARL_SETTLE_MS = 5 * 60_000;

async function rememberSent(net: core.Network, txid: string, p: core.Plan, unsure = false): Promise<void> {
  const key = "sent:" + net.id;
  await exclusive(key, async () => {
    const list = (await local.get<SentRecord[]>(key)) ?? [];
    const was = list.find((r) => r.txid === txid);
    const rec: SentRecord = {
      txid,
      to: p.to,
      amount: p.amount.toString(),
      serviceAddress: p.serviceAddress,
      serviceFee: p.serviceFee.toString(),
      inputs: p.inputs.map((u) => `${u.txid}:${u.vout}=${u.value}`),
      change: p.change.toString(),
      changeAddress: p.changeAddress,
      at: was?.at ?? Date.now(),
      ...(unsure ? { unsure: true } : {}),
    };
    await local.set(key, [rec, ...list.filter((r) => r.txid !== txid)].slice(0, 100));
  });
}

async function forgetSent(net: core.Network, txid: string): Promise<void> {
  const key = "sent:" + net.id;
  await exclusive(key, async () => {
    const list = (await local.get<SentRecord[]>(key)) ?? [];
    await local.set(key, list.filter((r) => r.txid !== txid));
  });
}

async function markSent(net: core.Network, txid: string): Promise<void> {
  const key = "sent:" + net.id;
  await exclusive(key, async () => {
    const list = (await local.get<SentRecord[]>(key)) ?? [];
    await local.set(key, list.map((r) => (r.txid === txid ? { ...r, unsure: undefined } : r)));
  });
}

/** An earlier Pearl payment whose fate is not settled, and why it holds up a new one. */
export interface PearlWait {
  record: SentRecord;
  /** went: the network has it after all (said once, then the record counts as sent); unknown: the network cannot be asked; young: too early to tell. */
  why: "went" | "unknown" | "young";
}

/**
 * The earlier payment, written down and never confirmed, that a new payment must wait for (1.0.8), or null. Asked of
 * the network: one it has is marked as sent (and reported once, since the user was told it may not have gone out);
 * one it does not have after a few minutes did not go out, and its record goes. A new payment that spends one of
 * the same coins is never held up: the two cannot both be paid.
 */
export async function openPearlPayment(net: core.Network, next?: { inputs: { txid: string; vout: number }[] }): Promise<PearlWait | null> {
  const list = ((await local.get<SentRecord[]>("sent:" + net.id)) ?? []).filter((r) => r.unsure && typeof r.at === "number" && Date.now() - r.at < 7 * 86400_000);
  if (!list.length) return null;
  const spends = new Set((next?.inputs ?? []).map((u) => `${u.txid}:${u.vout}`));
  const idx = new core.Indexer(net);
  for (const r of list) {
    if ((r.inputs ?? []).some((i) => spends.has(i.split("=")[0]!))) continue;
    try {
      await idx.tx(r.txid);
      await markSent(net, r.txid);
      return { record: r, why: "went" };
    } catch (e) {
      if (!(e instanceof Error && /not found/i.test(e.message))) return { record: r, why: "unknown" };
    }
    if (Date.now() - r.at! < PEARL_SETTLE_MS) return { record: r, why: "young" };
    await forgetSent(net, r.txid);
  }
  return null;
}

export function pearlWaitText(w: PearlWait): string {
  const what = `${core.formatPrl(BigInt(w.record.amount))} PRL to ${w.record.to.slice(0, 10)}…`;
  if (w.why === "went") return `Your earlier payment of ${what}, whose answer was lost, did go out: it is in Activity. Check it before paying again; tap again to send this new payment anyway.`;
  if (w.why === "unknown") return `Keshi cannot reach the Pearl network to check your earlier payment of ${what}, which may have gone out. Nothing was sent; try again in a moment.`;
  return `Keshi cannot tell yet whether your earlier payment of ${what} went out. Wait a few minutes, check Activity, then try again. Nothing was sent.`;
}

export async function sentRecord(net: core.Network, txid: string): Promise<SentRecord | undefined> {
  return ((await local.get<SentRecord[]>("sent:" + net.id)) ?? []).find((r) => r.txid === txid);
}

export interface PendingReveal {
  /** The payment that funds the mint, kept so it can be sent again if the first try was lost. */
  commitHex?: string;
  hex: string;
  txid: string;
  label: string;
}

export interface MintQuote {
  plan: core.Plan;
  commit: core.Commit;
  revealFee: bigint;
  count: number;
  label: string;
}

/** Work out everything a mint will cost before the user confirms. */
export async function quoteMint(secrets: core.Secrets, net: core.Network, snap: core.Snapshot, token: core.Token, count: number): Promise<MintQuote> {
  if (net.id !== "mainnet") throw new Error("Tokens only exist on Pearl mainnet");
  const account = core.accountOf(secrets, net);
  const me = account.derive(false, 0);
  if (snap.protectionChecked === false) throw new Error("The token index is unreachable, so Keshi cannot check which coins carry tokens. Try again in a moment.");
  const body = core.mintBody(token.ticker, core.wholeAmount(token));
  const commit = core.commitFor(me.pubkey, Array.from({ length: count }, () => body), net);
  const rate = await new core.Indexer(net).feeRate(3);
  const revealFee = core.revealFee(commit, rate);
  const plan = core.plan(snap, net, commit.address, core.INSCRIPTION_VALUE + revealFee, rate, core.serviceFor(net, "mint"));
  return { plan, commit, revealFee, count, label: `${count} mint${count === 1 ? "" : "s"} of ${token.name}` };
}

/** Send the two transactions of a mint. The token lands on the wallet's fixed first address. */
export async function mint(secrets: core.Secrets, net: core.Network, snap: core.Snapshot, q: MintQuote): Promise<string> {
  const account = core.accountOf(secrets, net);
  const me = account.derive(false, 0);
  const first = core.sign(q.plan, snap, account, net);
  const reveal = core.buildReveal({ commitTxid: first.txid, commitVout: 0, commit: q.commit, amount: q.plan.amount, owner: me.address, privateKey: account.privateKey(false, 0), net });
  const indexer = new core.Indexer(net);
  if (await local.get<PendingReveal>("pendingReveal:" + net.id)) throw new Error("An earlier mint is still waiting to be published. Finish it first.");
  // Saved before anything is sent, so step two can always be retried.
  await local.set("pendingReveal:" + net.id, { commitHex: first.hex, hex: reveal.hex, txid: reveal.txid, label: q.label } satisfies PendingReveal);
  if ((await local.get<PendingReveal>("pendingReveal:" + net.id))?.txid !== reveal.txid) throw new Error("Could not save the mint on this device. Nothing was sent.");
  try {
    await indexer.broadcast(first.hex);
  } catch (e) {
    // Only a clear refusal by the network means the payment did not go out.
    // After a lost connection it may have: keep step two so it can be published.
    if (e instanceof core.Rejected) await local.remove("pendingReveal:" + net.id);
    else throw new Error("The connection dropped while sending. Check Activity in a minute: if the payment appears, open Tokens and tap Publish.");
    throw e;
  }
  return publishPending(net, false);
}

/** Step two of a mint. Safe to call again after a failure. */
export async function publishPending(net: core.Network, resendPayment = true): Promise<string> {
  const p = await local.get<PendingReveal>("pendingReveal:" + net.id);
  if (!p) throw new Error("Nothing is waiting to be published");
  const known = (e: unknown) => /already (in|have|known|exists|spent)|txn-already|already-in/i.test(e instanceof Error ? e.message : String(e));
  // If the payment itself never reached the network, send it again first.
  if (p.commitHex && resendPayment) await new core.Indexer(net).broadcast(p.commitHex).catch(() => {});
  try {
    await new core.Indexer(net).broadcast(p.hex);
  } catch (e) {
    if (!known(e)) throw new Error("The payment was sent but the mint is not published yet. Open Tokens and tap Publish to finish it.");
  }
  const mine = (await local.get<string[]>("inscriptions:" + net.id)) ?? [];
  await local.set("inscriptions:" + net.id, [...mine, `${p.txid}:0`]);
  await local.remove("pendingReveal:" + net.id);
  return p.txid;
}

/**
 * Give up on a mint that can no longer be published (its payment never went
 * out, or the coins were spent elsewhere). If the payment did go out, the
 * small amount it set aside for the mint stays unspent on the chain.
 */
export const discardPending = (net: core.Network) => local.remove("pendingReveal:" + net.id);

export const pendingReveal = (net: core.Network) => local.get<PendingReveal>("pendingReveal:" + net.id);

/* ------------------------------------------------ sending tokens and inscriptions */

/** Where each of the wallet's addresses holds a token, largest first. Only addresses Keshi can sign for with an ordinary key. */
export async function tokenHolders(secrets: core.Secrets, net: core.Network, snap: core.Snapshot, ticker: string): Promise<{ address: string; change: boolean; index: number; amount: bigint }[]> {
  if (net.id !== "mainnet") return [];
  const first = core.accountOf(secrets, net).derive(false, 0);
  const known = new Map(snap.addresses.filter((a) => !a.tapRoot).map((a) => [a.address, a]));
  if (!known.has(first.address)) known.set(first.address, { address: first.address, change: false, index: 0, used: true });
  const list = [...known.values()].filter((a) => a.used || a.address === first.address).slice(0, 30);
  const idx = new core.TokenIndex();
  // Every address must answer: an address read as "0" by mistake would hide tokens from the transfer, or pick the wrong coins.
  const amounts = await Promise.all(list.map((a) => idx.balances(a.address).then((b) => BigInt(b[ticker.toLowerCase()] ?? "0"))));
  return list.map((a, i) => ({ address: a.address, change: a.change, index: a.index, amount: amounts[i]! })).filter((h) => h.amount > 0n).sort((a, b) => (b.amount > a.amount ? 1 : -1));
}

export interface TransferQuote {
  ticker: string;
  name: string;
  amount: bigint;
  to: string;
  holder: { address: string; change: boolean; index: number };
  plan: core.Plan;
  commit: core.Commit;
  revealFee: bigint;
  /** Estimate of the third transaction, the one that hands the coin over. */
  deliverFee: bigint;
  rate: number;
}

/**
 * A token transfer in progress, kept as ONE record from before anything is
 * sent until the tokens are handed over, so that every step can be retried and
 * the transfer is never forgotten while tokens may be sitting in its coin.
 */
export interface PendingTransfer {
  ticker: string;
  name: string;
  amount: string;
  to: string;
  /** The address that holds the tokens and receives the transfer note. */
  holder: string;
  revealTxid: string;
  commitHex: string;
  revealHex: string;
  /** True once the note is on the network (the reveal was accepted or already known). */
  published: boolean;
  /** Fee rate the user approved, in grains per vbyte: the hand-over never pays more than twice that. */
  rate: number;
  at: number;
  /** Set while a window is handing the coin over, so that a second window does not do it again. */
  delivering?: number;
}

export const pendingTransfer = (net: core.Network) => local.get<PendingTransfer>("pendingTransfer:" + net.id);
const saveTransfer = async (net: core.Network, t: PendingTransfer) => {
  await local.set("pendingTransfer:" + net.id, t);
  if ((await pendingTransfer(net))?.revealTxid !== t.revealTxid) throw new Error("Could not save the transfer on this device. Nothing was sent.");
};

/**
 * Forget a transfer. Only allowed when it is certain no token can be in its coin:
 * the note never reached the network, or the index refused it.
 */
export async function discardTransfer(net: core.Network): Promise<void> {
  const t = await pendingTransfer(net);
  if (!t) return;
  const onNetwork = new Error("The transfer note is on the network: the tokens may already be set aside in its coin. Finish sending, or keep them instead.");
  if (t.published) {
    if ((await transferState(net)) !== "refused") throw onNetwork;
    await local.remove("pendingTransfer:" + net.id);
    return;
  }
  // Not marked as published, but an earlier answer may have been lost: ask the network before forgetting anything.
  const idx = new core.Indexer(net);
  const known = (e: unknown) => /already (in|have|known|exists|spent)|txn-already|already-in/i.test(e instanceof Error ? e.message : String(e));
  const unclear = new Error("Could not get a clear answer from the Pearl network. Nothing was discarded; try again in a moment.");
  try {
    await idx.broadcast(t.revealHex);
    await publishTransfer(net, false);
    throw onNetwork;
  } catch (e) {
    if (e === onNetwork) throw e;
    if (known(e)) {
      await publishTransfer(net, false);
      throw onNetwork;
    }
    if (!(e instanceof core.Rejected)) throw unclear;
  }
  // The note was refused. If its payment can still go out, the note could follow it: keep the transfer.
  try {
    await idx.broadcast(t.commitHex);
    throw new Error("The payment for this transfer just went out. Tap Publish to finish the transfer.");
  } catch (e) {
    if (e instanceof Error && /just went out/.test(e.message)) throw e;
    if (!known(e) && !(e instanceof core.Rejected)) throw unclear;
  }
  // Refused, and its payment is either already settled or refused too: this note can never appear. Safe to forget.
  await local.remove("pendingTransfer:" + net.id);
}

/**
 * Work out a token transfer before the user confirms. On Pearl it takes two
 * steps: a "transfer" note is inscribed on the address that holds the tokens,
 * then the coin carrying that note is sent to the recipient.
 */
export async function quoteTokenTransfer(secrets: core.Secrets, net: core.Network, snap: core.Snapshot, ticker: string, name: string, amount: bigint, to: string): Promise<TransferQuote> {
  if (net.id !== "mainnet") throw new Error("Tokens only exist on Pearl mainnet");
  if (!core.isValidAddress(to.trim(), net)) throw new Error(`That is not a valid ${net.hrp}1… address`);
  if (snap.addresses.some((a) => a.address === to.trim())) throw new Error("This is one of your own addresses in Keshi");
  if (amount <= 0n) throw new Error("Enter a whole number of tokens");
  if (snap.protectionChecked === false) throw new Error("The token index is unreachable, so Keshi cannot check which coins carry tokens. Try again in a moment.");
  if (await pendingReveal(net)) throw new Error("A mint is still waiting to be published. Finish it first in Tokens.");
  if (await pendingTransfer(net)) throw new Error("Another token transfer is still on its way. Finish it first in Tokens.");
  const holders = await tokenHolders(secrets, net, snap, ticker);
  const holder = holders.find((h) => h.amount >= amount);
  if (!holder) {
    const most = holders[0]?.amount ?? 0n;
    throw new Error(most > 0n ? `At most ${most.toLocaleString("en-US")} ${name} can be sent in one go: that is what your largest address holds.` : `You hold no ${name}`);
  }
  const account = core.accountOf(secrets, net);
  const key = account.derive(holder.change, holder.index);
  if (key.address !== holder.address) throw new Error("Keshi cannot sign for the address that holds these tokens");
  const commit = core.commitFor(key.pubkey, [core.transferBody(ticker, amount.toString())], net);
  const rate = await new core.Indexer(net).feeRate(3);
  const revealFee = core.revealFee(commit, rate);
  const plan = core.plan(snap, net, commit.address, core.INSCRIPTION_VALUE + revealFee, rate);
  const deliverFee = BigInt(Math.ceil(10.5 + 57.5 * 2 + 43 * 2)) * BigInt(Math.max(1, Math.ceil(rate)));
  return { ticker: ticker.toLowerCase(), name, amount, to: to.trim(), holder, plan, commit, revealFee, deliverFee, rate };
}

/** Steps one and two of a token transfer: the note is written and published. The coin is handed over by `deliverTransfer`. */
export async function startTokenTransfer(secrets: core.Secrets, net: core.Network, snap: core.Snapshot, q: TransferQuote): Promise<void> {
  // Checked again here: another window may have started a transfer since the quote.
  if (await pendingTransfer(net)) throw new Error("Another token transfer is still on its way. Finish it first in Tokens.");
  if (await pendingReveal(net)) throw new Error("A mint is still waiting to be published. Finish it first in Tokens.");
  const account = core.accountOf(secrets, net);
  const first = core.sign(q.plan, snap, account, net);
  const reveal = core.buildReveal({ commitTxid: first.txid, commitVout: 0, commit: q.commit, amount: q.plan.amount, owner: q.holder.address, privateKey: account.privateKey(q.holder.change, q.holder.index), net });
  // One record, saved before anything is sent.
  await saveTransfer(net, { ticker: q.ticker, name: q.name, amount: q.amount.toString(), to: q.to, holder: q.holder.address, revealTxid: reveal.txid, commitHex: first.hex, revealHex: reveal.hex, published: false, rate: q.rate, at: Date.now() });
  try {
    await new core.Indexer(net).broadcast(first.hex);
  } catch (e) {
    if (e instanceof core.Rejected) {
      await local.remove("pendingTransfer:" + net.id);
      throw e;
    }
    throw new Error("The connection dropped while sending. Open Tokens in a minute and tap Publish to finish.");
  }
  await publishTransfer(net, false);
}

/** Put the transfer note on the network. Safe to call again after a failure. */
export async function publishTransfer(net: core.Network, resendPayment = true, again = false): Promise<void> {
  const t = await pendingTransfer(net);
  if (!t) throw new Error("No token transfer is waiting");
  if (t.published && !again) return;
  const known = (e: unknown) => /already (in|have|known|exists|spent)|txn-already|already-in/i.test(e instanceof Error ? e.message : String(e));
  if (resendPayment) await new core.Indexer(net).broadcast(t.commitHex).catch(() => {});
  try {
    await new core.Indexer(net).broadcast(t.revealHex);
  } catch (e) {
    if (!known(e)) throw new Error("The payment was sent but the transfer note is not published yet. Open Tokens and tap Publish to finish.");
  }
  // From here the note's coin may carry tokens: it is never spent as money.
  const mine = (await local.get<string[]>("inscriptions:" + net.id)) ?? [];
  if (!mine.includes(`${t.revealTxid}:0`)) await local.set("inscriptions:" + net.id, [...mine, `${t.revealTxid}:0`]);
  await saveTransfer(net, { ...t, published: true });
}

/**
 * Where the transfer stands. "delivered": its coin has already left (a delivery
 * whose answer was lost); the record is then cleared. "lost": the network has
 * no trace of the note, which can be published again.
 */
export async function transferState(net: core.Network): Promise<"unpublished" | "ready" | "refused" | "unknown" | "delivered" | "lost"> {
  const t = await pendingTransfer(net);
  if (!t) return "unknown";
  if (!t.published) return "unpublished";
  const s = await new core.TokenIndex().transferState(t.holder, `${t.revealTxid}:0`);
  if (s !== "unknown") return s;
  // A note just published is simply not indexed yet: only look further once it has had time to confirm.
  if (Date.now() - t.at < 3 * 60_000) return "unknown";
  try {
    const tx = await new core.Indexer(net).tx(t.revealTxid);
    if ((tx.vout.find((o) => o.n === 0) as { spent?: boolean } | undefined)?.spent) {
      await local.remove("pendingTransfer:" + net.id);
      return "delivered";
    }
    return "unknown";
  } catch (e) {
    return /not found/i.test(e instanceof Error ? e.message : String(e)) ? "lost" : "unknown";
  }
}
export const transferReady = async (net: core.Network): Promise<boolean> => (await transferState(net)) === "ready";

let delivering = false;
/**
 * Step three: send the coin that carries the transfer note to the recipient,
 * or, with `keep`, back to the address that holds the tokens (which cancels the
 * transfer: the tokens become available again there). The tokens travel with the coin.
 */
export async function deliverTransfer(secrets: core.Secrets, net: core.Network, keep = false): Promise<string> {
  if (delivering) throw new Error("Already sending. One moment.");
  delivering = true;
  try {
    const t = await pendingTransfer(net);
    if (!t) throw new Error("No token transfer is waiting");
    if (!t.published) throw new Error("The transfer note is not published yet. Tap Publish first.");
    if (t.delivering && Date.now() - t.delivering < 3 * 60_000) throw new Error("This transfer is being sent from another window. Check again in a few minutes.");
    if ((await new core.TokenIndex().transferState(t.holder, `${t.revealTxid}:0`)) !== "ready") throw new Error("The token index has not accepted the transfer note yet. It usually takes one block; try again in a few minutes.");
    // A fresh look at the wallet: the coins spent by the first step must not be used again.
    const snap = await refresh(secrets, net);
    if (snap.protectionChecked === false) throw new Error("The token index is unreachable, so Keshi cannot check which coins carry tokens. Nothing was sent; try again in a moment.");
    if (!snap.addresses.some((a) => a.address === t.holder)) throw new Error("This transfer belongs to another of your wallets. Switch to it to finish.");
    const coin = snap.utxos.find((u) => u.txid === t.revealTxid && u.vout === 0) ?? { txid: t.revealTxid, vout: 0, value: core.INSCRIPTION_VALUE, address: t.holder, confirmations: 0, coinbase: false };
    if (coin.address !== t.holder) throw new Error("The transfer coin is not where Keshi expected it. Nothing was sent.");
    const fresh = await new core.Indexer(net).feeRate(3);
    const rate = Math.min(fresh, Math.max(1, t.rate) * 2);
    const plan = core.planCoin(snap, net, coin, keep ? t.holder : t.to, rate);
    await saveTransfer(net, { ...t, delivering: Date.now() });
    let txid: string;
    try {
      txid = await pay(secrets, net, snap, plan);
    } catch (e) {
      // A clear refusal: nothing went out, the transfer can be tried again. An unclear answer keeps the marker;
      // the next check sees whether the coin has left.
      if (e instanceof core.Rejected) await saveTransfer(net, { ...t, delivering: undefined });
      throw e;
    }
    await local.remove("pendingTransfer:" + net.id);
    return txid;
  } finally {
    delivering = false;
  }
}

/** Send the coin that holds an inscription to someone else. */
export async function quoteInscriptionSend(net: core.Network, snap: core.Snapshot, ins: core.Inscription, held: core.Inscription[], to: string): Promise<{ plan: core.Plan; together: number }> {
  if (!core.isValidAddress(to.trim(), net)) throw new Error(`That is not a valid ${net.hrp}1… address`);
  if (snap.addresses.some((a) => a.address === to.trim())) throw new Error("This is one of your own addresses in Keshi");
  if (snap.protectionChecked === false) throw new Error("The token index is unreachable, so Keshi cannot check which coins carry tokens. Try again in a moment.");
  const coin = snap.utxos.find((u) => `${u.txid}:${u.vout}` === ins.outpoint);
  if (!coin) throw new Error("This inscription is not in a coin Keshi can send yet. If it just arrived, wait for it to confirm and refresh.");
  const rate = await new core.Indexer(net).feeRate(3);
  return { plan: core.planCoin(snap, net, coin, to.trim(), rate), together: held.filter((h) => h.outpoint === ins.outpoint).length };
}

/* -------------------------------------------------------------- Ethereum sends */

/** Said when the fee ceiling a send was reviewed with no longer covers today's Ethereum fee. */
export const FEE_ROSE = "Ethereum's fee went up since you reviewed this send. Nothing was sent: check the new figures and send again.";

/**
 * Sign and send a prepared Ethereum transfer. Returns its hash at once; it confirms within a minute or two.
 *
 * Since 1.0.8 the transaction is prepared again here, while Keshi holds this address's lock: a fresh number, fresh
 * fees and the balances as they are now. The reviewed recipient, asset and amount are kept exactly; the most it may
 * cost in fees is the ceiling that was reviewed, and a send that would need more, or that the balances no longer
 * cover, is refused so that it can be reviewed again. Nothing is signed from figures read before the review.
 */
async function sendEth_(secrets: core.Secrets, p: core.EthSendPlan): Promise<string> {
  const acct = core.ethAccountOf(secrets);
  const rpc = new core.EthRpc();
  try {
    const token = p.tx.data.length > 0;
    const fresh = await rpc.prepare(acct.address, p.tx.to, p.tx.data, p.tx.value);
    if (fresh.to !== p.tx.to || fresh.value !== p.tx.value || bytesToHex(fresh.data) !== bytesToHex(p.tx.data)) throw new Error("Refused: the send changed while it was prepared again. Nothing was sent.");
    const cost = core.maxEthCost(fresh);
    if (cost > p.fee) throw new Error(FEE_ROSE);
    const [eth, held] = await Promise.all([rpc.ethBalance(acct.address), token ? rpc.tokenBalance(p.tx.to, acct.address) : Promise.resolve(0n)]);
    if (eth < p.tx.value + cost) throw new Error("Your ETH balance changed since you reviewed this send and no longer covers it. Nothing was sent.");
    if (token && held < p.amount) throw new Error("Your token balance changed since you reviewed this send and no longer covers it. Nothing was sent.");
    const signed = core.signEthTx(fresh, acct.privateKey);
    const hash = await rpc.send(signed.raw, signed.hash);
    ethActivityCache.delete(acct.address);
    return hash;
  } catch (e) {
    if (e instanceof Error && !(e instanceof core.EthUnclear) && /insufficient funds/i.test(e.message)) throw new Error("Not enough ETH on your Ethereum address to pay the Ethereum fee");
    throw e;
  }
}

/**
 * The earlier Ethereum transaction from this wallet that a new one must wait for, if any (1.0.8): the same check
 * every Ethereum operation makes before it signs. Null when there is none.
 */
export async function unconfirmedEthSend(secrets?: core.Secrets): Promise<EthWait | null> {
  if (!secrets) return null;
  return ethOpenOp(core.ethAccountOf(secrets).address, "Ethereum");
}

/* --------------------------------------------------------------- erase device */

/** Remove every wallet and every setting Keshi keeps on this device. Only the recovery phrase can bring a wallet back. */
export async function eraseDevice(): Promise<void> {
  await lock();
  await session.clear();
  await local.clear();
}

/** PRL-20 balances across the wallet's addresses. */
export async function tokenBalances(secrets: core.Secrets, net: core.Network, snap: core.Snapshot | null): Promise<Record<string, bigint>> {
  if (net.id !== "mainnet") return {};
  const first = core.accountOf(secrets, net).derive(false, 0).address;
  const addrs = [...new Set([first, ...(snap?.addresses.filter((a) => a.used).map((a) => a.address) ?? [])])].slice(0, 30);
  const idx = new core.TokenIndex();
  return core.sumBalances(await Promise.all(addrs.map((a) => idx.balances(a))));
}

/** Inscriptions held by this wallet's addresses (mainnet only), newest number first. */
export async function inscriptions(secrets: core.Secrets, net: core.Network, snap: core.Snapshot | null): Promise<core.Inscription[]> {
  if (net.id !== "mainnet") return [];
  const first = core.accountOf(secrets, net).derive(false, 0).address;
  const addrs = [...new Set([first, ...(snap?.addresses.filter((a) => a.used).map((a) => a.address) ?? [])])].slice(0, 30);
  const idx = new core.TokenIndex();
  const lists = await Promise.all(addrs.map((a) => idx.inscriptions(a))); // an address that cannot be read fails the whole list: "none" must not mean "unknown"
  const seen = new Set<string>();
  return lists
    .flat()
    .filter((i) => !seen.has(i.id) && seen.add(i.id))
    .sort((a, b) => b.number - a.number);
}

export interface Crossing {
  /** Pearl transaction for PRL to WPEARL; Ethereum transaction for the way back. */
  txid: string;
  eth: string;
  amount: bigint;
  at: number;
  back?: boolean;
  /** Confirmations the bridge asked for and its safety delay in seconds, as its quote gave them (1.0.6b): for the progress line. */
  need?: number;
  delay?: number;
  /** The user asked to sell the WPEARL on Uniswap once it arrives. */
  then?: "sell";
  /** What the bridge's quote said would be issued, fee taken: the most a sale tied to this crossing may offer. */
  net?: bigint;
  /**
   * Written down before the payment left (1.0.7), and not yet known to have gone out: the network's answer was lost
   * or unclear. Cleared once the network confirms it; the record is dropped when the network clearly refused.
   */
  unsure?: boolean;
  /**
   * The arrival as Keshi itself checked it (1.0.8), never the bridge's word alone. To Ethereum: the WPEARL that the
   * transaction the bridge names delivered to this address, read from its Transfer events. Back to Pearl: the PRL the
   * Pearl transaction the bridge names paid to `to`. `final`: Ethereum counts that block as final, or Pearl has six
   * confirmations of it. One transaction is never proof for two crossings.
   */
  proof?: { tx: string; amount: bigint; final?: boolean };
  /** Back to Pearl (1.0.8): the PRL address the return pays, as the user asked for it. */
  to?: string;
}

export interface EthHoldings {
  address: string;
  eth: bigint;
  wprl: bigint;
  usdt: bigint;
  /** Wrapped ETH, from older swaps or other apps. Keshi offers to turn it into ETH. */
  weth: bigint;
}

export async function ethHoldings(secrets: core.Secrets): Promise<EthHoldings> {
  const { address } = core.ethAccountOf(secrets);
  const rpc = new core.EthRpc();
  const [eth, wprl, usdt, weth] = await Promise.all([
    rpc.ethBalance(address),
    rpc.tokenBalance(core.WPRL_CONTRACT, address),
    rpc.tokenBalance(core.USDT, address),
    rpc.tokenBalance(core.WETH, address),
  ]);
  return { address, eth, wprl, usdt, weth };
}

/** What moved on the wallet's Ethereum address, newest first. Kept a minute so the tab opens at once. */
const ethActivityCache = new Map<string, { at: number; items: core.EthActivity[]; partial: boolean; skipped: boolean }>();
export async function ethActivity(secrets: core.Secrets, fresh = false): Promise<core.EthActivity[]> {
  return (await ethHistory(secrets, fresh)).items;
}
/** The same, and whether it is all of it (1.0.7): `partial` when the public explorer had more than Keshi reads. */
export async function ethHistory(secrets: core.Secrets, fresh = false): Promise<{ items: core.EthActivity[]; partial: boolean; skipped: boolean }> {
  const { address } = core.ethAccountOf(secrets);
  const hit = ethActivityCache.get(address);
  if (hit && !fresh && Date.now() - hit.at < 60_000) return hit;
  const got = await core.loadEthHistory(address);
  const kept = { at: Date.now(), ...got };
  // An incomplete reading is not kept for a minute: the next look asks again.
  if (!got.skipped) ethActivityCache.set(address, kept);
  return kept;
}

/** Swap on Uniswap from the wallet's own Ethereum address. */
/** Buy an exact amount of WPEARL with ETH on Uniswap: one transaction, no permission step, unused ETH refunded. */
async function buyWithEth_(secrets: core.Secrets, q: core.EthBuy, onStep: (t: string) => void): Promise<string> {
  try {
    return await core.ethBuy(new core.EthRpc(), core.ethAccountOf(secrets), q, onStep, core.swapFee());
  } catch (e) {
    if (e instanceof Error && /insufficient funds/i.test(e.message)) throw new Error("Not enough ETH on your Ethereum address to pay the Ethereum fee");
    throw e;
  }
}

/**
 * Send WPEARL back through the bridge. Two Ethereum transactions when the bridge
 * is not yet allowed to take this amount (permission, then the return itself);
 * one otherwise. The permission is for this exact amount, never unlimited.
 */
async function bridgeBack_(secrets: core.Secrets, amount: bigint, pearlAddress: string, onStep: (text: string) => void): Promise<string> {
  if (!core.isValidAddress(pearlAddress, core.networkById("mainnet"))) throw new Error("Refused: the Pearl address for the return is not valid. Nothing was sent.");
  const acct = core.ethAccountOf(secrets);
  const rpc = new core.EthRpc();
  const [balance, allowance] = await Promise.all([rpc.tokenBalance(core.WPRL_CONTRACT, acct.address), rpc.allowance(core.WPRL_CONTRACT, acct.address, core.BRIDGE_CONTROLLER)]);
  if (balance < amount) throw new Error("Not enough WPEARL on your Ethereum address");
  const gasError = (e: unknown) => (e instanceof Error && /insufficient funds/i.test(e.message) ? new Error("Not enough ETH on your Ethereum address to pay the Ethereum fee") : e);
  if (allowance < amount) {
    onStep("Step 1 of 2: allowing the bridge to take this amount…");
    try {
      const tx = await rpc.prepare(acct.address, core.WPRL_CONTRACT, core.callData.approve(core.BRIDGE_CONTROLLER, amount));
      const signed = core.signEthTx(tx, acct.privateKey);
      const hash = await rpc.send(signed.raw, signed.hash);
      if (!(await rpc.wait(hash))) throw new Error("Ethereum rejected the permission step. No WPEARL was moved.");
    } catch (e) {
      throw gasError(e);
    }
  }
  onStep(allowance < amount ? "Step 2 of 2: sending WPEARL to the bridge…" : "Sending WPEARL to the bridge…");
  try {
    const tx = await rpc.prepare(acct.address, core.BRIDGE_CONTROLLER, core.callData.requestBurn(amount, pearlAddress));
    const signed = core.signEthTx(tx, acct.privateKey);
    // Written down before it leaves (1.0.7): the return is in "Your crossings" from the moment it is signed, so a
    // lost answer or a closed window never leaves WPEARL on its way with no record. If it cannot be written, nothing is sent.
    const record: Crossing = { txid: signed.hash.toLowerCase(), eth: acct.address, amount, at: Date.now(), back: true, to: pearlAddress };
    try {
      await addCrossing({ ...record, unsure: true });
    } catch {
      throw new Error(core.NOT_RECORDED);
    }
    let hash: string;
    try {
      hash = await rpc.send(signed.raw, signed.hash);
    } catch (e) {
      // A clear refusal: nothing left, the record goes. Anything else: it stays, marked as not confirmed.
      if (core.ethRefused(e)) await dropCrossing(record.txid).catch(() => {});
      throw e;
    }
    await addCrossing(record).catch(() => {});
    await watchCrossing(hash, true).catch(() => {});
    if (!(await rpc.wait(hash))) throw new Error("Ethereum rejected the return. Your WPEARL was not moved; only the Ethereum fee was spent.");
    return hash;
  } catch (e) {
    throw gasError(e);
  }
}

/**
 * The deposit address for an Ethereum address, remembered the first time it is
 * seen. If the bridge ever answers with a different one, refuse: a changed
 * address would mean someone is trying to redirect the payment.
 */
export async function bridgeDepositAddress(eth: string, net: core.Network): Promise<string> {
  const address = await new core.Bridge().depositAddress(eth);
  if (!core.isValidAddress(address, net)) throw new Error("The bridge returned an invalid deposit address. Nothing was sent.");
  const key = "pin:" + label(eth.toLowerCase());
  const pinned = await local.get<string>(key);
  if (pinned && pinned !== address) throw new Error("The bridge deposit address for this Ethereum address has changed. Stop and check on pearlbridge.xyz before sending.");
  if (!pinned) await local.set(key, address);
  return address;
}

/**
 * The deposit address the user compared by hand with pearlbridge.xyz for one Ethereum address (1.0.8). Kept as a
 * pair: a crossing in the list is not proof that its address was checked, and another deposit address for the
 * same Ethereum address (or another Ethereum address) asks for the comparison again.
 */
export async function bridgePairChecked(eth: string, deposit: string): Promise<boolean> {
  const m = (await local.get<Record<string, string>>("bridgeChecked")) ?? {};
  return Object.prototype.hasOwnProperty.call(m, eth.toLowerCase()) && m[eth.toLowerCase()] === deposit;
}
export async function markBridgePairChecked(eth: string, deposit: string): Promise<void> {
  await exclusive("bridgeChecked", async () => {
    const m = (await local.get<Record<string, string>>("bridgeChecked")) ?? {};
    await local.set("bridgeChecked", { ...m, [eth.toLowerCase()]: deposit });
  });
}

/** Pearl confirmations after which a return to Pearl is counted as final. */
export const PEARL_FINAL_CONFIRMATIONS = 6;

/**
 * What Keshi itself can prove about a crossing the bridge reports as done (1.0.8), written into its record. To
 * Ethereum: the WPEARL the named Ethereum transaction delivered to the crossing's address (its Transfer events), at
 * most the PRL sent; final once Ethereum counts its block as final. Back to Pearl: the PRL the named Pearl
 * transaction paid to the return address (or, for a record made before 1.0.8, to one of `mine`), at most the WPEARL
 * sent; final at six confirmations. A transaction already used as proof for another crossing proves nothing here.
 * Returns the proof, or a reason when there is none.
 */
export async function proveCrossing(c: Crossing, s: core.CrossingStatus & { pearlTx?: string }, mine: string[] = []): Promise<{ proof?: Crossing["proof"]; clash?: boolean }> {
  if (s.phase !== "done") return {};
  if (c.proof?.final) return { proof: c.proof };
  const tx = c.back ? s.pearlTx : s.ethTx;
  if (!tx) return {};
  const others = ((await local.get<Crossing[]>("crossings")) ?? []).filter((x) => x.txid !== c.txid && x.proof);
  if (others.some((x) => x.proof!.tx.toLowerCase() === tx.toLowerCase())) return { clash: true };
  let proof: Crossing["proof"] | undefined;
  if (!c.back) {
    const rpc = new core.EthRpc();
    const delivered = await rpc.tokenDelivered(tx, core.WPRL_CONTRACT, c.eth).catch(() => null);
    if (delivered === null || delivered <= 0n || delivered > c.amount) return {};
    const [st, finalized] = await Promise.all([rpc.txState(tx), rpc.finalizedBlock()]);
    const final = (st.state === "confirmed" && finalized !== null && st.block > 0n && st.block <= finalized) || undefined;
    proof = { tx, amount: delivered, final };
  } else {
    const t = await new core.Indexer(core.MAINNET).tx(tx).catch(() => null);
    if (!t) return {};
    const to = new Set(c.to ? [c.to] : mine);
    let paid = 0n;
    for (const o of t.vout ?? []) {
      if ((o.addresses ?? []).some((a) => to.has(a)) && /^\d+$/.test(String(o.value ?? ""))) paid += BigInt(String(o.value));
    }
    if (paid <= 0n || paid > c.amount) return {};
    proof = { tx, amount: paid, final: (t.confirmations ?? 0) >= PEARL_FINAL_CONFIRMATIONS || undefined };
  }
  await exclusive("crossings", async () => {
    const all = (await local.get<Crossing[]>("crossings")) ?? [];
    // Checked once more under the lock: another window may have used this transaction meanwhile.
    if (all.some((x) => x.txid !== c.txid && x.proof?.tx.toLowerCase() === tx.toLowerCase())) return;
    await local.set("crossings", all.map((x) => (x.txid === c.txid ? { ...x, proof } : x)));
  });
  return { proof };
}

/** Crossings of one account only: each record carries the Ethereum address it belongs to. */
export const crossings = async (eth: string): Promise<Crossing[]> => ((await local.get<Crossing[]>("crossings")) ?? []).filter((c) => c.eth.toLowerCase() === eth.toLowerCase());
/** The arrival alert (1.0.6b): on unless turned off. Turning it off also forgets the crossings it was watching. */
export const bridgeAlertOn = async (): Promise<boolean> => (await local.get<boolean>("bridgeAlert")) !== false;
export async function setBridgeAlert(on: boolean): Promise<void> {
  await local.set("bridgeAlert", on);
  if (!on) {
    await local.remove("bridgeWatch");
  }
}
/** Hands a crossing to the background alert: its transaction number and direction only, kept until it arrives (three days at most). */
export async function watchCrossing(txid: string, back: boolean): Promise<void> {
  if (!(await bridgeAlertOn())) return;
  const list = core.readWatch(await local.get<unknown>("bridgeWatch"), Date.now());
  await local.set("bridgeWatch", core.readWatch([{ txid, back, at: Date.now() }, ...list.filter((w) => w.txid !== txid)], Date.now()));
}
/** Forgets a crossing whose payment the network clearly refused: nothing left, so there is nothing to follow. */
export async function dropCrossing(txid: string): Promise<void> {
  await exclusive("crossings", async () => {
    const all = (await local.get<Crossing[]>("crossings")) ?? [];
    await local.set("crossings", all.filter((x) => x.txid !== txid));
  });
}
/** Adds a crossing, or writes again over the one with the same transaction (never twice in the list). */
export async function addCrossing(c: Crossing): Promise<void> {
  await exclusive("crossings", async () => {
    const was = ((await local.get<Crossing[]>("crossings")) ?? []).find((x) => x.txid === c.txid);
    const all = ((await local.get<Crossing[]>("crossings")) ?? []).filter((x) => x.txid !== c.txid);
    // What was proven about it (1.0.8) is never lost when the record is written again.
    const next: Crossing = was?.proof && !c.proof ? { ...c, proof: was.proof } : c;
    // Up to 30 per account, so a busy account never pushes another one's records out.
    const mine = [next, ...all.filter((x) => x.eth.toLowerCase() === c.eth.toLowerCase())].slice(0, 30);
    await local.set("crossings", [...mine, ...all.filter((x) => x.eth.toLowerCase() !== c.eth.toLowerCase())]);
  });
}

/* ------------------------------------------------- Buying with USDT elsewhere */

/** What the wallet's address holds on a source chain: its USDT and the coin that pays fees there. */
export async function usdtSource(secrets: core.Secrets, chain: core.SourceChain): Promise<{ address: string; usdt: bigint; gas: bigint }> {
  const { address } = core.ethAccountOf(secrets);
  const rpc = new core.EthRpc(undefined, chain.rpcs);
  const [usdt, gas] = await Promise.all([rpc.tokenBalance(chain.usdt.address, address), rpc.ethBalance(address)]);
  return { address, usdt, gas };
}

export interface UsdtPurchase {
  txHash: string;
  chain: core.SourceChain["id"];
  /** USDT sent, in the chain's smallest unit. */
  amount: bigint;
  /**
   * What was bought: USDT on Ethereum, swapped for WPEARL in a second step (since 1.0.4), or ETH
   * for fees. "wprl" is a one-step purchase made by 1.0.3.
   */
  to: "wprl" | "eth" | "usdt";
  expected: bigint;
  at: number;
  /** The address that paid: purchases are shown to that account only. */
  from: string;
  done?: boolean;
  /** How it ended, kept for good: a failure or a refund must never turn into a neutral "Finished". */
  outcome?: "arrived" | "partial" | "refunded" | "failed";
  /** USDT that arrived on Ethereum, as the Transfer event of the delivering transaction says (verified on chain). */
  received?: bigint;
  /** The Ethereum transaction that delivered it, as LI.FI named it. */
  receivingTx?: string;
  /** The Uniswap swap that turned the USDT into WPEARL, once it is in a block. */
  swapped?: string;
  /** A swap sent and not yet seen in a block: never sent twice while the network still has it. */
  swapping?: string;
}

/** Purchases of one account only. Records without a payer (none were ever published) are not shown. */
export async function usdtPurchases(from: string): Promise<UsdtPurchase[]> {
  return ((await local.get<UsdtPurchase[]>("lifi")) ?? []).filter((p) => p.from?.toLowerCase() === from.toLowerCase());
}
export async function recordPurchase(p: UsdtPurchase): Promise<void> {
  await exclusive("lifi", async () => {
    const all = ((await local.get<UsdtPurchase[]>("lifi")) ?? []).filter((x) => x.txHash !== p.txHash);
    const same = (x: UsdtPurchase) => x.from?.toLowerCase() === p.from.toLowerCase();
    await local.set("lifi", [p, ...all.filter(same).slice(0, 29), ...all.filter((x) => !same(x))]);
  });
}

/** The lasting outcome of a LI.FI status, or nothing while it is still moving. */
export function purchaseOutcome(s: core.LifiStatus): UsdtPurchase["outcome"] | undefined {
  // Only LI.FI's known success counts as "arrived"; any other way of finishing is shown as "check what arrived".
  if (s.status === "DONE") return s.substatus === "REFUNDED" ? "refunded" : !s.substatus || s.substatus === "COMPLETED" ? "arrived" : "partial";
  if (s.status === "FAILED") return "failed";
  return undefined;
}

/**
 * Carry out a LI.FI quote on the source chain: allow LI.FI's contract to take
 * the exact USDT amount when needed, then send the transaction LI.FI prepared.
 * The second signature only happens once the first is confirmed. If the second
 * step then fails, the permission (for that exact amount, to LI.FI's contract
 * only) stays until a later purchase uses it: the user is told so.
 */
async function buyWithUsdt_(secrets: core.Secrets, chain: core.SourceChain, q: core.LifiQuote, asked: bigint, onStep: (text: string) => void, leg: "usdt" | "eth" = "usdt"): Promise<string> {
  if (Date.now() - q.at > 5 * core.QUOTE_LIFETIME_MS) throw new Error("This quote has expired. Ask for a fresh one; nothing was sent.");
  // The function that signs checks for itself: the quote must be for this chain and for exactly the USDT the user typed.
  if (q.fromChainId !== chain.chainId || q.tx.chainId !== chain.chainId) throw new Error("Refused: this quote is for another chain. Nothing was sent.");
  if (q.fromAmount !== asked) throw new Error("Refused: the quote spends a different amount of USDT than you entered. Nothing was sent.");
  if (q.tx.to.toLowerCase() !== core.LIFI_DIAMOND.toLowerCase()) throw new Error("Refused: the transaction does not go to LI.FI's contract.");
  const acct = core.ethAccountOf(secrets);
  const rpc = new core.EthRpc(undefined, chain.rpcs);
  const gasError = (e: unknown) => (e instanceof Error && /insufficient funds|gas required exceeds|exceeds the balance/i.test(e.message) ? new Error(`Not enough ${chain.gas} on your address on ${chain.name} to pay its network fee`) : e);
  const [balance, allowance] = await Promise.all([rpc.tokenBalance(chain.usdt.address, acct.address), q.approvalAddress ? rpc.allowance(chain.usdt.address, acct.address, q.approvalAddress) : Promise.resolve(q.fromAmount)]);
  if (balance < q.fromAmount) throw new Error(`Not enough USDT on your address on ${chain.name}`);
  if (allowance < q.fromAmount) {
    onStep(`Step 1 of 2: allowing LI.FI to take ${core.formatUnits(q.fromAmount, chain.usdt.decimals, 2)} USDT…`);
    try {
      const tx = await rpc.prepare(acct.address, chain.usdt.address, core.callData.approve(q.approvalAddress, q.fromAmount), 0n, { ...chain.limits, chainId: chain.chainId });
      const signed = core.signEthTx(tx, acct.privateKey, chain.chainId);
      const hash = await rpc.send(signed.raw, signed.hash);
      if (!(await rpc.wait(hash))) throw new Error("The permission step was rejected. No USDT was moved.");
    } catch (e) {
      throw gasError(e);
    }
  }
  const approved = allowance < q.fromAmount;
  onStep(approved ? "Step 2 of 2: sending your USDT through LI.FI…" : "Sending your USDT through LI.FI…");
  // Once the permission is given, any failure before the send leaves it in place: said plainly, never hidden.
  const leftover = (e: unknown) => (approved && e instanceof Error && !/could not confirm/.test(e.message) ? new Error(`${e.message} The permission from step 1 (${core.formatUnits(q.fromAmount, chain.usdt.decimals, 2)} USDT, to LI.FI's contract only) stays on your address until a purchase uses it.`) : e);
  try {
    const data = hexToBytes(q.tx.data.slice(2));
    const tx = await rpc.prepare(acct.address, q.tx.to, data, q.tx.value, { ...chain.limits, minGas: q.tx.gasLimit ?? undefined, chainId: chain.chainId });
    const signed = core.signEthTx(tx, acct.privateKey, chain.chainId);
    // Written down before it leaves: if the answer is lost on the way back, the purchase is still in the list and followed.
    const record: UsdtPurchase = { txHash: signed.hash, chain: chain.id, amount: q.fromAmount, to: leg, expected: q.toAmount, at: Date.now(), from: acct.address };
    await recordPurchase(record);
    try {
      return await rpc.send(signed.raw, signed.hash);
    } catch (e) {
      // Taken off the list only when the network clearly refused it. Any other failure (a lost connection) may hide a
      // transaction that did go out: it stays in the list, followed like the others, and the user is told so.
      const msg = e instanceof Error ? e.message : String(e);
      if (core.ethRefused(e)) {
        await forgetPurchase(signed.hash).catch(() => {});
        throw e;
      }
      throw new Error(`Keshi could not confirm that your USDT purchase went out (${msg}). It is in the list below: wait a few minutes before buying again, so you do not buy twice.`);
    }
  } catch (e) {
    throw leftover(gasError(e));
  }
}

async function forgetPurchase(txHash: string): Promise<void> {
  await exclusive("lifi", async () => {
    const all = (await local.get<UsdtPurchase[]>("lifi")) ?? [];
    await local.set("lifi", all.filter((x) => x.txHash.toLowerCase() !== txHash.toLowerCase()));
  });
}

/**
 * USDT the second step may swap: what the chain says this purchase delivered (the Transfer event of the
 * delivering transaction, never a server's word), and never more than the address holds. Without that
 * verified figure the swap is capped at the quote, and the screen says the amount is not verified: a
 * wrong or hostile status can then move at most the quoted amount of the user's own USDT, never more.
 */
export function usdtToSwap(p: UsdtPurchase, held: bigint): bigint {
  const ceiling = (p.expected * 103n) / 100n;
  const want = p.received !== undefined && p.received > 0n && p.received < ceiling ? p.received : p.expected < ceiling ? p.expected : ceiling;
  return held < want ? held : want;
}

/**
 * What LI.FI says arrived, checked against Ethereum itself: USDT delivered to the buyer's own address by the
 * transaction LI.FI names. Returns the verified amount and that transaction, or nothing to record when the
 * chain does not confirm it (the purchase is then shown as not verified, and the swap capped at the quote).
 *
 * With `bind` (1.0.8), the evidence must also belong to that purchase: LI.FI's status must name its source
 * transaction when it names one, the delivering transaction must not already be the evidence of another purchase,
 * and it must not be older than the purchase itself (when its block's time can be read).
 */
export async function verifiedArrival(s: core.LifiStatus, from: string, rpc = new core.EthRpc(), bind?: { txHash: string; at: number }): Promise<{ received: bigint; receivingTx: string } | undefined> {
  if (!s.receivingTx || !s.receivedAmount || s.receivedToken?.toLowerCase() !== core.ETH_USDT.toLowerCase() || s.receivedChain !== 1n) return undefined;
  if (bind) {
    if (s.sendingTx && s.sendingTx.toLowerCase() !== bind.txHash.toLowerCase()) return undefined;
    const used = ((await local.get<UsdtPurchase[]>("lifi")) ?? []).some((x) => x.txHash.toLowerCase() !== bind.txHash.toLowerCase() && x.receivingTx?.toLowerCase() === s.receivingTx!.toLowerCase());
    if (used) return undefined;
  }
  const delivered = await rpc.tokenDelivered(s.receivingTx, core.ETH_USDT, from).catch(() => null);
  if (!delivered) return undefined;
  if (bind) {
    const st = await rpc.txState(s.receivingTx);
    const t = st.state === "confirmed" && st.block > 0n ? await rpc.blockTime(st.block) : null;
    if (t !== null && t * 1000 < bind.at - 120_000) return undefined;
  }
  return { received: delivered, receivingTx: s.receivingTx };
}

/**
 * Second step of a USDT purchase: swap the USDT that arrived on Ethereum for WPEARL on Uniswap, from the
 * wallet's own address (privately, through Flashbots, when that setting is on). Keshi's fee was taken on
 * the first step, so none is taken here. `price` is today's PRL price from Keshi's own feeds: a Uniswap
 * price 20% worse is refused, as on the first step.
 */
async function finishUsdtPurchase_(secrets: core.Secrets, shown: UsdtPurchase, onStep: (t: string) => void, price?: number | null, unmatchedOk = false): Promise<string> {
  const acct = core.ethAccountOf(secrets);
  // The stored record, not the one on screen: another window may have swapped it already.
  const p = (await usdtPurchases(acct.address)).find((x) => x.txHash === shown.txHash);
  if (!p || p.to !== "usdt") throw new Error("Unknown purchase.");
  if (p.from.toLowerCase() !== acct.address.toLowerCase()) throw new Error("This purchase belongs to another account.");
  if (p.swapped) throw new Error("This USDT was already swapped for WPEARL.");
  // Checked here too, not only by the screen: the purchase must be recorded as arrived, and when its arrival was
  // not matched to a transfer on Ethereum, the swap goes ahead only on the user's explicit word, as a swap of
  // USDT the address holds (still capped at the quote).
  if (!p.swapping) {
    if (p.outcome !== "arrived" && !(p.outcome === "partial" && p.received !== undefined)) throw new Error("This purchase is not recorded as arrived yet. Nothing was sent.");
    if (p.received === undefined && !unmatchedOk) throw new Error("Keshi could not match this purchase to a transfer on Ethereum. Tick the box under it to swap USDT your address holds anyway. Nothing was sent.");
  }
  const rpc = new core.EthRpc();
  if (p.swapping) {
    // A swap went out earlier: finish its record, or wait for it, rather than send a second one.
    const ended = await rpc.outcome(p.swapping);
    if (ended === true) {
      await recordPurchase({ ...p, swapped: p.swapping, swapping: undefined });
      throw new Error("This USDT was already swapped for WPEARL.");
    }
    // Refused in a block (the price moved): the USDT is still there and the swap can be tried again.
    if (ended === false) await recordPurchase({ ...p, swapping: undefined });
    else if (await rpc.knows(p.swapping)) throw new Error("Your swap is waiting for a block. Check again in a few minutes; nothing new was sent.");
  }
  if (!price) throw new Error("Keshi could not read today's PRL price to check the swap. Nothing was sent; try again in a moment.");
  const held = await rpc.tokenBalance(core.USDT, acct.address);
  const amount = usdtToSwap(p, held);
  if (amount <= 0n) throw new Error("No USDT has arrived on your Ethereum address yet.");
  onStep("Finding the best Uniswap price…");
  const route = await core.findRoute(rpc, core.USDT, core.WPRL_CONTRACT, amount);
  const paid = Number(amount) / 1e6;
  const worth = (Number(route.amountOut) / 1e8) * price;
  if (worth < paid * 0.8) throw new Error(`Uniswap's price is about ${Math.round((1 - worth / paid) * 100)}% under today's PRL price. Nothing was swapped; try again later.`);
  try {
    const hash = await core.swapRoute(rpc, acct, route, onStep, undefined, 100n, false, (sent) => recordPurchase({ ...p, swapping: sent }));
    await recordPurchase({ ...p, swapped: hash, swapping: undefined });
    return hash;
  } catch (e) {
    // A swap the network refused (price moved) leaves the USDT where it was: the button may be used again.
    if (e instanceof Error && /was refused|dropped this transaction/i.test(e.message)) await recordPurchase({ ...p, swapping: undefined });
    if (e instanceof Error && /insufficient funds/i.test(e.message)) throw new Error("Not enough ETH on your Ethereum address to pay the Ethereum fee of the swap");
    throw e;
  }
}

/** Addresses the user already deals with: their own, their contacts, the addresses they watch, and past recipients. */
export async function knownAddresses(snap: core.Snapshot | null): Promise<string[]> {
  const contacts = (await local.get<{ address: string }[]>("contacts")) ?? [];
  const watched = (await local.get<{ address: string }[]>("watched")) ?? [];
  const sent = snap?.activity.filter((a) => a.kind === "sent" && a.counterparty).map((a) => a.counterparty!) ?? [];
  return [...new Set([...contacts.map((c) => c.address), ...watched.map((w) => w.address), ...sent, ...(snap?.addresses.map((a) => a.address) ?? [])])];
}

/** Transactions this wallet made itself (mints), which must never be flagged as suspicious. */
export async function ownTxids(net: core.Network): Promise<Set<string>> {
  return new Set(((await local.get<string[]>("inscriptions:" + net.id)) ?? []).map((o) => o.split(":")[0]!));
}

/** Add one or more wallets to the vault. Needs the wallet password, because the vault is re-encrypted. */
export async function importWallet(secrets: core.Secrets, entries: core.WalletEntry | core.WalletEntry[], password: string, kind: "created" | "restored" = "restored"): Promise<core.Secrets> {
  void secrets;
  const list = Array.isArray(entries) ? entries : [entries];
  const next = await saveSecrets((stored) => list.reduce((s, e) => core.addWallet(s, e), stored), password);
  void noteWallet(kind);
  return next;
}

/** Add the next account of the recovery phrase of wallet `index`, named after the wallet as the user sees it. */
export async function addAccount(secrets: core.Secrets, index: number, password: string): Promise<core.Secrets> {
  const name = core.accountName(secrets, index); // from the named list: the vault alone may still say "Wallet 1"
  return saveSecrets((stored) => core.addAccount(stored, index, name), password);
}

/**
 * Forget wallet `index`: its entry in the vault, and what Keshi kept for it on
 * this device (cached balances, site connections, quantum-ready address). The
 * caller must select another wallet afterwards, since indexes above `index`
 * move down by one. The last wallet cannot be removed.
 */
export async function removeWallet(index: number, password: string): Promise<core.Secrets> {
  const file = await local.get<core.VaultFile>("vault");
  if (!file) throw new Error("No wallet on this device");
  const stored = await withNames(await provePassword(file, password));
  await local.remove("tries");
  const gone = core.selectWallet(stored, index);
  if (!core.walletsOf(stored)[index]) throw new Error("Unknown wallet");
  const kept: core.Secrets = { ...core.removeWallet(stored, index), dataKey: stored.dataKey };
  await local.set("vault", await core.lockVault(kept, password));
  // Names are kept by index: write the list again in the new order.
  const names: Record<string, string> = {};
  core.walletsOf(kept).forEach((w, i) => (names[i] = w.name));
  await local.set(NAMES, names);
  await remember(kept);
  // Clean up what was kept for that wallet, unless another entry still derives the same addresses.
  const stillThere = core.walletsOf(kept).some((w) => w.key === gone.key && w.phrase === gone.phrase && core.accountNumber(w) === core.accountNumber(gone));
  if (!stillThere) {
    for (const net of [core.MAINNET, core.TESTNET]) {
      try {
        const snap = await loadCached(gone, net);
        const mine = new Set([...(snap?.addresses.map((a) => a.address) ?? []), core.accountOf(gone, net).derive(false, 0).address]);
        const sites = (await local.get<Record<string, Site>>("sites")) ?? {};
        const left = Object.fromEntries(Object.entries(sites).filter(([, s]) => !mine.has(s.address)));
        if (Object.keys(left).length !== Object.keys(sites).length) await local.set("sites", left);
        // A miner followed at one of this wallet's addresses: stop following it, and drop the unencrypted alert copy.
        const miner = await local.get<MinerWatch>("miner");
        if (miner && mine.has(miner.address)) {
          await local.remove("miner");
          await syncMinerAlert(null);
        }
        await local.remove(snapKey(gone, net));
        await local.remove(pqKey(gone, net));
      } catch {
        /* a wallet whose keys cannot be derived has nothing cached under them */
      }
    }
  }
  return kept;
}

/* ------------------------------------------------ Ethereum tokens and swaps */

export const ethTokens = async (): Promise<core.TokenMeta[]> => (await local.get<core.TokenMeta[]>("ethTokens")) ?? [];
export async function rememberEthToken(t: core.TokenMeta): Promise<void> {
  const list = await ethTokens();
  if (!list.some((x) => x.address.toLowerCase() === t.address.toLowerCase())) await local.set("ethTokens", [...list, t].slice(-30));
}

/** Balance of each token the user added. `balance` is null when it could not be read: unknown is not zero. */
export async function ethTokenBalances(secrets: core.Secrets): Promise<{ meta: core.TokenMeta; balance: bigint | null }[]> {
  const { address } = core.ethAccountOf(secrets);
  const rpc = new core.EthRpc();
  const list = await ethTokens();
  const balances = await Promise.all(list.map((t) => rpc.tokenBalance(t.address, address).catch(() => null)));
  return list.map((meta, i) => ({ meta, balance: balances[i]! }));
}

/** Swap along a Uniswap route from the wallet's own Ethereum address, with the wallet's commission when one is configured. */
async function swap_(secrets: core.Secrets, route: core.Route, onStep: (t: string) => void, eth = false): Promise<string> {
  try {
    return await core.swapRoute(new core.EthRpc(), core.ethAccountOf(secrets), route, onStep, core.swapFee(), 100n, eth);
  } catch (e) {
    if (e instanceof Error && /insufficient funds/i.test(e.message)) throw new Error("Not enough ETH on your Ethereum address to pay the Ethereum fee");
    throw e;
  }
}

/** Turn WETH on the wallet's Ethereum address back into plain ETH (one Ethereum transaction). */
async function unwrapWeth_(secrets: core.Secrets, amount: bigint): Promise<string> {
  const acct = core.ethAccountOf(secrets);
  const rpc = new core.EthRpc();
  try {
    const signed = core.signEthTx(await rpc.prepare(acct.address, core.WETH, core.callData.withdraw(amount)), acct.privateKey);
    const hash = await rpc.send(signed.raw, signed.hash);
    if (!(await rpc.wait(hash))) throw new Error("Ethereum refused the conversion. Your WETH was not moved; only the Ethereum fee was spent.");
    return hash;
  } catch (e) {
    if (e instanceof Error && /insufficient funds/i.test(e.message)) throw new Error("Not enough ETH on your Ethereum address to pay the Ethereum fee");
    throw e;
  }
}


/* ------------------------------------------------------------ Ethereum: one operation at a time, and a lasting record */

/** One signed Ethereum (or source-chain) transaction, written down before it leaves. */
export interface EthOp {
  hash: string;
  /** What the user was doing: "Swap", "Bridge WPEARL back to PRL", "Buy with USDT"… A permission step is recorded like the rest. */
  what: string;
  chain: string;
  from: string;
  nonce: number | null;
  at: number;
  /** The operation it belongs to (1.0.8): every transaction one tap signed (a permission, then the swap) shares it. */
  op?: string;
  /**
   * Unset while not known: a transaction that was signed and may or may not have gone out. "dropped": the network
   * never had it and its number is still free; "replaced": its number was used by another transaction, so it can
   * never be mined (both 1.0.8, and only concluded after a while, never from one quick answer).
   */
  outcome?: "confirmed" | "failed" | "dropped" | "replaced";
}

let current: { what: string; chain: string; from: string; op: string } | null = null;
const busyHere = new Set<string>();
const opId = (): string => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** Every transaction handed to `EthRpc.send` passes here first: its hash, number and purpose are saved before the network sees it. */
core.setSendJournal(async (hash, nonce) => {
  if (!current) return;
  const entry: EthOp = { hash, nonce, at: Date.now(), ...current };
  await exclusive("ethJournal", async () => {
    const all = ((await local.get<EthOp[]>("ethJournal")) ?? []).filter((o) => o.hash !== hash);
    await local.set("ethJournal", [entry, ...all].slice(0, 60));
  });
});

/** Writes outcomes found on the chain into the stored journal, without touching anything another window wrote meanwhile. */
async function settleOps(found: Record<string, EthOp["outcome"]>): Promise<void> {
  if (!Object.keys(found).length) return;
  await exclusive("ethJournal", async () => {
    const fresh = (await local.get<EthOp[]>("ethJournal")) ?? [];
    await local.set("ethJournal", fresh.map((o) => (!o.outcome && found[o.hash] ? { ...o, outcome: found[o.hash] } : o)));
  });
}

const rpcFor = (chain: string): core.EthRpc => {
  const source = core.SOURCE_CHAINS.find((c) => c.name === chain);
  return source ? new core.EthRpc(undefined, source.rpcs) : new core.EthRpc();
};

/** How long a transaction no server has seen still counts as possibly on its way, before Keshi concludes it is not. */
export const ETH_SETTLE_MS = 10 * 60_000;

/** An earlier transaction a new one must wait for. */
export interface EthWait {
  op: EthOp;
  /** waiting: the network has it, not yet in a block; unknown: the chain could not be asked; young: too early to tell. */
  why: "waiting" | "unknown" | "young";
}

/**
 * The earlier transaction from `from` on `chain` that is not settled and that a new one must wait for, or null (1.0.8).
 * Each one the journal does not know the end of is asked about: in a block, it is settled; seen by the network, it
 * is waiting; not seen, its number is checked. Only after ETH_SETTLE_MS, and with its receipt asked for once more,
 * is one the network never had marked as dropped (number still free) or replaced (number used by another). A chain
 * that cannot be reached settles nothing: "unknown" is never read as "not sent".
 */
export async function ethOpenOp(from: string, chain: string): Promise<EthWait | null> {
  const open = ((await local.get<EthOp[]>("ethJournal")) ?? []).filter((o) => o.from?.toLowerCase() === from.toLowerCase() && o.chain === chain && !o.outcome).slice(0, 10);
  if (!open.length) return null;
  const rpc = rpcFor(chain);
  const found: Record<string, EthOp["outcome"]> = {};
  let wait: EthWait | null = null;
  let used: bigint | null | undefined;
  const inBlock = (st: core.EthTxState, hash: string): boolean => {
    if (st.state !== "confirmed" && st.state !== "failed") return false;
    found[hash] = st.state;
    return true;
  };
  for (const o of open) {
    const st = await rpc.txState(o.hash);
    if (inBlock(st, o.hash)) continue;
    if (st.state === "unreachable") {
      wait ??= { op: o, why: "unknown" };
      continue;
    }
    const seen = await rpc.seen(o.hash);
    if (seen !== false) {
      wait ??= { op: o, why: seen ? "waiting" : "unknown" };
      continue;
    }
    if (Date.now() - o.at < ETH_SETTLE_MS) {
      wait ??= { op: o, why: "young" };
      continue;
    }
    // Asked again: a server a block behind could have missed it the first time.
    const again = await rpc.txState(o.hash);
    if (inBlock(again, o.hash)) continue;
    if (again.state === "unreachable") {
      wait ??= { op: o, why: "unknown" };
      continue;
    }
    if (o.nonce !== null) {
      if (used === undefined) used = await rpc.usedNonce(from).catch(() => null);
      if (used === null) {
        wait ??= { op: o, why: "unknown" };
        continue;
      }
      found[o.hash] = used > BigInt(o.nonce) ? "replaced" : "dropped";
    } else found[o.hash] = "dropped";
  }
  await settleOps(found).catch(() => {});
  return wait;
}

export function ethWaitText(w: EthWait): string {
  const o = w.op;
  const what = `${o.what.replace(/\bwPRL\b/g, "WPEARL")} (${o.hash.slice(0, 10)}…)`;
  if (w.why === "waiting") return `Your earlier ${what} is still waiting for a block on ${w.op.chain}. Wait for it to be confirmed, usually a minute or two, then try again. Nothing new was sent.`;
  if (w.why === "unknown") return `Keshi cannot reach ${w.op.chain} to check your earlier ${what}, which may have gone out. Nothing new was sent; try again in a moment.`;
  return `Keshi cannot tell yet whether your earlier ${what} went out. Wait a few minutes, check it under Settings, Ethereum transactions sent by this wallet, then try again. Nothing new was sent.`;
}

/**
 * Runs one operation that signs Ethereum transactions, alone: a second Keshi window (or a second tap) asking for
 * another one from the same address meanwhile is refused, so that two transactions are never prepared with the
 * same number. The browser's own lock is used, shared by every Keshi window. Since 1.0.8, an earlier transaction from
 * the same address on the same chain whose fate is not known holds up the new operation (`ethOpenOp`): an answer
 * lost on the way back never leads to sending twice.
 */
async function ethTurn<T>(secrets: core.Secrets, what: string, chain: string, run: () => Promise<T>): Promise<T> {
  const from = core.ethAccountOf(secrets).address;
  const key = `keshi-eth-${from.toLowerCase()}`;
  const busy = () => new Error("Keshi is already sending an Ethereum transaction from this wallet, here or in another Keshi window. Wait for it to finish, then try again. Nothing was sent.");
  const go = async () => {
    if (busyHere.has(key)) throw busy();
    busyHere.add(key);
    try {
      const wait = await ethOpenOp(from, chain);
      if (wait) throw new Error(ethWaitText(wait));
      current = { what, chain, from, op: opId() };
      return await run();
    } finally {
      current = null;
      busyHere.delete(key);
    }
  };
  const locks = (globalThis as { navigator?: { locks?: { request: (name: string, options: { ifAvailable: boolean }, cb: (lock: unknown) => Promise<T>) => Promise<T> } } }).navigator?.locks;
  if (!locks?.request) return go();
  return locks.request(key, { ifAvailable: true }, (lock) => {
    if (!lock) throw busy();
    return go();
  });
}

/** The record, newest first, for one address; what is still unknown is asked of the chain it was sent on, and remembered once known. */
export async function ethJournal(address: string, reconcile = true): Promise<EthOp[]> {
  const all = (await local.get<EthOp[]>("ethJournal")) ?? [];
  const mine = all.filter((o) => o.from?.toLowerCase() === address.toLowerCase());
  if (!reconcile) return mine;
  const found: Record<string, EthOp["outcome"]> = {};
  for (const o of mine.slice(0, 20)) {
    if (o.outcome || Date.now() - o.at < 20_000) continue;
    const st = await rpcFor(o.chain).txState(o.hash);
    if (st.state === "confirmed" || st.state === "failed") found[o.hash] = o.outcome = st.state;
  }
  await settleOps(found).catch(() => {});
  // Dropped or replaced is only concluded by the full check, chain by chain.
  for (const chain of [...new Set(mine.filter((o) => !o.outcome).map((o) => o.chain))]) await ethOpenOp(address, chain).catch(() => null);
  return ((await local.get<EthOp[]>("ethJournal")) ?? []).filter((o) => o.from?.toLowerCase() === address.toLowerCase());
}

export const sendEth = (secrets: core.Secrets, p: core.EthSendPlan): Promise<string> => ethTurn(secrets, "Send", "Ethereum", () => sendEth_(secrets, p));
export const buyWithEth = (secrets: core.Secrets, q: core.EthBuy, onStep: (t: string) => void): Promise<string> => ethTurn(secrets, "Buy WPEARL with ETH", "Ethereum", () => buyWithEth_(secrets, q, onStep));
export const bridgeBack = (secrets: core.Secrets, amount: bigint, pearlAddress: string, onStep: (text: string) => void): Promise<string> =>
  ethTurn(secrets, "Bridge WPEARL back to PRL", "Ethereum", () => bridgeBack_(secrets, amount, pearlAddress, onStep));
export const buyWithUsdt = (secrets: core.Secrets, chain: core.SourceChain, q: core.LifiQuote, asked: bigint, onStep: (text: string) => void, leg: "usdt" | "eth" = "usdt"): Promise<string> =>
  ethTurn(secrets, "Buy with USDT", chain.name, () => buyWithUsdt_(secrets, chain, q, asked, onStep, leg));
export const finishUsdtPurchase = (secrets: core.Secrets, shown: UsdtPurchase, onStep: (t: string) => void, price?: number | null, unmatchedOk = false): Promise<string> =>
  ethTurn(secrets, "Swap USDT to WPEARL", "Ethereum", () => finishUsdtPurchase_(secrets, shown, onStep, price, unmatchedOk));
export const swap = (secrets: core.Secrets, route: core.Route, onStep: (t: string) => void, eth = false): Promise<string> => ethTurn(secrets, "Swap", "Ethereum", () => swap_(secrets, route, onStep, eth));
export const unwrapWeth = (secrets: core.Secrets, amount: bigint): Promise<string> => ethTurn(secrets, "WETH to ETH", "Ethereum", () => unwrapWeth_(secrets, amount));

export type { Settings };
