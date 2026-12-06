import fs from "node:fs";
import { describe, expect, it } from "vitest";

// 1.0.8: the empty wallet's welcome card no longer repeats Receive and Buy, which are in the row of four above it.
const app = fs.readFileSync(new URL("../src/ui/app.tsx", import.meta.url), "utf8");

describe("Home, empty wallet", () => {
  const card = app.slice(app.indexOf('<div className="card start">'), app.indexOf("<h3>Your assets</h3>"));
  it("still says the wallet is ready and how to fill it", () => {
    expect(card).toContain("<strong>Your wallet is ready</strong>");
    expect(card).toContain("It is empty for now.");
  });
  it("has no button of its own", () => {
    expect(card).not.toContain("<button");
  });
  it("leaves Send, Receive, Buy and Sell in the row above", () => {
    const row = app.slice(app.indexOf('<div className="quick'), app.indexOf('<div className="card start">'));
    for (const k of ['kind: "send"', 'kind: "receive"', 'side: "buy"', 'side: "sell"']) expect(row).toContain(k);
  });
});

describe("Swap, nothing on Ethereum", () => {
  const start = app.slice(app.indexOf('"Nothing on Ethereum yet"'), app.indexOf("{showEth && <EthAddressCard"));
  it("sends a wallet with no PRL to Receive first, and any other to the bridge", () => {
    expect(start).toContain("snap && snap.balance === 0n && snap.immature === 0n ? (");
    expect(start.indexOf('open({ kind: "receive" })')).toBeLessThan(start.indexOf('open({ kind: "bridge" })'));
    expect(start).toContain("<b>Receive PRL first</b>");
    expect(start).toContain("<b>Bridge PRL to WPEARL</b>");
  });
});

describe("Activity, Export CSV", () => {
  it("keeps the export card at its full height above the chain filter", () => {
    const css = fs.readFileSync(new URL("../src/ui/styles.css", import.meta.url), "utf8");
    expect(css).toContain(".head.wrap { flex-wrap: wrap; flex-shrink: 0; }");
  });
});

describe("Home, total balance", () => {
  it("shows the total as in 1.0.7, with no line about other assets under it", () => {
    expect(app).not.toContain("plus other assets worth");
  });
});
