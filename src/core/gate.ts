import type { Book } from "./exchange";

// Gate, where Pearl trades against USDT since November 2026. Only its public order book is read, to compare
// prices for the amount typed: no account, no API key. The user trades on Gate's own site, like on BigONE
// and SafeTrade.

const BASE = "https://api.gateio.ws/api/v4";
/** The pair's name on Gate: PEARL_USDT today; PRL_USDT is also tried, in case Gate lists it under the old ticker. */
const PAIRS = ["PEARL_USDT", "PRL_USDT"];
let known: { pair: string; at: number } | null = null;
/** Forgets the remembered pair name (tests). */
export const forgetGatePair = (): void => void (known = null);

/** A row of Gate's book, [price, amount] as text, read as numbers. Anything else is dropped. */
const rows = (l: unknown): [number, number][] =>
  (Array.isArray(l) ? l : [])
    .map((r) => (Array.isArray(r) ? ([Number(r[0]), Number(r[1])] as [number, number]) : ([NaN, NaN] as [number, number])))
    .filter(([p, q]) => Number.isFinite(p) && p > 0 && Number.isFinite(q) && q > 0);

export class Gate {
  constructor(private fetcher: typeof fetch = (...a) => fetch(...a)) {}

  private async depth(pair: string, limit: number): Promise<Book> {
    const res = await this.fetcher(`${BASE}/spot/order_book?currency_pair=${pair}&limit=${limit}`, { cache: "no-store" });
    if (!res.ok) throw new Error("Gate price feed unavailable");
    const j: any = await res.json().catch(() => null);
    if (!j || !Array.isArray(j.asks) || !Array.isArray(j.bids)) throw new Error("Gate price feed unavailable");
    return { asks: rows(j.asks).sort((a, b) => a[0] - b[0]).slice(0, limit), bids: rows(j.bids).sort((a, b) => b[0] - a[0]).slice(0, limit) };
  }

  /** The order book, best prices first. The pair name that answers is kept for an hour. */
  async book(limit = 5): Promise<Book> {
    if (known && Date.now() - known.at < 3_600_000) return this.depth(known.pair, limit);
    for (const pair of PAIRS) {
      try {
        const b = await this.depth(pair, limit);
        known = { pair, at: Date.now() };
        return b;
      } catch {}
    }
    throw new Error("Gate price feed unavailable");
  }
}
