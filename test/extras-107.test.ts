import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { alertUsd, parseTarget, priceAlertStep, priceAlertText, readPriceAlert, targetsProblem } from "../src/core/priceAlert";
import { ACTIVITY_CSV_HEAD, activityCsv, plainAmount } from "../src/core/exportCsv";
import { holesOf, resolveLang, translator, wordless } from "../src/core/lang";
import { ZH_NOTIFY } from "../src/core/zhNotify";
import { ZH } from "../src/ui/zh";
import type { Activity } from "../src/core/wallet";
import type { EthActivity } from "../src/core/ethActivity";

const read = (p: string) => fs.readFileSync(new URL(p, import.meta.url), "utf8");

describe("Pearl price alert", () => {
  it("reads back only usable targets", () => {
    expect(readPriceAlert(undefined)).toBeNull();
    expect(readPriceAlert({ above: "3" })).toBeNull();
    expect(readPriceAlert({ above: -1, below: NaN })).toBeNull();
    expect(readPriceAlert({ above: 3, below: 0 })).toEqual({ above: 3 });
    expect(readPriceAlert({ above: 3, below: 1.5, other: "x" })).toEqual({ above: 3, below: 1.5 });
  });
  it("reads a typed price, with a comma or a dollar sign", () => {
    expect(parseTarget("")).toBeUndefined();
    expect(parseTarget(" 2.5 ")).toBe(2.5);
    expect(parseTarget("2,50")).toBe(2.5);
    expect(parseTarget("$3")).toBe(3);
    expect(parseTarget("abc")).toBeNull();
    expect(parseTarget("-2")).toBeNull();
    expect(parseTarget("0")).toBeNull();
    expect(parseTarget("1e3")).toBeNull();
  });
  it("refuses targets already reached or upside down", () => {
    expect(targetsProblem({ above: 3, below: 1 }, 2)).toBeNull();
    expect(targetsProblem({ above: 1, below: 3 }, null)).toMatch(/lower price/);
    expect(targetsProblem({ above: 2 }, 2.4)).toMatch(/already at or above/);
    expect(targetsProblem({ below: 2 }, 1.9)).toMatch(/already at or below/);
    expect(targetsProblem({ above: 2 }, null)).toBeNull();
  });
  it("announces a target once, and keeps the other", () => {
    expect(priceAlertStep({ above: 3, below: 1 }, 2)).toEqual({ fired: [], next: { above: 3, below: 1 } });
    expect(priceAlertStep({ above: 3, below: 1 }, 3)).toEqual({ fired: [{ side: "above", target: 3 }], next: { below: 1 } });
    expect(priceAlertStep({ below: 1 }, 0.99)).toEqual({ fired: [{ side: "below", target: 1 }], next: null });
    // No price is no reading: nothing fires and nothing is forgotten.
    expect(priceAlertStep({ above: 3 }, NaN)).toEqual({ fired: [], next: { above: 3 } });
    expect(priceAlertStep({ above: 3 }, 0)).toEqual({ fired: [], next: { above: 3 } });
  });
  it("words its notification", () => {
    expect(alertUsd(2.5)).toBe("$2.50");
    expect(alertUsd(0.04567)).toBe("$0.04567");
    expect(priceAlertText("above", 3, 3.02)).toEqual({ title: "Pearl is above $3.00", message: "Now $3.02. This alert is done: set a new one in Settings." });
    expect(priceAlertText("below", 1, 0.98).title).toBe("Pearl is below $1.00");
  });
  it("is asked for by the background only when a price is set, and announced after it is saved", () => {
    const bg = read("../src/ext/background.ts");
    const fn = bg.slice(bg.indexOf("async function checkPrice"), bg.indexOf("function notifyPayout"));
    expect(fn.indexOf("if (!alert) return;")).toBeLessThan(fn.indexOf("fetch("));
    expect(fn.indexOf('local.set("priceAlert", next)')).toBeLessThan(fn.indexOf("announce(priceAlertText"));
    expect(fn).toContain('credentials: "omit"');
    // Its two price sources are hosts the extension could already reach.
    const manifest = JSON.parse(read("../static/manifest.base.json"));
    for (const h of ["https://safe.trade/*", "https://api.coingecko.com/*"]) expect(manifest.host_permissions).toContain(h);
  });
});

describe("Export of the whole history", () => {
  const TX = "ab".repeat(32);
  const pearl: Activity[] = [
    { txid: TX, time: 1_700_000_000, confirmations: 10, net: -150_000_000n, fee: 1000n, kind: "sent", counterparty: "prl1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh" },
    { txid: "cd".repeat(32), time: 0, confirmations: 0, net: 5_000_000_000n, fee: 0n, kind: "mined" },
  ];
  const eth: EthActivity[] = [
    { hash: "0x" + "12".repeat(32), time: 1_700_000_100, kind: "swap", main: { asset: "WPEARL", amount: -2_000_000_000_000_000_000n, decimals: 18 }, other: { asset: "ETH", amount: 1_500_000_000_000_000n, decimals: 18 } },
    { hash: "0x" + "34".repeat(32), time: 1_600_000_000, kind: "received", main: { asset: "=HYPERLINK(1)", amount: 5n, decimals: 0 }, counterparty: "=cmd|x", flag: "airdrop" },
  ];
  it("writes amounts as plain numbers", () => {
    expect(plainAmount(150_000_000n, 8)).toBe("1.5");
    expect(plainAmount(-1n, 8)).toBe("-0.00000001");
    expect(plainAmount(0n, 8)).toBe("0");
    expect(plainAmount(7n, 0)).toBe("7");
    expect(plainAmount(2_000_000_000_000_000_000n, 18)).toBe("2");
  });
  it("lists both chains, pending first, then newest first", () => {
    const lines = activityCsv(pearl, eth).split("\n");
    expect(lines[0]).toBe(ACTIVITY_CSV_HEAD);
    expect(lines).toHaveLength(5);
    // 1.0.8 added the two contract columns at the end; the eleven before them are as in 1.0.7.
    expect(lines[1]).toBe(`pending,Pearl,block reward,PRL,50,,,,,${"cd".repeat(32)},,,`);
    expect(lines[2]).toBe(`2023-11-14T22:15:00.000Z,Ethereum,swap,WPEARL,-2,ETH,0.0015,,,0x${"12".repeat(32)},,,`);
    expect(lines[3]).toBe(`2023-11-14T22:13:20.000Z,Pearl,sent,PRL,-1.5,,,0.00001,prl1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh,${TX},,,`);
  });
  it("lets nothing through that a spreadsheet could run as a formula", () => {
    const csv = activityCsv(pearl, eth);
    expect(csv).not.toContain("HYPERLINK");
    expect(csv).not.toContain("cmd");
    for (const line of csv.split("\n").slice(1)) for (const cell of line.split(",")) expect(cell).not.toMatch(/^[=+@]/);
    expect(csv.split("\n")[4]).toContain(",received,TOKEN,5,,,,,");
    expect(csv.split("\n")[4]).toContain("unknown token (possible spam)");
  });
  it("is offered on the Activity tab", () => {
    expect(read("../src/ui/app.tsx")).toContain("<ExportHistory pearl={snap?.activity ?? null} eth={eth}");
  });
});

describe("Chinese", () => {
  it("follows the browser unless a language was chosen", () => {
    expect(resolveLang(undefined, "zh-CN")).toBe("zh");
    expect(resolveLang("auto", "zh-TW")).toBe("zh");
    expect(resolveLang("auto", "fr-FR")).toBe("en");
    expect(resolveLang("auto", undefined)).toBe("en");
    expect(resolveLang("en", "zh-CN")).toBe("en");
    expect(resolveLang("zh", "en-US")).toBe("zh");
    expect(resolveLang("xx", "en-US")).toBe("en");
  });
  const tr = translator(ZH);
  it("translates whole texts, keeps the spaces around them, and leaves the rest alone", () => {
    expect(tr("Settings")).toBe("设置");
    expect(tr(" Create a new wallet ")).toBe(" 创建新钱包 ");
    expect(tr(" · In use")).toBe(" · 使用中");
    expect(tr("On")).toBe("开");
    expect(tr("On ")).toBe("在");
    expect(tr(" · coming")).toBe(" · 即将开放");
    expect(tr(" · 5 days ago")).toBe(" · 5 天前");
    expect(tr("Updated 3 min ago.")).toBe("3 分钟前更新。");
    expect(tr("Some text nobody wrote")).toBeNull();
    expect(tr("Uniswap V4 hacked: what we know")).toBeNull();
    expect(tr("prl1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh")).toBeNull();
    expect(tr("12.5")).toBeNull();
    expect(tr("")).toBeNull();
  });
  it("fills holes, in another order when the sentence needs it", () => {
    expect(tr("Step 2 of 3")).toBe("第 2 步，共 3 步");
    expect(tr("3 more characters needed")).toBe("还需要 3 个字符");
    expect(tr("4 hours")).toBe("4 小时");
    expect(tr("12 November")).toBe("11月12日");
    expect(tr("Write these 24 words on paper, in order. They are the only way to get your PRL back if this device is lost. Anyone who has them can take your PRL.")).toContain("这 24 个单词");
    const n = translator(ZH_NOTIFY);
    expect(n("No work received for 5 min or more. 2 of 3 workers still mining.")).toBe("已有 5 分钟或更久没有收到算力。3 台矿机中仍有 2 台在挖矿。");
    expect(n("rig1 stopped mining")).toBe("rig1 已停止挖矿");
    expect(n("4 workers stopped mining")).toBe("4 台矿机已停止挖矿");
    expect(n("Pearl is above $3.00")).toBe("Pearl 已高于 $3.00");
  });
  it("never lets a short text with a hole swallow a sentence", () => {
    expect(tr("Send PRL")).toBe("发送 PRL");
    expect(tr("Send whatever this sentence says, which no entry describes.")).toBeNull();
    // A wallet's name is the user's: it is never rewritten.
    expect(tr("Wallet 2")).toBeNull();
    expect(tr("Rename My savings")).toBe("重命名 My savings");
  });
  it("never translates the word typed to confirm erasing", () => {
    expect(tr("ERASE")).toBeNull();
    expect(tr("Type ERASE to confirm")).toContain("ERASE");
  });
  it("knows which pieces of a sentence carry no words", () => {
    for (const p of ["", " 12.5 ", "PRL", " WPEARL", "0.5 ETH", "prl1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh", "1.0.7", "$2.50", "·"]) expect(wordless(p), p).toBe(true);
    for (const p of ["Keshi", " is on its way to ", "all my"]) expect(wordless(p), p).toBe(false);
  });
  it("has a Chinese text for every English text the screens really show", () => {
    const all = (dir: string): string[] => fs.readdirSync(new URL(dir, import.meta.url)).filter((f) => /\.tsx?$/.test(f) && !/^zh/.test(f)).map((f) => read(dir + f));
    const sources = [...all("../src/ui/"), ...all("../src/core/"), ...all("../src/ext/")].join("\n");
    // A phrasebook entry that matches no text of the code is a typo: it would never be shown.
    // Texts the screens write over several lines are one line on the page: spaces are compared as one.
    const flat = sources.replace(/\s+/g, " ");
    const forms = (k: string) => [k, k.replace(/"/g, '\\"'), k.replace(/'/g, "&apos;"), k.replace(/>/g, "&gt;"), k.replace(/"/g, "&quot;")];
    const missing = Object.keys(ZH.exact).filter((k) => !forms(k).some((f) => flat.includes(f)));
    // The six tab names are built from their ids ("wallet" -> "Wallet").
    const built = new Set(["Wallet", "Swap", "Explore", "Activity", "Mining", "Settings"]);
    expect(missing.filter((k) => !built.has(k))).toEqual([]);
  });
  it("keeps every Chinese text free of leftovers", () => {
    for (const [en, zh] of [...Object.entries(ZH.exact), ...ZH.patterns]) {
      if (!["s", "es"].includes(en)) expect(zh.length, en).toBeGreaterThan(0);
      // The same number of holes on both sides, or numbered ones.
      if (en.includes("{}") && !/\{\d\}/.test(zh)) expect(zh.split("{}").length, en).toBe(en.split("{}").length);
      // What fills a hole is shown as it is: a hole on the Chinese side always has one on the English side.
      expect((zh.match(/\{\d*\}/g) ?? []).length, en).toBeLessThanOrEqual((en.match(/\{\*?\}/g) ?? []).length);
    }
  });
  it("shows a name or an amount in a hole as it is, and only Keshi's own few words in Chinese", () => {
    expect(tr("Swap for Settings")).toBe("兑换为 Settings");
    expect(tr("Review Send send")).toBe("核对 Send 发送");
    expect(tr("Payouts per day, Last 7 days")).toBe("每天的收款，Last 7 days");
  });
  it("never rewrites what Keshi did not write: a message to sign, a site's name, an address, recovery words", () => {
    const i18n = read("../src/ui/i18n.ts");
    const list = /const VERBATIM = '([^']+)'/.exec(i18n)![1]!;
    for (const place of ['[translate="no"]', "pre", "textarea", ".message", ".origin", ".addr", ".addr-in", ".mono-wrap", ".words", ".setup-key", ".hash-big"]) expect(list.split(", "), place).toContain(place);
    // The approval window draws them in those very places.
    const app = read("../src/ui/app.tsx");
    expect(app).toContain('<pre className="message">{visible(String(req.params.message))}</pre>');
    expect(app).toContain('<p className="origin">{host}</p>');
    expect(app).toContain('<Row k="To" v={<Addr value={String(req.params.to)} className="mono-wrap addr-in" />} />');
    expect(app).toContain('<ol className="words">');
    // Texts are replaced as text only: no HTML is ever built from a translation.
    expect(i18n).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  });
  it("matches a text with holes in one pass, however long the text", () => {
    const long = "Send " + "a ( b ) of to PRL is on its way to . ".repeat(20000);
    const t0 = Date.now();
    expect(tr(long)).toBeNull();
    expect(holesOf("a-b-c", ["a", "b", "c"])).toEqual(["-", "-"]);
    expect(holesOf("abc", ["x", "c"])).toBeNull();
    expect(holesOf("ab", ["ab", "b"])).toBeNull();
    expect(Date.now() - t0).toBeLessThan(500);
  });
  it("is installed only when Chinese is in use", () => {
    const i18n = read("../src/ui/i18n.ts");
    expect(i18n).toContain('if (lang !== "zh" || typeof document === "undefined") return lang;');
    for (const f of ["../src/ui/main.tsx", "../src/ui/main.firefox.tsx"]) expect(read(f)).toContain("startLanguage();");
  });
});

describe("Store title", () => {
  it("says what Keshi is, in the words people search", () => {
    const manifest = JSON.parse(read("../static/manifest.base.json"));
    expect(manifest.name).toBe("Keshi Pearl (PRL) Wallet");
    expect(manifest.name.length).toBeLessThanOrEqual(75);
    expect(manifest.short_name).toBe("Keshi");
    expect(manifest.version).toBe(JSON.parse(read("../package.json")).version);
  });
});
