import type { Activity } from "./wallet";
import type { EthActivity, EthLeg } from "./ethActivity";

// The whole history as a spreadsheet file (1.0.7): every Pearl payment Keshi read for this wallet and every movement of
// its Ethereum address, one line each. Made on the device from what the Activity tab already shows; nothing is sent.
//
// A spreadsheet runs a cell that starts with = + - or @ as a formula. Every cell here is therefore one of: a fixed
// word, a date, a number written by Keshi, or a value that passed a strict pattern (address, transaction ID, token
// symbol). Anything else is left empty.

const PEARL_KIND: Record<Activity["kind"], string> = { received: "received", sent: "sent", mined: "block reward", moved: "moved between own addresses" };
const date = (t: number) => (t ? new Date(t * 1000).toISOString() : "pending");
const txid = (s: unknown) => (typeof s === "string" && /^[0-9a-f]{64}$/.test(s) ? s : "");
const hash = (s: unknown) => (typeof s === "string" && /^0x[0-9a-fA-F]{64}$/.test(s) ? s : "");
const pearlAddress = (s: unknown) => (typeof s === "string" && /^t?prl1[02-9ac-hj-np-z]{6,90}$/.test(s) ? s : "");
const ethAddress = (s: unknown) => (typeof s === "string" && /^0x[0-9a-fA-F]{40}$/.test(s) ? s : "");
/** A token symbol as plain letters and digits, with the question mark Keshi adds to a look-alike (1.0.8); anything else is named TOKEN. */
const symbol = (s: unknown) => (typeof s === "string" && /^[A-Za-z][A-Za-z0-9.]{0,11}\??$/.test(s) ? s : "TOKEN");

/** An amount in base units as a plain decimal number with its sign: 150000000n at 8 decimals is "1.5". */
export function plainAmount(amount: bigint, decimals: number): string {
  const d = Number.isInteger(decimals) && decimals >= 0 && decimals <= 36 ? decimals : 0;
  const neg = amount < 0n;
  const abs = (neg ? -amount : amount).toString().padStart(d + 1, "0");
  const whole = abs.slice(0, abs.length - d);
  const frac = d ? abs.slice(abs.length - d).replace(/0+$/, "") : "";
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}

const leg = (l: EthLeg | undefined): [string, string] => (l ? [symbol(l.asset), plainAmount(l.amount, l.decimals)] : ["", ""]);

/**
 * The last two columns (1.0.8) name the token contract of each side, so that a token is known by its contract and
 * not by the name it gives itself. Empty for PRL and ETH.
 */
export const ACTIVITY_CSV_HEAD = "date,chain,type,asset,amount,other_asset,other_amount,network_fee_prl,counterparty,transaction,note,asset_contract,other_asset_contract";

/** Newest first, pending lines on top, like the Activity tab. */
export function activityCsv(pearl: Activity[], eth: EthActivity[]): string {
  const rows: { time: number; line: string }[] = [];
  for (const a of pearl) {
    rows.push({
      time: a.time,
      line: [date(a.time), "Pearl", PEARL_KIND[a.kind] ?? "", "PRL", plainAmount(a.net, 8), "", "", a.fee > 0n && a.net < 0n ? plainAmount(a.fee, 8) : "", pearlAddress(a.counterparty), txid(a.txid), "", "", ""].join(","),
    });
  }
  for (const e of eth) {
    const [asset, amount] = leg(e.main);
    const [otherAsset, otherAmount] = leg(e.other);
    const note = e.flag ? "unknown token (possible spam)" : e.failed ? "failed" : "";
    rows.push({
      time: e.time,
      line: [date(e.time), "Ethereum", e.flag ? "received" : String(e.kind).replace(/[^a-z-]/g, ""), asset, amount, otherAsset, otherAmount, "", ethAddress(e.counterparty), hash(e.hash), note, ethAddress(e.main.contract), ethAddress(e.other?.contract)].join(","),
    });
  }
  rows.sort((a, b) => (b.time || Infinity) - (a.time || Infinity));
  return [ACTIVITY_CSV_HEAD, ...rows.map((r) => r.line)].join("\n");
}
