// The Pearl price alert (1.0.7). Two optional targets in dollars: one above today's price, one below. A target is
// announced once, when the price reaches it, and is then forgotten: no alert repeats on its own. Only the two numbers
// are kept, outside the encrypted storage, so the background can read them while the wallet is locked. They say
// nothing about the wallet: no address, no balance.

export interface PriceAlert {
  /** Announce when the price is at or above this many dollars. */
  above?: number;
  /** Announce when the price is at or below this many dollars. */
  below?: number;
}
export type PriceSide = "above" | "below";

/** A usable target: a plain positive number of dollars, under a million. */
const usable = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0 && n < 1_000_000;

/** What was stored, read back with nothing taken on trust. Null when no target is left. */
export function readPriceAlert(raw: unknown): PriceAlert | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const out: PriceAlert = {};
  if (usable(r.above)) out.above = r.above;
  if (usable(r.below)) out.below = r.below;
  return out.above === undefined && out.below === undefined ? null : out;
}

/** A price typed by hand ("2.5", "2,50", "$2.5"). Null when it is not a usable price; an empty field is `undefined`. */
export function parseTarget(text: string): number | null | undefined {
  const t = text.trim().replace(/^\$/, "").replace(",", ".");
  if (!t) return undefined;
  if (!/^\d{1,6}(\.\d{1,6})?$/.test(t)) return null;
  const n = Number(t);
  return usable(n) ? n : null;
}

/**
 * Why two targets cannot be saved as they are, in words for the screen; null when they can. With a known price, a
 * target already reached is refused: it would ring at once and tell the user nothing.
 */
export function targetsProblem(alert: PriceAlert, price: number | null): string | null {
  if (alert.above !== undefined && alert.below !== undefined && alert.below >= alert.above) return "The lower price must be under the higher one.";
  if (price && alert.above !== undefined && alert.above <= price) return "Pearl is already at or above that price.";
  if (price && alert.below !== undefined && alert.below >= price) return "Pearl is already at or below that price.";
  return null;
}

/** One look at the price: which targets it reached, and what stays to watch. */
export function priceAlertStep(alert: PriceAlert, price: number): { fired: { side: PriceSide; target: number }[]; next: PriceAlert | null } {
  const fired: { side: PriceSide; target: number }[] = [];
  const next: PriceAlert = { ...alert };
  if (!(Number.isFinite(price) && price > 0)) return { fired, next: readPriceAlert(next) };
  if (alert.above !== undefined && price >= alert.above) {
    fired.push({ side: "above", target: alert.above });
    delete next.above;
  }
  if (alert.below !== undefined && price <= alert.below) {
    fired.push({ side: "below", target: alert.below });
    delete next.below;
  }
  return { fired, next: readPriceAlert(next) };
}

/** A price in dollars for a sentence: cents from one dollar up, four figures under it. */
export function alertUsd(n: number): string {
  if (n >= 1) return `$${n.toFixed(2)}`;
  return `$${Number(n.toPrecision(4))}`;
}

/** The notification of a target reached. */
export function priceAlertText(side: PriceSide, target: number, price: number): { title: string; message: string } {
  return {
    title: side === "above" ? `Pearl is above ${alertUsd(target)}` : `Pearl is below ${alertUsd(target)}`,
    message: `Now ${alertUsd(price)}. This alert is done: set a new one in Settings.`,
  };
}

/** A target the price reached (1.0.7): kept until its notification is shown, and as the last one for Settings. */
export interface Reached {
  side: PriceSide;
  target: number;
  price: number;
  /** When it was reached, in milliseconds. */
  at: number;
}
/** A notification not shown after this long is given up: the price it announced is old news. */
export const DUE_MAX_MS = 6 * 3600_000;

const reached = (r: unknown): r is Reached => {
  if (!r || typeof r !== "object") return false;
  const x = r as Record<string, unknown>;
  return (x.side === "above" || x.side === "below") && usable(x.target) && usable(x.price) && typeof x.at === "number" && Number.isFinite(x.at) && x.at > 0;
};
/** The last target reached, read back with nothing taken on trust. */
export const readReached = (raw: unknown): Reached | null => (reached(raw) ? { side: raw.side, target: raw.target, price: raw.price, at: raw.at } : null);
/** The notifications still to show, oldest first: at most four, none older than six hours. */
/** The same target reached again within this time is the same event, seen twice (1.0.8). */
export const DUE_TWICE_MS = 15 * 60_000;

export function readDue(raw: unknown, now: number): Reached[] {
  if (!Array.isArray(raw)) return [];
  // One notification per target reached (1.0.8): a browser that stopped Keshi's background between saving a reached
  // price and taking the target off the watch list finds it reached again minutes later; it is still announced once.
  const kept: Reached[] = [];
  return raw
    .filter(reached)
    .filter((r) => now - r.at < DUE_MAX_MS && r.at <= now + 60_000)
    .filter((r) => {
      if (kept.some((k) => k.side === r.side && k.target === r.target && Math.abs(k.at - r.at) < DUE_TWICE_MS)) return false;
      kept.push(r);
      return true;
    })
    .map((r) => ({ side: r.side, target: r.target, price: r.price, at: r.at }))
    .slice(-4);
}
