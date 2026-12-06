import { useEffect, useState } from "react";
import { activityCsv } from "../core/exportCsv";
import { alertUsd, parseTarget, readPriceAlert, readReached, targetsProblem, type PriceAlert, type Reached } from "../core/priceAlert";
import type { Activity } from "../core/wallet";
import type { EthActivity } from "../core/ethActivity";
import type { LangChoice } from "../core/lang";
import { local, type Settings } from "../ext/platform";
import { rememberChoice } from "./i18n";

// Three additions of 1.0.7, kept out of the main screens' file: the language choice, the Pearl price alert, and the
// export of the history.

/** Settings, Display: the language of the screens. The page is drawn again once the choice is saved. */
export function LanguageSetting({ settings, saveSettings }: { settings: Settings; saveSettings: (p: Partial<Settings>) => Promise<void> }) {
  const change = async (language: LangChoice) => {
    await saveSettings({ language });
    rememberChoice(language);
    globalThis.location?.reload();
  };
  return (
    <label>
      Language
      <select value={settings.language ?? "auto"} onChange={(e) => void change(e.target.value as LangChoice).catch(() => {})}>
        <option value="auto">Same as browser</option>
        <option value="en">English</option>
        <option value="zh">中文</option>
      </select>
    </label>
  );
}

const watching = (a: PriceAlert): string =>
  a.above !== undefined && a.below !== undefined
    ? `Watching: above ${alertUsd(a.above)} · below ${alertUsd(a.below)}`
    : a.above !== undefined
      ? `Watching: above ${alertUsd(a.above)}`
      : `Watching: below ${alertUsd(a.below!)}`;

/** Settings, Alerts: one notification when Pearl reaches a price. `price` is today's, when Keshi has one. */
export function PriceAlertSetting({ price }: { price: number | null }) {
  const [saved, setSaved] = useState<PriceAlert | null>(null);
  const [above, setAbove] = useState("");
  const [below, setBelow] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [last, setLast] = useState<Reached | null>(null);
  useEffect(() => {
    local
      .get<unknown>("priceAlert")
      .then((raw) => {
        const a = readPriceAlert(raw);
        setSaved(a);
        setAbove(a?.above !== undefined ? String(a.above) : "");
        setBelow(a?.below !== undefined ? String(a.below) : "");
      })
      .catch(() => {});
    // The background may reach a target while this screen is open (1.0.7): what is watched and what was reached are
    // read again every few seconds, so the screen never says "Watching" for an alert that is done. The two fields
    // being typed in are left alone.
    const again = () => {
      local.get<unknown>("priceAlert").then((raw) => setSaved(readPriceAlert(raw))).catch(() => {});
      local.get<unknown>("priceAlertLast").then((raw) => setLast(readReached(raw))).catch(() => {});
    };
    again();
    const timer = setInterval(again, 5000);
    return () => clearInterval(timer);
  }, []);
  const save = async () => {
    setError("");
    setNote("");
    const up = parseTarget(above);
    const down = parseTarget(below);
    if (up === null || down === null) return setError("Enter a price in dollars, for example 2.5");
    if (up === undefined && down === undefined) return setError("Enter at least one price.");
    const next: PriceAlert = {};
    if (up !== undefined) next.above = up;
    if (down !== undefined) next.below = down;
    const problem = targetsProblem(next, price);
    if (problem) return setError(problem);
    try {
      await local.set("priceAlert", next);
      setSaved(next);
      setNote("Alert saved.");
    } catch (e) {
      setError(`This could not be saved (${e instanceof Error ? e.message : String(e)}).`);
    }
  };
  const off = async () => {
    setError("");
    setNote("");
    try {
      await local.remove("priceAlert");
      setSaved(null);
      setAbove("");
      setBelow("");
    } catch (e) {
      setError(`This could not be saved (${e instanceof Error ? e.message : String(e)}).`);
    }
  };
  return (
    <div className="pricealert">
      <div className="row-head">
        <b>Pearl price alert</b>
        {price ? <small className="muted">{`Pearl is at ${alertUsd(price)} now.`}</small> : null}
      </div>
      <div className="pair">
        <label className="field">
          <span>Alert me above ($)</span>
          <input inputMode="decimal" autoComplete="off" value={above} onChange={(e) => setAbove(e.target.value)} />
        </label>
        <label className="field">
          <span>Alert me below ($)</span>
          <input inputMode="decimal" autoComplete="off" value={below} onChange={(e) => setBelow(e.target.value)} />
        </label>
      </div>
      <p className="small muted">{saved ? watching(saved) : "No alert is set."}</p>
      {last && <p className="small">{`${last.side === "above" ? "Reached: Pearl went above" : "Reached: Pearl went below"} ${alertUsd(last.target)} (${alertUsd(last.price)}), ${new Date(last.at).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.`}</p>}
      {error && (
        <p className="hint warn small" role="alert">
          {error}
        </p>
      )}
      {note && <p className="small muted">{note}</p>}
      <div className="pair">
        <button className="btn plain" onClick={() => void save()}>
          Save alert
        </button>
        <button className="btn plain" disabled={!saved} onClick={() => void off()}>
          Turn off
        </button>
      </div>
      <p className="small muted">
        One notification when Pearl reaches a price you set; that alert is then done. It works with Keshi closed or locked: while an alert is set, Keshi reads Pearl's public price about every 5 minutes (SafeTrade, or CoinGecko if it does not answer). Only the two prices are kept, outside the encrypted storage of this device: they say nothing about your wallet.
      </p>
      <p className="small muted">Alerts need your browser to be running. A price that touches your target only for a moment, between two readings, can be missed. If the notification cannot be shown, Keshi tries again every minute for six hours, and the price reached stays written here.</p>
    </div>
  );
}

export type EthCover = "complete" | "partial" | "unavailable" | "off" | "none";
const ETH_COVER: Record<Exclude<EthCover, "none">, string> = {
  complete: "Ethereum: complete, as the public explorer Blockscout lists it.",
  partial: "Ethereum: incomplete (the public explorer gave only part of it, an answer Keshi could not read whole, or more than Keshi reads).",
  unavailable: "Ethereum: not in the file, its history could not be read right now.",
  off: "Ethereum: not in the file (Check Ethereum automatically is off in Settings).",
};

/**
 * Activity: the history as a spreadsheet file, made on the device. Everything Keshi read for this wallet goes in,
 * whatever filter the screen shows; suspicious entries are marked, not left out. What the file covers is said before
 * the download (1.0.7), chain by chain: complete, partial or missing. Amounts are written in full, whatever
 * "Hide amounts" says.
 */
export function ExportHistory({ pearl, eth, pearlPartial, ethCover }: { pearl: Activity[] | null; eth: EthActivity[] | null; pearlPartial: boolean; ethCover: EthCover }) {
  const [asked, setAsked] = useState(false);
  const ready = !!pearl && eth !== null && pearl.length + eth.length > 0;
  const save = () => {
    if (!pearl || eth === null) return;
    const url = URL.createObjectURL(new Blob([activityCsv(pearl, eth)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `keshi-history-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setAsked(false);
  };
  if (!ready) return null;
  return (
    <>
      <button className="link export" title="Save your history as a spreadsheet file" aria-expanded={asked} onClick={() => setAsked(!asked)}>
        Export CSV
      </button>
      {asked && (
        <div className="card exportnote">
          <b>What the file holds</b>
          <span className="small">{pearlPartial ? "Pearl: the most recent part only (the network's index gave no more for this wallet)." : "Pearl: complete."}</span>
          {ethCover !== "none" && <span className="small">{ETH_COVER[ethCover]}</span>}
          <span className="small muted">Amounts are written in full, even when Hide amounts is on. The file is made on this device; nothing is sent.</span>
          <button className="btn" onClick={save}>
            Download the file
          </button>
        </div>
      )}
    </>
  );
}
