import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { Gate, forgetGatePair } from "../src/core/gate";
import { walkBook } from "../src/core";

// Gate (1.0.7): its public order book joins BigONE, SafeTrade and Uniswap in the Buy / Sell comparison.

function fakeGate(answers: Record<string, unknown>, log: string[] = []) {
  const fetcher = (async (input: any) => {
    const url = String(input);
    log.push(url);
    const pair = new URL(url).searchParams.get("currency_pair") ?? "";
    if (!(pair in answers)) return new Response(JSON.stringify({ label: "INVALID_CURRENCY_PAIR" }), { status: 400 });
    return new Response(JSON.stringify(answers[pair]), { status: 200 });
  }) as unknown as typeof fetch;
  return { fetcher, log };
}

const BOOK = {
  id: 1,
  asks: [["2.30", "40"], ["2.20", "10"], ["2.25", "20"]],
  bids: [["2.10", "15"], ["2.15", "5"], ["2.05", "50"]],
};

describe("Gate order book", () => {
  it("reads PEARL_USDT, best prices first, as numbers", async () => {
    forgetGatePair();
    const { fetcher, log } = fakeGate({ PEARL_USDT: BOOK });
    const b = await new Gate(fetcher).book(50);
    expect(b.asks).toEqual([[2.2, 10], [2.25, 20], [2.3, 40]]);
    expect(b.bids).toEqual([[2.15, 5], [2.1, 15], [2.05, 50]]);
    expect(log[0]).toBe("https://api.gateio.ws/api/v4/spot/order_book?currency_pair=PEARL_USDT&limit=50");
  });

  it("falls back to PRL_USDT and keeps the name that answered", async () => {
    forgetGatePair();
    const { fetcher, log } = fakeGate({ PRL_USDT: BOOK });
    await new Gate(fetcher).book(5);
    await new Gate(fetcher).book(5);
    expect(log.filter((u) => u.includes("PEARL_USDT")).length).toBe(1);
    expect(log.filter((u) => u.includes("PRL_USDT")).length).toBe(2);
  });

  it("limits the rows and drops broken ones", async () => {
    forgetGatePair();
    const { fetcher } = fakeGate({ PEARL_USDT: { asks: [["2.2", "1"], ["x", "1"], ["2.3", "0"], ["2.4", "2"], null], bids: [] } });
    expect((await new Gate(fetcher).book(1)).asks).toEqual([[2.2, 1]]);
  });

  it("fails cleanly when Gate does not answer, so the comparison just leaves it out", async () => {
    forgetGatePair();
    const { fetcher } = fakeGate({});
    await expect(new Gate(fetcher).book(5)).rejects.toThrow("Gate price feed unavailable");
    const bad = (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch;
    await expect(new Gate(bad).book(5)).rejects.toThrow("Gate price feed unavailable");
  });

  it("gives a price for an amount by walking the book, like the other exchanges", async () => {
    forgetGatePair();
    const { fetcher } = fakeGate({ PEARL_USDT: BOOK });
    const b = await new Gate(fetcher).book(50);
    const w = walkBook(b.asks, 20); // 10 at 2.20, then 10 at 2.25
    expect(w.enough).toBe(true);
    expect(w.avg).toBeCloseTo(2.225, 6);
  });
});

describe("Gate in the extension", () => {
  const manifest = JSON.parse(fs.readFileSync(new URL("../static/manifest.base.json", import.meta.url), "utf8"));
  it("may be reached from the wallet's pages, without a new warning", () => {
    expect(manifest.content_security_policy.extension_pages).toContain("https://api.gateio.ws");
    // Chrome's build names Gate in its host list; Firefox's does not (the shared base stays as it was).
    expect(manifest.host_permissions.some((h: string) => h.includes("gateio"))).toBe(false);
    const build = fs.readFileSync(new URL("../build.mjs", import.meta.url), "utf8");
    expect(build).toContain('chrome: { ...base, host_permissions: [...base.host_permissions, "https://api.gateio.ws/*"]');
    // No new warning, so no disabling on update: Keshi's content script already matches every https site.
    expect(manifest.content_scripts.some((c: { matches: string[] }) => c.matches.includes("https://*/*"))).toBe(true);
  });
  it("is offered in Buy / Sell", () => {
    const app = fs.readFileSync(new URL("../src/ui/app.tsx", import.meta.url), "utf8");
    expect(app).toContain('gate: { name: "Gate"');
    expect(app).toContain('["gate", gt]');
  });
});
