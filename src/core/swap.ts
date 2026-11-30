import * as btc from "@scure/btc-signer";
import { sha256 } from "@noble/hashes/sha2.js";
import { schnorr } from "@noble/curves/secp256k1.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { btcNet, type Network } from "./network";

// Keshi swap: Pearl against a token on another chain, with nobody holding the
// funds. Each side locks its coins in a vault; one 32-byte secret opens both;
// whoever is left waiting takes his coins back after a deadline.
//
// This file is the Pearl vault: an ordinary taproot address whose only two ways
// out are
//   claim : the secret (SHA-256 matches the agreed hash) + the buyer's signature
//   refund: the deadline has passed (CHECKLOCKTIMEVERIFY) + the seller's signature
// Checked against Pearl's own script engine and on the Pearl testnet
// (keshi-swap/pearl-vault, keshi-swap/testnet-tool).

/** BIP-341's key that nobody holds: the vault cannot be opened by a plain signature. */
const NOBODY = hexToBytes("50929b74c1a04954b78b4b6035e97a5e078a5a0f28ec96d547bfee9ace803ac0");
/** Any sequence below the maximum keeps the time lock in force. */
const LOCKED_SEQUENCE = 0xfffffffe;
/** Below this a lock is a block height, from it on a unix time (Pearl's LockTimeThreshold). */
export const SWAP_TIME_THRESHOLD = 500_000_000;

/** The secret holder locks first and must be left a wide margin after the other deadline. */
export const SWAP_MIN_GAP_S = 2 * 3600;
/** A vault that closes too soon cannot be claimed safely. */
export const SWAP_MIN_OPEN_S = 3600;

export interface SwapTerms {
  /** SHA-256 of the secret. */
  hash: Uint8Array;
  /** x-only key of whoever may claim with the secret. */
  buyerPub: Uint8Array;
  /** x-only key of whoever locked the Pearl and may take it back. */
  sellerPub: Uint8Array;
  /** Refund lock: a unix time in seconds. */
  refundTime: number;
}

export interface SwapVault {
  address: string;
  script: Uint8Array;
  claimScript: Uint8Array;
  refundScript: Uint8Array;
  refundTime: number;
  claimLeaf: any;
  refundLeaf: any;
}

export interface SwapCoin {
  txid: string;
  vout: number;
  value: bigint;
}

export const swapPub = (priv: Uint8Array): Uint8Array => schnorr.getPublicKey(priv);
export const swapHash = (secret: Uint8Array): Uint8Array => sha256(secret);
const same = (a: Uint8Array, b: Uint8Array) => bytesToHex(a) === bytesToHex(b);

export function swapVault(t: SwapTerms, net: Network): SwapVault {
  if (t.hash.length !== 32) throw new Error("Swap hash must be 32 bytes.");
  if (t.buyerPub.length !== 32 || t.sellerPub.length !== 32) throw new Error("Swap keys must be 32 bytes.");
  if (same(t.buyerPub, t.sellerPub)) throw new Error("Buyer and seller cannot be the same key.");
  // Keshi only uses clock deadlines: Pearl blocks are too irregular to line up with another chain.
  if (!Number.isInteger(t.refundTime) || t.refundTime < SWAP_TIME_THRESHOLD || t.refundTime > 0xffffffff) throw new Error("Swap deadline is not a valid time.");
  const claimScript = btc.Script.encode(["SIZE", 32, "EQUALVERIFY", "SHA256", t.hash, "EQUALVERIFY", t.buyerPub, "CHECKSIG"]);
  const refundScript = btc.Script.encode([t.refundTime, "CHECKLOCKTIMEVERIFY", "DROP", t.sellerPub, "CHECKSIG"]);
  const pay = btc.p2tr(NOBODY, [{ script: claimScript }, { script: refundScript }], btcNet(net), true);
  const leaf = (script: Uint8Array) => pay.tapLeafScript!.find(([, s]) => same(s.subarray(0, -1), script));
  return { address: pay.address!, script: pay.script, claimScript, refundScript, refundTime: t.refundTime, claimLeaf: leaf(claimScript), refundLeaf: leaf(refundScript) };
}

/**
 * Before answering a vault with one's own coins: is the coin on-chain really
 * locked under the agreed terms, for the agreed amount?
 */
export function swapCoinMatches(t: SwapTerms, net: Network, seen: { address: string; value: bigint; confirmations: number }, want: bigint, minConfirmations = 1): string | null {
  if (seen.address !== swapVault(t, net).address) return "The Pearl is not locked under the agreed terms.";
  if (seen.value < want) return "The vault holds less Pearl than agreed.";
  if (seen.confirmations < minConfirmations) return "The vault is not confirmed yet.";
  return null;
}

/**
 * The two deadlines of a swap. `first` belongs to the side that knows the
 * secret (it locked first), `second` to the side that answered.
 */
export function swapDeadlinesProblem(first: number, second: number, nowS: number): string | null {
  if (second < nowS + SWAP_MIN_OPEN_S) return "The swap would close too soon to be completed safely.";
  if (first < second + SWAP_MIN_GAP_S) return "The two deadlines are too close: the swap is not safe.";
  return null;
}

function spend(v: SwapVault, leaf: any, priv: Uint8Array, coin: SwapCoin, to: string, fee: bigint, lockTime: number, extra: Uint8Array[], net: Network) {
  if (coin.value <= fee) throw new Error("The vault holds less than the network fee.");
  const tx = new btc.Transaction({ allowUnknownInputs: true, lockTime });
  tx.addInput({ txid: coin.txid, index: coin.vout, sequence: LOCKED_SEQUENCE, witnessUtxo: { script: v.script, amount: coin.value }, tapLeafScript: [leaf] });
  tx.addOutputAddress(to, coin.value - fee, btcNet(net));
  tx.signIdx(priv, 0);
  const sigs = tx.getInput(0).tapScriptSig;
  if (!sigs || sigs.length !== 1) throw new Error("This key cannot open the vault.");
  const [control, script] = leaf;
  tx.updateInput(0, { finalScriptWitness: [sigs[0]![1], ...extra, script.subarray(0, -1), btc.TaprootControlBlock.encode(control)] }, true);
  return { hex: tx.hex, txid: tx.id };
}

/** Open the vault with the secret. Only the buyer's key works. */
export function swapClaimTx(a: { vault: SwapVault; buyerPriv: Uint8Array; secret: Uint8Array; coin: SwapCoin; to: string; fee: bigint }, net: Network) {
  const hash = btc.Script.decode(a.vault.claimScript)[4] as Uint8Array;
  if (a.secret.length !== 32 || !same(sha256(a.secret), hash)) throw new Error("This is not the secret of this swap.");
  return spend(a.vault, a.vault.claimLeaf, a.buyerPriv, a.coin, a.to, a.fee, 0, [a.secret], net);
}

/**
 * The secret, read from a transaction that opened a vault through its claim
 * path (the witness carries it in second place). Only a secret whose SHA-256 is
 * the agreed hash is returned.
 */
export function swapSecretFromPearlTx(hex: string, hash: Uint8Array): Uint8Array | null {
  let tx: btc.Transaction;
  try {
    tx = btc.Transaction.fromRaw(hexToBytes(hex), { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true });
  } catch {
    return null;
  }
  for (let i = 0; i < tx.inputsLength; i++) {
    const w = tx.getInput(i).finalScriptWitness;
    const s = w && w.length === 4 ? w[1] : undefined;
    if (s && s.length === 32 && same(sha256(s), hash)) return s;
  }
  return null;
}

/** Take the Pearl back. Only the seller's key works, and no block accepts it before the deadline. */
export function swapRefundTx(a: { vault: SwapVault; sellerPriv: Uint8Array; coin: SwapCoin; to: string; fee: bigint }, net: Network) {
  return spend(a.vault, a.vault.refundLeaf, a.sellerPriv, a.coin, a.to, a.fee, a.vault.refundTime, [], net);
}
