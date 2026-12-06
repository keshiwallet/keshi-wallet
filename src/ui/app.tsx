import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import QRCode from "qrcode";
import * as core from "../core";
import { formatPrl, parsePrl, prlToNumber } from "../core";
import { local, type MinerWatch, syncMinerAlert, session, getSettings, DEFAULT_SETTINGS, isExtension, type Contact, type DappRequest, type Settings, type Site, siteGrantFor } from "../ext/platform";
import { noteWalletCount, sendSignal } from "../ext/stats";
import { CountingSetting, TermsList } from "./terms";
import * as store from "./store";
import { ExportHistory, LanguageSetting, PriceAlertSetting } from "./extras";

type Tab = "wallet" | "swap" | "explore" | "activity" | "mining" | "settings";
type Sheet =
  | null
  | { kind: "send"; to?: string; amount?: string; max?: boolean; title?: string; combine?: boolean; bridgeTo?: string; locked?: boolean; bridgeNeed?: number; bridgeDelay?: number; bridgeThen?: "sell"; bridgeNet?: bigint }
  | { kind: "bridge"; amount?: string; dir?: "back" }
  | { kind: "trade"; side: "buy" | "sell"; amount?: string; venue?: "uniswap"; out?: UniOut }
  | { kind: "receive" }
  | { kind: "tx"; tx: core.Activity; flag?: core.Flag }
  | { kind: "ethtx"; tx: core.EthActivity }
  | { kind: "tokens" }
  | { kind: "asset"; asset: "ETH" | "WPEARL" }
  | { kind: "ethsend"; asset: "ETH" | "WPEARL" }
  | { kind: "prl" }
  | { kind: "miner"; pool?: core.PoolId }
  | { kind: "connect"; pool: string }
  | { kind: "calc" };

const short = (a: string, n = 8) => (a.length > 2 * n + 3 ? `${a.slice(0, n + 4)}…${a.slice(-n)}` : a);
const usd = (n: number) =>
  n > 0 && n < 0.01
    ? "$" + n.toFixed(Math.min(12, 1 - Math.floor(Math.log10(n)))).replace(/0+$/, "")
    : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n < 1 ? 4 : 2 });
/**
 * Arrow keys, Home and End inside a group of options (role tablist or radiogroup): moves to the next option and
 * chooses it. Tab then leaves the group, since only the chosen option is in the tab order (see `rove`).
 */
const groupKeys = (e: React.KeyboardEvent<HTMLElement>) => {
  const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
  if (!step && e.key !== "Home" && e.key !== "End") return;
  const all = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="tab"], button[role="radio"]')).filter((b) => !b.disabled);
  if (!all.length) return;
  const at = all.indexOf(document.activeElement as HTMLButtonElement);
  const next = e.key === "Home" ? all[0]! : e.key === "End" ? all[all.length - 1]! : all[(Math.max(at, 0) + step + all.length) % all.length]!;
  e.preventDefault();
  next.focus();
  next.click();
};
/** Only the chosen option of a group is reached with Tab; the others with the arrow keys. */
const rove = (chosen: boolean) => (chosen ? 0 : -1);

const when = (t: number) =>
  t ? new Date(t * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "Pending";
const compact = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(n);
const usdCompact = (n: number) => "$" + compact(n);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** ETH to 5 decimals; a tiny balance shows its first digits instead of reading as nothing. */
const fmtEth = (wei: bigint): string => {
  if (wei === 0n) return "0";
  const five = core.formatEth(wei, 5);
  if (five !== "0.00000") return five;
  const eight = core.formatEth(wei, 8);
  return eight === "0.00000000" ? "under 0.00000001" : eight.replace(/0+$/, "");
};

/**
 * Clears the clipboard 30 s after a secret was copied. Keshi does not read the clipboard (that would
 * need another permission), so it simply overwrites it while this screen is still open; once the
 * popup is closed, the timer is gone with it.
 */
function wipeClipboardLater() {
  setTimeout(() => navigator.clipboard?.writeText("").catch(() => {}), 30_000);
}

function useCopy(): [string | null, (text: string, tag?: string, secret?: boolean) => void] {
  const [copied, setCopied] = useState<string | null>(null);
  return [
    copied,
    (text, tag = text, secret = false) => {
      navigator.clipboard?.writeText(text).catch(() => {});
      if (secret) wipeClipboardLater();
      setCopied(tag);
      setTimeout(() => setCopied(null), 1400);
    },
  ];
}

declare const __KESHI_UNLOCK__: string | undefined;
const UNLOCK_STYLE: "" | "nacre" | "dial" = typeof __KESHI_UNLOCK__ === "string" && (__KESHI_UNLOCK__ === "nacre" || __KESHI_UNLOCK__ === "dial") ? __KESHI_UNLOCK__ : "";
declare const __KESHI_VERSION__: string | undefined;
// The version the manifest carries, so Settings never lags behind a release.
const KESHI_VERSION = typeof __KESHI_VERSION__ === "string" && __KESHI_VERSION__ ? __KESHI_VERSION__ : (() => { try { return chrome.runtime.getManifest().version; } catch { return ""; } })();
const SUPPORT_EMAIL = "contact@keshiwallet.com";

const ICONS: Record<string, string> = {
  "arrow-right": "M5 12h14M13 6l6 6-6 6",
  "chevron-down": "M6 9l6 6 6-6",
  "swap-vertical": "M7 4v16M7 20l-4-4M17 20V4M17 4l4 4",
  explore: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM15.5 8.5l-2 5-5 2 2-5 5-2Z",
  wallet: "M3.5 7.5A2.5 2.5 0 0 1 6 5h11v3M3.5 7.5v9A2.5 2.5 0 0 0 6 19h13.5V8H6a2.5 2.5 0 0 1-2.5-.5ZM16 13.5h.01",
  swap: "M7 4 3.5 7.5 7 11M3.5 7.5h13M17 13l3.5 3.5L17 20M20.5 16.5h-13",
  activity: "M4 6h16M4 12h16M4 18h10",
  mining: "M14 4c2.5.3 4.6 1.6 6 3.5M14 4 4.5 13.5M14 4l-1.5 4.5L17 12l2.5-1.5M4.5 13.5 3 19l5.5-1.5L17 9",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM9 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  send: "M7 17 17 7M9 7h8v8",
  receive: "M17 7 7 17M15 17H7V9",
  buy: "M12 5v14M5 12h14",
  sell: "M5 12h14",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z",
  sun: "M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
  lock: "M7 10.5V8a5 5 0 0 1 10 0v2.5M6 10.5h12v9H6v-9Z",
  eye: "M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12ZM12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6Z",
  down: "M6 9.5l6 6 6-6",
  chevron: "M9.5 6l6 6-6 6",
  warn: "M12 4.5 3.5 19h17L12 4.5ZM12 10.5v4M12 17h.01",
  refresh: "M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v3.2h-3.2",
  switch: "M8 4v16M8 4 4.5 7.5M8 4l3.5 3.5M16 20V4M16 20l-3.5-3.5M16 20l3.5-3.5",
};
function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

const COIN_ICONS = new Set(["USDT", "USDC", "SOL", "BTC", "BNB", "DAI"]);
const COIN_COLORS: Record<string, string> = { USDT: "#26a17b", USDC: "#2775ca", DAI: "#e9a23b", SOL: "#14121f", BTC: "#f7931a" };
// Official marks: the Pearl "P" (Pearl Research Labs, ISC licence) and the Ethereum diamond (CC0 icon set).
const PEARL_MARK = ["M172.982 29.9973H240.204C304 30 347 59 347 108.5C347 154 307 187 240 187V170C284 168 300 142 300 108C300 70 274 47 234 47H218V263H265V280H131V263H172.982V29.9973Z", "M135 186.934C69.6493 186.934 29 157.511 29 108.249C29 62.9709 67.7444 29.9969 135 29.9969L135 186.934Z"];
const ETH_MARK = [[".602", "M16.498 4v8.87l7.497 3.35z"], ["1", "M16.498 4L9 16.22l7.498-3.35z"], [".602", "M16.498 21.968v6.027L24 17.616z"], ["1", "M16.498 27.995v-6.028L9 17.616z"], [".2", "M16.498 20.573l7.497-4.353-7.497-3.348z"], [".602", "M9 16.22l7.498 4.353v-7.701z"]];
/** A round badge for an asset: the real Pearl and Ethereum logos for PRL/WPEARL and ETH/WETH, a steady colour for everything else. */
function Coin({ name, native = false, mini = false }: { name: string; native?: boolean; mini?: boolean }) {
  const n = name.toUpperCase();
  const m = mini ? " mini" : "";
  // The official marks are reserved for the real assets: a token that merely
  // calls itself "PRL" or "ETH" gets a plain badge.
  if (native && (n === "PRL" || n === "WPEARL"))
    return (
      <span className={`coin brand prl${n === "WPEARL" ? " wrapped" : ""}${m}`} aria-hidden="true">
        <svg viewBox="0 0 376 310">{PEARL_MARK.map((d, i) => <path key={i} d={d} fill="currentColor" />)}</svg>
      </span>
    );
  if (native && (n === "ETH" || n === "WETH"))
    return (
      <span className={`coin brand eth${n === "WETH" ? " wrapped" : ""}${m}`} aria-hidden="true">
        <svg viewBox="0 0 32 32">{ETH_MARK.map(([o, d], i) => <path key={i} d={d} fill="#fff" fillOpacity={o} />)}</svg>
      </span>
    );
  // The real marks of the best-known coins (1.0.7), shipped with Keshi from the CC0 "cryptocurrency-icons" set: only for
  // the real assets, like the Pearl and Ethereum marks above.
  if (native && COIN_ICONS.has(n))
    return (
      <span className={`coin brand mark${m}`} aria-hidden="true">
        <img src={`icon/coins/${n.toLowerCase()}.svg`} alt="" />
      </span>
    );
  let h = 0;
  for (const c of n) h = (h * 31 + c.charCodeAt(0)) % 360;
  return (
    <span className={`coin${m}`} style={{ background: (native && COIN_COLORS[n]) || `hsl(${h} 38% 44%)`, color: "#fff" }} aria-hidden="true">
      {n[0]}
    </span>
  );
}

/** An address with its start and end emphasised: the parts people actually compare. */
/** A QR code drawn as an image (never as raw HTML), from the SVG text the qrcode library made on this device. */
function QrImage({ svg, small }: { svg: string; small?: boolean }) {
  return <div className={small ? "qr small" : "qr"}>{svg && <img src={"data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)} alt="QR code" />}</div>;
}

/** The wallet's own Ethereum address, with a QR code, for topping up ETH or WPEARL. */
function EthAddressCard({ address, title = "Your Ethereum address in Keshi", chain, children }: { address: string; title?: string; /** Named when the card is shown for another EVM chain (Arbitrum…): the note then says the address is the same everywhere. */ chain?: string; children?: ReactNode }) {
  const [svg, setSvg] = useState("");
  const [copied, copy] = useCopy();
  useEffect(() => {
    QRCode.toString(address, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#ffffff" } }).then(setSvg);
  }, [address]);
  return (
    <div className="card eth-card">
      <strong>{title}</strong>
      <QrImage svg={svg} small />
      <p className="addr-box"><Addr value={address} /></p>
      <button className="btn" onClick={() => copy(address)}>
        {copied ? "Copied" : chain ? "Copy address" : "Copy Ethereum address"}
      </button>
      {children}
      <p className="muted small">
        {chain
          ? `Your EVM address: the same on ${chain}, Ethereum, Arbitrum, BNB Chain and Polygon. Send USDT to it on ${chain} only. Never send PRL to this address.`
          : "Ethereum network only: ETH, WPEARL and other Ethereum tokens. Never send PRL to this address."}
      </p>
    </div>
  );
}

function Addr({ value, className = "addr" }: { value: string; className?: string }) {
  if (value.length < 24) return <span className={className}>{value}</span>;
  return (
    <span className={className}>
      <b>{value.slice(0, 8)}</b>
      <i>{value.slice(8, -6)}</i>
      <b>{value.slice(-6)}</b>
    </span>
  );
}

function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <ul className="skeleton" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i}>
          <span />
          <span />
        </li>
      ))}
    </ul>
  );
}

const dayOf = (t: number): string => {
  if (!t) return "Pending";
  const d = new Date(t * 1000);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : d.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
};
const timeOf = (t: number): string => (t ? new Date(t * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "Waiting for confirmation");

/** How hard a password is to guess, 0 (too short) to 3 (strong). */
function strength(pw: string): number {
  if (pw.length < 10 || /^(\d+|(.)\2+)$/.test(pw)) return 0;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter((r) => r.test(pw)).length;
  return pw.length >= 16 || (pw.length >= 12 && kinds >= 3) ? 3 : pw.length >= 12 || kinds >= 3 ? 2 : 1;
}
const STRENGTH = ["Too short", "Fair", "Good", "Strong"];

export function Mark({ size = 28 }: { size?: number }) {
  return <img src="icon/128.png" width={size} height={size} alt="" className="mark" />;
}

/* ------------------------------------------------------------------ App */

export function App() {
  const [stage, setStage] = useState<"loading" | "welcome" | "locked" | "ready" | "broken">("loading");
  const [bootError, setBootError] = useState("");
  // After "Forgot your password?": the device is wiped and Keshi opens on restore.
  const [startOn, setStartOn] = useState<"start" | "restore">("start");
  const [secrets, setSecrets] = useState<core.Secrets | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const approveId = useMemo(() => new URLSearchParams(location.search).get("approve"), []);
  // The wallet in use, out of those kept in the vault.
  const current = useMemo(() => (secrets ? core.selectWallet(secrets, settings.wallet ?? 0) : null), [secrets, settings.wallet]);

  const [bootTry, setBootTry] = useState(0);
  useEffect(() => {
    (async () => {
      try {
        const st = await getSettings();
        setSettings(st);
        core.setPrivateEthSend(st.privateSend !== false);
        // Private swaps still waiting, so the next Ethereum transaction gets the right number after Keshi was closed.
        core.keepPrivatePending(await session.get<string>("privatePending").catch(() => undefined), (j) => void session.set("privatePending", j).catch(() => {}));
        document.documentElement.dataset.theme = st.theme;
        if (!(await store.hasWallet())) return setStage("welcome");
        const s = await store.resume();
        if (s) {
          setSecrets(s);
          setStage("ready");
        } else setStage("locked");
      } catch (e) {
        // Storage that cannot be read is said, with a way to try again, never a blank screen that stays.
        setBootError(errText(e));
        setStage("broken");
      }
    })();
  }, [bootTry]);

  // A window left open must lock with the rest: when the session ends (timer,
  // "Lock wallet now" in another window), drop the keys held here too.
  useEffect(() => {
    if (stage !== "ready") return;
    const check = async () => {
      if (await store.stillUnlocked()) return;
      await store.lock();
      setSecrets(null);
      setStage("locked");
    };
    const id = setInterval(check, 15_000);
    // Using the wallet keeps it open; leaving it alone lets it lock.
    const active = () => void store.touch();
    window.addEventListener("pointerdown", active);
    window.addEventListener("keydown", active);
    const onChange = (changes: Record<string, unknown>, areaName: string) => {
      if (areaName === "session" && "unlocked" in changes) void check();
    };
    if (isExtension) chrome.storage.onChanged.addListener(onChange);
    // Phones pause timers in the background: check again the moment the app is back.
    const back = () => document.visibilityState === "visible" && void check();
    document.addEventListener("visibilitychange", back);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("pointerdown", active);
      window.removeEventListener("keydown", active);
      if (isExtension) chrome.storage.onChanged.removeListener(onChange);
    };
  }, [stage]);

  // For those who ticked "Count my wallet": how many wallets Keshi holds (the number only), and, where no
  // background runs (the phone app), today's signal. In the extension the background sends it.
  const walletCount = secrets?.wallets?.length ?? (secrets ? 1 : 0);
  useEffect(() => {
    if (stage !== "ready" || !walletCount) return;
    void noteWalletCount(walletCount).then(() => {
      if (!isExtension) void sendSignal();
    });
  }, [stage, walletCount]);

  const [settingsError, setSettingsError] = useState("");
  const saveSettings = async (patch: Partial<Settings>) => {
    const next = { ...settings, ...patch };
    const previous = settings;
    setSettings(next);
    setSettingsError("");
    core.setPrivateEthSend(next.privateSend !== false);
    document.documentElement.dataset.theme = next.theme;
    try {
      await local.set("settings", next);
    } catch (e) {
      // Not saved: the screen goes back to what is really stored, and says so.
      setSettings(previous);
      core.setPrivateEthSend(previous.privateSend !== false);
      document.documentElement.dataset.theme = previous.theme;
      setSettingsError(`This setting could not be saved (${errText(e)}). It was put back.`);
    }
  };

  if (stage === "loading") return <div className="screen center" />;
  if (stage === "broken")
    return (
      <div className="screen center">
        <p className="error" role="alert">Keshi could not read its storage: {bootError}</p>
        <button className="btn primary" onClick={() => { setStage("loading"); setBootTry((t) => t + 1); }}>
          Try again
        </button>
      </div>
    );
  if (stage === "welcome")
    return (
      <Onboarding
        start={startOn}
        onDone={(s) => {
          // The Ethereum side (ETH, WPEARL) shows from the start, like every multi-chain wallet: buying with USDT and
          // the bridge both live there. Settings > Privacy > "Check Ethereum automatically" turns it off for those who prefer.
          setSecrets(s);
          setStage("ready");
        }}
      />
    );
  if (stage === "locked" || !secrets || !current)
    return (
      <Unlock
        onDone={(s) => {
          setSecrets(s);
          setStage("ready");
        }}
        onErased={() => {
          setSettings(DEFAULT_SETTINGS);
          document.documentElement.dataset.theme = DEFAULT_SETTINGS.theme;
          setStartOn("restore");
          setStage("welcome");
        }}
      />
    );
  const onLock = async () => {
    await store.lock();
    setSecrets(null);
    setStage("locked");
  };
  if (approveId) return <Approve id={approveId} secrets={current} settings={settings} />;
  return (
    <>
      {settingsError && (
        <p className="error banner" role="alert">
          {settingsError}{" "}
          <button className="link" onClick={() => setSettingsError("")}>
            OK
          </button>
        </p>
      )}
      <Main secrets={current} setSecrets={setSecrets} settings={settings} saveSettings={saveSettings} onLock={onLock} />
    </>
  );
}

/* ----------------------------------------------------------- Onboarding */

/** Where the user is in a short sequence of screens. */
function Steps({ at, of }: { at: number; of: number }) {
  return (
    <div className="steps" role="img" aria-label={`Step ${at} of ${of}`}>
      {Array.from({ length: of }, (_, i) => (
        <i key={i} className={i < at ? "on" : ""} />
      ))}
      <span>
        Step {at} of {of}
      </span>
    </div>
  );
}

function Onboarding({ onDone, start = "start" }: { onDone: (s: core.Secrets, fresh: boolean) => void; start?: "start" | "restore" }) {
  const [step, setStep] = useState<"start" | "phrase" | "check" | "restore" | "password">(start);
  const [phrase, setPhrase] = useState("");
  const [restoring, setRestoring] = useState(start === "restore");
  const [saved, setSaved] = useState(false);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fresh, setFresh] = useState<"checking" | "yes" | "unknown">("unknown");
  const regenerated = useRef(0);
  const words = phrase.split(" ");
  // A new phrase is random enough to be this user's alone; the network check makes that visible.
  useEffect(() => {
    if (restoring || !phrase || step !== "phrase") return;
    let live = true;
    setFresh("checking");
    void core.phraseIsUnused(phrase).then((unused) => {
      if (!live) return;
      if (unused === false && regenerated.current < 3) {
        // Never seen in practice: throw the phrase away and make another. A server that always says "used" cannot keep this going forever.
        regenerated.current += 1;
        setPhrase(core.newPhrase(phrase.split(" ").length === 12 ? 12 : 24));
        setSaved(false);
        setAnswers({});
        return;
      }
      setFresh(unused ? "yes" : "unknown");
    });
    return () => {
      live = false;
    };
  }, [phrase, restoring, step]);
  const quiz = useMemo(() => {
    const picks = new Set<number>();
    const rnd = new Uint32Array(8);
    crypto.getRandomValues(rnd);
    for (const r of rnd) if (picks.size < 3) picks.add(r % words.length);
    return [...picks].sort((a, b) => a - b);
  }, [phrase]);

  const finish = async () => {
    setError("");
    if (pw.length < 10) return setError("Use at least 10 characters");
    if (/^(\d+|(.)\2+)$/.test(pw)) return setError("Choose something harder to guess than digits only or one repeated character");
    if (pw !== pw2) return setError("The two passwords do not match");
    setBusy(true);
    try {
      onDone(await store.createWallet(phrase, pw, restoring), !restoring);
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };

  if (step === "start" && UNLOCK_STYLE === "dial")
    return (
      <div className="screen welcome orbit">
        <div className="stage" aria-hidden="true">
          <div className="glow" />
          <div className="ring ticks" />
          <div className="ring arc" />
          <div className="ring arc b" />
          <img className="core" src="icon/128.png" alt="" />
        </div>
        <h1 className="word up">Keshi</h1>
        <p className="slogan up">Pure Pearl. Your keys.</p>
        <p className="lede up">The wallet for Pearl. Your keys are made and kept on this device, and nowhere else.</p>
        <div className="stack up">
          <button
            className="btn primary"
            onClick={() => {
              setPhrase(core.newPhrase());
              setRestoring(false);
              setStep("phrase");
            }}
          >
            Create a new wallet
          </button>
          <button
            className="btn"
            onClick={() => {
              setPhrase("");
              setRestoring(true);
              setStep("restore");
            }}
          >
            I already have a recovery phrase
          </button>
          <p className="muted small fine">No account. No e-mail. Free.</p>
        </div>
      </div>
    );
  if (step === "start")
    return (
      <div className="screen welcome">
        <div className="pearl big" aria-hidden="true" />
        <div className="brand">
          <Mark size={34} />
          <h1>Keshi</h1>
        </div>
        <p className="slogan">Pure Pearl. Your keys.</p>
        <p className="lede">The wallet for Pearl. Your keys are made and kept on this device, and nowhere else.</p>
        <div className="stack">
          <button
            className="btn primary"
            onClick={() => {
              setPhrase(core.newPhrase());
              setRestoring(false);
              setStep("phrase");
            }}
          >
            Create a new wallet
          </button>
          <button
            className="btn"
            onClick={() => {
              setPhrase("");
              setRestoring(true);
              setStep("restore");
            }}
          >
            I already have a recovery phrase
          </button>
        </div>
      </div>
    );

  if (step === "phrase")
    return (
      <div className="screen">
        <Header title="Your recovery phrase" onBack={() => setStep("start")} />
        <Steps at={1} of={3} />
        <div className="seg">
          {([12, 24] as const).map((n) => (
            <button
              key={n}
              className={words.length === n ? "on" : ""}
              onClick={() => {
                if (words.length === n) return;
                setPhrase(core.newPhrase(n));
                setSaved(false);
                setAnswers({});
              }}
            >
              {n} words
              <small>{n === 12 ? "quicker to write down" : "strongest"}</small>
            </button>
          ))}
        </div>
        <p className="muted">
          Write these {words.length} words on paper, in order. They are the only way to get your PRL back if this device is lost. Anyone who has them can take your PRL.
        </p>
        <ol className="words">
          {words.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ol>
        {fresh === "checking" && <p className="muted small">Looking on the Pearl network for payments on this wallet's first addresses…</p>}
        {fresh === "yes" && <p className="fresh small">Checked on the Pearl network: no payment was found on this wallet's first addresses. Its words were made on this device and nowhere else.</p>}
        <label className="check">
          <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          <span>I wrote the words down and stored them somewhere safe</span>
        </label>
        <div className="grow" />
        <button className="btn primary" disabled={!saved} onClick={() => setStep("check")}>
          Continue
        </button>
      </div>
    );

  if (step === "check") {
    const ok = quiz.every((i) => (answers[i] ?? "").trim().toLowerCase() === words[i]);
    return (
      <div className="screen">
        <Header title="Check your copy" onBack={() => setStep("phrase")} />
        <Steps at={2} of={3} />
        <p className="muted">Type these three words from your paper copy.</p>
        {quiz.map((i) => (
          <label className="field" key={i}>
            <span>Word {i + 1}</span>
            <input autoComplete="off" spellCheck={false} value={answers[i] ?? ""} onChange={(e) => setAnswers({ ...answers, [i]: e.target.value })} />
          </label>
        ))}
        <div className="grow" />
        <button className="btn primary" disabled={!ok} onClick={() => setStep("password")}>
          Continue
        </button>
      </div>
    );
  }

  if (step === "restore") {
    const valid = core.isValidPhrase(phrase);
    const count = phrase.trim() ? phrase.trim().split(/\s+/).length : 0;
    return (
      <div className="screen">
        <Header title="Restore a wallet" onBack={() => setStep("start")} />
        <Steps at={1} of={2} />
        <p className="muted">Enter your 12 or 24 word recovery phrase. Phrases made by Keshi or by any standard Pearl wallet work here.</p>
        <label className="field">
          <span>Recovery phrase</span>
          <textarea rows={5} autoComplete="off" spellCheck={false} value={phrase} onChange={(e) => setPhrase(e.target.value)} />
        </label>
        {count > 0 && !valid && <p className="hint">{count} words so far. The phrase is not valid yet: check the spelling and the order.</p>}
        <div className="grow" />
        <button
          className="btn primary"
          disabled={!valid}
          onClick={() => {
            setPhrase(core.cleanPhrase(phrase));
            setStep("password");
          }}
        >
          Continue
        </button>
      </div>
    );
  }

  return (
    <div className="screen">
      <Header title="Choose a password" onBack={() => setStep(restoring ? "restore" : "check")} />
      <Steps at={restoring ? 2 : 3} of={restoring ? 2 : 3} />
      <p className="muted">The password locks the wallet on this device. It cannot be reset: if you forget it, restore with your recovery phrase.</p>
      <label className="field">
        <span>Password</span>
        <span className="with-eye">
          <input type={showPw ? "text" : "password"} value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
          <button type="button" onClick={() => setShowPw(!showPw)} aria-label={showPw ? "Hide password" : "Show password"} aria-pressed={showPw}>
            <Icon name="eye" size={18} />
          </button>
        </span>
      </label>
      {pw && (
        <div className={`meter s${strength(pw)}`} role="status">
          <span><i /><i /><i /><i /></span>
          {pw.length < 10 ? `${10 - pw.length} more character${10 - pw.length === 1 ? "" : "s"} needed` : STRENGTH[strength(pw)]}
        </div>
      )}
      <label className="field">
        <span>Repeat password</span>
        <input type={showPw ? "text" : "password"} value={pw2} onChange={(e) => setPw2(e.target.value)} onKeyDown={(e) => e.key === "Enter" && understood && finish()} />
      </label>
      <label className="check">
        <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
        <span>I understand Keshi cannot reset this password. Only my recovery phrase can restore the wallet.</span>
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="grow" />
      <button className="btn primary" disabled={busy || !understood} onClick={finish}>
        {busy ? "Encrypting…" : restoring ? "Restore wallet" : "Create wallet"}
      </button>
    </div>
  );
}

/**
 * The password cannot be reset. What the user can do instead, with the recovery
 * phrase in hand: wipe Keshi on this device and restore. Guarded twice, because
 * without the phrase this loses the wallet for good.
 */
function ForgotPassword({ onBack, onErased }: { onBack: () => void; onErased: () => void }) {
  const [havePhrase, setHavePhrase] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const erase = async () => {
    setBusy(true);
    setError("");
    try {
      await store.eraseDevice();
      onErased();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };
  return (
    <div className="screen">
      <Header title="Forgot your password?" onBack={onBack} />
      <p>Your password cannot be reset or recovered: it never leaves this device, and Keshi never knows it.</p>
      <div className="card">
        <p>
          <b>If you have your recovery phrase</b> (the 12 or 24 words), erase Keshi on this device and restore your wallet with it. Your funds are on the blockchain, not on this device: they come back with the phrase, under a new password.
        </p>
      </div>
      <p className="hint warn">
        <b>Without the recovery phrase, do not erase.</b> Erasing removes every wallet kept in Keshi on this device, and nobody can bring them back. Keep trying your password instead.
      </p>
      <label className="check">
        <input type="checkbox" checked={havePhrase} onChange={(e) => setHavePhrase(e.target.checked)} />
        <span>I have the recovery phrase (or private key) of every wallet I keep in Keshi, written down.</span>
      </label>
      <label className="field">
        <span>Type ERASE to confirm</span>
        <input value={typed} autoComplete="off" spellCheck={false} onChange={(e) => setTyped(e.target.value)} placeholder="ERASE" />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="grow" />
      <button className="btn sell" disabled={busy || !havePhrase || typed.trim() !== "ERASE"} onClick={erase}>
        {busy ? "Erasing…" : "Erase and restore with my phrase"}
      </button>
      <button className="btn" onClick={onBack}>
        Back to unlock
      </button>
    </div>
  );
}

function Unlock({ onDone, onErased }: { onDone: (s: core.Secrets) => void; onErased: () => void }) {
  const [forgot, setForgot] = useState(false);
  const [pw, setPw] = useState("");
  const [code, setCode] = useState("");
  const [needCode, setNeedCode] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<"idle" | "wrong" | "open">("idle");
  const running = useRef(false);
  const go = async () => {
    if (running.current || !pw) return; // one attempt at a time, so each wrong password is counted
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const s = await store.unlock(pw, code);
      if (UNLOCK_STYLE) {
        // The pearl opens, then the wallet appears. Under a second on purpose: the wallet must not feel slow.
        setState("open");
        setTimeout(() => onDone(s), UNLOCK_STYLE === "dial" ? 750 : 700);
      } else onDone(s);
    } catch (e) {
      if (errText(e) === store.CODE_NEEDED) setNeedCode(true);
      else {
        setError(errText(e));
        setState("wrong");
      }
      setBusy(false);
      running.current = false;
    }
  };
  const typed = pw.length;
  if (forgot) return <ForgotPassword onBack={() => setForgot(false)} onErased={onErased} />;
  const onType = (v: string) => {
    setPw(v);
    if (state === "wrong") setState("idle");
    setError("");
  };
  if (!UNLOCK_STYLE)
    return (
      <div className="screen welcome">
        <div className="pearl big" aria-hidden="true" />
        <div className="brand">
          <Mark size={34} />
          <h1>Keshi</h1>
        </div>
        <p className="slogan">Welcome back.</p>
        <p className="lede">Enter your password to open your wallet.</p>
        <div className="stack">
          <label className="field">
            <span>Password</span>
            <input type="password" value={pw} autoFocus onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} />
          </label>
          {needCode && (
            <label className="field">
              <span>Code from your authenticator app</span>
              <input inputMode="numeric" autoComplete="one-time-code" placeholder="000000" maxLength={7} value={code} autoFocus onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} />
            </label>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn primary" disabled={busy || !pw || (needCode && code.replace(/\s/g, "").length < 6)} onClick={go}>
            {busy ? "Unlocking…" : "Unlock"}
          </button>
          <button className="link" onClick={() => setForgot(true)}>
            Forgot your password?
          </button>
        </div>
      </div>
    );
  // The pearl as the lock: it reacts to each letter, opens on the right password, refuses a wrong one.
  const canGo = !busy && !!pw && !(needCode && code.replace(/\s/g, "").length < 6);
  return (
    <div className={`screen unlock ${UNLOCK_STYLE} ${state}`}>
      <div className="stage" style={{ ["--r" as string]: `${(typed % 2 ? 1 : -1) * (20 + typed * 17)}deg` }} aria-hidden="true">
        {UNLOCK_STYLE === "nacre" ? (
          <>
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className={`layer${typed > i * 1.5 ? " lit" : ""}`} />
            ))}
            <img className="core" src="icon/128.png" alt="" />
            <div className="glint" />
          </>
        ) : (
          <>
            <div className="arc a" />
            <div className="arc b" />
            <div className="ticks" />
            <div className="tick-mark" />
            <div className="click" />
            <img className="core" src="icon/128.png" alt="" />
          </>
        )}
      </div>
      <div className={`form${state === "open" ? " gone" : ""}`}>
        <p className="wm">Welcome back.</p>
        <div className="line">
          <input type="password" placeholder="Password" aria-label="Password" value={pw} autoFocus className={state === "wrong" ? "bad" : ""} onChange={(e) => onType(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} />
          <i style={{ width: `${Math.min(100, typed * 14)}%` }} />
        </div>
        {needCode && (
          <div className="line">
            <input inputMode="numeric" autoComplete="one-time-code" placeholder="Code from your authenticator app" aria-label="Code from your authenticator app" maxLength={7} value={code} autoFocus onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} />
            <i />
          </div>
        )}
        <p className="err">{error}</p>
        <button className="go" disabled={!canGo} onClick={go}>
          {busy ? "Opening…" : "Unlock"}
        </button>
        <button className="forgot" onClick={() => setForgot(true)}>
          Forgot your password?
        </button>
      </div>
    </div>
  );
}

function Header({ title, onBack, right }: { title: string; onBack?: () => void; right?: ReactNode }) {
  return (
    <header className="head">
      {onBack && (
        <button className="icon" onClick={onBack} aria-label="Back">
          <svg width="18" height="18" viewBox="0 0 18 18"><path d="M11 3 5 9l6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      )}
      <h2>{title}</h2>
      <div className="grow" />
      {right}
    </header>
  );
}

/* ----------------------------------------------------------------- Main */

interface MainProps {
  secrets: core.Secrets;
  setSecrets: (s: core.Secrets) => void;
  settings: Settings;
  saveSettings: (p: Partial<Settings>) => Promise<void>;
  onLock: () => void;
}

function useMarket(quote: core.Quote) {
  const [ticker, setTicker] = useState<core.Ticker | null>(null);
  const [info, setInfo] = useState<core.MarketInfo | null>(null);
  useEffect(() => {
    let alive = true;
    setTicker(null);
    const load = () => {
      new core.Exchange(undefined, undefined, quote).ticker().then((t) => alive && Number.isFinite(t.last) && t.last > 0 && setTicker(t)).catch(() => {});
      new core.MarketData().info().then((i) => alive && setInfo(i)).catch(() => {});
    };
    load();
    const id = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [quote]);
  return { ticker, info };
}

function Main({ secrets, setSecrets, settings, saveSettings, onLock }: MainProps) {
  const net = core.networkById(settings.network);
  const [tab, setTab] = useState<Tab>("wallet");
  const [sheet, setSheet] = useState<Sheet>(null);
  const [snap, setSnap] = useState<core.Snapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const { ticker, info } = useMarket("usdt");
  const livePrice = ticker?.last ?? info?.price ?? null;
  const price = settings.network === "mainnet" ? livePrice : null;

  // Which wallet and network the screen is for: an answer that arrives for a previous one is dropped, never shown
  // under the new name (second review, November 2026).
  const gen = useRef(0);
  const reload = useCallback(async () => {
    const g = gen.current;
    setLoading(true);
    setError("");
    try {
      const fresh = await store.refresh(secrets, net);
      if (g !== gen.current) return;
      setSnap(fresh);
    } catch (e) {
      if (g !== gen.current) return;
      setError(e instanceof store.IndexerBehind ? e.message : "Could not reach the Pearl network. Showing the last known balance.");
    } finally {
      if (g === gen.current) setLoading(false);
    }
  }, [secrets, net.id]);

  useEffect(() => {
    gen.current += 1;
    const g = gen.current;
    setSnap(null);
    store.loadCached(secrets, net).then((c) => c && g === gen.current && setSnap((s) => s ?? c));
    reload();
    const id = setInterval(reload, 60_000);
    return () => clearInterval(id);
  }, [reload]);

  // What the tabs keep in memory to show at once is forgotten when the wallet is locked.
  useEffect(() => () => warm.clear(), []);

  const ctx = { secrets, net, snap, price, reload, settings, saveSettings };

  if (sheet?.kind === "send") return <Send {...ctx} preset={sheet} onClose={() => setSheet(null)} />;
  if (sheet?.kind === "receive") return <Receive {...ctx} onClose={() => setSheet(null)} />;
  if (sheet?.kind === "trade") return <TradeSheet {...ctx} side={sheet.side} presetAmount={sheet.amount} presetVenue={sheet.venue} presetOut={sheet.out} setSecrets={setSecrets} open={setSheet} onClose={() => setSheet(null)} />;
  if (sheet?.kind === "bridge") return <BridgeSheet {...ctx} preset={sheet.amount} presetDir={sheet.dir} open={setSheet} onClose={() => setSheet(null)} />;
  if (sheet?.kind === "tx") return <TxDetail {...ctx} tx={sheet.tx} flag={sheet.flag} onClose={() => setSheet(null)} />;
  if (sheet?.kind === "ethtx") return <EthTxDetail {...ctx} tx={sheet.tx} onClose={() => setSheet(null)} />;
  if (sheet?.kind === "asset") return <EthAsset {...ctx} asset={sheet.asset} open={setSheet} onClose={() => setSheet(null)} />;
  if (sheet?.kind === "prl") return <PrlAsset {...ctx} open={setSheet} onClose={() => setSheet(null)} />;
  if (sheet?.kind === "miner") return <MinerSheet {...ctx} preset={sheet.pool} onClose={() => setSheet(null)} />;
  if (sheet?.kind === "calc") return <CalcSheet {...ctx} onClose={() => setSheet(null)} />;
  if (sheet?.kind === "connect") return <ConnectSheet {...ctx} pool={sheet.pool} onClose={() => setSheet(null)} />;
  if (sheet?.kind === "ethsend") return <EthSend {...ctx} asset={sheet.asset} onClose={() => setSheet({ kind: "asset", asset: sheet.asset })} />;
  if (sheet?.kind === "tokens")
    return (
      <div className="screen">
        <Tokens {...ctx} prlUsd={livePrice} onClose={() => setSheet(null)} />
      </div>
    );

  return (
    <div className="screen app">
      <div className="body">
        {tab === "wallet" && <Home {...ctx} info={info} ticker={ticker} loading={loading} error={error} open={setSheet} toggleUnit={() => saveSettings({ unit: settings.unit === "usd" ? "prl" : "usd" })} setTheme={(theme) => saveSettings({ theme })} pickWallet={(wallet) => saveSettings({ wallet })} onLock={onLock} />}
        {tab === "swap" && <Swap {...ctx} open={setSheet} />}
        {tab === "activity" && <ActivityTab {...ctx} open={setSheet} />}
        {tab === "mining" && <Mining {...ctx} open={setSheet} />}
        {tab === "explore" && <Explore />}
        {tab === "settings" && <SettingsTab {...ctx} setSecrets={setSecrets} saveSettings={saveSettings} onLock={onLock} />}
      </div>
      <nav className="tabs">
        {(["wallet", "swap", "explore", "activity", "mining", "settings"] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
            <Icon name={t} />
            {t[0]!.toUpperCase() + t.slice(1)}
          </button>
        ))}
      </nav>
    </div>
  );
}

interface Ctx {
  secrets: core.Secrets;
  net: core.Network;
  snap: core.Snapshot | null;
  price: number | null;
  reload: () => Promise<void>;
  settings: Settings;
  saveSettings: (p: Partial<Settings>) => Promise<void>;
}

// Opening Swap, Bridge, Buy with USDT or Receive ETH reads Ethereum for that screen, while it is open. Since 1.0.7 it
// no longer turns "Check Ethereum automatically" back on: a switch the user turned off stays off until they turn it on.

/* ----------------------------------------------------------------- Home */

interface Holding {
  key: string;
  name: string;
  where: string;
  /** Dollar value when the asset is not priced in PRL (ETH, WETH). */
  usd?: number;
  amount: string;
  /** Value expressed in PRL; undefined when Keshi has no price for it. */
  prl?: number;
  onClick?: () => void;
}

function Home({ snap, secrets, net, price, loading, error, open, settings, reload, toggleUnit, setTheme, pickWallet, onLock, info, ticker }: Ctx & { info: core.MarketInfo | null; ticker: core.Ticker | null; loading: boolean; error: string; open: (s: Sheet) => void; toggleUnit: () => void; setTheme: (t: "light" | "dark") => void; pickWallet: (i: number) => void; onLock: () => void }) {
  const wallets = core.walletsOf(secrets);
  const active = Math.min(settings.wallet ?? 0, wallets.length - 1);
  const [picking, setPicking] = useState(false);
  const dark = settings.theme === "dark" || (settings.theme === "system" && typeof matchMedia !== "undefined" && matchMedia("(prefers-color-scheme: dark)").matches);
  const hidden = settings.hideBalance;
  // Kept while the popup is open (1.0.7): coming back to this tab shows the last figures at once and refreshes
  // behind them, instead of drawing the assets again from nothing. Each wallet and network has its own.
  const me = who(secrets, net);
  const [tokens, setTokens] = useKept<core.Token[]>("tokens", NO_TOKENS);
  const [mine, setMine] = useKept<Record<string, bigint>>(`mine:${me}`, NO_BALANCES);
  const [hold, setHold] = useKept<store.EthHoldings | null>(`hold:${me}`, null);
  const [extra, setExtra] = useKept(`extra:${me}`, NO_EXTRA);
  const [ethUsd, setEthUsd] = useKept<number | null>("ethusd", null);
  /** What could not be read on the last try. Unknown is shown as unknown, never as zero. */
  const [unread, setUnread] = useState<{ tokens: boolean; eth: boolean }>({ tokens: false, eth: false });
  // Another wallet or network: forget the previous one's holdings at once.
  // A refresh keeps what is on screen until the new figures arrive; figures for a previous wallet or network are dropped.
  useEffect(() => {
    if (net.id !== "mainnet") return;
    let alive = true;
    new core.TokenIndex().tokens().then((t) => alive && setTokens(t)).catch(() => {});
    store
      .tokenBalances(secrets, net, snap)
      .then((m) => { if (!alive) return; setMine(m); setUnread((u) => ({ ...u, tokens: false })); })
      .catch(() => alive && setUnread((u) => ({ ...u, tokens: true })));
    if (settings.ethereum) {
      store
        .ethHoldings(secrets)
        .then((h) => { if (!alive) return; setHold(h); setUnread((u) => ({ ...u, eth: false })); })
        .catch(() => alive && setUnread((u) => ({ ...u, eth: true })));
      store.ethTokenBalances(secrets).then((x) => alive && setExtra(x)).catch(() => {});
      ethUsdNow().then((p) => p && alive && setEthUsd(p));
    }
    return () => {
      alive = false;
    };
  }, [secrets, net.id, snap?.updated, settings.ethereum]);

  const rows: Holding[] = [];
  if (snap) rows.push({ key: "prl", name: "PRL", where: "Pearl", amount: formatPrl(snap.balance, 4), prl: prlToNumber(snap.balance), onClick: () => open({ kind: "prl" }) });
  for (const t of tokens) {
    const have = mine[t.ticker] ?? 0n;
    if (have > 0n) rows.push({ key: "t:" + t.ticker, name: t.name, where: "PRL-20 token", amount: bigCompact(have), prl: t.floorGrains ? (t.floorGrains / 1e8) * Number(have) : undefined, onClick: () => open({ kind: "tokens" }) });
  }
  if (hold && hold.wprl > 0n) rows.push({ key: "wprl", name: "WPEARL", where: "Ethereum", amount: formatPrl(hold.wprl, 4), prl: prlToNumber(hold.wprl), onClick: () => open({ kind: "asset", asset: "WPEARL" }) });
  if (hold && hold.usdt > 0n) rows.push({ key: "usdt", name: "USDT", where: "Ethereum", amount: core.formatUnits(hold.usdt, 6, 2), prl: price ? Number(hold.usdt) / 1e6 / price : undefined });
  // Always listed once the Ethereum side is on, even at zero: it answers "is there any ETH for fees?" at a glance.
  if (hold) rows.push({ key: "eth", name: "ETH", where: "Ethereum, pays Ethereum fees", amount: fmtEth(hold.eth), usd: ethUsd ? (Number(hold.eth) / 1e18) * ethUsd : undefined, onClick: () => open({ kind: "asset", asset: "ETH" }) });
  if (hold && hold.weth > 0n) rows.push({ key: "weth", name: "WETH", where: "Ethereum, wrapped ETH", amount: core.formatEth(hold.weth), usd: ethUsd ? (Number(hold.weth) / 1e18) * ethUsd : undefined });
  for (const x of extra) {
    if (x.balance === null) rows.push({ key: "e:" + x.meta.address, name: x.meta.symbol, where: "Ethereum token · could not be read", amount: "···" });
    else if (x.balance > 0n) rows.push({ key: "e:" + x.meta.address, name: x.meta.symbol, where: "Ethereum token", amount: core.formatUnits(x.balance, x.meta.decimals, 4) });
  }

  // The headline adds every row that has a price: PRL rows as they are, dollar-priced rows (ETH, WETH) through the PRL
  // price. Rows without any price (custom tokens, ETH while its price is unknown) are left out and the screen says so.
  const total = rows.reduce((s, r) => s + (r.prl ?? (r.usd !== undefined && price ? r.usd / price : 0)), 0);
  const unpriced = rows.filter((r) => r.prl === undefined && (r.usd === undefined || !price) && r.key !== "prl" && r.key !== "tusdt" && !(r.key === "eth" && hold?.eth === 0n)).length;
  const inUsd = settings.unit === "usd" && !!price;
  const prlText = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: v < 1 ? 6 : 2 });
  const show = (v: number) => (inUsd ? usd(v * price!) : `${prlText(v)} PRL`);
  const main = inUsd ? usd(total * price!) : prlText(total);
  const [whole, frac] = inUsd ? [main, ""] : main.split(".");

  return (
    <>
      <header className="head">
        <Mark size={22} />
        <button className="switcher" onClick={() => setPicking(!picking)} aria-expanded={picking} aria-label="Choose a wallet">
          {wallets[active]?.name ?? "Wallet"}
          <Icon name="down" size={14} />
        </button>
        {net.id === "testnet" && <span className="tag">Testnet</span>}
        <div className="grow" />
        <button className="icon end" onClick={() => setTheme(dark ? "light" : "dark")} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} title={dark ? "Light mode" : "Dark mode"}>
          <Icon name={dark ? "sun" : "moon"} size={18} />
        </button>
        <button className={`icon end${loading ? " spin" : ""}`} onClick={reload} disabled={loading} aria-label="Refresh" title="Refresh">
          <Icon name="refresh" size={18} />
        </button>
        <button className="icon end" onClick={onLock} aria-label="Lock wallet" title="Lock wallet">
          <Icon name="lock" size={18} />
        </button>
      </header>
      {picking && (
        <ul className="menu pick">
          {wallets.map((w, i) => (
            <li key={i}>
              <button
                className="plain"
                aria-pressed={i === active}
                onClick={() => {
                  setPicking(false);
                  if (i !== active) pickWallet(i);
                }}
              >
                <span translate="no">{w.name}</span>
                <small>{i === active ? "In use" : ""}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <section className="balance">
        <div className="pearl" aria-hidden="true" />
        <span className="label">{unpriced > 0 ? `Total balance · ${unpriced} unpriced asset${unpriced === 1 ? "" : "s"} left out` : "Total balance"}</span>
        <button className="figure" onClick={toggleUnit} title={inUsd ? "Show in PRL" : "Show in dollars"} disabled={!price}>
          {!snap ? (
            <span className="whole dim">···</span>
          ) : hidden ? (
            <span className="whole">••••••</span>
          ) : (
            <>
              <span className="whole">{whole}</span>
              {frac && <span className="frac">.{frac}</span>}
            </>
          )}
          {!inUsd && <span className="unit">PRL</span>}
          {price && snap && !hidden && (
            <span className="flip" aria-hidden="true">
              <Icon name="switch" size={14} />
            </span>
          )}
        </button>
        <p className="fiat">
          {snap && price && !hidden
            ? inUsd
              ? `${prlText(total)} PRL at ${usd(price)} per PRL`
              : `${usd(total * price)} at ${usd(price)} per PRL`
            : snap && !hidden && net.id === "testnet"
              ? "Test coins have no value"
              : " "}
        </p>
        {snap && (snap.pending !== 0n || snap.immature > 0n) && !hidden && (
          <p className="note">
            {snap.pending !== 0n && `${snap.pending > 0n ? "+" : ""}${formatPrl(snap.pending)} confirming`}
            {snap.pending !== 0n && snap.immature > 0n && ", "}
            {snap.immature > 0n && `${formatPrl(snap.immature)} mined, spendable after 100 blocks`}
          </p>
        )}
      </section>
      <div className="quick">
        <button onClick={() => open({ kind: "send" })}>
          <span><Icon name="send" /></span>
          Send
        </button>
        <button onClick={() => open({ kind: "receive" })}>
          <span><Icon name="receive" /></span>
          Receive
        </button>
        <button onClick={() => open({ kind: "trade", side: "buy" })}>
          <span><Icon name="buy" /></span>
          Buy
        </button>
        <button onClick={() => open({ kind: "trade", side: "sell" })}>
          <span><Icon name="sell" /></span>
          Sell
        </button>
      </div>
      {error && <p className="hint">{error}</p>}
      {net.id === "mainnet" && <PriceCard holding={snap ? prlToNumber(snap.balance) : 0} hidden={hidden} info={info} ticker={ticker} live={price} />}
      {snap && total === 0 && snap.activity.length === 0 && snap.immature === 0n && (
        <div className="card start">
          <strong>Your wallet is ready</strong>
          {/* No buttons here (1.0.8): Receive and Buy are already in the row of four above. */}
          <p className="muted">It is empty for now. Receive PRL from someone, from an exchange or from your mining pool, or buy some.</p>
        </div>
      )}
      <h3>Your assets</h3>
      {!snap && <Skeleton rows={3} />}
      {snap && (
        <ul className="list holdings">
          {rows.map((r) => {
            const body = (
              <>
                <Coin name={r.name} native={["prl", "wprl", "usdt", "tusdt", "eth", "weth"].includes(r.key)} />
                <span className="main">
                  <span>{r.name}</span>
                  <small>{r.where}</small>
                </span>
                <span className="main end">
                  <span className="amt">{hidden ? "•••" : r.amount}</span>
                  <small>{hidden ? "" : r.usd !== undefined ? usd(r.usd) : r.prl === undefined ? "" : r.key === "prl" && !inUsd ? (price ? usd(r.prl * price) : "") : show(r.prl)}</small>
                </span>
              </>
            );
            return <li key={r.key}>{r.onClick ? <button onClick={r.onClick}>{body}</button> : <div className="row">{body}</div>}</li>;
          })}
        </ul>
      )}
      {snap && net.id === "mainnet" && (unread.tokens || unread.eth) && (
        <p className="hint">
          Could not be read just now: {[unread.tokens ? "PRL-20 token balances" : "", unread.eth ? "Ethereum (ETH, WPEARL, USDT)" : ""].filter(Boolean).join(" and ")}.
          {hold || Object.keys(mine).length ? " The figures shown for them are the last ones Keshi read." : " They are not in the total."} Try Refresh in a moment.
        </p>
      )}
      {snap && net.id === "mainnet" && (price || ethUsd) && !hidden && (
        <p className="muted small center">
          {[price ? `PRL at ${usd(price)}` : "", ethUsd ? `ETH at ${usd(ethUsd)}` : ""].filter(Boolean).join(" · ")} · today's prices
        </p>
      )}
      <button className="btn" onClick={() => open({ kind: "tokens" })}>
        Mint or browse PRL-20 tokens
      </button>
    </>
  );
}

/* ------------------------------------------------------------- Activity */

const FLAG: Record<core.Flag, { tag: string; why: string }> = {
  dust: { tag: "Suspicious", why: "A tiny payment you did not ask for. Scammers send these to bait you or to link your addresses. Ignore it." },
  lookalike: { tag: "Suspicious", why: "Sent from an address forged to look like one you use. Never copy an address from this entry." },
};

function ActivityTab({ snap, net, settings, open, secrets, price }: Ctx & { open: (s: Sheet) => void }) {
  const me = who(secrets, net);
  const [known, setKnown] = useKept<string[]>(`known:${me}`, NO_ADDRESSES);
  const [own, setOwn] = useKept<Set<string>>(`own:${me}`, NO_TXIDS);
  const [showAll, setShowAll] = useState(false);
  const [chain, setChain] = useState<"all" | "pearl" | "ethereum">("all");
  const [eth, setEth] = useKept<core.EthActivity[] | null>(`eth:${me}`, null);
  const [ethErr, setEthErr] = useState("");
  // How much of Ethereum's history was read (1.0.7): said next to the export, so a file is never taken for more than it is.
  const [ethCover, setEthCover] = useKept<"complete" | "partial" | "unavailable" | "off">(`ethcover:${me}`, "off");
  const [ethUsd, setEthUsd] = useKept<number | null>("ethusd", null);
  useEffect(() => {
    store.knownAddresses(snap).then(setKnown);
    store.ownTxids(net).then(setOwn);
  }, [snap?.updated, net.id]);
  // The Ethereum side of the same recovery phrase, read from Blockscout's public API (mainnet only).
  useEffect(() => {
    // What was read last time stays on screen while it is read again (1.0.7).
    setEthErr("");
    if (net.id !== "mainnet" || (!settings.ethereum && chain !== "ethereum")) {
      setEthCover("off");
      return setEth([]);
    }
    store
      .ethHistory(secrets)
      .then((h) => {
        setEth(h.items);
        setEthCover(h.partial ? "partial" : "complete");
        if (h.skipped) setEthErr(SKIPPED);
      })
      .catch((e) => {
        setEth([]);
        setEthCover("unavailable");
        setEthErr(errText(e));
      });
    ethUsdNow().then((p) => p && setEthUsd(p));
  }, [secrets, net.id, snap?.updated, settings.ethereum, chain]);
  const flags = useMemo(() => {
    const m: Record<string, core.Flag> = {};
    for (const a of snap?.activity ?? []) {
      const f = core.flagActivity(a, known, own);
      if (f) m[a.txid] = f;
    }
    return m;
  }, [snap?.updated, known, own]);
  const [limit, setLimit] = useState(80);
  const all = snap?.activity.slice(0, limit) ?? null;
  const hiddenCount = all ? all.filter((a) => flags[a.txid]).length : 0;
  const items = all ? (showAll ? all : all.filter((a) => !flags[a.txid])) : null;
  const ethAll = (eth ?? []).slice(0, limit);
  const ethHidden = ethAll.filter((e) => e.flag).length;
  const ethShown = chain === "pearl" ? [] : showAll ? ethAll : ethAll.filter((e) => !e.flag);
  const pearlShown = chain === "ethereum" ? [] : items;
  const ethCount = eth?.length ?? 0;
  const suspicious = (chain === "ethereum" ? 0 : hiddenCount) + (chain === "pearl" ? 0 : ethHidden);
  return (
    <>
      <header className="head wrap">
        <h2>Activity</h2>
        <ExportHistory pearl={snap?.activity ?? null} eth={eth} pearlPartial={snap?.historyComplete === false} ethCover={net.id === "mainnet" ? ethCover : "none"} />
      </header>
      {net.id === "mainnet" && (settings.ethereum || ethCount > 0 || chain !== "all") && (
        <div className="seg chains">
          {(["all", "pearl", "ethereum"] as const).map((c) => (
            <button key={c} className={chain === c ? "on" : ""} onClick={() => setChain(c)}>
              {c === "all" ? "All" : c === "pearl" ? "Pearl" : "Ethereum"}
            </button>
          ))}
        </div>
      )}
      {suspicious > 0 && (
        <div className="card">
          <p className="small">
            {suspicious} suspicious payment{suspicious === 1 ? " is" : "s are"} {showAll ? "shown below, marked" : "hidden"}. They are harmless as long as you ignore them.
          </p>
          <button className="link" onClick={() => setShowAll(!showAll)}>
            {showAll ? "Hide suspicious payments" : "Show them"}
          </button>
        </div>
      )}
      {ethErr === SKIPPED && chain !== "pearl" && <p className="hint">Part of the Ethereum history could not be read right now: some entries (the ETH of a swap, for example) may be missing below. Try again in a moment.</p>}
      {ethErr && ethErr !== SKIPPED && chain !== "pearl" && <p className="hint">Ethereum history could not be read right now: {ethErr}. Pearl payments are complete. Keshi reads it from the public explorer Blockscout: try again in a moment.</p>}
      <ActivityList
        items={pearlShown}
        eth={chain === "pearl" || (eth === null && chain === "all") ? [] : ethShown}
        ethLoading={chain !== "pearl" && eth === null}
        prices={{ prl: price, eth: ethUsd }}
        flags={flags}
        hidden={settings.hideBalance}
        open={open}
        empty={chain === "ethereum" ? "Nothing on Ethereum yet. ETH, WPEARL and swaps on your Ethereum address will be listed here." : "Nothing here yet. Payments you send and receive will be listed here."}
      />
      {((snap && snap.activity.length > limit && chain !== "ethereum") || (ethCount > limit && chain !== "pearl")) && (
        <button className="btn" onClick={() => setLimit(limit + 200)}>
          Show older activity
        </button>
      )}
    </>
  );
}

const KIND: Record<core.Activity["kind"], string> = { received: "Received", sent: "Sent", mined: "Block reward", moved: "Moved between your addresses" };

type ActivityRow = { time: number; pearl?: core.Activity; eth?: core.EthActivity };

function ActivityList({ items, eth = [], ethLoading = false, prices = {}, hidden, open, empty, flags = {} }: { items: core.Activity[] | null; eth?: core.EthActivity[]; ethLoading?: boolean; prices?: { prl?: number | null; eth?: number | null }; hidden?: boolean; open: (s: Sheet) => void; empty: string; flags?: Record<string, core.Flag> }) {
  if (!items) return <Skeleton />;
  const rows: ActivityRow[] = [...items.map((a) => ({ time: a.time, pearl: a })), ...eth.map((e) => ({ time: e.time, eth: e }))];
  // Pending first, then newest first. Pearl keeps its own order when times tie.
  rows.sort((a, b) => (b.time || Infinity) - (a.time || Infinity));
  if (!rows.length) return ethLoading ? <Skeleton /> : <p className="muted pad">{empty}</p>;
  const days: { day: string; rows: ActivityRow[] }[] = [];
  for (const r of rows) {
    const day = dayOf(r.time);
    const last = days[days.length - 1];
    if (last && last.day === day) last.rows.push(r);
    else days.push({ day, rows: [r] });
  }
  const glyph = (a: core.Activity) => (flags[a.txid] ? "warn" : a.kind === "mined" ? "mining" : a.kind === "moved" ? "swap" : a.net >= 0n ? "receive" : "send");
  const ethGlyph = (e: core.EthActivity) => (e.kind === "swap" || e.kind === "unwrap" || e.kind === "wrap" || e.kind === "contract" ? "swap" : e.main.amount >= 0n ? "receive" : "send");
  const value = (asset: string, amount: bigint, decimals: number) => {
    const p = asset === "ETH" || asset === "WETH" ? prices.eth : asset === "PRL" || asset === "WPEARL" ? prices.prl : asset === "USDT" || asset === "USDC" ? 1 : null;
    return p ? usd((Math.abs(Number(amount)) / 10 ** decimals) * p) : "";
  };
  const leg = (l: core.EthLeg) => `${l.amount >= 0n ? "+" : "−"}${core.formatUnits(l.amount < 0n ? -l.amount : l.amount, l.decimals, l.decimals > 8 ? 5 : 4)} ${l.asset}`;
  return (
    <>
      {days.map((d) => (
        <section className="day" key={d.day}>
          <h4>{d.day}</h4>
          <ul className="list">
            {d.rows.map((r) =>
              r.pearl ? (
                <li key={r.pearl.txid}>
                  <button onClick={() => open({ kind: "tx", tx: r.pearl!, flag: flags[r.pearl!.txid] })}>
                    <span className={`glyph ${flags[r.pearl.txid] ? "bad" : r.pearl.net >= 0n ? "in" : "out"}`} aria-hidden="true">
                      <Icon name={glyph(r.pearl)} size={16} />
                      <Coin name="PRL" native mini />
                    </span>
                    <span className="main">
                      <span>
                        {KIND[r.pearl.kind]}
                        {flags[r.pearl.txid] && <b className="tag warn">{FLAG[flags[r.pearl.txid]!].tag}</b>}
                      </span>
                      <small>
                        {timeOf(r.pearl.time)}
                        {r.pearl.confirmations === 0 ? "" : r.pearl.kind === "mined" && r.pearl.confirmations < 100 ? `, maturing ${r.pearl.confirmations}/100` : ""}
                      </small>
                    </span>
                    <span className="main end">
                      <span className={`amt ${r.pearl.net >= 0n ? "pos" : ""}`}>{hidden ? "•••" : `${r.pearl.net >= 0n ? "+" : ""}${formatPrl(r.pearl.net, 4)} PRL`}</span>
                      {!hidden && <small>{value("PRL", r.pearl.net, 8)}</small>}
                    </span>
                  </button>
                </li>
              ) : (
                <li key={"eth:" + r.eth!.hash}>
                  <button onClick={() => open({ kind: "ethtx", tx: r.eth! })}>
                    <span className={`glyph ${r.eth!.failed || r.eth!.flag ? "bad" : r.eth!.kind === "swap" || r.eth!.kind === "unwrap" || r.eth!.kind === "wrap" ? "" : r.eth!.main.amount >= 0n ? "in" : "out"}`} aria-hidden="true">
                      <Icon name={r.eth!.flag ? "warn" : ethGlyph(r.eth!)} size={16} />
                      <Coin name={r.eth!.main.asset} native={["ETH", "WETH", "WPEARL", "USDT"].includes(r.eth!.main.asset)} mini />
                    </span>
                    <span className="main">
                      <span>
                        {r.eth!.flag ? "Unknown token" : r.eth!.kind === "swap" && r.eth!.other ? `Swapped ${r.eth!.main.asset} for ${r.eth!.other.asset}` : core.ETH_KIND_LABEL[r.eth!.kind]}
                        {r.eth!.flag && <b className="tag warn">Suspicious</b>}
                        {r.eth!.failed && <b className="tag warn">Failed</b>}
                      </span>
                      <small>
                        {r.eth!.time ? timeOf(r.eth!.time) : "Waiting for confirmation"}
                        {r.eth!.kind === "swap" ? " · Uniswap" : r.eth!.kind === "bridge-in" || r.eth!.kind === "bridge-out" ? " · PearlBridge" : r.eth!.counterparty ? ` · ${short(r.eth!.counterparty, 6)}` : ""}
                      </small>
                    </span>
                    <span className="main end">
                      <span className={`amt ${r.eth!.main.amount > 0n && !r.eth!.flag ? "pos" : ""}`}>{hidden ? "•••" : r.eth!.kind === "contract" ? "" : leg(r.eth!.main)}</span>
                      {!hidden && !r.eth!.flag && <small>{r.eth!.other ? leg(r.eth!.other) : value(r.eth!.main.asset, r.eth!.main.amount, r.eth!.main.decimals)}</small>}
                    </span>
                  </button>
                </li>
              ),
            )}
          </ul>
        </section>
      ))}
      {ethLoading && <p className="muted small center">Reading your Ethereum address…</p>}
    </>
  );
}

/** One movement on the wallet's Ethereum address. */
function EthTxDetail({ tx, secrets, price, onClose }: Ctx & { tx: core.EthActivity; onClose: () => void }) {
  const [copied, copy] = useCopy();
  const { address } = core.ethAccountOf(secrets);
  const [ethUsd, setEthUsd] = useState<number | null>(null);
  useEffect(() => {
    ethUsdNow().then((p) => p && setEthUsd(p));
  }, []);
  // Value today of a leg, in dollars, when Keshi knows the asset's price.
  const worth = (l: core.EthLeg) => {
    const p = l.asset === "ETH" || l.asset === "WETH" ? ethUsd : l.asset === "PRL" || l.asset === "WPEARL" ? price : l.asset === "USDT" || l.asset === "USDC" ? 1 : null;
    return p ? usd((Math.abs(Number(l.amount)) / 10 ** l.decimals) * p) : null;
  };
  const leg = (l: core.EthLeg) => `${l.amount >= 0n ? "+" : "−"}${core.formatUnits(l.amount < 0n ? -l.amount : l.amount, l.decimals, l.decimals > 8 ? 6 : 4)} ${l.asset}`;
  const title = tx.flag ? "Unknown token" : tx.kind === "swap" && tx.other ? `Swapped ${tx.main.asset} for ${tx.other.asset}` : core.ETH_KIND_LABEL[tx.kind];
  return (
    <div className="screen">
      <Header title={title} onBack={onClose} />
      <p className="hero-amt">{tx.kind === "contract" ? "—" : leg(tx.main)}</p>
      {tx.kind !== "contract" && !tx.flag && worth(tx.main) && <p className="muted">{worth(tx.main)} today</p>}
      {tx.flag && (
        <p className="hint warn">
          A token you did not ask for, sent to thousands of addresses at once. Scammers do this to lure you to a website or to make you approve something. It is worth nothing: ignore it, never visit its site and never sign anything for it. It cannot touch your PRL or ETH on its own.
        </p>
      )}
      {tx.failed && <p className="hint warn">This transaction failed on Ethereum. Nothing moved, but the network fee was spent.</p>}
      <dl className="rows">
        <Row k="Status" v={tx.time ? "Confirmed" : "Waiting for confirmation"} />
        {tx.time > 0 && <Row k="Date" v={when(tx.time)} />}
        {tx.other && <Row k={tx.other.amount >= 0n ? "You received" : "You gave"} v={`${leg(tx.other)}${worth(tx.other) ? ` (${worth(tx.other)})` : ""}`} />}
        {tx.kind === "swap" && <Row k="Where" v="Uniswap on Ethereum" />}
        {(tx.kind === "bridge-in" || tx.kind === "bridge-out") && <Row k="Where" v="PearlBridge" />}
        {tx.counterparty && (tx.kind === "received" || tx.kind === "sent") && <Row k={tx.kind === "sent" ? "To" : "From"} v={short(tx.counterparty, 10)} />}
        <Row k="Your Ethereum address" v={short(address, 8)} />
        <Row k="Transaction" v={short(tx.hash, 8)} />
      </dl>
      <p className="muted small">Ethereum movements are read from Blockscout, a public explorer. Keshi keeps no copy of them.</p>
      <div className="grow" />
      <div className="stack">
        <button className="btn" onClick={() => copy(tx.hash)}>
          {copied ? "Copied" : "Copy transaction hash"}
        </button>
        <a className="btn" href={`https://etherscan.io/tx/${tx.hash}`} target="_blank" rel="noreferrer">
          View on Etherscan
        </a>
      </div>
    </div>
  );
}

function TxDetail({ tx, flag, net, price, secrets, snap, reload, onClose }: Ctx & { tx: core.Activity; flag?: core.Flag; onClose: () => void }) {
  const [copied, copy] = useCopy();
  // A payment of ours still waiting: offer to replace it with one paying a higher fee.
  const waiting = tx.confirmations === 0 && tx.net < 0n && (tx.kind === "sent" || tx.kind === "moved");
  const [fast, setFast] = useState<{ plan: core.Plan; oldFee: bigint } | null>(null);
  const [state, setState] = useState<"idle" | "checking" | "sending" | { txid: string }>("idle");
  const [problem, setProblem] = useState("");
  const prepare = async () => {
    if (!snap) return;
    setState("checking");
    setProblem("");
    try {
      const idx = new core.Indexer(net);
      // The first step of a token mint must stay as it is: the second step is already signed against it.
      const mint = await store.pendingReveal(net);
      if (mint?.commitHex && core.txidOfHex(mint.commitHex) === tx.txid) throw new Error("This payment is the first step of a token mint. It cannot be sped up; it will confirm on its own.");
      // Only a payment this device sent can be rebuilt: the record of what the user approved is the reference, not the network's copy.
      const sent = await store.sentRecord(net, tx.txid);
      if (!sent) throw new Error("Keshi can only speed up a payment it sent from this device. This one will confirm when the network is less busy.");
      const [raw, rate] = await Promise.all([idx.tx(tx.txid), idx.feeRate(1)]);
      if ((raw.confirmations ?? 0) > 0) throw new Error("It has just been confirmed: nothing to speed up.");
      // Measured here, not taken from the server.
      const size = core.estimateVsize(raw.vin.length, raw.vout.length);
      const oldRate = Number(BigInt(raw.fees ?? "0") / BigInt(size));
      // At least the fast rate, and clearly above what was paid.
      const plan = core.speedUpPlan(raw, snap, Math.max(rate, Math.ceil(oldRate * 1.5) + 1), sent.inputs && sent.change !== undefined && sent.changeAddress ? { inputs: sent.inputs, change: sent.change, changeAddress: sent.changeAddress } : undefined);
      // The faster payment must pay exactly whom the user paid, exactly as much: a server cannot slip in another recipient.
      if (plan.to !== sent.to || plan.amount.toString() !== sent.amount || (plan.serviceAddress ?? "") !== (sent.serviceAddress ?? "") || plan.serviceFee.toString() !== sent.serviceFee)
        throw new Error("The network's copy of this payment does not match what you sent. Nothing was changed.");
      setFast({ plan, oldFee: BigInt(raw.fees ?? "0") });
      setState("idle");
    } catch (e) {
      setProblem(errText(e));
      setState("idle");
    }
  };
  const confirm = async () => {
    if (!fast || !snap) return;
    setState("sending");
    setProblem("");
    try {
      const txid = await store.pay(secrets, net, snap, fast.plan);
      setState({ txid });
      setFast(null);
      void reload();
    } catch (e) {
      setProblem(errText(e));
      setState("idle");
    }
  };
  return (
    <div className="screen">
      <Header title={KIND[tx.kind]} onBack={onClose} />
      <p className="hero-amt">
        {tx.net >= 0n ? "+" : ""}
        {formatPrl(tx.net)} <small>PRL</small>
      </p>
      {flag && <p className="hint warn">{FLAG[flag].why}</p>}
      <dl className="rows">
        <Row k="Status" v={tx.confirmations === 0 ? "Waiting for confirmation" : `Confirmed (${tx.confirmations} blocks)`} />
        <Row k="Date" v={when(tx.time)} />
        {price && <Row k="Value today" v={usd(Math.abs(prlToNumber(tx.net)) * price)} />}
        {tx.net < 0n && <Row k="Network fee" v={`${formatPrl(tx.fee)} PRL`} />}
        {tx.counterparty && <Row k={tx.kind === "sent" ? "To" : "From"} v={short(tx.counterparty, 10)} />}
        <Row k="Transaction" v={short(tx.txid, 8)} />
      </dl>
      {waiting && typeof state === "object" ? (
        <p className="ok">Sped up. The faster payment replaces this one; it appears in Activity in a moment.</p>
      ) : waiting && !fast ? (
        <div className="card">
          <p className="small">Taking a long time? Keshi can resend it with a higher network fee. The recipient gets exactly the same amount.</p>
          <button className="btn" disabled={state === "checking" || !snap} onClick={prepare}>
            {state === "checking" ? "Checking…" : "Speed up"}
          </button>
          {problem && <p className="hint">{problem}</p>}
        </div>
      ) : waiting && fast ? (
        <div className="card">
          <dl className="rows">
            <Row k="Network fee now" v={`${formatPrl(fast.oldFee)} PRL`} />
            <Row k="Faster network fee" v={`${formatPrl(fast.plan.fee)} PRL`} />
            <Row k="Extra cost" v={`${formatPrl(fast.plan.fee - fast.oldFee)} PRL, from your change`} />
            {net.id === "testnet" && <Row k="Network" v="Pearl testnet (practice coins)" />}
            <Row k="To" v={short(fast.plan.to, 10)} />
            <Row k="Recipient still gets" v={`${formatPrl(fast.plan.amount)} PRL`} />
          </dl>
          <button className="btn primary" disabled={state === "sending"} onClick={confirm}>
            {state === "sending" ? "Sending…" : "Speed up the payment"}
          </button>
          <button className="link" onClick={() => setFast(null)}>
            Cancel
          </button>
          {problem && <p className="error" role="alert">{problem}</p>}
        </div>
      ) : null}
      <div className="grow" />
      <div className="stack">
        <button className="btn" onClick={() => copy(tx.txid)}>
          {copied ? "Copied" : "Copy transaction ID"}
        </button>
        <a className="btn" href={net.explorerTx.replace("{txid}", tx.txid)} target="_blank" rel="noreferrer">
          View on the Pearl explorer
        </a>
      </div>
    </div>
  );
}

/** "Before → after" for a balance, so the user sees what the screen is about to change. */
const After = ({ from, to, about = false }: { from: string; to: string; about?: boolean }) => (
  <span className="after">
    <s>{from}</s>
    <i aria-hidden="true">→</i>
    <b>{about ? "about " : ""}{to}</b>
  </span>
);
const Row = ({ k, v }: { k: string; v: ReactNode }) => (
  <div>
    <dt>{k}</dt>
    <dd>{v}</dd>
  </div>
);

/* -------------------------------------------------------------- Receive */

function Receive({ snap, secrets, net, onClose, settings, saveSettings }: Ctx & { onClose: () => void }) {
  const fixed = useMemo(() => core.accountOf(secrets, net).derive(false, 0).address, [secrets, net.id]);
  const [mode, setMode] = useState<"fresh" | "mining" | "quantum">("fresh");
  const [pq, setPq] = useState<store.StoredPq | null | undefined>(undefined);
  const [onEth, setOnEth] = useState(false);
  const ethAddress = useMemo(() => core.ethAccountOf(secrets).address, [secrets]);
  useEffect(() => {
    store.quantumAddress(secrets, net).then((p) => setPq(p ?? null));
  }, [secrets, net.id]);
  const address = mode === "quantum" && pq ? pq.address : mode === "mining" || !snap ? fixed : snap.receive.address;
  const [svg, setSvg] = useState("");
  const [copied, copy] = useCopy();
  useEffect(() => {
    if (!address) return setSvg("");
    QRCode.toString(address.toUpperCase(), { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#ffffff" } }).then(setSvg);
  }, [address]);
  if (onEth)
    return (
      <div className="screen">
        <Header title="Receive on Ethereum" onBack={() => setOnEth(false)} />
        <p className="muted">For WPEARL and the ETH that pays Ethereum fees (bridge back to PRL, swaps). It comes from the same recovery phrase as your Pearl wallet.</p>
        <EthAddressCard address={ethAddress} title="Your Ethereum address" />
      </div>
    );
  return (
    <div className="screen">
      <Header title="Receive PRL" onBack={onClose} />
      {address && (
        <>
          <QrImage svg={svg} />
          <p className="addr-box"><Addr value={address} /></p>
          <button className="btn primary" onClick={() => copy(address)}>
            {copied ? "Copied" : "Copy address"}
          </button>
        </>
      )}
      <div className="seg">
        <button className={mode === "fresh" ? "on" : ""} onClick={() => setMode("fresh")}>
          Fresh address
        </button>
        <button className={mode === "mining" ? "on" : ""} onClick={() => setMode("mining")}>
          Mining address
        </button>
        {pq && (
          <button className={mode === "quantum" ? "on" : ""} onClick={() => setMode("quantum")}>
            Quantum-ready
          </button>
        )}
      </div>
      <p className="muted small">
        {mode === "mining"
          ? "This address never changes. Use it as the payout address in your mining pool."
          : mode === "quantum"
            ? "Made with an earlier Keshi. Its PRL are in your balance and you send from it normally. Pearl is moving to a different kind of post-quantum address, so prefer your fresh address for new payments."
            : "A new address appears after each payment, which keeps your payments harder to link. Old addresses keep working."}
      </p>
      <button className="link" onClick={() => setOnEth(true)}>
        Receive ETH or WPEARL on Ethereum
      </button>
    </div>
  );
}

/* ----------------------------------------------------------------- Send */

const SPEEDS = [
  { id: "slow", label: "Slow", blocks: 10, note: "about 1 hour" },
  { id: "normal", label: "Normal", blocks: 3, note: "a few blocks" },
  { id: "fast", label: "Fast", blocks: 1, note: "next block" },
] as const;

function Send({ snap, secrets, net, price, reload, preset, onClose, settings }: Ctx & { preset: Extract<Sheet, { kind: "send" }>; onClose: () => void }) {
  const [to, setTo] = useState(preset.to ?? "");
  const [amount, setAmount] = useState(preset.amount ?? "");
  const [max, setMax] = useState(!!preset.max);
  // The amount can be typed in dollars: it is turned into PRL at today's price before anything is built.
  const [unit, setUnit] = useState<"prl" | "usd">(settings.unit === "usd" && price && !preset.amount ? "usd" : "prl");
  const [pasteHint, setPasteHint] = useState("");
  const toRef = useRef<HTMLTextAreaElement>(null);
  const prlAmount = (): bigint | null => {
    if (unit === "prl" || !price) return parsePrl(amount);
    const dollars = Number(amount.replace(",", "."));
    if (!Number.isFinite(dollars) || dollars <= 0) return null;
    return BigInt(Math.round((dollars / price) * 1e8));
  };
  const paste = async () => {
    setPasteHint("");
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) throw new Error("empty");
      setError("");
      setTo(text.replace(/\s/g, ""));
    } catch {
      // The browser did not hand over the clipboard: the field is ready for a manual paste.
      toRef.current?.focus();
      setPasteHint("Press Ctrl+V (or long-press) to paste the address here.");
    }
  };
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]["id"]>("normal");
  const [rates, setRates] = useState<Record<string, number>>({});
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [known, setKnown] = useState<string[]>([]);
  const [review, setReview] = useState<core.Plan | null>(null);
  const [ack, setAck] = useState(false);
  // A deposit address not yet compared by hand for this Ethereum address (1.0.8: the comparison itself is recorded, as a
  // pair; earlier crossings are not proof of it). Assumed not compared until the record is read, so that the check is
  // never skipped by a slow read.
  const [firstCrossing, setFirstCrossing] = useState(true);
  const [compared, setCompared] = useState(false);
  const [copiedTag, copyText] = useCopy();
  useEffect(() => {
    setFirstCrossing(true);
    if (!preset.bridgeTo || !review) return;
    store
      .bridgePairChecked(preset.bridgeTo, review.to)
      .then((ok) => setFirstCrossing(!ok))
      .catch(() => {});
  }, [preset.bridgeTo, review?.to]);
  const [state, setState] = useState<"edit" | "sending" | { txid: string }>("edit");
  const [error, setError] = useState("");

  useEffect(() => {
    const idx = new core.Indexer(net);
    Promise.all(SPEEDS.map((s) => idx.feeRate(s.blocks))).then((r) => {
      // Faster must never be cheaper than slower.
      const slow = r[0]!, normal = Math.max(r[1]!, slow), fast = Math.max(r[2]!, normal);
      setRates({ slow, normal, fast });
    });
    local.get<Contact[]>("contacts").then((c) => setContacts(c ?? []));
    store.knownAddresses(snap).then(setKnown);
  }, [net.id]);

  const available = snap ? core.spendableTotal(snap) : 0n;
  const feeKind = preset.combine ? "combine" : preset.bridgeTo ? "bridge" : "send";
  const service = core.serviceFor(net, feeKind);
  const rate = rates[speed];
  // Max shows the figure it stands for (1.0.6b): everything spendable, less the fees at the chosen speed. Worked out the
  // way the payment itself will be; until an address is entered, the wallet's own stands in (same size, same fee).
  const maxPlan = useMemo(() => {
    if (!max || !snap || !rate) return null;
    try {
      const dest = core.isValidAddress(to.trim(), net) ? to.trim() : snap.changeAddr.address;
      return core.plan(snap, net, dest, "max", rate, service);
    } catch {
      return null;
    }
  }, [max, snap, rate, to, net.id, feeKind]);

  const prepare = () => {
    setError("");
    if (/^0x[0-9a-fA-F]{40}$/.test(to.trim())) return setError("This is an Ethereum address. To send ETH or WPEARL, tap it under Your assets; to move PRL to Ethereum, use the bridge.");
    if (!snap || !rate) return setError("Still loading your wallet. Try again in a moment.");
    try {
      const value = max ? "max" : prlAmount();
      if (value === null) return setError(unit === "usd" ? "Enter an amount in dollars, for example 25" : "Enter an amount in PRL, for example 12.5");
      // A bridge deposit pays exactly the amount the bridge checked (minimum, maximum, today's cap): nothing else.
      if (preset.bridgeTo && (value === "max" || value !== parsePrl(preset.amount ?? ""))) return setError("The bridge checked a different amount. Go back to Bridge and ask again for this amount.");
      setReview(core.plan(snap, net, to.trim(), value, rate, service));
    } catch (e) {
      setError(errText(e));
    }
  };

  const confirm = async () => {
    if (!snap || !review) return;
    if (preset.bridgeTo && review.amount !== parsePrl(preset.amount ?? "")) return setError("The bridge checked a different amount. Nothing was sent.");
    if (preset.bridgeTo && firstCrossing && !compared) return setError("Compare the deposit address with pearlbridge.xyz first. Nothing was sent.");
    setState("sending");
    setError("");
    try {
      if (preset.bridgeTo) {
        // Asked once more at the moment of paying: the review screen may have stayed open while the bridge paused,
        // reached today's limit, changed its figures, or named another deposit address. Nothing is sent then.
        const fresh = await new core.Bridge().quote(review.amount);
        if (fresh.paused) throw new Error("The bridge is paused right now. Nothing was sent; try again later.");
        if (!fresh.withinDailyCap) throw new Error("This amount is above what the bridge accepts today. Nothing was sent; try a smaller amount.");
        if (preset.bridgeNet !== undefined && fresh.net !== preset.bridgeNet) throw new Error("The bridge's figures changed since the check. Nothing was sent; go back to Bridge and check again.");
        if ((await store.bridgeDepositAddress(preset.bridgeTo, net)) !== review.to) throw new Error("The bridge now names another deposit address than the one you reviewed. Nothing was sent; go back to Bridge and check again.");
        // The comparison the user just confirmed is kept for this pair of addresses, and only for it.
        if (firstCrossing && compared) await store.markBridgePairChecked(preset.bridgeTo, review.to);
      }
      // A bridge deposit is written in "Your crossings" before it leaves (1.0.7): if the answer is lost or the window
      // closes, the payment is still listed and followed. A clear refusal removes it; an unclear answer leaves it marked.
      const crossing: Omit<store.Crossing, "txid"> | null = preset.bridgeTo ? { eth: preset.bridgeTo, amount: review.amount, at: Date.now(), need: preset.bridgeNeed, delay: preset.bridgeDelay, then: preset.bridgeThen, net: preset.bridgeNet } : null;
      let signedId = "";
      const txid = await store
        .pay(secrets, net, snap, review, crossing ? (id) => ((signedId = id), store.addCrossing({ ...crossing, txid: id, unsure: true })) : undefined)
        .catch(async (e) => {
          if (crossing && signedId && e instanceof core.Rejected) await store.dropCrossing(signedId).catch(() => {});
          if (crossing && signedId && !(e instanceof core.Rejected)) throw new Error(`${errText(e)}. Keshi could not confirm whether this payment went out: it is listed in Bridge, under Your crossings. Check Activity in a few minutes before sending again.`);
          throw e;
        });
      if (crossing) {
        await store.addCrossing({ ...crossing, txid }).catch(() => {});
        await local.remove(BRIDGE_DRAFT).catch(() => {});
        // The arrival alert (1.0.6b). The PRL is already sent: a failure here must not look like a failed payment.
        await store.watchCrossing(txid, false).catch(() => {});
      }
      setState({ txid });
      reload();
    } catch (e) {
      setError(errText(e));
      setState("edit");
    }
  };

  if (typeof state === "object")
    return (
      <div className="screen">
        <div className="done">
          <div className="pearl" aria-hidden="true" />
          <h2>Sent</h2>
          <p className="muted">
            {preset.bridgeTo
              ? `${formatPrl(review!.amount)} PRL is on its way to the bridge. WPEARL is issued on Ethereum once the payment has enough confirmations (6 up to 1,000 PRL, more for larger amounts). Follow it under Bridge.`
              : `${formatPrl(review!.amount)} PRL is on its way to ${short(review!.to)}. It confirms in a few minutes.`}
          </p>
        </div>
        <div className="stack">
          <a className="btn" href={net.explorerTx.replace("{txid}", state.txid)} target="_blank" rel="noreferrer">
            View on the Pearl explorer
          </a>
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    );

  if (review)
    return (
      <div className="screen">
        <Header title="Review payment" onBack={() => state === "edit" && setReview(null)} />
        <p className="hero-amt">
          {formatPrl(review.amount)} <small>PRL</small>
        </p>
        <dl className="rows">
          {net.id === "testnet" && <Row k="Network" v="Pearl testnet (practice coins)" />}
          <Row k="To" v={<Addr value={review.to} className="mono-wrap addr-in" />} />
          <Row k="Network fee" v={`${formatPrl(review.fee)} PRL`} />
          {review.serviceFee > 0n && <Row k={`Keshi fee (${review.serviceLabel})`} v={`${formatPrl(review.serviceFee)} PRL`} />}
          {/* A bridge deposit (1.0.8): PearlBridge's own fee, and what arrives, on their own lines. */}
          {preset.bridgeTo && preset.bridgeNet !== undefined && preset.bridgeNet <= review.amount && <Row k="PearlBridge fee" v={`${formatPrl(review.amount - preset.bridgeNet)} PRL, taken from the amount`} />}
          {preset.bridgeTo && preset.bridgeNet !== undefined && <Row k="You receive on Ethereum" v={`${formatPrl(preset.bridgeNet)} WPEARL`} />}
          <Row k="Total leaving your wallet" v={`${formatPrl(review.amount + review.fee + review.serviceFee)} PRL`} />
          {price && <Row k="Value" v={usd(prlToNumber(review.amount) * price)} />}
          {snap && (() => {
            // Coins combined come straight back: only the fees leave.
            const out = preset.combine ? review.fee + review.serviceFee : review.amount + review.fee + review.serviceFee;
            const after = snap.balance - out;
            return <Row k="Your PRL after" v={<After from={`${formatPrl(snap.balance, 4)} PRL`} to={`${formatPrl(after < 0n ? 0n : after)} PRL`} />} />;
          })()}
        </dl>
        {preset.bridgeTo && !firstCrossing && (
          <p className="hint">
            This is the PearlBridge deposit address for {short(preset.bridgeTo, 6)}, the one you compared with pearlbridge.xyz before. PearlBridge issued it and Keshi cannot verify it on its own.
          </p>
        )}
        {preset.bridgeTo && firstCrossing && (
          <div className="hint warn">
            <p>
              <b>Compare this deposit address for {short(preset.bridgeTo, 6)}.</b> PearlBridge issued it and Keshi cannot verify it on its own. Open pearlbridge.xyz, enter the same Ethereum address, and compare the deposit address it shows with this one, character by character:
            </p>
            <p className="addr left mono-wrap">{review.to}</p>
            <div className="actions one">
              <button type="button" className="btn small" onClick={() => copyText(preset.bridgeTo!, "eth")}>
                {copiedTag === "eth" ? "Copied" : "Copy my Ethereum address"}
              </button>
              <button type="button" className="btn small" onClick={() => copyText(review.to, "deposit")}>
                {copiedTag === "deposit" ? "Copied" : "Copy this deposit address"}
              </button>
              <a className="btn small" href={core.BRIDGE_SITE} target="_blank" rel="noreferrer noopener">
                Open pearlbridge.xyz
              </a>
            </div>
            {isExtension && (
              <p className="small">
                Keshi closes when you click on another page. Your amount and address are kept for 15 minutes: on pearlbridge.xyz, enter your Ethereum address, then open Keshi again on top of that page and come back here through Bridge to compare the two.
              </p>
            )}
            <label className="check">
              <input type="checkbox" checked={compared} onChange={(e) => setCompared(e.target.checked)} />
              <span>I compared it on pearlbridge.xyz and it is the same address.</span>
            </label>
            <p className="small">Start with a small amount. Keshi records that you compared this pair of addresses, keeps to this deposit address and refuses any other; a new one would be compared again.</p>
          </div>
        )}
        {(() => {
          if (preset.locked || preset.combine) return null;
          const twin = core.lookalikeOf(review.to, known);
          if (twin)
            return (
              <p className="hint warn">
                This address looks like {short(twin, 6)}, which you have used before, but it is a different address. Scammers forge look-alikes. Check every character before sending.
              </p>
            );
          if (!known.includes(review.to)) return <p className="hint">First payment to this address from this wallet.</p>;
          return null;
        })()}
        <p className="muted small">Payments cannot be reversed. Check the address before you send.</p>
        {snap && snap.protectionChecked === false && (
          <label className="check">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span>The token index is unreachable. Coins Keshi already knew carry tokens stay aside, but it cannot check newer ones. I received no token coin larger than 0.0005 PRL since the last check.</span>
          </label>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="grow" />
        <button className="btn primary" disabled={state === "sending" || (snap?.protectionChecked === false && !ack) || (!!preset.bridgeTo && firstCrossing && !compared)} onClick={confirm}>
          {state === "sending" ? "Sending…" : "Send payment"}
        </button>
      </div>
    );

  return (
    <div className="screen">
      <Header title={preset.title ?? "Send PRL"} onBack={onClose} />
      <label className="field">
        <span>To</span>
        <div className="with-btn">
          <textarea ref={toRef} rows={2} placeholder={`${net.hrp}1…`} spellCheck={false} value={to} readOnly={!!preset.locked} onChange={(e) => {
              setError("");
              setPasteHint("");
              setTo(e.target.value.replace(/\s/g, ""));
            }} />
          {!preset.locked && !to && (
            <button type="button" onClick={paste} aria-label="Paste address">
              Paste
            </button>
          )}
        </div>
        {pasteHint && <small className="muted">{pasteHint}</small>}
      </label>
      {contacts.length > 0 && !to && (
        <div className="chips">
          {contacts.map((c) => (
            <button key={c.address} onClick={() => setTo(c.address)}>
              {c.name}
            </button>
          ))}
        </div>
      )}
      <label className="field">
        <span>
          Amount <em>{formatPrl(available)} PRL available</em>
        </span>
        <div className="with-btn">
          <input
            inputMode="decimal"
            placeholder="0.00"
            value={max ? (maxPlan ? formatPrl(maxPlan.amount) : formatPrl(available)) : amount}
            readOnly={max || !!preset.bridgeTo}
            onChange={(e) => setAmount(e.target.value)}
          />
          {price && !max && !preset.bridgeTo && (
            <button type="button" className="unit" onClick={() => setUnit(unit === "prl" ? "usd" : "prl")} aria-label="Switch between PRL and dollars">
              {unit === "prl" ? "PRL" : "USD"}
            </button>
          )}
          {!preset.bridgeTo && (
            <button
              className={max ? "on" : ""}
              onClick={() => {
                setMax(!max);
                setAmount("");
              }}
            >
              Max
            </button>
          )}
        </div>
      </label>
      {price && !max && prlAmount() ? <p className="muted small">{unit === "usd" ? `${formatPrl(prlAmount()!)} PRL at today's price` : usd(prlToNumber(prlAmount()!) * price)}</p> : null}
      {max && (
        <p className="muted small">
          {maxPlan
            ? `Everything you can send: ${formatPrl(available)} PRL less the network fee (${formatPrl(maxPlan.fee)} PRL)${maxPlan.serviceFee > 0n ? ` and the Keshi fee (${formatPrl(maxPlan.serviceFee)} PRL)` : ""}.${price ? ` About ${usd(prlToNumber(maxPlan.amount) * price)}.` : ""}`
            : "Everything you can send, less the network fee. The exact amount is on the next screen."}
        </p>
      )}
      <div className="field">
        <span>Speed</span>
        <div className="seg">
          {SPEEDS.map((s) => (
            <button key={s.id} className={speed === s.id ? "on" : ""} aria-pressed={speed === s.id} onClick={() => setSpeed(s.id)}>
              {s.label}
              <small>{s.note}</small>
              {rates[s.id] && price ? <small>{usd(prlToNumber(BigInt(rates[s.id]! * 154)) * price)}</small> : null}
            </button>
          ))}
        </div>
        {rate && (
          <p className="muted small">
            Network fee: about {formatPrl(BigInt(rate * 154), 8).replace(/0+$/, "").replace(/\.$/, "")} PRL for a typical payment. It goes to Pearl miners, not to Keshi.
          </p>
        )}
      </div>
      {snap && snap.protectionChecked === false && (
        <p className="hint">The token index is unreachable. Coins Keshi already knew carry tokens stay aside, and coins of 0.0005 PRL or less are left untouched; if you received larger token coins since the last check, wait before sending.</p>
      )}
      {service && (
        <p className="muted small">
          Keshi fee: {service.label} of the amount, never more than {formatPrl(service.cap)} PRL. You see the exact figure before you confirm.
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="grow" />
      <button className="btn primary" disabled={!to || (!max && !amount)} onClick={prepare}>
        Review
      </button>
    </div>
  );
}

/* ---------------------------------------------------------------- Trade */

const HOME_PERIODS = [
  { id: "24H", days: 1, minutes: 15, limit: 96 },
  { id: "7D", days: 7, minutes: 120, limit: 84 },
  { id: "30D", days: 30, minutes: 360, limit: 120 },
  { id: "90D", days: 90, minutes: 1440, limit: 90 },
] as const;

/**
 * PRL price over a period: SafeTrade first, then BigONE, then CoinGecko. The last
 * good series is remembered, so a feed that is briefly down never empties the chart.
 */
const lastSeries = new Map<string, core.Point[]>();
async function priceSeries(p: { id: string; days: number; minutes: number; limit: number }, quote: "usdt" | "usdc" = "usdt"): Promise<{ pts: core.Point[]; src: "exchange" | "coingecko" }> {
  const enough = (pts: core.Point[]) => {
    if (pts.length < 2) throw new Error("empty");
    return pts;
  };
  const key = `${quote}:${p.id}`;
  try {
    const r = await new core.Exchange(undefined, undefined, quote)
      .candles(p.minutes, p.limit)
      .then((c) => enough(c.map((k) => ({ time: k.time, value: k.close }))))
      .then((pts) => ({ pts, src: "exchange" as const }))
      .catch(() => new core.BigOne().candles(p.minutes, p.limit).then((c) => ({ pts: enough(c.map((k) => ({ time: k.time, value: k.close }))), src: "exchange" as const })))
      .catch(() => new core.MarketData().history(p.days).then((h) => ({ pts: enough(h.prices), src: "coingecko" as const })));
    lastSeries.set(key, r.pts);
    return r;
  } catch (e) {
    const kept = lastSeries.get(key);
    if (kept) return { pts: kept, src: "exchange" };
    throw e;
  }
}

/** The PRL price over a chosen period, with how much it moved. Shown on the home screen. */
function PriceCard({ holding, hidden, info, ticker, live }: { holding: number; hidden: boolean; info: core.MarketInfo | null; ticker: core.Ticker | null; live?: number | null }) {
  // Market cap from the live price and the supply in circulation, like the exchanges show it.
  const cap = info ? (ticker && info.supply ? ticker.last * info.supply : info.marketCap) : null;
  const [period, setPeriod] = useState<(typeof HOME_PERIODS)[number]["id"]>("24H");
  const [series, setSeries] = useState<core.Point[] | null>(() => lastSeries.get("usdt:24H") ?? null);
  // The curve ends on the price the balance above is valued at (1.0.6): the last candle is a few minutes old, and the
  // two figures used to differ by a cent. Skipped when the live price is far from the curve: then the sources disagree.
  const points = useMemo(() => core.withLivePrice(series, live), [series, live]);
  useEffect(() => {
    let alive = true;
    // The curve read last time for this period is shown at once, and replaced when the new one arrives (1.0.7).
    setSeries(lastSeries.get(`usdt:${period}`) ?? null);
    const p = HOME_PERIODS.find((x) => x.id === period)!;
    priceSeries(p)
      .then((r) => alive && setSeries(r.pts))
      .catch(() => alive && setSeries([]));
    return () => {
      alive = false;
    };
  }, [period]);
  const first = points?.[0]?.value, last = points?.[points.length - 1]?.value;
  const move = first && last ? (last - first) / first : null;
  const worth = !hidden && holding > 0 && first && last ? holding * (last - first) : null;
  return (
    <section className="pricecard">
      <div className="row-head">
        <h3>PRL price</h3>
        {move !== null && (
          <span className={`delta ${move >= 0 ? "up" : "dn"}`}>
            {move >= 0 ? "+" : ""}
            {(move * 100).toFixed(2)}%
          </span>
        )}
      </div>
      <Chart points={points} format={(v) => usd(v)} label="PRL price in dollars" />
      {worth !== null && (
        <p className="muted small">
          Your PRL over this period: {worth >= 0 ? "+" : "-"}
          {usd(Math.abs(worth))}
        </p>
      )}
      <div className="periods wide">
        {HOME_PERIODS.map((p) => (
          <button key={p.id} className={period === p.id ? "on" : ""} onClick={() => setPeriod(p.id)}>
            {p.id}
          </button>
        ))}
      </div>
      <div className="stats">
        <div>
          <span className="muted small">Market cap</span>
          <strong>{cap ? usdCompact(cap) : "—"}</strong>
        </div>
        <div>
          <span className="muted small">24h volume</span>
          <strong>{info ? usdCompact(info.volume24h) : "—"}</strong>
        </div>
        <div>
          <span className="muted small">In circulation</span>
          <strong>{info ? compact(info.supply) : "—"}</strong>
        </div>
      </div>
    </section>
  );
}

/** Single-series line chart with a crosshair readout. */
function Chart({ points, format, label }: { points: core.Point[] | null; format: (v: number) => string; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!points) return <div className="chart empty">Loading chart…</div>;
  if (points.length < 2) return <div className="chart empty">No chart data for this period.</div>;
  const values = points.map((p) => p.value);
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const x = (i: number) => (i / (points.length - 1)) * 100;
  const y = (v: number) => 6 + (1 - (v - min) / span) * 88;
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(2)} ${y(p.value).toFixed(2)}`).join("");
  const first = points[0]!, last = points[points.length - 1]!;
  const shown = hover === null ? last : points[hover]!;
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    setHover(Math.round(f * (points.length - 1)));
  };
  const stamp = (t: number) => new Date(t * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <figure className="chart" aria-label={`${label} from ${stamp(first.time)} to ${stamp(last.time)}. Low ${format(min)}, high ${format(max)}, latest ${format(last.value)}.`}>
      <figcaption>
        <strong>{format(shown.value)}</strong>
        <span>{hover === null ? `Low ${format(min)}, high ${format(max)}` : stamp(shown.time)}</span>
      </figcaption>
      <div className="plot" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setHover(null)}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path d={`${line}L100 100L0 100Z`} className="area" />
          <path d={line} className="line" vectorEffect="non-scaling-stroke" />
        </svg>
        {hover !== null && (
          <>
            <i className="cross" style={{ left: `${x(hover)}%` }} />
            <i className="pt" style={{ left: `${x(hover)}%`, top: `${y(shown.value)}%` }} />
          </>
        )}
      </div>
      <div className="axis">
        <span>{stamp(first.time)}</span>
        <span>{stamp(last.time)}</span>
      </div>
    </figure>
  );
}

/* ----------------------------------------------------------------- Swap */

const WPRL_META: core.TokenMeta = { address: core.WPRL_CONTRACT, symbol: "WPEARL", decimals: 8 };

// The only token WPEARL is swapped with. ETH is plain ether: Keshi wraps and
// unwraps it inside the swap, so the user never sees WETH.
const ETH_META: core.TokenMeta = { address: core.WETH, symbol: "ETH", decimals: 18 };

/** Shown when Ethereum fees are large next to the amount swapped. Never blocks. */
function SmallSwap({ valueUsd, costUsd }: { valueUsd: number | null; costUsd: number | null }) {
  const w = core.smallSwap(valueUsd, costUsd);
  if (!w) return null;
  return (
    <p className="hint warn">
      {w.costUsd !== null
        ? `Ethereum fees are about ${usd(w.costUsd)} right now, around ${Math.min(999, Math.round(w.share! * 100))}% of this swap. Small swaps are rarely worth it.`
        : "Ethereum fees are the same for small and large swaps, often a few dollars. Under $50, a swap is rarely worth it."}
    </p>
  );
}

function Swap({ secrets, net, snap, price: prlUsd, open, settings, saveSettings }: Ctx & { open: (s: Sheet) => void }) {
  // Keshi swaps WPEARL and ETH only: the user sends and receives plain ETH (WETH is handled inside the swap).
  const [dir, setDir] = useState<"buy" | "sell">("buy"); // buy: WPEARL -> ETH, sell: ETH -> WPEARL
  const [showEth, setShowEth] = useState(false);
  const [amount, setAmount] = useState("");
  const [route, setRoute] = useState<core.Route | null>(null);
  // Shown at once from what was read last while the popup is open, and read again behind (1.0.7). A price is always
  // asked fresh, and the amounts are checked again when a swap is signed.
  const [hold, setHold] = useKept<store.EthHoldings | null>(`hold:${who(secrets, net)}`, null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const fee = core.swapFee();
  const [costUsd, setCostUsd] = useKept<number | null>("swapcost", null);
  const [ethNeed, setEthNeed] = useKept<bigint | null>("swapneed", null);
  useEffect(() => {
    if (net.id !== "mainnet") return;
    // Both read today's Ethereum gas price: what a swap costs now, and what to keep in case it rises.
    const rpc = new core.EthRpc();
    core.swapCostUsd(rpc).then(setCostUsd);
    core.swapEthNeeded(rpc).then(setEthNeed);
  }, [net.id]);
  const reserve = ethNeed ?? core.MIN_ETH_FOR_FEES;
  const reserveText = `${core.formatEth(reserve + 99_999_999_999_999n, 4)} ETH`;
  const lowEth = !!hold && hold.eth < reserve;

  const [holdFailed, setHoldFailed] = useState(false);
  const refresh = useCallback(() => {
    store.ethHoldings(secrets).then((h) => { setHold(h); setHoldFailed(false); }).catch(() => setHoldFailed(true));
  }, [secrets]);
  useEffect(refresh, [refresh]);
  // An EIP-7702 delegation on this address was never set by Keshi: whatever contract holds it can move the funds here.
  const [delegate, setDelegate] = useState<string | null>(null);
  useEffect(() => {
    setDelegate(null);
    if (net.id !== "mainnet") return;
    let alive = true;
    new core.EthRpc().delegation(core.ethAccountOf(secrets).address).then((d) => alive && setDelegate(d)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [secrets, net.id, hold?.eth]);
  // The first reading of the Ethereum address picks the direction that makes sense:
  // ETH but no WPEARL -> ETH to WPEARL. After that the user is in charge.
  const aimed = useRef(false);
  useEffect(() => {
    if (!hold || aimed.current) return;
    aimed.current = true;
    if (hold.wprl === 0n && hold.eth > 0n) setDir("sell");
  }, [hold]);
  // Nothing on Ethereum at all: no form, just the two ways to get started.
  const nothingOnEth = !!hold && hold.wprl === 0n && hold.weth === 0n && hold.eth === 0n;
  const noEthForFee = !!hold && hold.eth === 0n;

  const isEth = true;
  const unwrap = async () => {
    if (!hold || hold.weth <= 0n) return;
    setBusy(true);
    setError("");
    setDone("");
    try {
      setStep("Turning WETH into ETH…");
      await store.unwrapWeth(secrets, hold.weth);
      setDone(`${core.formatUnits(hold.weth, 18)} WETH is now ETH on your Ethereum address.`);
      refresh();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
      setStep("");
    }
  };
  const meta = ETH_META;
  const metaBal = hold?.eth ?? null;
  const give = dir === "buy" ? WPRL_META : meta;
  const get = dir === "buy" ? meta : WPRL_META;
  const giveBal = dir === "buy" ? (hold?.wprl ?? null) : metaBal;

  // A quote belongs to one direction, amount and wallet: one that comes back after any of them changed is dropped,
  // and the route is checked again against the form before anything is signed (second review, November 2026).
  const asked = useRef(0);
  useEffect(() => {
    asked.current += 1;
    setRoute(null);
  }, [dir, amount, secrets]);
  const routeFits = (r: core.Route | null) => !!r && !!give && !!get && r.tokens[0]?.toLowerCase() === give.address.toLowerCase() && r.tokens[r.tokens.length - 1]?.toLowerCase() === get.address.toLowerCase() && r.amountIn === core.parseUnits(amount, give.decimals);
  const price = async () => {
    if (!give || !get) return;
    setError("");
    setDone("");
    setRoute(null);
    const value = core.parseUnits(amount, give.decimals);
    if (value === null || value <= 0n) return setError("Enter an amount, for example 100");
    // Paying in ETH: the Ethereum fee comes out of the same ETH, so some must stay behind.
    if (isEth && dir === "sell" && hold) {
      const room = hold.eth > reserve ? hold.eth - reserve : 0n;
      if (value > room) return setError(`Keep about ${reserveText} for the Ethereum fee. You can swap up to ${core.formatEth(room, 5)} ETH.`);
    }
    const my = asked.current;
    setBusy(true);
    try {
      const r = await core.findRoute(new core.EthRpc(), give.address, get.address, value);
      if (my !== asked.current) return;
      setRoute(r);
    } catch (e) {
      if (my === asked.current) setError(errText(e));
    } finally {
      if (my === asked.current) setBusy(false);
    }
  };

  const go = async () => {
    if (!route || !give || !get || !meta) return;
    if (!routeFits(route)) {
      setRoute(null);
      return setError("The amount or direction changed since this price was read. Read the price again.");
    }
    setBusy(true);
    setError("");
    try {
      await store.swap(secrets, route, setStep, isEth);
      setDone(`Swapped ${core.formatUnits(route.amountIn, give.decimals)} ${give.symbol} for ${get.symbol}. It is on your Ethereum address.`);
      setRoute(null);
      setAmount("");
      refresh();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
      setStep("");
    }
  };

  if (net.id !== "mainnet")
    return (
      <>
        <header className="head">
          <h2>Swap</h2>
        </header>
        <p className="muted pad">Swaps only work on Pearl mainnet.</p>
      </>
    );

  const received = route ? (fee ? route.amountOut - (route.amountOut * fee.bips) / 10_000n : route.amountOut) : 0n;
  const short_ = give && giveBal !== null && route ? giveBal < route.amountIn : false;
  // Selling WPEARL without (enough of) it: the one moment the bridge is put forward on this screen.
  const needWprl = !!meta && !!hold && !nothingOnEth && dir === "buy" && (hold.wprl === 0n || (!!route && short_));

  return (
    <>
      <header className="head">
        <h2>Swap</h2>
        <div className="grow" />
        <span className="muted small">Uniswap on Ethereum</span>
      </header>
      <p className="muted small">Swap WPEARL and ETH, in both directions.</p>
      {!hold && !holdFailed && <p className="muted small">Reading your Ethereum address…</p>}
      {delegate && (
        <p className="hint warn">
          <b>This Ethereum address delegates to a contract</b> ({short(delegate, 6)}). Keshi never sets this: it was signed elsewhere with the same key, and that contract can move anything held here. Do not send ETH, WPEARL or USDT to this address. Move what is on it to a new wallet, then stop using this one on Ethereum.
        </p>
      )}
      {nothingOnEth && (
        <>
          <div className="card start">
            {/* What is there, said as it is (1.0.8): USDT held without ETH for fees is not "nothing". */}
            <strong>{hold && hold.usdt > 0n ? "No ETH for fees yet" : "Nothing on Ethereum yet"}</strong>
            <p className="muted small">
              {hold && hold.usdt > 0n
                ? `You hold ${core.formatUnits(hold.usdt, 6, 2)} USDT on your Ethereum address. Any swap needs a little ETH for the Ethereum fee: receive some ETH first, or bring PRL over as WPEARL.`
                : "Swapping happens on Ethereum. To start, bring some PRL over as WPEARL, or receive ETH on your Ethereum address."}
            </p>
            <div className="paths">
              {/* A wallet with no PRL at all has nothing to bridge (1.0.8): the first step is to receive some. */}
              {snap && snap.balance === 0n && snap.immature === 0n ? (
                <button className="path" onClick={() => open({ kind: "receive" })}>
                  <Coin name="PRL" native />
                  <span className="text">
                    <b>Receive PRL first</b>
                    <small>Bridging uses PRL, and this wallet has none yet.</small>
                  </span>
                  <Icon name="chevron" />
                </button>
              ) : (
                <button className="path" onClick={() => open({ kind: "bridge" })}>
                  <Coin name="PRL" native />
                  <span className="text">
                    <b>Bridge PRL to WPEARL</b>
                    {/* PRL that is all still confirming (mining rewards, a payment just received) cannot be bridged yet (1.0.8). */}
                    <small>{snap && core.spendableTotal(snap) === 0n ? "Your PRL is not spendable yet: it is still confirming." : "Uses your PRL. No ETH needed."}</small>
                  </span>
                  <Icon name="chevron" />
                </button>
              )}
              <button className={`path${showEth ? " on" : ""}`} onClick={() => setShowEth((v) => !v)}>
                <Coin name="ETH" native />
                <span className="text">
                  <b>Receive ETH</b>
                  <small>{costUsd ? `Right now one swap costs about ${usd(costUsd)}. Keep about ${reserveText} for fees.` : "Show your Ethereum address."}</small>
                </span>
                <Icon name="chevron" />
              </button>
            </div>
          </div>
          {showEth && <EthAddressCard address={hold!.address} />}
          <p className="muted small">Your Ethereum address comes from the same recovery phrase as your Pearl wallet. Nothing to set up.</p>
        </>
      )}
      {hold && hold.weth > 0n && (
        <div className="card">
          <p>
            You have <b>{core.formatUnits(hold.weth, 18)} WETH</b>, wrapped ETH. Turn it into plain ETH to use it for fees or swaps.
          </p>
          <button className="btn" disabled={busy || hold.eth === 0n} onClick={unwrap}>
            {busy && step.startsWith("Turning") ? "Working…" : "Turn WETH into ETH"}
          </button>
        </div>
      )}
      {meta && (hold || holdFailed) && !nothingOnEth && (
        <>
          {hold && hold.wprl > 0n && dir === "buy" && (
            <p className="status ok">
              <b>{formatPrl(hold.wprl)} WPEARL</b> on your Ethereum address. Ready to swap.
            </p>
          )}
          {hold && hold.wprl === 0n && hold.eth > 0n && dir === "sell" && (
            <p className="status ok">
              You hold <b>{core.formatEth(hold.eth)} ETH</b> and no WPEARL yet, so Keshi starts with ETH to WPEARL. Switch any time.
            </p>
          )}
          <div className="seg">
            <button
              className={dir === "buy" ? "on" : ""}
              aria-pressed={dir === "buy"}
              onClick={() => {
                setDir("buy");
                setRoute(null);
              }}
            >
              WPEARL to {meta.symbol}
            </button>
            <button
              className={dir === "sell" ? "on" : ""}
              aria-pressed={dir === "sell"}
              onClick={() => {
                setDir("sell");
                setRoute(null);
              }}
            >
              {meta.symbol} to WPEARL
            </button>
          </div>
          <label className="field">
            <span>
              You give <em>{give && giveBal !== null ? `${core.formatUnits(giveBal, give.decimals)} ${give.symbol} available` : ""}</em>
            </span>
            <div className="with-btn">
              <input
                inputMode="decimal"
                placeholder="0.00"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setRoute(null);
                }}
              />
              <button
                type="button"
                disabled={busy || !hold}
                onClick={() => {
                  if (!hold) return;
                  setRoute(null);
                  setError("");
                  // WPEARL: all of it (the fee is paid in ETH). ETH: all but what the swap's own fee needs, rounded down.
                  if (dir === "buy") return hold.wprl > 0n ? setAmount(formatPrl(hold.wprl).replace(/,/g, "")) : setError("You have no WPEARL to swap.");
                  const spare = hold.eth - reserve;
                  if (spare <= 0n) return setError(`Keep about ${reserveText} for the Ethereum fee: there is nothing left to swap.`);
                  setAmount(core.formatUnits(spare, 18, 6).replace(/,/g, ""));
                }}
              >
                Max
              </button>
            </div>
          </label>
          {route && get && (
            <dl className="rows">
              <Row k="You receive about" v={`${core.formatUnits(received, get.decimals)} ${get.symbol}`} />
              <Row k="You give" v={`${core.formatUnits(route.amountIn, give!.decimals)} ${give!.symbol}`} />
              {/* Each cost on its own line (1.0.8): Keshi's, Uniswap's, Ethereum's. */}
              <Row k={fee ? `Keshi fee (${fee.label})` : "Keshi fee"} v={fee ? `${core.formatUnits((route.amountOut * fee.bips) / 10_000n, get.decimals)} ${get.symbol}, taken from what you receive` : "None"} />
              <Row k="Uniswap pool fee" v="In the price, paid to Uniswap's liquidity providers" />
              <Row k="Ethereum fee" v={costUsd ? `about ${usd(costUsd)}, paid in ETH` : "Paid in ETH"} />
              {hold && (() => {
                const wprlAfter = dir === "buy" ? hold.wprl - route.amountIn : hold.wprl + received;
                const ethAfter = dir === "buy" ? hold.eth + received : hold.eth - route.amountIn;
                return (
                  <>
                    <Row k="Your WPEARL after" v={<After from={`${formatPrl(hold.wprl, 4)} WPEARL`} to={`${formatPrl(wprlAfter < 0n ? 0n : wprlAfter, 4)} WPEARL`} about={dir === "sell"} />} />
                    <Row k="Your ETH after" v={<After from={`${fmtEth(hold.eth)} ETH`} to={`${fmtEth(ethAfter < 0n ? 0n : ethAfter)} ETH, minus the fee`} about />} />
                  </>
                );
              })()}
            </dl>
          )}
          {route && get && fee && <p className="muted small">Quote includes a {fee.label} Keshi fee.</p>}
          {route && <SmallSwap valueUsd={prlUsd ? (Number(dir === "buy" ? route.amountIn : received) / 1e8) * prlUsd : null} costUsd={costUsd} />}
          {needWprl && (
            <div className="card">
              <p>
                {hold!.wprl === 0n ? (
                  <>
                    <b>You have no WPEARL yet.</b> WPEARL is your PRL on Ethereum: the bridge turns PRL into WPEARL, and needs no ETH.
                  </>
                ) : (
                  <>
                    <b>You have {formatPrl(hold!.wprl)} WPEARL.</b> For more, turn PRL into WPEARL with the bridge first.
                  </>
                )}
              </p>
              <button className="btn primary" onClick={() => open({ kind: "bridge" })}>
                Bridge PRL to WPEARL
              </button>
            </div>
          )}
          {route && short_ && dir === "sell" && <p className="error" role="alert">You do not hold that much {give?.symbol}.</p>}
          {noEthForFee && dir === "buy" && (
            <GetEth
              address={hold!.address}
              lead={
                <>
                  You have no ETH for the Ethereum fee{costUsd ? ` (about ${usd(costUsd)})` : ""}. Receive a little ETH first, then swap. Keep about <b>{reserveText}</b>, a margin in case fees rise.
                </>
              }
            />
          )}
          {lowEth && !noEthForFee && (
            <div className="hint">
              <p>
                A swap is paid in ETH{costUsd ? `: about ${usd(costUsd)} right now` : ""}. Keep about <b>{reserveText}</b> on your Ethereum address. You have {core.formatEth(hold!.eth)} ETH.
              </p>
              {!showEth && (
                <button className="link" onClick={() => setShowEth(true)}>
                  Show my Ethereum address
                </button>
              )}
            </div>
          )}
          {lowEth && !noEthForFee && showEth && <EthAddressCard address={hold!.address} />}
          {step && <p className="muted small">{step}</p>}
          {error && <p className="error" role="alert">{error}</p>}
          {done && <p className="ok">{done}</p>}
          {!route ? (
            <button className="btn primary" disabled={busy || !amount || (noEthForFee && dir === "buy")} onClick={price}>
              {busy ? "Getting the price…" : "Get the price"}
            </button>
          ) : (
            <button className="btn primary" disabled={busy || short_ || !hold || hold.eth === 0n} onClick={go}>
              {busy ? "Working…" : `Swap for ${get?.symbol}`}
            </button>
          )}
          <p className="muted small">Cancelled if the price moves more than 1% against you. A confirmed swap cannot be reversed.</p>
          <details className="explain">
            <summary>Good to know</summary>
            <p>You send and receive plain ETH: Keshi takes care of WETH for you.</p>
            <p>The swap is cancelled if the price moves more than 1% against you, or if it is not confirmed within 20 minutes.</p>
            <p>Uniswap pool fees and Ethereum network fees are set by those networks, not by Keshi. On a small amount they can be a large share of the swap: check the quote before you confirm.</p>
          </details>
        </>
      )}
      {!meta && error && <p className="error" role="alert">{error}</p>}
      {net.id === "mainnet" && !nothingOnEth && !needWprl && (
        <button className="btn ghost" onClick={() => open({ kind: "bridge" })}>
          Bridge PRL and WPEARL
        </button>
      )}
    </>
  );
}

/* -------------------------------------------------------------- Explore */

const MOOD_LABEL: Record<core.Mood, string> = { bullish: "Bullish", bearish: "Bearish", neutral: "Neutral" };
const ago = (t: number) => {
  if (!t) return "";
  const m = Math.max(0, Math.round((Date.now() / 1000 - t) / 60));
  if (m < 60) return `${Math.max(1, m)} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
};

/** Pearl news, newest first, each story once, marked bullish (green) or bearish (red). */
const TOPIC_LABEL: Record<core.Topic, string> = { prl: "Pearl", eth: "Ethereum" };

function Explore() {
  const [items, setItems] = useState<core.NewsItem[] | null>(null);
  const [updated, setUpdated] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [topic, setTopic] = useState<"all" | core.Topic>("prl");
  const [mood, setMood] = useState<"all" | core.Mood>("all");
  const [read, setRead] = useState<string[]>([]);
  const [since, setSince] = useState<number | null>(null);
  // Forks scheduled in Pearl's own code: undefined until read (or when it could not be read), an empty list when none is ahead.
  const [forks, setForks] = useState<core.UpcomingFork[] | undefined>(undefined);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      // The newsrooms, and Pearl's first-hand sources (its releases, new exchanges, forks). Either may fail without the other.
      const memory = await local.get<core.MarketMemory>("newsMarkets").catch(() => undefined);
      const [news, official] = await Promise.allSettled([core.loadNews(), core.loadOfficial(core.networkById("mainnet").indexer, memory)]);
      const own = official.status === "fulfilled" ? official.value : null;
      if (own) {
        setForks(own.forks);
        await local.set("newsMarkets", own.markets).catch(() => {});
        await local.set("newsForks", { at: Date.now(), forks: own.forks ?? null }).catch(() => {});
      }
      if (news.status === "rejected" && !own?.items.length) throw news.reason;
      const list = [...(own?.items ?? []), ...(news.status === "fulfilled" ? news.value : [])].sort((a, b) => b.time - a.time);
      setItems(list);
      setUpdated(Date.now());
      await local.set("newsCache", { at: Date.now(), items: list });
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      // "New" means published since the previous visit to this tab.
      const visit = (await local.get<number>("newsVisit")) ?? 0;
      setSince(visit);
      await local.set("newsVisit", Math.floor(Date.now() / 1000));
      setRead((await local.get<string[]>("newsRead").catch(() => undefined)) ?? []);
      const cache = await local.get<{ at: number; items: core.NewsItem[] }>("newsCache");
      // A cache written by an older version (no topic on its stories) is read again from the sources.
      const usable = cache?.items?.every((n) => n.topic === "prl" || n.topic === "eth") ? cache : undefined;
      if (usable) {
        setItems(usable.items);
        setUpdated(usable.at);
      }
      // The fork line of the last reading, while the new one is on its way: an hour at most, a countdown ages fast.
      const kept = await local.get<{ at: number; forks: core.UpcomingFork[] | null }>("newsForks").catch(() => undefined);
      if (kept && Array.isArray(kept.forks) && Date.now() - kept.at < 3_600_000) setForks(kept.forks);
      if (!usable || Date.now() - usable.at > 5 * 60_000) void refresh();
    })();
    const id = setInterval(() => void refresh(), 10 * 60_000);
    return () => clearInterval(id);
  }, [refresh]);

  const markRead = (id: string) => {
    if (read.includes(id)) return;
    const next = [id, ...read].slice(0, 400);
    setRead(next);
    void local.set("newsRead", next).catch(() => {});
  };

  const inTopic = (items ?? []).filter((n) => topic === "all" || n.topic === topic);
  const shown = inTopic.filter((n) => mood === "all" || n.mood === mood);
  const count = (m: core.Mood) => inTopic.filter((n) => n.mood === m).length;
  const topicCount = (t: "all" | core.Topic) => (items ?? []).filter((n) => t === "all" || n.topic === t).length;
  const pickMood = (m: core.Mood) => setMood(mood === m ? "all" : m);
  const empty =
    mood !== "all"
      ? `No ${mood} ${topic === "all" ? "" : `${TOPIC_LABEL[topic]} `}news right now.`
      : topic === "prl"
        ? `No Pearl news in the last ${core.NEWS_LIMITS.prl.days} days.`
        : topic === "eth"
          ? `No major Ethereum news in the last ${core.NEWS_LIMITS.eth.days} days.`
          : "No news right now.";

  return (
    <>
      <header className="head">
        <h2>Explore</h2>
        <div className="grow" />
        <button className="link" onClick={() => void refresh()} disabled={loading}>
          {loading ? "Updating…" : "Refresh"}
        </button>
      </header>
      <p className="muted small">Pearl and Ethereum news from the largest crypto newsrooms, plus Pearl's own releases and the exchanges where PEARL starts trading. Newest first, each story once.</p>
      {topic !== "eth" && forks !== undefined && forks.length > 0 && (
        <div className="hint warn fork-note" role="status">
          {forks.slice(0, 2).map((f) => (
            <p key={f.name + f.height}>
              <b>Pearl fork ahead: {f.name}</b>
              <br />
              At block {f.height.toLocaleString("en-US")}, {f.blocksLeft.toLocaleString("en-US")} blocks from now ({core.aboutIn(f.secondsLeft)}, an estimate). Miners and node operators: update before that block.
            </p>
          ))}
          <a href="https://github.com/pearl-research-labs/pearl/releases" target="_blank" rel="noreferrer noopener">
            Pearl's releases ↗
          </a>
        </div>
      )}
      {topic !== "eth" && forks !== undefined && forks.length === 0 && <p className="muted small fork-none">No Pearl fork is scheduled in Pearl's code right now.</p>}
      <div className="seg topics">
        {(["prl", "eth", "all"] as const).map((t) => (
          <button key={t} className={topic === t ? "on" : ""} onClick={() => setTopic(t)}>
            {t === "all" ? "All" : TOPIC_LABEL[t]} {items ? <small>{topicCount(t)}</small> : null}
          </button>
        ))}
      </div>
      <div className="chips news-moods" role="group" aria-label="Show only">
        <button className={`up${mood === "bullish" ? " on" : ""}`} aria-pressed={mood === "bullish"} onClick={() => pickMood("bullish")}>
          Bullish {items ? <small>{count("bullish")}</small> : null}
        </button>
        <button className={`down${mood === "bearish" ? " on" : ""}`} aria-pressed={mood === "bearish"} onClick={() => pickMood("bearish")}>
          Bearish {items ? <small>{count("bearish")}</small> : null}
        </button>
      </div>
      {error && !items?.length && <p className="error" role="alert">{error}</p>}
      {items === null ? (
        <p className="muted">Reading the news…</p>
      ) : shown.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <ul className="news">
          {shown.map((n) => {
            const isNew = since !== null && since > 0 && n.time > since && !read.includes(n.id);
            return (
              <li key={n.id} className={`${n.mood}${read.includes(n.id) ? " read" : ""}`}>
                <a href={n.url} target="_blank" rel="noreferrer noopener" onClick={() => markRead(n.id)}>
                  <span className="meta">
                    <b className={`mood ${n.mood}`}>{MOOD_LABEL[n.mood]}</b>
                    {topic === "all" && <b className="topic">{n.topic === "prl" ? "PRL" : "ETH"}</b>}
                    {isNew && <b className="tag new">New</b>}
                    <span>
                      <span translate="no">{n.source}</span>
                      {(() => {
                        // The site the link really opens, when its name does not say so: a feed cannot hide a strange destination behind a familiar outlet name.
                        try {
                          const host = new URL(n.url).hostname.replace(/^www\./, "");
                          return host.includes(n.source.toLowerCase().replace(/[^a-z0-9]/g, "")) ? "" : ` · ${host}`;
                        } catch {
                          return "";
                        }
                      })()}
                      {n.time ? ` · ${ago(n.time)}` : ""}
                    </span>
                  </span>
                  <strong translate="no">{n.title}</strong>
                  {n.alsoIn.length > 0 && <small className="muted">Also on {n.alsoIn.slice(0, 3).join(", ")}{n.alsoIn.length > 3 ? ` and ${n.alsoIn.length - 3} more` : ""}</small>}
                </a>
              </li>
            );
          })}
        </ul>
      )}
      <p className="muted small">
        Ethereum shows only its important stories: hacks, upgrades, ETFs, big price moves. Bullish or bearish is read from each headline's words: a quick guide, not advice.{" "}
        {updated ? `Updated ${ago(Math.floor(updated / 1000))}.` : ""}
      </p>
    </>
  );
}

/* ----------------------------------------------------------- Buy / Sell */

type Venue = "bigone" | "safetrade" | "gate" | "uniswap";
const VENUE: Record<Venue, { name: string; how: string; site?: string }> = {
  bigone: { name: "BigONE", how: "Exchange. Largest PRL market.", site: "https://big.one" },
  safetrade: { name: "SafeTrade", how: "Exchange.", site: "https://safe.trade" },
  gate: { name: "Gate", how: "Exchange. Lists PRL as PEARL.", site: "https://www.gate.com/trade/PEARL_USDT" },
  uniswap: { name: "Uniswap", how: "No account needed. Pays in ETH on Ethereum." },
};

/** What a WPEARL sale on Uniswap pays out (1.0.7): ETH, or USDT for those who want dollars. */
type UniOut = "eth" | "usdt";
const UNI_OUT: Record<UniOut, { token: string; decimals: number; label: string }> = {
  eth: { token: core.WETH, decimals: 18, label: "ETH" },
  usdt: { token: core.USDT, decimals: 6, label: "USDT" },
};

function TradeSheet({ side, secrets, setSecrets, net, snap, price, reload, open, onClose, settings, saveSettings, presetAmount, presetVenue, presetOut }: Ctx & { side: "buy" | "sell"; setSecrets: (s: core.Secrets) => void; open: (s: Sheet) => void; onClose: () => void; presetAmount?: string; presetVenue?: "uniswap"; presetOut?: UniOut }) {
  const [amount, setAmount] = useState(presetAmount ?? "");
  // Buying has two ways in: USDT already held on another chain, or an exchange.
  const [pay, setPay] = useState<"usdt" | "exchange">("exchange");
  const [venue, setVenue] = useState<Venue | null>(presetVenue ?? null);
  const [prices, setPrices] = useState<Partial<Record<Venue, number>>>({});
  /** Venues whose order book cannot fill the amount: how much they can take. */
  const [thin, setThin] = useState<Partial<Record<Venue, number>>>({});
  // Uniswap trades in ETH: buying is an exact amount of WPEARL paid in ETH, selling is WPEARL turned into ETH.
  const [uniBuy, setUniBuy] = useState<core.EthBuy | null>(null);
  const [uniSell, setUniSell] = useState<core.Route | null>(null);
  // Selling on Uniswap pays out ETH or USDT (1.0.7). Buying stays in ETH.
  const [uniOut, setUniOut] = useState<UniOut>(presetOut ?? "eth");
  // Said once when Uniswap had no USDT price and the sale went back to ETH, so the choice never dead-ends.
  const [outNote, setOutNote] = useState("");
  const [ethUsd, setEthUsd] = useState<number | null>(null);
  const uniFee = core.swapFee();
  const [uniCost, setUniCost] = useState<number | null>(null);
  const [ethNeed, setEthNeed] = useState<bigint | null>(null);
  useEffect(() => {
    if (net.id !== "mainnet") return;
    core.swapCostUsd(new core.EthRpc()).then(setUniCost);
    core.swapEthNeeded(new core.EthRpc()).then(setEthNeed);
  }, [net.id]);
  const uniKeep = 1 - Number(uniFee?.bips ?? 0n) / 10_000;
  const [loading, setLoading] = useState(false);
  const [hold, setHold] = useState<store.EthHoldings | null>(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [copied, copy] = useCopy();

  const grains = parsePrl(amount);
  const qty = grains ? prlToNumber(grains) : 0;

  useEffect(() => {
    if (settings.ethereum) store.ethHoldings(secrets).then(setHold).catch(() => {});
  }, [secrets.phrase, secrets.key, secrets.account, done]);

  // Live prices for the amount typed, from the four places PRL trades.
  useEffect(() => {
    setError("");
    setDone("");
    if (!grains || grains <= 0n) {
      setPrices({});
      setUniBuy(null);
      setUniSell(null);
      return;
    }
    let alive = true;
    setLoading(true);
    const timer = setTimeout(async () => {
      const rpc = new core.EthRpc();
      const [bo, stb, gt, uq, eu] = await Promise.allSettled([
        // A deep book for the walk; should a venue refuse the depth asked, its shallow book still gives a price.
        new core.BigOne().book(50).catch(() => new core.BigOne().book(5)),
        new core.Exchange(undefined, undefined, "usdt").book(50).catch(() => new core.Exchange(undefined, undefined, "usdt").book(12)),
        new core.Gate().book(50).catch(() => new core.Gate().book(10)),
        side === "buy" ? core.ethBuyQuote(rpc, grains) : core.findRoute(rpc, core.WPRL_CONTRACT, UNI_OUT[uniOut].token, grains),
        core.ethUsdOnUniswap(rpc),
      ]);
      if (!alive) return;
      if (side === "sell" && uniOut === "usdt" && uq.status !== "fulfilled") {
        // No USDT price on Uniswap for this amount: back to ETH (this effect runs again), and say so.
        setOutNote("Uniswap has no USDT price for this amount right now. Showing the sale for ETH instead.");
        setUniOut("eth");
        return;
      }
      const p: Partial<Record<Venue, number>> = {};
      const d: Partial<Record<Venue, number>> = {};
      // The exchanges: walk the book for this amount, not just its top line, so "best" means best for this size.
      for (const [v, book] of [["bigone", bo], ["safetrade", stb], ["gate", gt]] as const) {
        if (book.status !== "fulfilled") continue;
        const walk = core.walkBook(side === "buy" ? book.value.asks : book.value.bids, prlToNumber(grains));
        if (walk.filled > 0) {
          p[v] = walk.avg;
          if (!walk.enough) d[v] = walk.filled;
        }
      }
      setThin(d);
      // What the user really pays or gets per PRL in dollars, wallet fee included: the ETH side is priced at Uniswap's own ETH rate.
      const usdPerEth = eu.status === "fulfilled" ? eu.value : null;
      setEthUsd(usdPerEth);
      if (uq.status === "fulfilled" && side === "sell" && uniOut === "usdt") {
        // Paid out in USDT: the dollars are the amount itself, no ETH rate needed.
        p.uniswap = (Number((uq.value as core.Route).amountOut) / 1e6 / prlToNumber(grains)) * uniKeep;
      } else if (uq.status === "fulfilled" && usdPerEth) {
        const wei = side === "buy" ? (uq.value as core.EthBuy).eth : (uq.value as core.Route).amountOut;
        const perPrl = ((Number(wei) / 1e18) * usdPerEth) / prlToNumber(grains);
        p.uniswap = side === "buy" ? perPrl / uniKeep : perPrl * uniKeep;
      }
      setUniBuy(side === "buy" && uq.status === "fulfilled" ? (uq.value as core.EthBuy) : null);
      setUniSell(side === "sell" && uq.status === "fulfilled" ? (uq.value as core.Route) : null);
      setPrices(p);
      setLoading(false);
    }, 450);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [amount, side, uniOut]);

  const ranked = (Object.keys(prices) as Venue[]).sort((a, b) => (side === "buy" ? prices[a]! - prices[b]! : prices[b]! - prices[a]!));
  const best = ranked.find((v) => thin[v] === undefined); // a venue that cannot fill the amount is never "best"
  const chosen = venue && prices[venue] ? venue : (best ?? null);
  // Picking Uniswap needs the Ethereum balances for this screen: read here, while it is open, without changing the
  // "Check Ethereum automatically" setting (1.0.7).
  useEffect(() => {
    if (chosen === "uniswap" && !settings.ethereum) store.ethHoldings(secrets).then(setHold).catch(() => {});
  }, [chosen, settings.ethereum, done]);

  // Orders are not placed from inside Keshi (1.0.2): the exchanges are reached on their own sites. See CHANGELOG, audit H-01/H-02.
  // The price on screen was read for one amount (1.0.7): once the amount typed is another, that price is no longer
  // signed. The button waits for the new price, and the check is made again at the moment of signing.
  const quoteStale = side === "buy" ? !!uniBuy && uniBuy.wprl !== grains : !!uniSell && uniSell.amountIn !== grains;
  const swapUni = async () => {
    if (side === "buy" ? !uniBuy : !uniSell) return;
    if (quoteStale || loading) return setError("The price is being read again for the amount you typed. Try again in a moment.");
    setBusy(true);
    setError("");
    try {
      if (side === "buy") await store.buyWithEth(secrets, uniBuy!, setStep);
      else {
        // The route must still pay out what the user picked: a quote read before the switch is never signed.
        const last = uniSell!.tokens[uniSell!.tokens.length - 1]!.toLowerCase();
        if (last !== UNI_OUT[uniOut].token.toLowerCase()) throw new Error("The price is being read again for your choice. Try again in a moment.");
        await store.swap(secrets, uniSell!, setStep, uniOut === "eth");
      }
      setDone(side === "sell" ? `Sold ${formatPrl(uniSell!.amountIn)} WPEARL for about ${uniGets}. The ${UNI_OUT[uniOut].label} is on your Ethereum address.` : `Bought ${uniGets}. Use Bridge to bring it to Pearl as PRL.`);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
      setStep("");
    }
  };

  // Practice coins cannot be bought or sold: the exchanges and Uniswap only deal in real PRL, and a purchase here would spend real money.
  if (net.id !== "mainnet")
    return (
      <div className="screen">
        <Header title={side === "buy" ? "Buy Pearl" : "Sell Pearl"} onBack={onClose} />
        <p className="muted pad">Buying and selling only work on Pearl mainnet. The testnet uses practice coins, which no exchange trades. Switch to the mainnet in Settings.</p>
      </div>
    );

  const verb = side === "buy" ? "Buy" : "Sell";
  const total = (v: Venue) => (prices[v] ? prices[v]! * qty : 0);
  // Selling: what the user can actually sell. PRL in Keshi goes anywhere; WPEARL on Ethereum only to Uniswap.
  const prlHave = snap ? core.spendableTotal(snap) : null;
  const wprlHave = hold?.wprl ?? 0n;
  const sellable = prlHave === null ? null : prlHave + wprlHave;
  const tooMuch = side === "sell" && !!grains && sellable !== null && hold !== null && grains > sellable;
  const fmtMax = (v: bigint) => formatPrl(v).replace(/,/g, "");
  const usdt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const uni = side === "buy" ? uniBuy : uniSell;
  // Buying takes up to 1% more ETH than quoted if the price moves, plus the Ethereum fee: ask for that much, rounded up.
  const feeReserve = ethNeed ?? core.MIN_SWAP_ETH;
  const ethBuyNeed = uniBuy ? core.ethBuyMax(uniBuy) + feeReserve : 0n;
  const roundEth = (wei: bigint) => `${core.formatEth(wei + 99_999_999_999_999n, 4)} ETH`;
  const ethText = roundEth(feeReserve);
  const inUsd = (wei: bigint) => (ethUsd ? ` (${usd((Number(wei) / 1e18) * ethUsd)})` : "");
  const sellGetsWei = uniSell ? (uniSell.amountOut * BigInt(Math.round(uniKeep * 10_000))) / 10_000n : 0n;
  const outUsdt = side === "sell" && uniOut === "usdt";
  const uniValueUsd = uni && outUsdt ? Number(uniSell!.amountOut) / 1e6 : uni && ethUsd ? (Number(side === "buy" ? uniBuy!.eth : uniSell!.amountOut) / 1e18) * ethUsd : null;
  // The dollar figure is computed the same way as the venue list, so both show the same cents.
  const sellGetsUsd = uniSell && ethUsd ? ` (${usd((Number(uniSell.amountOut) / 1e18) * ethUsd * uniKeep)})` : "";
  const uniGets = uni
    ? side === "sell"
      ? outUsdt
        ? `${core.formatUnits(sellGetsWei, 6, 2)} USDT`
        : `${core.formatEth(sellGetsWei, 4)} ETH${sellGetsUsd}`
      : formatPrl(uniBuy!.wprl - (uniBuy!.wprl * (uniFee?.bips ?? 0n)) / 10_000n) + " WPEARL"
    : "";

  return (
    <div className="screen">
      <Header title={`${verb} Pearl`} onBack={onClose} />
      {side === "buy" && (
        <div className="seg paytabs" role="tablist" aria-label="How to pay" onKeyDown={groupKeys}>
          <button role="tab" aria-selected={pay === "usdt"} tabIndex={rove(pay === "usdt")} className={pay === "usdt" ? "on" : ""} onClick={() => setPay("usdt")}>
            Buy with USDT
            <small>Arbitrum · BNB Chain · Polygon</small>
          </button>
          <button role="tab" aria-selected={pay === "exchange"} tabIndex={rove(pay === "exchange")} className={pay === "exchange" ? "on" : ""} onClick={() => setPay("exchange")}>
            Exchange
            <small>SafeTrade · BigONE · Gate · Uniswap</small>
          </button>
        </div>
      )}
      {side === "buy" && pay === "usdt" && <UsdtBuy secrets={secrets} net={net} snap={snap} price={price} reload={reload} settings={settings} saveSettings={saveSettings} open={open} embedded />}
      {!(side === "buy" && pay === "usdt") && (<>
      <label className="field">
        <span>
          How much PRL <em>{side === "sell" && snap ? `${formatPrl(core.spendableTotal(snap))} in wallet` : ""}</em>
        </span>
        <span className={side === "sell" ? "with-max" : undefined}>
          <input inputMode="decimal" placeholder="0.00" value={amount} autoFocus onChange={(e) => setAmount(e.target.value)} />
          {side === "sell" && sellable !== null && sellable > 0n && (
            <button type="button" className="btn small" onClick={() => setAmount(fmtMax(sellable))}>
              Max
            </button>
          )}
        </span>
      </label>
      {side === "sell" && wprlHave > 0n && <p className="muted small">You also have {formatPrl(wprlHave)} WPEARL on Ethereum. It can be sold on Uniswap without the bridge.</p>}
      {tooMuch && (
        <p className="error" role="alert">
          You have {formatPrl(prlHave!)} PRL{wprlHave > 0n ? ` and ${formatPrl(wprlHave)} WPEARL` : ""}. Enter {formatPrl(sellable!)} or less.
        </p>
      )}

      {qty > 0 && !tooMuch && (
        <>
          <h3>{side === "buy" ? "Where to buy" : "Where to sell"}</h3>
          {loading && ranked.length === 0 && <p className="muted small">Getting prices…</p>}
          {!loading && ranked.length === 0 && <p className="hint">No price available right now. Check your connection and try again.</p>}
          <div className="venues" role="radiogroup" aria-label="Where to trade" onKeyDown={groupKeys}>
            {ranked.map((v, i) => (
              <button key={v} role="radio" aria-checked={chosen === v} tabIndex={rove(chosen ? chosen === v : i === 0)} className={chosen === v ? "on" : ""} onClick={() => setVenue(v)}>
                <span className="main">
                  <span>
                    {VENUE[v].name}
                    {v === best && ranked.length > 1 && <b className="tag best">Best price</b>}
                    {v === "uniswap" && <b className="tag soft">No account</b>}
                  </span>
                  <small>{v === "uniswap" && side === "sell" ? `No account needed. Pays in ${UNI_OUT[uniOut].label} on Ethereum.` : VENUE[v].how}</small>
                </span>
                <span className="main end">
                  <span className="amt">{usdt(total(v))} USDT</span>
                  <small>
                    {prices[v]!.toFixed(4)} per PRL{thin[v] !== undefined ? ` · only ${thin[v]!.toLocaleString("en-US", { maximumFractionDigits: 2 })} PRL in the book` : ""}
                  </small>
                </span>
              </button>
            ))}
          </div>
          <p className="muted small">
            Average prices for your amount, walking each venue's order book. "Best price" compares those prices only: an exchange's own trading and withdrawal fees, and on
            Uniswap the Ethereum fee, come on top and are shown at the next step.
          </p>
        </>
      )}

      {qty > 0 && chosen && chosen !== "uniswap" && (
        <div className="card">
          {side === "buy" ? (
            <>
              <ol className="howto">
                <li>Buy your PRL on {VENUE[chosen].name}'s website.</li>
                <li>Withdraw it there to your Keshi address.</li>
              </ol>
              <a className="btn primary" href={VENUE[chosen].site} target="_blank" rel="noreferrer">
                Open {VENUE[chosen].name}
              </a>
              <button className="btn" disabled={!snap} onClick={() => snap && copy(snap.receive.address, "prl")}>
                {copied === "prl" ? "Copied" : "Copy my PRL address"}
              </button>
            </>
          ) : (
            <>
              <ol className="howto">
                <li>On {VENUE[chosen].name}'s website, copy your PRL deposit address.</li>
                <li>Send your PRL to it from Keshi, then sell there.</li>
              </ol>
              <a className="btn primary" href={VENUE[chosen].site} target="_blank" rel="noreferrer">
                Open {VENUE[chosen].name}
              </a>
              {prlHave !== null && grains! > prlHave ? (
                <p className="hint">
                  Only PRL in your Keshi wallet can be sent to {VENUE[chosen].name}: you have {formatPrl(prlHave)} PRL. Sell {formatPrl(prlHave)} or less there{wprlHave > 0n ? ", or sell your WPEARL on Uniswap" : ""}.
                </p>
              ) : (
                <button
                  className="btn"
                  disabled={!snap}
                  onClick={() => open(grains === prlHave ? { kind: "send", max: true, title: `Send PRL to ${VENUE[chosen].name}` } : { kind: "send", amount: qty ? String(qty) : undefined, title: `Send PRL to ${VENUE[chosen].name}` })}
                >
                  Send {grains === prlHave ? "all my" : qty} PRL
                </button>
              )}
              {grains === prlHave && <p className="muted small">The Pearl network fee comes out of this amount.</p>}
            </>
          )}
          <p className="muted small">The exchange's own trading and withdrawal fees apply there. Keshi takes no fee on exchange purchases or sales.</p>
        </div>
      )}

      {qty > 0 && chosen === "uniswap" && side === "sell" && (
        <div className="seg" role="radiogroup" aria-label="Receive" onKeyDown={groupKeys}>
          {(["eth", "usdt"] as const).map((o) => (
            <button key={o} role="radio" aria-checked={uniOut === o} tabIndex={rove(uniOut === o)} className={uniOut === o ? "on" : ""} disabled={busy} onClick={() => { if (o !== uniOut) { setOutNote(""); setUniSell(null); setUniOut(o); } }}>
              Receive {UNI_OUT[o].label}
            </button>
          ))}
        </div>
      )}
      {outNote && side === "sell" && <p className="muted small" role="status">{outNote}</p>}
      {qty > 0 && chosen === "uniswap" && uni && (
        <div className="card">
          <p className="muted small">
            On your Ethereum address: {hold ? `${formatPrl(hold.wprl)} WPEARL, ${core.formatEth(hold.eth)} ETH` : "reading balances…"}
          </p>
          {/* The same card whatever the amount: what is missing, if anything, then the action with its price. */}
          {side === "sell" && hold && uniSell && hold.wprl < uniSell.amountIn && (
            <>
              <p className="hint">
                You hold {formatPrl(hold.wprl)} WPEARL. Turn <b>{formatPrl(uniSell.amountIn - hold.wprl)} PRL</b> into WPEARL with the bridge first (PRL on Ethereum, one for one, minus the bridge's fee; no ETH needed), then come back and sell.
              </p>
              <button className="btn primary" onClick={() => open({ kind: "bridge", amount: fmtMax(uniSell.amountIn - hold.wprl) })}>
                Bridge {formatPrl(uniSell.amountIn - hold.wprl)} PRL to WPEARL
              </button>
              {hold.wprl > 0n && (
                <button className="btn" onClick={() => setAmount(fmtMax(hold.wprl))}>
                  Sell the {formatPrl(hold.wprl)} WPEARL I already have
                </button>
              )}
            </>
          )}
          {side === "buy" && hold && uniBuy && hold.eth < ethBuyNeed && (
            <>
              <p className="hint">
                This purchase needs about <b>{roundEth(ethBuyNeed)}</b> on your Ethereum address{inUsd(ethBuyNeed)}: the ETH it costs, room for the price to move, and the Ethereum fee. You have {core.formatEth(hold.eth, 4)} ETH: send about <b>{roundEth(ethBuyNeed - hold.eth)} more</b>, then tap Buy.
              </p>
              <GetEth address={hold.address} label="Show my Ethereum address" lead="Ethereum fees and Uniswap purchases are paid in ETH, sent to your Ethereum address in Keshi." />
            </>
          )}
          {side === "sell" && hold && uniSell && hold.wprl >= uniSell.amountIn && hold.eth < feeReserve && (
            <p className="hint">Keep about {ethText} on your Ethereum address to pay Ethereum fees. You have {core.formatEth(hold.eth)} ETH.</p>
          )}
          <SmallSwap valueUsd={uniValueUsd} costUsd={uniCost} />
          <button className={`btn ${side}`} disabled={busy || quoteStale || !hold || hold.eth === 0n || (side === "buy" ? hold.eth < ethBuyNeed : hold.wprl < uniSell!.amountIn)} onClick={swapUni}>
            {busy ? "Working…" : side === "sell" ? `Sell ${formatPrl(uniSell!.amountIn)} WPEARL for about ${uniGets}` : `Buy ${uniGets} for about ${core.formatEth(uniBuy!.eth, 4)} ETH${inUsd(uniBuy!.eth)}`}
          </button>
          <p className="muted small">
            {uniFee ? `Price includes a ${uniFee.label} Keshi fee. ` : ""}
            The swap is cancelled if the price moves more than 1% against you, or if it is not confirmed within 20 minutes. {uniCost ? `Ethereum fee: about ${usd(uniCost)}, paid in ETH. ` : ""}{side === "buy" ? "Any ETH not needed comes straight back to you. Afterwards, Bridge turns the WPEARL into PRL." : `The ${UNI_OUT[uniOut].label} arrives on your Ethereum address.`}
          </p>
        </div>
      )}
      {step && <p className="muted small">{step}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {done && <p className="ok">{done}</p>}
      {done && side === "buy" && chosen === "uniswap" && (
        <button className="btn" onClick={() => open({ kind: "bridge" })}>
          Bridge WPEARL to PRL
        </button>
      )}
      </>)}
    </div>
  );
}

/* --------------------------------------------------------------- Tokens */

const tokenPrice = (grains: number) => {
  const prl = grains / 1e8;
  return prl >= 1 ? prl.toFixed(2) : prl.toFixed(8).replace(/0+$/, "");
};

const bigCompact = (n: bigint) => (n < 1_000_000_000_000_000n ? compact(Number(n)) : core.groupThousands(n.toString()));

function Tokens(props: Ctx & { prlUsd: number | null; onClose: () => void }) {
  const { prlUsd, secrets, net, snap, reload, onClose } = props;
  // Sending a token or an inscription opens over the list; the list comes back when it closes.
  const [sending, setSending] = useState<{ kind: "token"; token: core.Token } | { kind: "ins"; ins: core.Inscription } | null>(null);
  const [transfer, setTransfer] = useState<store.PendingTransfer | null>(null);
  const [transferState, setTransferState] = useState<"unpublished" | "ready" | "refused" | "unknown" | "delivered" | "lost">("unknown");
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferMsg, setTransferMsg] = useState("");
  /** Run one action on the pending transfer, then read where it stands. */
  const transferAct = async (act: () => Promise<void>) => {
    setTransferBusy(true);
    setTransferMsg("");
    try {
      await act();
    } catch (e) {
      setTransferMsg(errText(e));
    } finally {
      const t = await store.pendingTransfer(net);
      const st = t ? await store.transferState(net).catch(() => "unknown" as const) : "unknown";
      if (st === "delivered") setDoneNote("Sent. The tokens are on their way to the recipient.");
      setTransfer(st === "delivered" ? null : (t ?? null));
      setTransferState(st);
      setTransferBusy(false);
      reload();
    }
  };
  const [copied, copy] = useCopy();
  const [list, setList] = useState<core.Token[] | null>(null);
  const [mine, setMine] = useState<Record<string, bigint>>({});
  const [pending, setPending] = useState<store.PendingReveal | null>(null);
  const [error, setError] = useState("");
  const [sel, setSel] = useState<core.Token | null>(null);
  const [count, setCount] = useState(1);
  const [quote, setQuote] = useState<store.MintQuote | null>(null);
  const [state, setState] = useState<"idle" | "quoting" | "minting" | { txid: string; label: string }>("idle");
  const [mintError, setMintError] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [held2, setHeld2] = useState<core.Inscription[] | null>(null);
  const [held2Failed, setHeld2Failed] = useState(false);
  const [doneNote, setDoneNote] = useState("");
  const [pics, setPics] = useState<Record<string, string>>({});

  const loadMine = useCallback(() => {
    store.tokenBalances(secrets, net, snap).then(setMine).catch(() => {});
    store.pendingReveal(net).then((p) => setPending(p ?? null));
    store
      .inscriptions(secrets, net, snap)
      .then((l) => { setHeld2(l); setHeld2Failed(false); })
      .catch(() => setHeld2Failed(true)); // what was on screen stays; the user is told it could not be refreshed
    store.pendingTransfer(net).then((t) => {
      setTransfer(t ?? null);
      if (t)
        store
          .transferState(net)
          .then((st) => {
            setTransferState(st);
            if (st === "delivered") setTransfer(null);
          })
          .catch(() => setTransferState("unknown"));
    });
  }, [secrets, net.id, snap?.updated]);
  // Pictures come one by one, small files only; a missing one shows a plain tile.
  useEffect(() => {
    if (!held2) return;
    const idx = new core.TokenIndex();
    let live = true;
    for (const i of held2.filter((x) => x.image).slice(0, 12)) {
      if (pics[i.id]) continue;
      idx.inscriptionImage(i).then((url) => {
        if (live && url) setPics((m) => ({ ...m, [i.id]: url }));
      }).catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [held2]);

  useEffect(() => {
    new core.TokenIndex().tokens().then(setList).catch(() => setError("The token index is not answering right now."));
  }, []);
  useEffect(loadMine, [loadMine]);

  const publish = async () => {
    setMintError("");
    try {
      await store.publishPending(net);
      setPending(null);
      reload();
    } catch (e) {
      setMintError(errText(e));
    }
  };

  // A quote belongs to one token, count and wallet: a change drops it, and one that comes back late is not shown.
  const asked = useRef(0);
  const [quotedFor, setQuotedFor] = useState<{ ticker: string; count: number } | null>(null);
  useEffect(() => {
    asked.current += 1;
    setQuote(null);
    setQuotedFor(null);
  }, [count, secrets, net.id]);
  const startMint = async (t: core.Token) => {
    if (!snap) return;
    setMintError("");
    setState("quoting");
    asked.current += 1;
    const my = asked.current;
    try {
      const q = await store.quoteMint(secrets, net, snap, t, count);
      if (my !== asked.current) return;
      setQuote(q);
      setQuotedFor({ ticker: t.ticker, count });
      setState("idle");
    } catch (e) {
      if (my !== asked.current) return;
      setMintError(errText(e));
      setState("idle");
    }
  };

  const confirmMint = async () => {
    if (!snap || !quote) return;
    if (!quotedFor || quotedFor.count !== count || quote.count !== count) {
      setQuote(null);
      return setMintError("The number to mint changed since the quote. Ask for a new quote.");
    }
    setState("minting");
    setMintError("");
    try {
      const txid = await store.mint(secrets, net, snap, quote);
      setState({ txid, label: quote.label });
      setQuote(null);
      reload();
    } catch (e) {
      setMintError(errText(e));
      setState("idle");
      setQuote(null);
      loadMine();
    }
  };

  if (typeof state === "object")
    return (
      <>
        <div className="done">
          <div className="pearl" aria-hidden="true" />
          <h2>Mint sent</h2>
          <p className="muted">
            {state.label}. The tokens appear in your balance once the transaction is confirmed and indexed, usually within a few minutes.
          </p>
        </div>
        <div className="stack">
          <a className="btn" href={net.explorerTx.replace("{txid}", state.txid)} target="_blank" rel="noreferrer">
            View on the Pearl explorer
          </a>
          <button
            className="btn primary"
            onClick={() => {
              setState("idle");
              setSel(null);
              loadMine();
            }}
          >
            Done
          </button>
        </div>
      </>
    );

  if (sending) {
    const back = () => {
      setSending(null);
      setSel(null);
      loadMine();
    };
    if (sending.kind === "token") return <TokenSend {...props} token={sending.token} have={mine[sending.token.ticker] ?? 0n} onClose={back} />;
    return <InscriptionSend {...props} ins={sending.ins} pic={pics[sending.ins.id]} held={held2 ?? []} onClose={back} />;
  }

  if (sel && quote) {
    const p = quote.plan;
    const network = p.fee + quote.revealFee;
    return (
      <>
        <Header title="Review mint" onBack={() => state === "idle" && setQuote(null)} />
        <p className="hero-amt">
          {compact(sel.perMint * quote.count)} <small>{sel.name}</small>
        </p>
        <dl className="rows">
          <Row k="Mints" v={`${quote.count} × ${compact(sel.perMint)} ${sel.name}`} />
          <Row k="Network fees" v={`${formatPrl(network)} PRL`} />
          {p.serviceFee > 0n && <Row k="Keshi fee" v={`${formatPrl(p.serviceFee)} PRL`} />}
          <Row k="Kept with your tokens" v={`${formatPrl(core.INSCRIPTION_VALUE)} PRL`} />
          <Row k="Total leaving your balance" v={`${formatPrl(network + p.serviceFee)} PRL`} />
        </dl>
        <p className="muted small">
          A mint only counts if supply is left when it confirms. If the token sells out first, the fees are spent and no tokens are credited. This cannot be undone.
        </p>
        {mintError && <p className="error" role="alert">{mintError}</p>}
        <div className="grow" />
        <button className="btn primary" disabled={state === "minting"} onClick={confirmMint}>
          {state === "minting" ? "Minting…" : `Mint ${sel.name}`}
        </button>
      </>
    );
  }

  if (sel) {
    const cap = core.tokenCapPrl(sel);
    const have = mine[sel.ticker] ?? 0n;
    const canMint = sel.remaining > 0 && sel.perMint > 0;
    const inWallet = canMint && sel.mintFeePrl === 0 && net.id === "mainnet";
    const maxCount = Math.max(1, Math.min(core.MAX_BATCH, Math.ceil(sel.remaining / sel.perMint)));
    return (
      <>
        <Header title={sel.name} onBack={() => setSel(null)} />
        <p className="hero-amt">
          {sel.floorGrains ? tokenPrice(sel.floorGrains) : "—"} <small>PRL per token</small>
        </p>
        <dl className="rows">
          {have > 0n && <Row k="You hold" v={`${bigCompact(have)} ${sel.name}`} />}
          {sel.floorGrains && prlUsd ? <Row k="Price in dollars" v={usd((sel.floorGrains / 1e8) * prlUsd)} /> : null}
          <Row k="Market cap" v={cap ? `${compact(cap)} PRL${prlUsd ? ` (${usdCompact(cap * prlUsd)})` : ""}` : "Nothing for sale"} />
          <Row k="For sale" v={`${sel.listings} listing${sel.listings === 1 ? "" : "s"}`} />
          <Row k="Holders" v={sel.holders.toLocaleString("en-US")} />
          <Row k="Minted" v={`${compact(sel.minted)} of ${compact(sel.maxSupply)} (${sel.mintProgress}%)`} />
        </dl>
        {have > 0n && net.id === "mainnet" && (
          <button className="btn primary" disabled={!snap || !!transfer} onClick={() => setSending({ kind: "token", token: sel })}>
            Send {sel.name}
          </button>
        )}
        {have > 0n && transfer && <p className="muted small">Finish the token transfer that is on its way (Tokens list) before starting another.</p>}
        <h3>Mint</h3>
        {!canMint && <p className="muted small">Fully minted. {sel.name} can only be bought from a holder now.</p>}
        {canMint && (
          <dl className="rows">
            <Row k="You get per mint" v={`${compact(sel.perMint)} ${sel.name}`} />
            <Row k="Token fee" v={sel.mintFeePrl > 0 ? `${sel.mintFeePrl} PRL per mint` : "None"} />
            <Row k="Left to mint" v={`${compact(sel.remaining)} ${sel.name}`} />
          </dl>
        )}
        {inWallet && (
          <>
            <div className="field">
              <span>How many mints</span>
              <div className="seg">
                {[1, 5, 10, 20].filter((n) => n <= maxCount || n === 1).map((n) => (
                  <button key={n} className={count === n ? "on" : ""} onClick={() => setCount(n)}>
                    {n}
                  </button>
                ))}
              </div>
            </div>
            {mintError && <p className="error" role="alert">{mintError}</p>}
            <button className="btn primary" disabled={!snap || state === "quoting" || !!pending} onClick={() => startMint(sel)}>
              {state === "quoting" ? "Calculating…" : `Mint ${compact(sel.perMint * Math.min(count, maxCount))} ${sel.name}`}
            </button>
            {pending && <p className="muted small">Finish the mint that is waiting (Tokens list) before starting another.</p>}
          </>
        )}
        {canMint && !inWallet && (
          <p className="muted small">
            {net.id !== "mainnet" ? "Switch to Pearl mainnet to mint." : "This token charges its own mint fee. Mint it on Pearlscriptions."}
          </p>
        )}
        <p className="muted small">
          A PRL-20 token has no contract address: it is identified by its ticker and by the inscription that created it. The price shown is the cheapest offer on Pearlscriptions; thinly traded tokens can be impossible to sell at that price.
        </p>
        {sel.deployId && (
          <button className="btn" onClick={() => copy(sel.deployId)}>
            {copied ? "Copied" : "Copy token ID"}
          </button>
        )}
        <a className="btn" href={core.TOKEN_MARKET_URL} target="_blank" rel="noreferrer">
          Buy or sell on Pearlscriptions
        </a>
      </>
    );
  }

  const held = list?.filter((t) => (mine[t.ticker] ?? 0n) > 0n) ?? [];
  return (
    <>
      <Header title="Tokens and inscriptions" onBack={onClose} />
      {(
        <>
          {transfer && (
            <div className="card transfer-card">
              <p>
                <b>
                  Sending {BigInt(transfer.amount).toLocaleString("en-US")} {transfer.name}
                </b>{" "}
                to {short(transfer.to)}.
              </p>
              <p className="muted small">
                {transferState === "unpublished"
                  ? "The transfer note is not on the network yet. Publish it to continue."
                  : transferState === "ready"
                    ? "The transfer note is accepted. One last step sends the tokens to the recipient."
                    : transferState === "refused"
                      ? "The token index refused the transfer note, so no token moved. You can discard this transfer."
                      : transferState === "lost"
                        ? "The Pearl network has no trace of the transfer note: it was dropped before it confirmed. Publish it again to continue."
                        : "Waiting for the token index to accept the transfer note, usually one block (a few minutes)."}
              </p>
              {snap && !snap.addresses.some((a) => a.address === transfer.holder) && <p className="hint">This transfer belongs to another of your wallets. Switch to it to finish.</p>}
              {transferMsg && <p className="hint">{transferMsg}</p>}
              <div className="row-actions">
                {transferState === "unpublished" && (
                  <button className="btn primary" disabled={transferBusy} onClick={() => transferAct(async () => { await store.publishTransfer(net); })}>
                    {transferBusy ? "Working…" : "Publish"}
                  </button>
                )}
                {transferState === "ready" && (
                  <>
                    <button className="btn primary" disabled={transferBusy} onClick={() => transferAct(async () => { const id = await store.deliverTransfer(secrets, net); setDoneNote(`Sent. Payment ${short(id, 6)} carries the tokens to the recipient.`); })}>
                      {transferBusy ? "Working…" : "Finish sending"}
                    </button>
                    <button className="btn" disabled={transferBusy} onClick={() => transferAct(async () => { await store.deliverTransfer(secrets, net, true); setDoneNote("Cancelled. The tokens come back to your address once the payment confirms."); })}>
                      Keep the tokens instead
                    </button>
                  </>
                )}
                {transferState === "lost" && (
                  <button className="btn primary" disabled={transferBusy} onClick={() => transferAct(async () => { await store.publishTransfer(net, true, true); })}>
                    {transferBusy ? "Working…" : "Publish again"}
                  </button>
                )}
                {transferState === "unknown" && (
                  <button className="btn" disabled={transferBusy} onClick={() => transferAct(async () => {})}>
                    {transferBusy ? "Checking…" : "Check again"}
                  </button>
                )}
                {(transferState === "refused" || transferState === "unpublished") && (
                  <button className="link" disabled={transferBusy} onClick={() => transferAct(async () => { await store.discardTransfer(net); })}>
                    {transferState === "refused" ? "Discard this transfer" : "Publishing keeps failing: give up (no tokens have moved)"}
                  </button>
                )}
              </div>
            </div>
          )}
          {doneNote && <p className="ok">{doneNote}</p>}
          {pending && (
            <div className="card">
              <p>A mint is paid for but not published yet: {pending.label}.</p>
              {mintError && <p className="error" role="alert">{mintError}</p>}
              <button className="btn primary" onClick={publish}>
                Publish
              </button>
              {mintError && (
                <button
                  className="link"
                  onClick={async () => {
                    if (!confirmDiscard) return setConfirmDiscard(true);
                    await store.discardPending(net);
                    setPending(null);
                    setMintError("");
                    setConfirmDiscard(false);
                  }}
                >
                  {confirmDiscard ? "Yes, give up on this mint (fees already paid are not refunded)" : "It keeps failing: give up on this mint"}
                </button>
              )}
            </div>
          )}
          {held.length > 0 && (
            <>
              <h3>Your tokens</h3>
              <ul className="list">
                {held.map((t) => (
                  <li key={t.ticker}>
                    <button onClick={() => setSel(t)}>
                      <Coin name={t.name} />
                      <span className="main">
                        <span translate="no">{t.name}</span>
                      </span>
                      <span className="main end">
                        <span className="amt">{bigCompact(mine[t.ticker]!)}</span>
                        <small>{t.floorGrains ? `${compact((t.floorGrains / 1e8) * Number(mine[t.ticker]!))} PRL at floor` : ""}</small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {held2Failed && <p className="hint">Your inscriptions could not be read just now{held2 ? ": the list below is the last one Keshi read" : ""}. Try again in a moment.</p>}
          {held2 && held2.length > 0 && (
            <>
              <h3>Inscriptions you hold</h3>
              <ul className="list inscriptions">
                {held2.slice(0, 50).map((i) => (
                  <li key={i.id}>
                    <button className="row" onClick={() => setSending({ kind: "ins", ins: i })} aria-label={`Send ${i.number >= 0 ? `inscription #${i.number}` : "this inscription"}`}>
                      {pics[i.id] ? <img className="thumb" src={pics[i.id]} alt="" /> : <span className="thumb glyph">{i.image ? "🖼" : i.contentType === "application/json" ? "{ }" : "Aa"}</span>}
                      <span className="main">
                        <span>{i.number >= 0 ? `Inscription #${i.number.toLocaleString("en-US")}` : "Inscription"}</span>
                        <small>{i.preview ? i.preview : `${i.contentType || "file"}${i.bytes ? `, ${i.bytes < 1024 ? `${i.bytes} B` : `${(i.bytes / 1024).toFixed(1)} KB`}` : ""}`}</small>
                      </span>
                      <span className="main end">
                        <small className="tag">Protected</small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="muted small">The coins that hold these are kept out of ordinary payments. Tap one to send it. Pictures are shown for small files only.</p>
            </>
          )}
          {(held.length > 0 || (held2 && held2.length > 0)) && <h3>All tokens</h3>}
          {error && <p className="error" role="alert">{error}</p>}
          {!list && !error && <Skeleton />}
          {list && list.length === 0 && <p className="muted pad">No token has been issued on Pearl yet.</p>}
          {list && (
            <ul className="list">
              {list.map((t) => (
                <li key={t.ticker}>
                  <button
                    onClick={() => {
                      setCount(1);
                      setMintError("");
                      setSel(t);
                    }}
                  >
                    <Coin name={t.name} />
                    <span className="main">
                      <span translate="no">{t.name}</span>
                      <small>
                        {t.holders.toLocaleString("en-US")} holder{t.holders === 1 ? "" : "s"}, {t.mintProgress >= 100 ? "fully minted" : `${t.mintProgress}% minted`}
                      </small>
                    </span>
                    <span className="main end">
                      <span className="amt">{t.floorGrains ? `${tokenPrice(t.floorGrains)} PRL` : "—"}</span>
                      <small>{t.floorGrains && prlUsd ? usd((t.floorGrains / 1e8) * prlUsd) : t.floorGrains ? "" : t.remaining > 0 ? "mint open" : "none for sale"}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}

const PHASE: Record<core.CrossingStatus["phase"], string> = {
  pending: "On its way",
  done: "WPEARL issued",
  refunded: "Refunded",
  failed: "Failed",
  review: "Held for review by the bridge",
  unknown: "State not recognized: see PearlBridge",
};

/** The bridge form as last checked (1.0.7), kept 15 minutes so that leaving Keshi to compare an address does not lose it. */
const BRIDGE_DRAFT = "bridgeDraft";
const BRIDGE_DRAFT_MS = 15 * 60_000;
/** A PRL or WPEARL amount as the exact text an amount field takes: every decimal, no thousands separator. */
const exactPrl = (v: bigint) => formatPrl(v).replace(/,/g, "");

function BridgeSheet({ secrets, net, snap, open, reload, onClose, preset, presetDir, settings, saveSettings }: Ctx & { open: (s: Sheet) => void; onClose: () => void; preset?: string; presetDir?: "back" }) {
  const own = useMemo(() => core.ethAccountOf(secrets).address, [secrets]);
  const mine = useMemo(() => core.accountOf(secrets, net).derive(false, 0).address, [secrets, net.id]);
  /** Whether the Ethereum destination is a smart contract (null: not checked yet). A contract needs an explicit go-ahead. */
  const [destContract, setDestContract] = useState<boolean | null>(null);
  const [contractAck, setContractAck] = useState(false);
  // Opened from a finished USDT purchase (1.0.7), the bridge starts on the way home: WPEARL back to PRL.
  const [dir, setDir] = useState<"out" | "back">(presetDir ?? "out");
  const [eth, setEth] = useState(own);
  const [amount, setAmount] = useState(preset ?? "");
  const [quote, setQuote] = useState<core.BridgeQuote | null>(null);
  const [backQuote, setBackQuote] = useState<{ amount: bigint; fee: bigint; net: bigint } | null>(null);
  // Coming back within 15 minutes (the popup closes when another page is clicked): the form is filled in again.
  // Only the two fields are restored; the bridge is asked again, and nothing is prepared or sent from a draft.
  useEffect(() => {
    if (preset || presetDir) return;
    local
      .get<{ amount?: unknown; eth?: unknown; at?: unknown; own?: unknown }>(BRIDGE_DRAFT)
      .then((d) => {
        if (!d || typeof d.at !== "number" || Date.now() - d.at > BRIDGE_DRAFT_MS || d.at > Date.now()) return;
        // A draft made with another wallet is not this one's.
        if (d.own !== own) return;
        if (typeof d.amount !== "string" || parsePrl(d.amount) === null || typeof d.eth !== "string" || !core.isEthAddress(d.eth)) return;
        setAmount((a) => (a === "" ? (d.amount as string) : a));
        setEth(d.eth);
      })
      .catch(() => {});
  }, []);
  const [hold, setHold] = useState<store.EthHoldings | null>(null);
  const [ethNeed, setEthNeed] = useState<bigint | null>(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [list, setList] = useState<store.Crossing[]>([]);
  const [status, setStatus] = useState<Record<string, core.CrossingStatus>>({});
  const [copied, copy] = useCopy();
  // 1.0.6b: Pearl confirmations of the crossings on their way, the arrival alert, and "sell it when it arrives".
  const [confs, setConfs] = useState<Record<string, number>>({});
  const [alertOn, setAlertOn] = useState(true);
  const [sellAfter, setSellAfter] = useState(false);
  const [sale, setSale] = useState<{ eth: bigint | null; usd: number | null; usdt: bigint | null } | "none" | null>(null);
  const [swapNeed, setSwapNeed] = useState<bigint | null>(null);
  // What Keshi itself proved about each crossing the bridge reports as done (1.0.8), as stored or just found.
  const [proofs, setProofs] = useState<Record<string, { proof?: store.Crossing["proof"]; clash?: boolean }>>({});
  const hidden = !!settings.hideBalance;
  const status_ = useRef(status);
  status_.current = status;

  const round = useRef(false);
  const loadList = useCallback(() => {
    // One round at a time: a round still waiting for the bridge is not joined by a second one.
    if (round.current) return;
    round.current = true;
    store
      .crossings(own)
      .then((l) => {
        setList(l);
        setProofs((m) => ({ ...Object.fromEntries(l.filter((c) => c.proof).map((c) => [c.txid, { proof: c.proof }])), ...m }));
        const b = new core.Bridge();
        const idx = new core.Indexer(net);
        const mine = snap?.addresses.map((a) => a.address) ?? [];
        return Promise.allSettled(
          l.slice(0, 8).flatMap((c) => {
            // Proven and final (1.0.8): nothing more can happen to it, and nobody is asked again.
            if (c.proof?.final) return [];
            // A crossing that reached its end is not asked about again, unless its arrival is still to be proven on the
            // chain. One held for review, or in a state Keshi does not know, is.
            const known = status_.current[c.txid];
            if (known && core.isFinal(known.phase) && known.phase !== "done") return [];
            const asks: Promise<unknown>[] = [
              (known?.phase === "done" ? Promise.resolve(known) : c.back ? b.backStatus(c.txid) : b.status(c.txid)).then(async (s) => {
                setStatus((m) => ({ ...m, [c.txid]: s }));
                // The bridge's "done" is its word: the arrival is checked on the destination chain itself (1.0.8).
                if (s.phase === "done") {
                  const r = await store.proveCrossing(c, s, mine);
                  if (r.proof || r.clash) setProofs((m) => ({ ...m, [c.txid]: r }));
                }
              }),
            ];
            // How far Pearl is with the payment itself: its confirmations, from Pearl's indexer.
            if (!c.back) asks.push(idx.tx(c.txid).then((t) => typeof t.confirmations === "number" && t.confirmations >= 0 && setConfs((m) => ({ ...m, [c.txid]: t.confirmations }))));
            return asks;
          }),
        );
      })
      .catch(() => {})
      .finally(() => (round.current = false));
  }, [own, net.id, snap?.addresses.length]);
  // While a crossing has not reached its end and this screen is open, read again every 30 seconds.
  const waiting = list.slice(0, 8).some((c) => !c.proof?.final && !proofs[c.txid]?.proof?.final && !proofs[c.txid]?.clash && (!status[c.txid] || !core.isFinal(status[c.txid]!.phase) || status[c.txid]!.phase === "done"));
  useEffect(() => {
    if (!waiting || net.id !== "mainnet") return;
    const t = setInterval(loadList, 30_000);
    return () => clearInterval(t);
  }, [waiting, loadList, net.id]);
  useEffect(() => {
    store.bridgeAlertOn().then(setAlertOn).catch(() => {});
  }, []);
  const loadHold = useCallback(() => {
    store.ethHoldings(secrets).then(setHold).catch(() => {});
  }, [secrets]);
  useEffect(() => {
    loadList();
    loadHold();
    core.bridgeBackEthNeeded(new core.EthRpc()).then(setEthNeed);
  }, []);
  const bridgeService = core.serviceFor(net, "bridge");
  // Sending WPEARL back takes two Ethereum transactions, paid in ETH from the Ethereum address in Keshi.
  const needEth = ethNeed ?? core.MIN_ETH_FOR_FEES;
  const shortOfEth = !!hold && hold.eth < needEth;
  const ethText = `${core.formatEth(needEth + 99_999_999_999_999n, 4)} ETH`;

  const reset = () => {
    setQuote(null);
    setBackQuote(null);
    setError("");
    setDone("");
    setDestContract(null);
    setContractAck(false);
  };

  // The limits live in the bridge's Ethereum contract. Without them, a too-small deposit could sit unprocessed.
  const bridgeBounds = () =>
    new core.EthRpc().bridgeBounds(core.BRIDGE_CONTROLLER).catch(() => {
      throw new Error("Could not read the bridge's limits from Ethereum. Nothing was sent; try again in a moment.");
    });

  // A check belongs to one direction, amount, destination and wallet: one that comes back after any of them changed is
  // dropped, and the figures are read again from the bridge right before going on (second review, November 2026).
  const asked = useRef(0);
  const [checked, setChecked] = useState<{ dir: "out" | "back"; amount: string; eth: string } | null>(null);
  useEffect(() => {
    asked.current += 1;
    setQuote(null);
    setBackQuote(null);
    setChecked(null);
  }, [dir, amount, eth, secrets]);
  const stillSame = () => !!checked && checked.dir === dir && checked.amount === amount && checked.eth === eth.trim();
  // Max (1.0.7). To Ethereum: everything spendable, less Keshi's fee and the Pearl network fee at the fastest speed, so the
  // payment fits whichever speed is picked next. Back to Pearl: all the WPEARL (its fees are paid in ETH).
  const [maxing, setMaxing] = useState(false);
  const useMax = async () => {
    reset();
    if (dir === "back") {
      if (!hold) return setError("Still reading your Ethereum address. Try again in a moment.");
      if (hold.wprl <= 0n) return setError("You have no WPEARL on your Ethereum address.");
      return setAmount(exactPrl(hold.wprl));
    }
    if (!snap) return setError("Still loading your wallet. Try again in a moment.");
    setMaxing(true);
    try {
      const idx = new core.Indexer(net);
      const rates = await Promise.all([idx.feeRate(10), idx.feeRate(3), idx.feeRate(1)]);
      const most = core.plan(snap, net, snap.changeAddr.address, "max", Math.max(...rates), bridgeService);
      // What is left once the network fee is paid is split between the amount and Keshi's fee on that amount.
      setAmount(exactPrl(core.mostWithFee(most.amount + most.serviceFee, bridgeService)));
    } catch (e) {
      setError(errText(e));
    } finally {
      setMaxing(false);
    }
  };

  const check = async () => {
    reset();
    const value = parsePrl(amount);
    if (value === null || value <= 0n) return setError("Enter an amount, for example 100");
    const my = asked.current;
    const form = { dir, amount, eth: eth.trim() };
    setBusy(true);
    try {
      if (dir === "out") {
        const dest = eth.trim();
        if (!core.isEthAddress(dest)) throw new Error("Enter the Ethereum address that should receive the WPEARL (it starts with 0x)");
        // The same recipient checks as an Ethereum send: the zero address, a known contract, a checksum typo.
        const problem = core.ethRecipientProblem(dest, "", await store.ethTokens().catch(() => []));
        if (problem) throw new Error(problem);
        // A smart contract may have no way to move WPEARL out: say so, and ask before going on.
        const contract = await new core.EthRpc().isContract(dest).catch(() => null);
        setDestContract(contract);
        if (contract === null) throw new Error("Keshi could not check this Ethereum address with the network just now. Try again in a moment.");
        // Check against what the wallet holds before asking the bridge anything.
        const have = snap ? core.spendableTotal(snap) : null;
        if (have !== null) {
          const keshiFee = core.commission(value, bridgeService);
          if (value > have) throw new Error(`You have ${formatPrl(have)} PRL available. Enter ${formatPrl(have)} or less.`);
          if (value + keshiFee >= have) throw new Error(`Keep a little PRL for the fees: the Keshi fee (${formatPrl(keshiFee)} PRL) and the Pearl network fee are paid on top. Try a slightly smaller amount.`);
        }
        const q = await new core.Bridge().quote(value);
        if (q.paused) throw new Error("The bridge is paused right now. Try again later.");
        if (!q.withinDailyCap) throw new Error("This amount is above what the bridge accepts today. Try a smaller amount.");
        if (q.amount !== value || q.fee < 0n || q.net !== q.amount - q.fee || q.net <= 0n) throw new Error("The bridge answered with figures that do not add up. Nothing was sent.");
        core.checkBridgeBounds(q.amount, q.net, await bridgeBounds(), formatPrl);
        if (my !== asked.current) return;
        setQuote(q);
        setChecked(form);
      } else {
        if (hold && value > hold.wprl) throw new Error(`You have ${formatPrl(hold.wprl)} WPEARL on your Ethereum address. Enter ${formatPrl(hold.wprl)} or less.`);
        const q = await new core.Bridge().quoteBack(value, mine);
        if (q.paused) throw new Error("The bridge is paused right now. Try again later.");
        if (!q.withinDailyCap) throw new Error("This amount is above what the bridge accepts today. Try a smaller amount.");
        if (q.amount !== value || q.fee < 0n || q.net !== q.amount - q.fee || q.net <= 0n) throw new Error("The bridge answered with figures that do not add up. Nothing was sent.");
        core.checkBridgeBounds(q.amount, q.net, await bridgeBounds(), formatPrl);
        if (my !== asked.current) return;
        setBackQuote(q);
        setChecked(form);
      }
    } catch (e) {
      if (my === asked.current) setError(errText(e));
    } finally {
      if (my === asked.current) setBusy(false);
    }
  };

  /** The bridge's answer, read again right now: paused, over the cap or with other figures than at the check, nothing goes on. */
  const recheck = async (q: { amount: bigint; fee: bigint; net: bigint }, back: boolean) => {
    const fresh = back ? await new core.Bridge().quoteBack(q.amount, mine) : await new core.Bridge().quote(q.amount);
    if (fresh.paused) throw new Error("The bridge is paused right now. Nothing was sent; try again later.");
    if (!fresh.withinDailyCap) throw new Error("This amount is above what the bridge accepts today. Nothing was sent; try a smaller amount.");
    if (fresh.amount !== q.amount || fresh.fee !== q.fee || fresh.net !== q.net) throw new Error("The bridge's figures changed since the check. Nothing was sent; check again.");
    core.checkBridgeBounds(fresh.amount, fresh.net, await bridgeBounds(), formatPrl);
  };

  const goOut = async () => {
    if (!quote) return;
    if (!stillSame()) {
      reset();
      return setError("The amount or address changed since the check. Check again.");
    }
    setBusy(true);
    setError("");
    // What was checked, frozen: the payment is opened for exactly this, whatever is typed meanwhile.
    const dest = eth.trim();
    const q = quote;
    try {
      await recheck(q, false);
      const address = await store.bridgeDepositAddress(dest, net);
      if (!stillSame() || eth.trim() !== dest) {
        reset();
        setBusy(false);
        return setError("The amount or address changed while the bridge was being asked. Check again.");
      }
      await local.set(BRIDGE_DRAFT, { amount: exactPrl(q.amount), eth: dest, own, at: Date.now() }).catch(() => {});
      open({ kind: "send", to: address, amount: formatPrl(q.amount).replace(/,/g, ""), title: "Bridge to Ethereum", bridgeTo: dest, locked: true, bridgeNeed: q.confirmations, bridgeDelay: q.slow ? q.delaySeconds : 0, bridgeNet: q.net });
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };

  const goBack = async () => {
    if (!backQuote) return;
    if (!stillSame()) {
      reset();
      return setError("The amount changed since the check. Check again.");
    }
    setBusy(true);
    setError("");
    try {
      await recheck(backQuote, true);
      if (!stillSame()) {
        reset();
        return setError("The amount changed while the bridge was being asked. Nothing was sent; check again.");
      }
      await store.bridgeBack(secrets, backQuote.amount, mine, setStep);
      setDone(`${formatPrl(backQuote.amount)} WPEARL sent to the bridge. ${formatPrl(backQuote.net)} PRL will arrive on your Pearl address once Ethereum confirms it.`);
      setBackQuote(null);
      setAmount("");
      loadList();
      loadHold();
      reload();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
      setStep("");
    }
  };

  // "Sell it when it arrives": what the WPEARL of this crossing would fetch on Uniswap right now, Keshi's swap fee taken.
  const toOwn = eth.trim().toLowerCase() === own.toLowerCase();
  const saleAsked = useRef(0);
  useEffect(() => {
    const my = ++saleAsked.current;
    setSale(null);
    if (!quote || !sellAfter || !toOwn || dir !== "out") return;
    const rpc = new core.EthRpc();
    core.swapEthNeeded(rpc).then((n) => my === saleAsked.current && setSwapNeed(n)).catch(() => {});
    // Both payouts are read (1.0.7): ETH, and USDT for those who want dollars. Either may be missing; both missing is "no price".
    Promise.all([
      core.findRoute(rpc, core.WPRL_CONTRACT, core.WETH, quote.net).catch(() => null),
      core.findRoute(rpc, core.WPRL_CONTRACT, core.USDT, quote.net).catch(() => null),
      core.ethUsdOnUniswap(rpc).catch(() => null),
    ])
      .then(([toEth, toUsdt, ethUsd]) => {
        if (my !== saleAsked.current) return;
        const keep = 10_000n - (core.swapFee()?.bips ?? 0n);
        const eth = toEth && toEth.amountOut > 0n ? (toEth.amountOut * keep) / 10_000n : null;
        const usdt = toUsdt && toUsdt.amountOut > 0n ? (toUsdt.amountOut * keep) / 10_000n : null;
        setSale(eth === null && usdt === null ? "none" : { eth, usd: eth !== null && ethUsd ? (Number(eth) / 1e18) * ethUsd : null, usdt });
      })
      .catch(() => my === saleAsked.current && setSale("none"));
  }, [quote, sellAfter, toOwn, dir]);
  const saleNeed = swapNeed ?? core.MIN_SWAP_ETH;
  const saleEthText = `${core.formatEth(saleNeed + 99_999_999_999_999n, 4)} ETH`;
  // The crossing asked to be sold on arrival. The bridge's word is not enough: the sale is offered for what Ethereum
  // itself shows this crossing issued to this address (the WPEARL Transfer in the transaction the bridge names), and
  // never for more than that, than the quote's net amount, or than what is held. Without that proof, no card: WPEARL
  // already held can still be sold from the Sell screen, as what it is.
  const toSell = list.find((c) => !c.back && status[c.txid]?.phase === "done" && Date.now() - c.at < 3 * 86400_000 && c.eth.toLowerCase() === own.toLowerCase());
  // Proven by proveCrossing (1.0.8): the WPEARL Transfer to this address in the transaction the bridge names, a
  // transaction that is the proof of no other crossing.
  const proven = toSell ? (proofs[toSell.txid]?.proof ?? toSell.proof)?.amount : undefined;
  const least = (...v: bigint[]) => v.reduce((a, b) => (b < a ? b : a));
  const sellNow = toSell && proven && hold && hold.wprl > 0n ? least(hold.wprl, proven, toSell.net ?? toSell.amount) : 0n;

  if (net.id !== "mainnet")
    return (
      <div className="screen">
        <Header title="Bridge" onBack={onClose} />
        <p className="muted pad">The bridge only works on Pearl mainnet.</p>
      </div>
    );

  return (
    <div className="screen">
      <Header title="Bridge" onBack={onClose} />
      <div className="seg">
        <button
          className={dir === "out" ? "on" : ""}
          aria-pressed={dir === "out"}
          onClick={() => {
            setDir("out");
            reset();
          }}
        >
          PRL to WPEARL
          <small>Pearl to Ethereum</small>
        </button>
        <button
          className={dir === "back" ? "on" : ""}
          aria-pressed={dir === "back"}
          onClick={() => {
            setDir("back");
            reset();
          }}
        >
          WPEARL to PRL
          <small>Ethereum to Pearl</small>
        </button>
      </div>

      <label className="field">
        <span>
          Amount{" "}
          <em>{dir === "out" ? (snap ? `${formatPrl(core.spendableTotal(snap))} PRL available` : "") : hold ? `${formatPrl(hold.wprl)} WPEARL available` : ""}</em>
        </span>
        <div className="with-btn">
          <input
            inputMode="decimal"
            placeholder="0.00"
            value={amount}
            autoFocus
            onChange={(e) => {
              setAmount(e.target.value);
              reset();
            }}
          />
          <button type="button" disabled={busy || maxing} onClick={useMax}>
            {maxing ? "…" : "Max"}
          </button>
        </div>
      </label>
      {dir === "out" && (
        <label className="field">
          <span>
            Receive the WPEARL on <em>{eth.trim().toLowerCase() === own.toLowerCase() ? "your Ethereum address in Keshi" : "another address"}</em>
          </span>
          <input
            placeholder="0x…"
            spellCheck={false}
            value={eth}
            onChange={(e) => {
              setEth(e.target.value.trim());
              reset();
            }}
          />
        </label>
      )}
      {quote && dir === "out" && (() => {
        // One fee line: PearlBridge's fee (taken from the amount) plus Keshi's (paid on top). The split is explained below the button.
        const keshiFee = bridgeService ? core.commission(quote.amount, bridgeService) : 0n;
        const fees = quote.fee + keshiFee;
        const share = Number((fees * 100n) / (quote.amount + keshiFee));
        return (
          <>
            <dl className="rows">
              <Row k="You pay" v={`${formatPrl(quote.amount + keshiFee)} PRL`} />
              <Row k="You receive on Ethereum" v={`${formatPrl(quote.net)} WPEARL`} />
              {/* Each fee on its own line (1.0.8): who takes what. */}
              <Row k="PearlBridge fee" v={quote.fee > 0n ? `${formatPrl(quote.fee)} PRL, taken from the amount` : "None"} />
              <Row k={bridgeService ? `Keshi fee (${bridgeService.label})` : "Keshi fee"} v={keshiFee > 0n ? `${formatPrl(keshiFee)} PRL, paid on top` : "None"} />
              <Row k="Pearl network fee" v="A fraction of a PRL, shown before you send. No ETH needed" />
              <Row k="Arrives after" v={quote.slow ? `${quote.confirmations} confirmations, then a ${quote.delaySeconds >= 5400 ? `${Math.round(quote.delaySeconds / 3600)}-hour` : `${Math.max(1, Math.round(quote.delaySeconds / 60))}-minute`} safety delay` : `${quote.confirmations} confirmations on Pearl`} />
            </dl>
            {share >= 20 && (
              <p className="hint warn">
                Fees take about {share}% of this amount: PearlBridge charges at least 4 PRL per crossing. Under a few hundred PRL, a crossing is rarely worth it.
              </p>
            )}
            {share < 20 && (() => {
              const advice = core.bridgeFeeAdvice(quote.amount, quote.fee);
              return advice?.minimum ? (
                <p className="hint">
                  PearlBridge takes its minimum here: {formatPrl(quote.fee)} PRL, {advice.percent}% of this amount.
                </p>
              ) : null;
            })()}
            {toOwn && (
              <details className="explain" onToggle={(e) => setSellAfter(e.currentTarget.open)}>
                <summary>Planning to sell it afterwards?</summary>
                <dl className="rows">
                  <Row k="Then, sold on Uniswap for ETH" v={sale === null ? "Asking Uniswap…" : sale === "none" || sale.eth === null ? "No price right now" : `about ${core.formatEth(sale.eth, 5)} ETH${sale.usd ? ` (${usd(sale.usd)})` : ""}`} />
                  <Row k="Or for USDT" v={sale === null ? "Asking Uniswap…" : sale === "none" || sale.usdt === null ? "No price right now" : `about ${core.formatUnits(sale.usdt, 6, 2)} USDT`} />
                  <Row k="The sale costs" v={`up to about ${saleEthText}, paid in ETH`} />
                </dl>
                {hold && hold.eth < saleNeed && (
                  <p className="hint warn">
                    The sale is an Ethereum transaction, paid in ETH: your Ethereum address holds {core.formatEth(hold.eth, 4)} ETH. Send about {saleEthText} to it before you sell; until then the WPEARL simply waits there.
                  </p>
                )}
                <p className="muted small">An estimate at this minute's price, Keshi's swap fee included. Nothing is sold now: once the WPEARL is there, this screen offers to sell it, at the price of that moment.</p>
              </details>
            )}
          </>
        );
      })()}
      {backQuote && dir === "back" && (
        <dl className="rows">
          <Row k="You receive on Pearl" v={`${formatPrl(backQuote.net)} PRL`} />
          <Row k="PearlBridge fee" v={backQuote.fee > 0n ? `${formatPrl(backQuote.fee)} WPEARL, taken from the amount` : "None"} />
          <Row k="Keshi fee" v="None on the way back" />
          <Row k="Ethereum fees" v={`up to about ${ethText}, paid in ETH`} />
          {hold && <Row k="Your WPEARL after" v={<After from={`${formatPrl(hold.wprl, 4)} WPEARL`} to={`${formatPrl(hold.wprl - backQuote.amount < 0n ? 0n : hold.wprl - backQuote.amount, 4)} WPEARL`} />} />}
          {snap && <Row k="Your PRL after" v={<After from={`${formatPrl(snap.balance, 4)} PRL`} to={`${formatPrl(snap.balance + backQuote.net, 4)} PRL`} about />} />}
        </dl>
      )}
      {dir === "back" && shortOfEth && (
        <GetEth
          address={own}
          shown
          lead={
            <>
              Sending WPEARL back takes two Ethereum transactions, paid in ETH. Send about <b>{ethText}</b> to your Ethereum address first. You have {core.formatEth(hold!.eth)} ETH.
            </>
          }
        />
      )}
      {step && <p className="muted small">{step}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {done && <p className="ok">{done}</p>}
      {dir === "out" && !quote && (
        <button className="btn primary" disabled={busy || !eth || !amount} onClick={check}>
          {busy ? "Checking…" : "Check the bridge"}
        </button>
      )}
      {dir === "out" && quote && destContract && (
        <label className="check">
          <input type="checkbox" checked={contractAck} onChange={(e) => setContractAck(e.target.checked)} />
          <span>
            {short(eth.trim(), 6)} is a smart contract, not a wallet. Many contracts have no way to move WPEARL out, and an exchange deposit contract may not credit it. I checked that this
            contract can receive WPEARL.
          </span>
        </label>
      )}
      {dir === "out" && quote && (
        <button className="btn primary" disabled={busy || !snap || (destContract === true && !contractAck)} onClick={goOut}>
          {busy ? "Preparing…" : "Continue to payment"}
        </button>
      )}
      {dir === "out" && quote && <p className="muted small">First crossing to this Ethereum address? Start with a small amount: the deposit address comes from PearlBridge and Keshi cannot verify it on its own.</p>}
      <details className="explain">
        <summary>How the fees work</summary>
        <p className="muted small">The Fees line adds up PearlBridge's fee (0.5%, at least 4 PRL per crossing, waived on very small amounts; paid to PearlBridge, not to Keshi) and Keshi's ({bridgeService ? bridgeService.label : "0.1%"}, never more than {bridgeService ? formatPrl(bridgeService.cap) : "3"} PRL). Keshi cannot change or refund PearlBridge's fee, and a crossing cannot be reversed.</p>
      </details>
      {dir === "back" && !backQuote && (
        <button className="btn primary" disabled={busy || !amount || !hold || hold.wprl === 0n} onClick={check}>
          {busy ? "Checking…" : "Check the bridge"}
        </button>
      )}
      {dir === "back" && backQuote && (
        <button className="btn primary" disabled={busy || !hold || shortOfEth} onClick={goBack}>
          {busy ? "Working…" : `Send ${formatPrl(backQuote.amount)} WPEARL back`}
        </button>
      )}

      {sellNow > 0n && (
        <div className="card">
          <p>
            <b>Your WPEARL arrived:</b> {formatPrl(sellNow)} WPEARL, checked on Ethereum.
          </p>
          <button className="btn" onClick={() => open({ kind: "trade", side: "sell", amount: formatPrl(sellNow).replace(/,/g, ""), venue: "uniswap", out: "usdt" })}>
            Sell it for USDT on Uniswap
          </button>
          <button className="btn" onClick={() => open({ kind: "trade", side: "sell", amount: formatPrl(sellNow).replace(/,/g, ""), venue: "uniswap", out: "eth" })}>
            Sell it for ETH on Uniswap
          </button>
          <p className="muted small">Optional. Opens the sale with today's price, for you to check and confirm.</p>
        </div>
      )}
      <p className="muted small">{alertOn ? "Keshi notifies you when a crossing arrives, even closed. Settings, Privacy, to turn it off." : "Arrival notifications are off (Settings, Privacy). Your crossings are listed here."}</p>
      {list.length > 0 && (
        <>
          <h3>Your crossings</h3>
          <ul className="list plain">
            {list.map((c) => {
              const s = status[c.txid];
              return (
                <li key={c.txid}>
                  <span className="main">
                    <span>{c.back ? `${hidden ? "•••" : formatPrl(c.amount, 4)} WPEARL back to PRL` : `${hidden ? "•••" : formatPrl(c.amount, 4)} PRL to ${short(c.eth, 4)}`}</span>
                    {(() => {
                      // On its way to Ethereum: where Pearl's confirmations stand, and about how long is left.
                      const n = confs[c.txid];
                      const p = !c.back && s?.phase === "pending" && n !== undefined ? core.crossingProgress(n, c.need ?? 0, c.delay ?? 0, core.TARGET_BLOCK_SECONDS) : null;
                      // Written down before it left, and the network's answer was lost: not shown as on its way.
                      if (c.unsure && s?.phase !== "done" && s?.phase !== "pending") return <small>Keshi could not confirm this payment went out. Check Activity before sending again.</small>;
                      // Done (1.0.8): what Keshi checked on the destination chain, apart from what the bridge reports.
                      const pr = proofs[c.txid]?.proof ?? c.proof;
                      if (pr) {
                        const what = c.back ? (hidden ? "PRL released, checked on Pearl" : `PRL released: ${formatPrl(pr.amount, 4)} PRL, checked on Pearl`) : hidden ? "WPEARL issued, checked on Ethereum" : `WPEARL issued: ${formatPrl(pr.amount, 4)} WPEARL, checked on Ethereum`;
                        return <small>{what}{pr.final ? ", final" : ", not final yet"}</small>;
                      }
                      if (s?.phase === "done" && proofs[c.txid]?.clash) return <small className="down">PearlBridge reports it done, but names a transaction that is already the proof of another crossing. Check it on PearlBridge.</small>;
                      if (s?.phase === "done") return <small>{c.back ? "PRL released, as PearlBridge reports it. Keshi is checking it on Pearl." : "WPEARL issued, as PearlBridge reports it. Keshi is checking it on Ethereum."}</small>;
                      if (!p) return <small>{s ? PHASE[s.phase] : "Checking…"}{s?.detail ? `: ${s.detail}` : ""}</small>;
                      const count = c.need ? `${p.confirmations} of ${p.need} confirmations` : `${n} confirmation${n === 1 ? "" : "s"}`;
                      const text =
                        p.stage === "confirming"
                          ? c.need && p.secondsLeft !== null
                            ? `${count} · ${core.aboutLeft(p.secondsLeft)}`
                            : count
                          : p.stage === "delay"
                            ? `${count}. Waiting for PearlBridge, which announced a safety delay for this amount`
                            : `${count}. Waiting for PearlBridge to issue the WPEARL`;
                      return (
                        <>
                          <small>{text}</small>
                          {c.need ? (
                            <span className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p.fraction * 100)} aria-label={`Progress of crossing ${short(c.txid, 4)}`}>
                              <i style={{ width: `${Math.round(p.fraction * 100)}%` }} />
                            </span>
                          ) : null}
                        </>
                      );
                    })()}
                  </span>
                  {(c.back || s?.ethTx) && (
                    <a className="link" href={`https://etherscan.io/tx/${c.back ? c.txid : s!.ethTx}`} target="_blank" rel="noreferrer">
                      Etherscan
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      {!(dir === "back" && shortOfEth) && (
        <EthAddressCard address={own}>
          <p className="muted small">{hold ? (hidden ? "On it: WPEARL and ETH amounts are hidden (Settings, Hide amounts)." : `On it: ${formatPrl(hold.wprl)} WPEARL and ${core.formatEth(hold.eth)} ETH.`) : "Reading balances…"}</p>
        </EthAddressCard>
      )}

      <details className="explain">
        <summary>How the bridge works</summary>
        <p>WPEARL is PRL on Ethereum, one for one. It lets you trade on Uniswap and use Ethereum apps. The bridge is run by PearlBridge, not by Keshi: it holds your PRL for as long as the WPEARL exists.</p>
        <p>PearlBridge has its own terms and risk notice, on pearlbridge.xyz: crossing means accepting them. To carry a crossing out it sees the Pearl and Ethereum addresses you bridge between, as anyone can on the two blockchains.</p>
        <h4>From Pearl to Ethereum</h4>
        <ol>
          <li>You send PRL to a deposit address that belongs to your Ethereum address. This is a normal Pearl payment: no ETH is needed.</li>
          <li>After enough confirmations on Pearl (6 up to 1,000 PRL, more for larger amounts; the review screen shows the exact number), the bridge issues the same amount of WPEARL on Ethereum.</li>
          <li>Large amounts wait an extra safety delay before they are issued.</li>
        </ol>
        <h4>From Ethereum to Pearl</h4>
        <ol>
          <li>Keshi allows the bridge to take the exact amount of WPEARL, then hands it over. Both steps are Ethereum transactions and cost a little ETH, paid from your Ethereum address in Keshi.</li>
          <li>The bridge destroys the WPEARL and releases the PRL to your Pearl address.</li>
        </ol>
        <h4>Your Ethereum address</h4>
        <p>
          Keshi creates it from the same recovery phrase as your Pearl wallet, the standard way: any Ethereum wallet that restores this phrase shows the same address{core.accountNumber(secrets) > 0 ? `, under account ${core.accountNumber(secrets) + 1}` : ""}. Only send WPEARL to an address you control: an exchange deposit address may not credit it.
        </p>
      </details>
    </div>
  );
}

/* --------------------------------------------------------------- Mining */

/**
 * What a tab showed last time, kept in memory while the popup is open: coming back to the tab shows the last
 * figures at once and refreshes behind, instead of "reading…" every time. Nothing here outlives the popup.
 */
const warm = new Map<string, unknown>();
function useWarm<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, set] = useState<T>(() => (warm.has(key) ? (warm.get(key) as T) : initial));
  const setBoth = useCallback(
    (x: T) => {
      warm.set(key, x);
      set(x);
    },
    [key],
  );
  return [v, setBoth];
}

/**
 * The same, read by key at every render (1.0.7): when the key changes (another wallet, another network) the value
 * shown is that key's own, or `initial`. A figure is therefore never shown under another wallet's name, and an answer
 * that arrives late for the previous wallet is filed under that wallet's key. `initial` must be a constant.
 */
function useKept<T>(key: string, initial: T): [T, (v: T) => void] {
  const [, redraw] = useState(0);
  const set = useCallback(
    (x: T) => {
      warm.set(key, x);
      redraw((n) => n + 1);
    },
    [key],
  );
  return [warm.has(key) ? (warm.get(key) as T) : initial, set];
}
/** A short name for "this wallet on this network", for the keys above. It says nothing about the wallet. */
const seen = new WeakMap<object, number>();
let seenCount = 0;
function who(secrets: core.Secrets, net: core.Network): string {
  if (!seen.has(secrets)) seen.set(secrets, ++seenCount);
  return `${seen.get(secrets)}:${net.id}`;
}
const SKIPPED = "skipped";
const NO_TOKENS: core.Token[] = [];
const NO_BALANCES: Record<string, bigint> = {};
const NO_EXTRA: { meta: core.TokenMeta; balance: bigint | null }[] = [];
const NO_ADDRESSES: string[] = [];
const NO_TXIDS = new Set<string>();

function Mining({ snap, secrets, net, price, open, settings }: Ctx & { open: (s: Sheet) => void }) {
  const address = useMemo(() => core.accountOf(secrets, net).derive(false, 0).address, [secrets, net.id]);
  const [copied, copy] = useCopy();
  const [period, setPeriod] = useState<core.Period>("7D");
  // Prices of each day, for "worth at the time": one series per period, kept for the session.
  const [series, setSeries] = useState<Record<string, { time: number; value: number }[]>>({});
  useEffect(() => {
    if (period === "7D" || series[period]) return;
    const days = period === "30D" ? 30 : period === "90D" ? 90 : 365;
    let alive = true;
    new core.MarketData()
      .history(days)
      .then((h) => alive && setSeries((x) => ({ ...x, [period]: h.prices })))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [period]);
  // Mining income only: block rewards and payments to the payout address, not the PRL coming back from the bridge.
  const [returns, setReturns] = useState<{ amount: bigint; at: number }[]>([]);
  useEffect(() => {
    store.crossings(core.ethAccountOf(secrets).address).then((l) => setReturns(l.filter((c) => c.back).map((c) => ({ amount: c.amount, at: c.at }))));
  }, [secrets, snap?.updated]);
  const income = useMemo(() => (snap ? core.miningActivity(snap.activity, address, returns) : null), [snap, address, returns]);
  const stats = useMemo(() => (income ? core.periodStats(income, period, Date.now(), series[period]) : null), [income, period, series]);
  const payouts = useMemo(() => (income ? core.miningStats(income).payouts : null), [income]);
  const today = useMemo(() => (income ? core.miningStats(income).today : 0n), [income]);
  const coins = snap ? core.spendable(snap).length : 0;
  const top = stats ? stats.buckets.reduce((m, d) => (d.total > m ? d.total : m), 1n) : 1n;
  const hidden = settings.hideBalance;
  const combineFee = core.serviceFor(net, "combine");
  const periodLabel = { "7D": "Last 7 days", "30D": "Last 30 days", "90D": "Last 90 days", "1Y": "Last 12 months", All: "All time" }[period];
  const unit = stats ? (stats.days <= 31 ? "day" : stats.days <= 120 ? "week" : "month") : "day";

  const [netState, setNetState] = useWarm<core.NetworkState | null>(`net:${net.id}`, null);
  const [netError, setNetError] = useState("");
  const [miner, setMiner] = useState<MinerWatch | null | undefined>(undefined);
  const [minerSt, setMinerSt] = useWarm<core.MinerState | null>(`miner:${net.id}`, null);
  const [minerErr, setMinerErr] = useState("");
  useEffect(() => {
    let alive = true;
    setNetError("");
    core
      .networkState(net)
      .then((n) => alive && setNetState(n))
      .catch(() => alive && setNetError("The Pearl network could not be read right now."));
    local.get<MinerWatch>("miner").then((m) => {
      if (alive) setMiner(m ?? null);
      // A miner followed before the alert had its own copy: give it one.
      if (m?.alert)
        local.get("minerAlert").then((x) => {
          if (!x) void syncMinerAlert(m);
        });
    });
    return () => {
      alive = false;
    };
  }, [net.id, snap?.updated]);
  useEffect(() => {
    if (!miner || net.id === "testnet") {
      if (miner === null) setMinerSt(null); // not following: nothing kept from a previous miner
      return;
    }
    let alive = true;
    setMinerErr("");
    core
      .minerState(miner.pool, miner.address)
      .then((st) => alive && setMinerSt(st))
      .catch((e) => alive && setMinerErr(errText(e)));
    return () => {
      alive = false;
    };
  }, [miner?.pool, miner?.address, snap?.updated]);
  // The dot next to each pool that has a public page: asked once each time the tab opens, never more than once a minute.
  const [poolStatus, setPoolStatusState] = useWarm<Partial<Record<core.PoolStatusKind, core.PoolStatus>>>("pools", {});
  const poolStatusRef = useRef(poolStatus);
  const setPoolStatus = (st: core.PoolStatus) => {
    poolStatusRef.current = { ...poolStatusRef.current, [st.kind]: st };
    setPoolStatusState(poolStatusRef.current);
  };
  useEffect(() => {
    if (net.id === "testnet") return;
    let alive = true;
    const ask = () => {
      for (const p of core.POOL_GUIDE) {
        if (!p.status) continue;
        core.poolStatus(p.status, fetch, netState ?? undefined).then((st) => alive && setPoolStatus(st));
      }
    };
    // The pools are asked once the network is read (their luck needs it); if that read is slow or failed, after a moment anyway, luck left out.
    const wait = netState ? 0 : 4000;
    const t = setTimeout(ask, wait);
    // And again every minute while the tab stays open, whether or not the wallet itself refreshed.
    const every = setInterval(ask, 60_000);
    return () => {
      alive = false;
      clearTimeout(t);
      clearInterval(every);
    };
  }, [net.id, netState === null]);
  // Only for the payout address of this wallet: another address's hashrate says nothing about what this wallet received.
  const yieldInfo = useMemo(() => (income && netState && minerSt && minerSt.hashrate > 0 && miner?.address === address ? core.realYield(income, minerSt.hashrate, netState, minerSt.fee ?? 0) : null), [income, netState, minerSt, miner?.address, address]);

  const exportCsv = () => {
    if (!payouts) return;
    const url = URL.createObjectURL(new Blob([core.payoutsCsv(payouts)], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `keshi-payouts-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <header className="head">
        <h2>Mining</h2>
      </header>
      <div className="card">
        <span className="muted small">Payout address for your pool</span>
        <p className="addr left">{address}</p>
        <button className="btn" onClick={() => copy(address)}>
          {copied ? "Copied" : "Copy payout address"}
        </button>
      </div>
      <NetworkCard net={net} netState={netState} error={netError} />
      <MinerCard miner={miner} state={minerSt} error={minerErr} open={open} hidden={hidden} testnet={net.id === "testnet"} mine={address} />
      <PoolsCard status={poolStatus} following={miner?.pool} open={open} testnet={net.id === "testnet"} hashrate={minerSt?.hashrate} net={netState} hidden={hidden} />
      <div className="row-head">
        <h3>Earnings</h3>
        {stats && stats.allTime > 0n && !hidden && <span className="muted small">All time: {formatPrl(stats.allTime, 2)} PRL</span>}
      </div>
      <div className="seg mini periods" role="tablist" aria-label="Period" onKeyDown={groupKeys}>
        {core.PERIODS.map((p) => (
          <button key={p} role="tab" aria-selected={period === p} tabIndex={rove(period === p)} className={period === p ? "on" : ""} onClick={() => setPeriod(p)}>
            {p}
          </button>
        ))}
      </div>
      <div className="stats">
        <div>
          <span className="muted small">Today</span>
          <strong>{snap ? (hidden ? "•••" : formatPrl(today, 4)) : "—"}</strong>
          <span className="muted small">{snap && price && !hidden ? usd(prlToNumber(today) * price) : "PRL"}</span>
        </div>
        <div>
          <span className="muted small">{periodLabel}</span>
          <strong>{stats ? (hidden ? "•••" : formatPrl(stats.total, stats.total >= 1000_00000000n ? 1 : 4)) : "—"}</strong>
          <span className="muted small">{stats && price && !hidden ? usd(prlToNumber(stats.total) * price) : "PRL"}</span>
        </div>
        <div>
          <span className="muted small">Daily average</span>
          <strong>{stats ? (hidden ? "•••" : formatPrl(stats.perDay, 4)) : "—"}</strong>
          <span className="muted small">{stats && price && !hidden ? usd(prlToNumber(stats.perDay) * price) : "PRL"}</span>
        </div>
      </div>
      {stats && (
        <div className={`bars n${stats.buckets.length > 12 ? "many" : ""}`} style={{ gridTemplateColumns: `repeat(${stats.buckets.length}, 1fr)` }} role="img" aria-label={`Payouts per ${unit}, ${periodLabel.toLowerCase()}`}>
          {stats.buckets.map((d) => (
            <div key={d.start} title={hidden ? undefined : `${formatPrl(d.total, 4)} PRL in ${d.count} payout${d.count === 1 ? "" : "s"}`}>
              <i style={{ height: `${Math.max(2, Number((d.total * 100n) / top))}%` }} className={d.total === 0n ? "zero" : ""} />
              <span>{d.label || "\u00a0"}</span>
            </div>
          ))}
        </div>
      )}
      {snap && snap.historyComplete === false && (
        <p className="muted small" role="status">
          {period === "All" ? "Not all time: " : ""}the Pearl network's index gave only the most recent part of this address's history, so older payouts are missing here and in the CSV.
        </p>
      )}
      <p className="muted small">
        Counted as income: block rewards and every payment that reached your payout address{returns.length > 0 ? `, except those matching your ${returns.length} bridge return${returns.length === 1 ? "" : "s"}` : ""}. A payment from anywhere else to that address counts too.
      </p>
      {stats && period !== "7D" && (
        <p className="muted small">
          One bar per {unit}.{" "}
          {stats.total > 0n && price && !hidden
            ? `Worth ${usd(prlToNumber(stats.total) * price)} at today's price${stats.thenUsd !== undefined ? `, ${usd(stats.thenUsd)} at the price of each payout${stats.unpriced ? ` (${stats.unpriced} older payout${stats.unpriced === 1 ? "" : "s"} before the price history, not counted there)` : ""}` : ""}.`
            : ""}
        </p>
      )}
      <div className="card">
        {yieldInfo && !hidden ? (
          <>
            <div className="row-head tight">
              <b>Payouts vs. today's estimate, last 7 days</b>
              <span className={`small ${yieldInfo.ratio >= 0.85 ? "tone-up" : yieldInfo.ratio >= 0.6 ? "" : "tone-down"}`}>{Math.round(Math.min(9.99, yieldInfo.ratio) * 100)}%</span>
            </div>
            <div className="yield-meter">
              <i style={{ width: `${Math.min(100, yieldInfo.ratio * 100)}%` }} />
            </div>
            <span className="muted small">
              {formatPrl(yieldInfo.received, 2)} PRL received; about {formatPrl(yieldInfo.expected, 2)} expected for {core.formatHashrate(minerSt!.hashrate)} on today's network.
            </span>
          </>
        ) : (
          <span className="muted small">{miner ? "The comparison appears once your pool reports a hashrate and the network is read." : "Follow your miner above to compare what you receive with what your hashrate should earn."}</span>
        )}
        <button className="btn" onClick={() => open({ kind: "calc" })}>
          Profit calculator
        </button>
      </div>
      {coins >= 20 && (
        <div className="card">
          <p>
            Your balance is split across {coins} separate payouts. Combining them into one makes future payments smaller and cheaper.
            {combineFee ? ` Keshi fee: ${combineFee.label}, never more than ${formatPrl(combineFee.cap)} PRL.` : ""}
          </p>
          <button className="btn" onClick={() => open({ kind: "send", to: snap!.receive.address, max: true, title: "Combine payouts", combine: true })}>
            Combine payouts
          </button>
        </div>
      )}
      <div className="row-head">
        <h3>Payouts</h3>
        {payouts && payouts.length > 0 && (
          <button className="link" onClick={exportCsv}>
            Export CSV
          </button>
        )}
      </div>
      <ActivityList items={payouts?.slice(0, 40) ?? null} prices={{ prl: price }} hidden={hidden} open={open} empty="No payouts yet. Paste the address above into your mining pool as the payout address." />
    </>
  );
}

/** The Pearl network at a glance: price, hashrate, difficulty and block time, read from the wallet's own indexer. */
function NetworkCard({ net, netState, error }: { net: core.Network; netState: core.NetworkState | null; error?: string }) {
  const n = netState;
  const trend = n ? core.monthlyGrowth(n) : undefined;
  const weekly = n ? core.weeklyGrowth(n) : undefined;
  const blockTotal = n ? Math.round(n.blockSeconds) : 0;
  return (
    <>
      <div className="row-head">
        <h3>Pearl network</h3>
        <span className="muted small">{n ? `${net.id === "testnet" ? "testnet · " : ""}block ${n.height.toLocaleString("en-US")}` : error ? "no answer" : "reading…"}</span>
      </div>
      <div className="grid2">
        <div>
          <span className="muted small">Network hashrate</span>
          <strong>{n ? core.formatHashrate(n.hashrate, 2) : "—"}</strong>
          <span className={`small ${weekly !== undefined ? (weekly >= 0 ? "tone-up" : "tone-down") : "muted"}`}>{weekly !== undefined ? `${weekly >= 0 ? "+" : ""}${Math.round(weekly * 100)}% in 7 days` : "last 60 blocks"}</span>
        </div>
        <div>
          <span className="muted small">Difficulty</span>
          <strong>{n ? (n.difficulty >= 1e6 ? `${(n.difficulty / 1e6).toFixed(2)} M` : n.difficulty.toLocaleString("en-US", { maximumFractionDigits: 0 })) : "—"}</strong>
          <span className="small muted">{trend !== undefined ? `about ${trend >= 0 ? "+" : ""}${Math.round(trend * 100)}% a month` : "adjusts every block"}</span>
        </div>
        <div>
          <span className="muted small">Block time</span>
          <strong>{n ? `${Math.floor(blockTotal / 60)} m ${blockTotal % 60} s` : "—"}</strong>
          <span className="small muted">target 3 m 14 s</span>
        </div>
        <div>
          <span className="muted small">Block reward</span>
          <strong>{n ? `${formatPrl(n.subsidy, 0)} PRL` : "—"}</strong>
          <span className="small muted">no halving, slow decay</span>
        </div>
      </div>
    </>
  );
}

/** What the followed pool says about this wallet's miner, or an invitation to follow one. */
function MinerCard({ miner, state, error, open, hidden, testnet, mine }: { miner: MinerWatch | null | undefined; state: core.MinerState | null; error: string; open: (s: Sheet) => void; hidden: boolean; testnet: boolean; mine?: string }) {
  if (testnet || !miner) return null;
  const pool = core.POOLS.find((p) => p.id === miner.pool)!;
  // The followed miner is one for all wallets: when its payout address is not this wallet's, the card says so.
  const other = !!mine && miner.address !== mine;
  const offline = state?.workers.filter((w) => !w.online) ?? [];
  const online = state ? state.workers.length - offline.length : 0;
  return (
    <div className="card">
      <div className="row-head tight">
        <b>{other ? "Watched miner" : "My miner"}</b>
        <span className="muted small">{pool.name}</span>
      </div>
      {other && <p className="muted small">Pays out to {miner.address.slice(0, 10)}…{miner.address.slice(-6)}, not to this wallet: its figures are not this wallet's income.</p>}
      {error ? (
        <p className="hint warn small">{error}</p>
      ) : (
        <div className="row-head tight">
          <span className="hash-big">{state ? core.formatHashrate(state.hashrate) : "···"}</span>
          {state && state.workers.length > 0 && (
            <span className="small">
              <i className={`live-dot ${offline.length ? "off" : ""}`} />
              {online} of {state.workers.length} online
            </span>
          )}
        </div>
      )}
      {state && state.workers.length === 0 && !error && <span className="muted small">The pool has no worker for this address yet. It appears after the first accepted share.</span>}
      {offline.length > 0 && (
        <p className="hint warn small">
          <b>{offline[0]!.name}</b>
          {offline.length > 1 ? ` and ${offline.length - 1} more` : ""} stopped sending work{offline[0]!.lastShare ? ` ${ago(offline[0]!.lastShare)}` : ""}.
        </p>
      )}
      {state?.hashrate24h !== undefined && state.hashrate24h > 0 && <span className="muted small">24 h average: {core.formatHashrate(state.hashrate24h)}</span>}
      {state?.unpaid !== undefined && state.unpaid > 0n && <span className="muted small">Unpaid at the pool: {hidden ? "••••" : `${formatPrl(state.unpaid, 4)} PRL`}</span>}
      {state?.paid !== undefined && state.paid > 0n && <span className="muted small">Paid by the pool so far: {hidden ? "••••" : `${formatPrl(state.paid, 4)} PRL`}</span>}
      <button className="btn" onClick={() => open({ kind: "miner" })}>
        Workers and alerts
      </button>
    </div>
  );
}


/**
 * Every Pearl pool in one place, each with its dot, what it costs, and a Follow button when
 * Keshi can read a miner there.
 */
function PoolsCard({ status, following, open, testnet, hashrate, net, hidden }: { status: Partial<Record<core.PoolStatusKind, core.PoolStatus>>; following?: core.PoolId; open: (s: Sheet) => void; testnet: boolean; hashrate?: number; net?: core.NetworkState | null; hidden?: boolean }) {
  // Every pool in the guide has a public page now, so all are listed alike.
  const main = core.POOL_GUIDE.filter((p) => p.status);
  // The fee an estimate uses: the pool's own figure, read from its page just now. The guide's range is never used as a
  // number: a pool that did not say its fee gets no cost and no PRL/day (second review, November 2026).
  const feeOf = (_p: core.PoolGuide, st?: core.PoolStatus) => (st?.state === "live" ? st.feeRate : undefined);
  // What this hashrate would earn per day at each pool, fee taken: only with a hashrate to compare and the network read.
  const perDay = (p: core.PoolGuide, st?: core.PoolStatus) => {
    const fee = feeOf(p, st);
    return hashrate && hashrate > 0 && net && fee !== undefined ? core.expectedPerDay(hashrate, net, fee) : null;
  };
  const cost = (p: core.PoolGuide, st?: core.PoolStatus) => {
    const fee = feeOf(p, st);
    return st?.state === "live" && fee !== undefined ? core.realCost(fee, p.scheme, st.luck) : null;
  };
  const dot = (st: core.PoolStatus | undefined) => (
    <span
      className={`live-dot${st?.state === "live" ? "" : " unknown"}`}
      role="img"
      aria-label={st?.state === "live" ? "answering" : st?.state === "no-answer" ? "no answer" : st?.state === "coming" ? "not open yet" : "checking"}
      title={st?.state === "live" ? "The pool answered just now" : st?.state === "no-answer" ? "No answer from the pool's page" : st?.state === "coming" ? "Not open yet" : "Checking…"}
    />
  );
  return (
    <div className="card">
      <div className="row-head tight">
        <b>Pools</b>
        <span className="muted small">fees as each pool publishes them</span>
      </div>
      {!following && !testnet && <span className="muted small">Tap Follow on your pool to see your workers and get a notification when one stops. Only your payout address is sent, no account.</span>}
      {testnet && <span className="muted small">Pools pay on Pearl mainnet: switch to mainnet in Settings to follow a miner.</span>}
      <ul className="list plain gpus pools">
        {main.map((p) => {
          const st = status[p.status!];
          const soon = p.soon || st?.state === "coming";
          return (
            <li key={p.name}>
              <span className="main">
                <span>
                  {dot(st)}
                  {p.name}
                  {soon && <small className="muted"> · coming</small>}
                </span>
                <small>
                  {st?.fee ?? p.fee} · {p.scheme}
                  {st?.detail ? ` · ${st.detail}` : p.note ? ` · ${p.note}` : ""}
                </small>
                {(() => {
                  const c = cost(p, st);
                  const d = perDay(p, st);
                  if (!c && !d) return null;
                  return (
                    <small className="pool-figures">
                      {c ? (
                        <span title={c.luckPct !== undefined ? `The pool's fee, plus how its luck ran for everyone over the last ${st?.luck ? Math.round(st.luck.hours) : 0} h (${c.luckPct.toFixed(0)}% of the expected blocks found). A past, pool-wide figure, not a charge and not a promise.` : "PPS pays per share: the pool bears the luck, you pay the fee"}>
                          Cost after luck {c.pct.toFixed(1)}%{c.luckPct !== undefined ? ` (luck ${c.luckPct.toFixed(0)}% over ${st?.luck ? Math.round(st.luck.hours / 24) || 1 : 0} d)` : ""}
                        </span>
                      ) : st?.state === "live" && /PPLNS|PROP/i.test(p.scheme) && !/^PPS/i.test(p.scheme) ? (
                        <span title="No luck figure yet: the pool publishes no blocks, or too few to count">Cost after luck —</span>
                      ) : null}
                      {d !== null && d > 0n ? <span>{c || (st?.state === "live" && /PPLNS|PROP/i.test(p.scheme) && !/^PPS/i.test(p.scheme)) ? " · " : ""}≈ {hidden ? "•••" : formatPrl(d, 3)} PRL/day for you</span> : null}
                    </small>
                  );
                })()}
              </span>
              {p.id && !testnet && !soon ? (
                <span className="pool-actions">
                  <button className="link" onClick={() => open({ kind: "miner", pool: p.id })}>
                    {following === p.id ? "Following" : "Follow"}
                  </button>
                  {core.POOL_CONNECT.some((c) => c.name === p.name) && (
                    <button className="link" onClick={() => open({ kind: "connect", pool: p.name })}>
                      Connect
                    </button>
                  )}
                </span>
              ) : (
                <a className="link" href={p.site} target="_blank" rel="noreferrer">
                  Website
                </a>
              )}
            </li>
          );
        })}
      </ul>
      <span className="muted small">
        Follow: your workers and alerts inside Keshi, for pools with a public miner page. Connect: the pool's addresses and your username, ready to paste into your miner. Green dot: the pool's page answered Keshi just now; grey: no answer, which can be the pool, the network or this computer.
        {hashrate && hashrate > 0 ? " PRL/day: what your hashrate would earn at each pool on today's network, with the fee the pool reported, luck aside. When a pool has two payout schemes with different fees, the lower one is used: with the other scheme you earn a little less than shown." : ""} Cost after luck: the fee the pool reported, plus how the pool's luck ran for everyone over the last days (PPLNS and PROP pools that publish their blocks); a past figure, not a promise. Shown only for pools that reported their fee just now.
      </span>
    </div>
  );
}

/** The pool's addresses and the username for this wallet, ready to paste into a miner. Nothing is sent anywhere. */
/** Servers shown before More: the nearest ones come first in each pool's list. */
const CONNECT_SERVERS = 4;

function ConnectSheet({ secrets, net, pool, onClose }: Ctx & { pool: string; onClose: () => void }) {
  const own = useMemo(() => core.accountOf(secrets, net).derive(false, 0).address, [secrets, net.id]);
  const [worker, setWorker] = useState("rig01");
  const [copied, copy] = useCopy();
  // Only what a miner needs to start is shown; the rest (farther servers, the command line, the options) waits behind More.
  const [more, setMore] = useState(false);
  const r = core.connectFor(pool, own, worker);
  // Paid in PRL to the Pearl address, or, where the pool offers it, in USDT to the wallet's own Ethereum address.
  const [payout, setPayout] = useState<"prl" | "usdt">("prl");
  const ethAddress = useMemo(() => core.ethAccountOf(secrets).address, [secrets]);
  const usdt = payout === "usdt" && net.id !== "testnet" ? core.connectUsdtFor(pool, ethAddress, worker) : null;
  // The pool's own page, asked once: a dot for the pool, and one per server when the pool says which are up (Peryn does).
  const kind = core.POOL_GUIDE.find((p) => p.name === pool)?.status;
  const [status, setStatus] = useState<core.PoolStatus | null>(null);
  useEffect(() => {
    if (!kind || net.id === "testnet") return;
    let alive = true;
    core.poolStatus(kind).then((st) => alive && setStatus(st));
    return () => {
      alive = false;
    };
  }, [kind, net.id]);
  if (!r)
    return (
      <div className="screen">
        <Header title="Connect" onBack={onClose} />
        <p className="muted">No connection details for this pool yet.</p>
      </div>
    );
  const c = r.connect;
  const user = usdt ? usdt.user : r.user;
  const command = usdt ? usdt.command : r.command;
  const hasWorker = c.user.includes("WORKER") || c.command.includes("WORKER") || !!usdt;
  return (
    <div className="screen">
      <Header title={`Connect to ${c.name}`} onBack={onClose} />
      <div className="body">
        {kind && net.id !== "testnet" && (
          <p className="muted small">
            <i className={`live-dot${status?.state === "live" ? "" : " unknown"}`} />
            {status ? (status.state === "live" ? `${c.name} answered Keshi just now` : status.state === "coming" ? `${c.name} is not open for mining yet` : `${c.name} did not answer: the pool, the network or this computer`) : `Asking ${c.name}…`}
          </p>
        )}
        {c.usdt && net.id !== "testnet" && (
          <div className="card tight">
            <span className="muted small">Get paid in</span>
            <div className="seg">
              <button className={payout === "prl" ? "on" : ""} onClick={() => setPayout("prl")} aria-pressed={payout === "prl"}>
                PEARL
              </button>
              <button className={payout === "usdt" ? "on" : ""} onClick={() => setPayout("usdt")} aria-pressed={payout === "usdt"}>
                USDT on Ethereum
              </button>
            </div>
            {usdt && (
              <>
                <span className="muted small">{c.name} sells the PRL you mine and sends USDT to your Ethereum address in Keshi, every 2 hours from the equivalent of 5 PRL. Keshi holds nothing and takes no fee.</span>
                <details className="explain">
                  <summary>How USDT payouts work</summary>
                  <ul className="muted small bullets">
                    {usdt.notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </details>
              </>
            )}
          </div>
        )}
        {hasWorker && (
          <label className="field">
            <span>Worker name</span>
            <input value={worker} onChange={(e) => setWorker(e.target.value)} maxLength={32} spellCheck={false} placeholder="rig01" />
          </label>
        )}
        <div className="card tight">
          <span className="muted small">Username{c.password ? " · password" : ""}</span>
          <p className="addr left">{user}</p>
          {usdt && <span className="muted small">AE- followed by your Ethereum address in Keshi. Check it before you start: a payment sent to a wrong address cannot be recovered.</span>}
          <div className="row gap">
            <button className="btn" onClick={() => copy(user, "user")}>
              {copied === "user" ? "Copied" : "Copy username"}
            </button>
            {c.password && (
              <button className="btn ghost" onClick={() => copy(c.password!, "pass")} title="Password to put in the miner">
                {copied === "pass" ? "Copied" : `Password: ${c.password}`}
              </button>
            )}
          </div>
        </div>
        <div className="card tight">
          <span className="muted small">Pool address{c.endpoints.length === 1 ? "" : "es"}</span>
          <ul className="list plain gpus endpoints">
            {(more ? c.endpoints : c.endpoints.slice(0, CONNECT_SERVERS)).map((e) => (
              <li key={e.label + e.port}>
                <span className="main">
                  <span>
                    {status?.servers && Object.prototype.hasOwnProperty.call(status.servers, e.host) && <i className={`live-dot ${status.servers[e.host] ? "" : "off"}`} title={status.servers[e.host] ? "Up, as the pool reports" : "Down, as the pool reports"} />}
                    {e.label}
                  </span>
                  <small>
                    {e.host}:{e.port}
                    {e.tlsPort ? (e.tlsPort === e.port ? " · TLS on the same port" : ` · TLS ${e.tlsPort}`) : ""}
                  </small>
                </span>
                <span>
                  <button className="link" onClick={() => copy(`${e.host}:${e.port}`, `ep-${e.host}:${e.port}`)}>
                    {copied === `ep-${e.host}:${e.port}` ? "Copied" : "Copy"}
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {!more && c.endpoints.length > CONNECT_SERVERS && <span className="muted small">{c.endpoints.length - CONNECT_SERVERS} more servers under More</span>}
        </div>
        <div className="row gap">
          <button className="btn ghost" onClick={() => setMore(!more)}>
            {more ? "Less" : "More"}
          </button>
          <a className="btn ghost" href={c.guide} target="_blank" rel="noreferrer">
            Setup guide ↗
          </a>
        </div>
        {more && (
          <>
            <div className="card tight">
              <span className="muted small">{c.miner}, one line to start</span>
              <p className="addr left mono-wrap">{command}</p>
              <button className="btn" onClick={() => copy(command, "cmd")}>
                {copied === "cmd" ? "Copied" : "Copy command"}
              </button>
            </div>
            {c.options && c.options.length > 0 && (
              <ul className="muted small bullets">
                {c.options.map((o) => (
                  <li key={o}>{o}</li>
                ))}
              </ul>
            )}
            <p className="muted small">Addresses as {c.name}'s site lists them. If one has moved, its guide is the reference.</p>
          </>
        )}
      </div>
    </div>
  );
}

/** Choose the pool, see every worker, and turn the offline alert on. */
function MinerSheet({ snap, secrets, net, onClose, preset }: Ctx & { onClose: () => void; preset?: core.PoolId }) {
  const own = useMemo(() => core.accountOf(secrets, net).derive(false, 0).address, [secrets, net.id]);
  const [m, setM] = useState<MinerWatch | null | undefined>(undefined);
  const [pool, setPool] = useState<core.PoolId>(preset ?? "kryptex");
  const [address, setAddress] = useState(own);
  const [state, setState] = useState<core.MinerState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    local.get<MinerWatch>("miner").then((x) => {
      setM(x ?? null);
      if (x) {
        setPool(x.pool);
        setAddress(x.address);
      }
    });
  }, []);
  useEffect(() => {
    if (!m) return;
    let alive = true;
    core
      .minerState(m.pool, m.address)
      .then((st) => alive && setState(st))
      .catch((e) => alive && setError(errText(e)));
    return () => {
      alive = false;
    };
  }, [m?.pool, m?.address]);
  const save = async (next: MinerWatch | null) => {
    if (next) await local.set("miner", next);
    else await local.remove("miner");
    // The alert reads its own unencrypted copy, so that it keeps working while Keshi is locked.
    await syncMinerAlert(next);
    setM(next);
  };
  const connect = async () => {
    const a = address.trim();
    if (!core.isValidAddress(a, net)) return setError(`That is not a valid ${net.hrp}1… address`);
    setBusy(true);
    setError("");
    try {
      const st = await core.minerState(pool, a);
      setState(st);
      await save({ pool, address: a, alert: true, afterMinutes: 10, payout: true });
    } catch (e) {
      // A new miner is unknown to the pool until its first accepted share: follow it anyway.
      if (/never seen|\(404\)/i.test(errText(e))) {
        setState({ pool, address: a, hashrate: 0, workers: [], at: Date.now() });
        await save({ pool, address: a, alert: true, afterMinutes: 10, payout: true });
      } else setError(errText(e));
    }
    setBusy(false);
  };
  const poolInfo = core.POOLS.find((p) => p.id === (m?.pool ?? pool))!;
  return (
    <div className="screen">
      <Header title="My miner" onBack={onClose} />
      <div className="body">
        <div className="seg pools-seg">
          {core.POOLS.map((p) => (
            <button key={p.id} className={(m?.pool ?? pool) === p.id ? "on" : ""} disabled={!!m} onClick={() => setPool(p.id)}>
              {p.name}
            </button>
          ))}
        </div>
        {!m ? (
          <>
            <label className="field">
              <span>
                Payout address at {poolInfo.name} <em>yours by default</em>
              </span>
              <input value={address} spellCheck={false} onChange={(e) => setAddress(e.target.value.replace(/\s/g, ""))} />
            </label>
            <p className="muted small">Keshi asks {poolInfo.name} what it reports for this address: hashrate, workers and unpaid balance. Only the address is sent, and the pool already knows it. No account, no key.</p>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn primary" disabled={busy} onClick={connect}>
              {busy ? "Asking the pool…" : "Follow this miner"}
            </button>
          </>
        ) : (
          <>
            <div className="card">
              <span className="muted small">Watching at {poolInfo.name}</span>
              <p className="addr left">{m.address}</p>
              <a className="link" href={core.poolPage(poolInfo, m.address)} target="_blank" rel="noreferrer">
                Open {poolInfo.name}
              </a>
            </div>
            <div className="row-head">
              <h3>Workers</h3>
              <span className="muted small">{state ? `${state.workers.filter((w) => w.online).length} / ${state.workers.length} online` : error ? "" : "reading…"}</span>
            </div>
            {error && <p className="hint warn small">{error}</p>}
            {state && state.workers.length === 0 && !error && <p className="muted small">No worker yet for this address. It appears after the first accepted share.</p>}
            {state && state.workers.length > 0 && (
              <ul className="list plain workers">
                {[...state.workers]
                  .sort((a, b) => Number(b.online) - Number(a.online) || b.hashrate - a.hashrate)
                  .slice(0, 1000)
                  .map((w, i) => (
                    <li key={`${w.name}#${i}`}>
                      <span className="main">
                        <span>
                          <i className={`live-dot ${w.online ? "" : "off"}`} />
                          <span translate="no">{w.name}</span>
                        </span>
                        {!w.online && <small>{w.lastShare ? `offline, last work ${ago(w.lastShare)}` : "offline"}</small>}
                        {w.online && workerDetail(w) && <small>{workerDetail(w)}</small>}
                      </span>
                      <span className={`amt ${w.online ? "" : "tone-down"}`}>{core.formatHashrate(w.hashrate)}</span>
                    </li>
                  ))}
              </ul>
            )}
            {state && state.workers.length > 1000 && <p className="muted small">The first 1,000 of {state.workers.length.toLocaleString("en-US")} workers are listed; all of them count above and in the alerts.</p>}
            <div className="card">
              <label className="check">
                <input type="checkbox" checked={m.alert} onChange={(e) => save({ ...m, alert: e.target.checked })} />
                <span>
                  <b>Alert me when a worker stops</b>
                  <br />
                  <em className="muted">A Chrome notification, even with Keshi closed or locked, while Chrome is running. The pool is asked every 2 minutes. You are also told when a worker still mines but falls well under its usual hashrate (a card dropped out, a rig throttled). To work while locked, the pool, this payout address and what it reads there (worker names and hashrates) are kept unencrypted on this device.</em>
                </span>
              </label>
              <div className="row-head tight">
                <span className="muted small">Wait before alerting</span>
                <div className="seg mini">
                  {([5, 10, 30] as const).map((n) => (
                    <button key={n} className={m.afterMinutes === n ? "on" : ""} onClick={() => save({ ...m, afterMinutes: n })}>
                      {n} min
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="card">
              <label className="check">
                <input type="checkbox" checked={!!m.payout} onChange={(e) => save({ ...m, payout: e.target.checked })} />
                <span>
                  <b>Alert me when a payment arrives</b>
                  <br />
                  <em className="muted">A Chrome notification when PRL arrives on this address, even with Keshi closed or locked, while Chrome is running. Keshi asks Pearl's public indexer once a minute what this address received; only the address is sent. Any PRL sent to it counts, the pool's payouts included.</em>
                </span>
              </label>
            </div>
            <button className="btn" onClick={() => save(null)}>
              Stop following
            </button>
          </>
        )}
        <details className="explain">
          <summary>What the pool knows</summary>
          <p>A mining pool already knows the payout address it pays. Keshi only reads back what the pool publishes for that address: the hashrate it sees, the workers sending work, and the balance not yet paid. Nothing about your wallet, your other addresses or your keys is sent.</p>
          <p>Offline detection relies on the time of the last accepted share the pool reports. A worker shown offline may still be mining to another pool.</p>
        </details>
      </div>
    </div>
  );
}

/** What the pool adds about a worker, when it says: card, miner version, and the hashrate the pool measured over 1 h and 24 h. */
function workerDetail(w: core.Worker): string {
  const parts: string[] = [];
  if (w.model) parts.push(w.model);
  if (w.version) parts.push(w.version);
  if (w.hashrate1h) parts.push(`1 h ${core.formatHashrate(w.hashrate1h, 0)}`);
  if (w.hashrate24h) parts.push(`24 h ${core.formatHashrate(w.hashrate24h, 0)}`);
  return parts.join(" · ");
}

/** What a hashrate earns on today's network, after electricity, and over the next 30 days as the difficulty grows. */
function CalcSheet({ snap, net, price, onClose }: Ctx & { onClose: () => void }) {
  const [netState, setNetState] = useState<core.NetworkState | null>(null);
  const [gpu, setGpu] = useState<string>("RTX 4090");
  const [count, setCount] = useState("1");
  const first = core.GPU_PRESETS.find((x) => x.name === "RTX 4090")!;
  const [hash, setHash] = useState(core.formatHashrate(first.hashrate, 1).replace(/\.0 /, " "));
  const [watts, setWatts] = useState(String(first.watts));
  const [kwh, setKwh] = useState("0.20");
  const [fee, setFee] = useState("1");
  useEffect(() => {
    core.networkState(net).then(setNetState).catch(() => {});
    local.get<{ kwh: string; fee: string }>("calc").then((c) => {
      if (c?.kwh) setKwh(c.kwh);
      if (c?.fee) setFee(c.fee);
    });
  }, [net.id]);
  const pick = (name: string) => {
    setGpu(name);
    const g = core.GPU_PRESETS.find((x) => x.name === name);
    if (g) {
      setHash(core.formatHashrate(g.hashrate, 1).replace(/\.0 /, " "));
      setWatts(String(g.watts));
    }
  };
  // Every figure typed is bounded: a card cannot do more than 1 EH/s nor draw more than 100 kW, and no price of power is above $100/kWh.
  // A figure that is not a number, or out of all bounds, gives no estimate rather than a wrong one.
  const bounded = (v: number, max: number) => (Number.isFinite(v) && v >= 0 && v <= max ? v : null);
  const numberOrEmpty = (text: string) => (text.trim() === "" ? 0 : Number(text));
  const n = Math.max(1, Math.min(1000, Math.floor(Number(count) || 1)));
  const h1 = bounded(core.parseHashrate(hash) ?? NaN, 1e18);
  const w1 = bounded(numberOrEmpty(watts), 100_000);
  const kwhUsd = bounded(numberOrEmpty(kwh), 100);
  const feePct = bounded(numberOrEmpty(fee), 50);
  const invalid = hash.trim() !== "" && h1 === null ? "hashrate" : w1 === null ? "power" : kwhUsd === null ? "electricity price" : feePct === null ? "fee" : null;
  const h = (h1 ?? 0) * n;
  const w = (w1 ?? 0) * n;
  const poolFee = (feePct ?? 0) / 100;
  const growth = netState ? (core.monthlyGrowth(netState) ?? 0) : 0;
  const est = netState && price && h > 0 && !invalid ? core.estimate(h, w, kwhUsd ?? 0, price, netState, poolFee, growth) : null;
  const saveCosts = () => local.set("calc", { kwh, fee }).catch(() => {});
  return (
    <div className="screen">
      <Header title="Profit calculator" onBack={onClose} />
      <div className="body">
        <div className="two">
          <label className="field">
            <span>Graphics card</span>
            <select value={gpu} onChange={(e) => pick(e.target.value)}>
              {core.GPU_FAMILIES.map((fam) => (
                <optgroup key={fam} label={fam}>
                  {core.GPU_PRESETS.filter((g) => g.family === fam).map((g) => (
                    <option key={g.name} value={g.name}>
                      {g.name}
                      {g.unverified ? " (power estimated)" : ""}
                    </option>
                  ))}
                </optgroup>
              ))}
              <option value="custom">Other / my own figures</option>
            </select>
          </label>
          <label className="field">
            <span>How many</span>
            <input inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/[^\d]/g, ""))} />
          </label>
        </div>
        <div className="two">
          <label className="field">
            <span>
              Hashrate per card <em>as your miner shows it</em>
            </span>
            <input value={hash} onChange={(e) => setHash(e.target.value)} placeholder="293 TH/s" />
          </label>
          <label className="field">
            <span>Power per card</span>
            <input inputMode="decimal" value={watts} onChange={(e) => setWatts(e.target.value.replace(/[^\d.]/g, ""))} placeholder="W" />
          </label>
        </div>
        <div className="two">
          <label className="field">
            <span>Electricity, $ per kWh</span>
            <input inputMode="decimal" value={kwh} onBlur={saveCosts} onChange={(e) => setKwh(e.target.value.replace(/[^\d.]/g, ""))} />
          </label>
          <label className="field">
            <span>Pool fee, %</span>
            <input inputMode="decimal" value={fee} onBlur={saveCosts} onChange={(e) => setFee(e.target.value.replace(/[^\d.]/g, ""))} />
          </label>
        </div>
        {!netState && <p className="muted small">Reading the Pearl network…</p>}
        {netState && !price && <p className="muted small">No PRL price right now: the estimate needs one.</p>}
        {invalid && (
          <p className="error" role="alert">
            The {invalid} is not a number Keshi can use. No estimate until it is.
          </p>
        )}
        {est && (
          <dl className="rows">
            <Row k="PRL per day" v={`${formatPrl(est.prlPerDay, 4)} PRL`} />
            <Row k="Income per day" v={usd(est.incomeUsd)} />
            <Row k="Electricity per day" v={`−${usd(est.powerUsd)} (${Math.round(w)} W)`} />
            <Row k="Net per day" v={<span className={est.netUsd >= 0 ? "tone-up" : "tone-down"}>{usd(est.netUsd)}</span>} />
            <Row k="Next 30 days" v={<span className={est.net30Usd >= 0 ? "tone-up" : "tone-down"}>about {usd(est.net30Usd)}</span>} />
          </dl>
        )}
        {netState && (
          <p className="muted small">
            At today's price{price ? ` (${usd(price)})` : ""} and today's network: {core.formatHashrate(netState.hashrate, 1)}, {formatPrl(netState.subsidy, 0)} PRL per block, one block every {Math.round(netState.blockSeconds)} s.
            {growth > 0 ? ` The difficulty rose about ${Math.round(growth * 100)}% over a month; the 30-day figure assumes it keeps that pace, so each day earns a little less.` : " The 30-day figure assumes the network stays as it is."}
          </p>
        )}
        {netState && price && (
          <details className="explain">
            <summary>Every card, side by side</summary>
            <p className="muted small">Net per day for one card at your electricity price ({usd(kwhUsd ?? 0)}/kWh) and pool fee, on today's network. Figures measured by Pearl Fortune with its own miner in November 2026: the best case, other miners can give less.</p>
            <ul className="list plain gpus">
              {core.GPU_PRESETS.map((g) => {
                const e = core.estimate(g.hashrate, g.watts, kwhUsd ?? 0, price, netState, poolFee, growth);
                return (
                  <li key={g.name}>
                    <span className="main">
                      <span>
                        {g.name}
                        {g.unverified && <small className="muted"> · power estimated</small>}
                      </span>
                      <small>
                        {core.formatHashrate(g.hashrate, 0)} · {g.watts} W · {formatPrl(e.prlPerDay, 2)} PRL/day
                      </small>
                    </span>
                    <span className={`amt ${e.netUsd >= 0 ? "tone-up" : "tone-down"}`}>{(e.netUsd < 0 ? "−" : "") + "$" + Math.abs(e.netUsd).toFixed(2)}</span>
                  </li>
                );
              })}
            </ul>
          </details>
        )}
        <details className="explain">
          <summary>How this is worked out</summary>
          <p>Your share of the network's hashrate, times the blocks found in a day, times the reward of a block, minus the pool's fee. Card figures are those Pearl Fortune measured with its own miner (v2.4.0, November 2026): real hashrates depend on the miner software, the card's settings and its cooling, and are often lower. Prices move; nothing here is a promise.</p>
        </details>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- Settings */

/**
 * Keshi 1.0.3 and earlier could create a quantum-ready address. Pearl retired that design in its own wallet (pearld
 * 1.5.5), so Keshi no longer creates new ones; this finds one made earlier (after restoring the phrase on another
 * device, for example) so its PRL show in the balance and can be spent as usual.
 */
function OldQuantumAddress({ secrets, net }: { secrets: core.Secrets; net: core.Network }) {
  const [state, setState] = useState<"idle" | "looking" | { found: string | null } | { error: string }>("idle");
  // The network shown now: an answer for another network (switched meanwhile) is dropped.
  const current = useRef(net.id);
  current.current = net.id;
  useEffect(() => {
    setState("idle");
    store.quantumAddress(secrets, net).then((p) => p && setState({ found: p.address })).catch(() => {});
  }, [net.id, secrets]);
  const look = () => {
    const asked = net.id;
    setState("looking");
    // Let "Looking…" appear first: building the post-quantum key keeps the wallet busy for a moment.
    setTimeout(async () => {
      try {
        const p = await store.findOldQuantumAddress(secrets, net);
        if (asked === current.current) setState({ found: p?.address ?? null });
      } catch (e) {
        if (asked === current.current) setState({ error: errText(e) });
      }
    }, 50);
  };
  return (
    <li>
      {typeof state === "object" && "found" in state && state.found ? (
        <p className="small muted">Quantum-ready address from an earlier Keshi: {short(state.found)}. Its PRL are in your balance; reopen Keshi if they do not show yet.</p>
      ) : (
        <>
          <button className="plain" disabled={state === "looking"} onClick={look}>
            {state === "looking" ? "Looking…" : "Find a quantum-ready address made with an earlier Keshi"}
          </button>
          {typeof state === "object" && "found" in state && <p className="small muted">None was used with this wallet.</p>}
          {typeof state === "object" && "error" in state && <p className="error" role="alert">{state.error}</p>}
        </>
      )}
    </li>
  );
}

/** Settings > Privacy: the bridge's arrival notification, on unless turned off. */
function BridgeAlertSetting() {
  const [on, setOn] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    store.bridgeAlertOn().then(setOn).catch(() => {});
  }, []);
  const change = async (next: boolean) => {
    setOn(next);
    setError("");
    try {
      await store.setBridgeAlert(next);
    } catch (e) {
      setOn(!next);
      setError(`This could not be saved (${errText(e)}).`);
    }
  };
  return (
    <>
      <label>
        Notify me when a bridge crossing arrives
        <input type="checkbox" checked={on} onChange={(e) => change(e.target.checked)} />
      </label>
      <p className="small muted">
        On by default, and it works with Keshi closed or locked. While a crossing is on its way, Keshi asks PearlBridge about it once a minute. For that, its transaction number (no amount, no address) is kept outside the encrypted storage of this device until it arrives, three days at most. That number is public on the blockchain, where it leads to the amount and the addresses. A notification can be missed (browser closed, notifications turned off): the list on the Bridge screen stays the reference. Turning this off forgets the crossings being watched; turning it back on applies to the crossings you start afterwards.
      </p>
      {error && (
        <p className="hint warn small" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/** Settings: every Ethereum transaction this wallet signed (permissions included), written down before it left. */
function EthJournal({ secrets }: { secrets: core.Secrets }) {
  const [ops, setOps] = useState<store.EthOp[] | null>(null);
  const address = useMemo(() => core.ethAccountOf(secrets).address, [secrets]);
  const load = (e: React.SyntheticEvent<HTMLDetailsElement>) => {
    if (!e.currentTarget.open) return;
    // Shown at once as recorded, then again once the chain has been asked about those still unknown.
    store.ethJournal(address, false).then(setOps).catch(() => setOps([]));
    store.ethJournal(address).then(setOps).catch(() => {});
  };
  return (
    <details className="explain" onToggle={load}>
      <summary>Ethereum transactions sent by this wallet</summary>
      <p className="muted small">Every transaction Keshi signed from your Ethereum address, permissions included, written down before it was sent. "Not confirmed yet" means Keshi does not know: it may still go through, so Keshi signs nothing new from this address until it knows. "Did not go out" is only said after ten minutes in which the network never had it.</p>
      {ops === null ? (
        <p className="muted small">Reading…</p>
      ) : ops.length === 0 ? (
        <p className="muted small">None recorded yet. The record starts with Keshi 1.0.6.</p>
      ) : (
        <ul className="list plain">
          {ops.slice(0, 20).map((o) => (
            <li key={o.hash}>
              <span className="main">
                <span>
                  {/* Records written before 1.0.8 carry the token's former ticker. */}
                  {o.what.replace(/\bwPRL\b/g, "WPEARL")} · {o.chain}
                </span>
                <small>
                  {when(Math.floor(o.at / 1000))} · {o.outcome === "confirmed" ? "Confirmed" : o.outcome === "failed" ? "Refused by the network" : o.outcome === "dropped" ? "Did not go out" : o.outcome === "replaced" ? "Did not go out: another transaction took its place" : "Not confirmed yet"}
                  {o.nonce !== null ? ` · no. ${o.nonce}` : ""}
                </small>
              </span>
              {o.chain === "Ethereum" ? (
                <a href={`https://etherscan.io/tx/${o.hash}`} target="_blank" rel="noreferrer noopener">
                  Etherscan
                </a>
              ) : (
                <small className="muted">{short(o.hash, 6)}</small>
              )}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

function SettingsTab({ secrets, setSecrets, settings, saveSettings, onLock, price }: Ctx & { setSecrets: (s: core.Secrets) => void; saveSettings: (p: Partial<Settings>) => Promise<void>; onLock: () => void }) {
  const [view, setView] = useState<"menu" | "phrase" | "contacts" | "sites" | "twostep" | "wallets">("menu");
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [sites, setSites] = useState<Record<string, Site>>({});
  const [removing, setRemoving] = useState<"exchange" | "bigone" | null>(null);
  const [rmPw, setRmPw] = useState("");
  const [rmError, setRmError] = useState("");
  const [rmBusy, setRmBusy] = useState(false);
  const [copied, copy] = useCopy();
  useEffect(() => {
    local.get<Contact[]>("contacts").then((c) => setContacts(c ?? []));
    local.get<Record<string, Site>>("sites").then((s) => setSites(s ?? {}));
  }, [view]);

  if (removing)
    return (
      <>
        <Header title={`Disconnect ${removing === "bigone" ? "BigONE" : "SafeTrade"}`} onBack={() => setRemoving(null)} />
        <p className="muted">The API key is removed from this device. Enter your wallet password to confirm.</p>
        <label className="field">
          <span>Wallet password</span>
          <input type="password" autoFocus value={rmPw} onChange={(e) => setRmPw(e.target.value)} />
        </label>
        {rmError && <p className="error" role="alert">{rmError}</p>}
        <button
          className="btn primary"
          disabled={!rmPw || rmBusy}
          onClick={async () => {
            setRmBusy(true);
            setRmError("");
            const which = removing;
            try {
              setSecrets(
                await store.saveSecrets((s) => {
                  const next = { ...s };
                  delete next[which];
                  return next;
                }, rmPw),
              );
              setRemoving(null);
              setRmPw("");
            } catch (e) {
              setRmError(errText(e));
            } finally {
              setRmBusy(false);
            }
          }}
        >
          {rmBusy ? "Working…" : "Remove the key"}
        </button>
      </>
    );
  if (view === "phrase") return <ShowPhrase index={settings.wallet ?? 0} onClose={() => setView("menu")} />;
  if (view === "wallets") return <Wallets secrets={secrets} setSecrets={setSecrets} settings={settings} saveSettings={saveSettings} onClose={() => setView("menu")} />;
  if (view === "twostep") return <TwoStep secrets={secrets} setSecrets={setSecrets} onClose={() => setView("menu")} />;
  if (view === "contacts") return <Contacts net={core.networkById(settings.network)} contacts={contacts} onClose={() => setView("menu")} />;
  if (view === "sites")
    return (
      <>
        <Header title="Connected sites" onBack={() => setView("menu")} />
        {Object.keys(sites).length === 0 && <p className="muted pad">No site is connected. Sites can only see your address after you approve them.</p>}
        <ul className="list plain">
          {Object.entries(sites).map(([origin]) => (
            <li key={origin}>
              <span className="main">
                <span>{origin.replace(/^https?:\/\//, "")}</span>
              </span>
              <button
                className="link"
                onClick={async () => {
                  const next = { ...sites };
                  delete next[origin];
                  await local.set("sites", next);
                  setSites(next);
                }}
              >
                Disconnect
              </button>
            </li>
          ))}
        </ul>
      </>
    );

  return (
    <>
      <header className="head">
        <h2>Settings</h2>
      </header>
      <h4 className="group">Your wallet</h4>
      <ul className="menu">
        <li>
          <button onClick={() => setView("wallets")}>
            Wallets <small>{core.walletsOf(secrets).length > 1 ? `${core.walletsOf(secrets).length}, using ${core.walletsOf(secrets)[settings.wallet ?? 0]?.name ?? ""}` : "Import or add a wallet"}</small>
          </button>
        </li>
        <li>
          <button onClick={() => setView("contacts")}>
            Saved addresses <small>{contacts.length || ""}</small>
          </button>
        </li>
        {isExtension && (
          <li>
            <button onClick={() => setView("sites")}>
              Connected sites <small>{Object.keys(sites).length || ""}</small>
            </button>
          </li>
        )}
      </ul>
      <h4 className="group">Security</h4>
      <ul className="menu">
        <li>
          <button onClick={() => setView("phrase")}>{secrets.key ? "Show private key" : "Show recovery phrase"}</button>
        </li>
        <li>
          <button onClick={() => setView("twostep")}>
            Two-step unlock <small>{secrets.totp ? "On" : "Off"}</small>
          </button>
        </li>
        <li>
          <label>
            Lock automatically after
            <select value={settings.autoLockMinutes} onChange={(e) => saveSettings({ autoLockMinutes: Number(e.target.value) }).then(() => store.remember(secrets))}>
              {[5, 15, 60, 240].map((m) => (
                <option key={m} value={m}>
                  {m < 60 ? `${m} minutes` : `${m / 60} hour${m > 60 ? "s" : ""}`}
                </option>
              ))}
            </select>
          </label>
        </li>
        <li>
          <button className="plain" onClick={onLock}>Lock wallet now</button>
        </li>
      </ul>
      <h4 className="group">Display</h4>
      <ul className="menu">
        <li>
          <label>
            Appearance
            <select value={settings.theme} onChange={(e) => saveSettings({ theme: e.target.value as Settings["theme"] })}>
              <option value="system">Same as device</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </label>
        </li>
        <li>
          <LanguageSetting settings={settings} saveSettings={saveSettings} />
        </li>
        <li>
          <label>
            Hide amounts
            <input type="checkbox" checked={settings.hideBalance} onChange={(e) => saveSettings({ hideBalance: e.target.checked })} />
          </label>
          <p className="small muted">Hides your balances on the home screen and in Mining, the amounts of your past crossings in Bridge, and the amounts in notifications. A payment, a quote or a swap you are about to confirm always shows its amounts.</p>
        </li>
      </ul>
      {settings.network === "mainnet" && (
        <>
          <h4 className="group">Alerts</h4>
          <ul className="menu">
            <li>
              <PriceAlertSetting price={price} />
            </li>
          </ul>
        </>
      )}
      <h4 className="group">Privacy</h4>
      {/* Counting and the lookups that show the wallet are two things (1.0.8), said before either is set. */}
      <p className="small muted privacy-note">
        Two separate things. Counting, below, is the only signal Keshi itself receives, and only if you said yes. Showing your wallet is something else: Keshi reads your public addresses from public servers (the Pearl network's index for PRL; Ethereum nodes and the Blockscout explorer for Ethereum), and each server sees your IP address and the address asked about. Counting does not change that; the Ethereum switch below limits the Ethereum part.
      </p>
      <ul className="menu">
        <li>
          <CountingSetting />
        </li>
        <li>
          <label>
            Check Ethereum automatically
            <input type="checkbox" checked={settings.ethereum} onChange={(e) => saveSettings({ ethereum: e.target.checked })} />
          </label>
          <p className="small muted">On by default, so ETH and WPEARL show on the home screen. When on, the home screen and Activity read your Ethereum address through public servers (Ethereum nodes and Blockscout), which see your IP address. Turn it off to read Ethereum only while Swap, Bridge, Buy with USDT or Receive ETH is open. Once off, it stays off until you turn it back on.</p>
        </li>
        <li>
          <BridgeAlertSetting />
        </li>
        <li>
          <label>
            Send swaps privately
            <input type="checkbox" checked={settings.privateSend !== false} onChange={(e) => saveSettings({ privateSend: e.target.checked })} />
          </label>
          <p className="small muted">On by default. Swaps on Ethereum go through Flashbots Protect instead of the public waiting room, so bots cannot see a swap coming and trade around it. A swap that would fail is not included and costs nothing. If Flashbots does not answer, the swap is not sent and you can try again. Plain sends and bridge returns go out the usual way.</p>
        </li>
      </ul>
      <EthJournal secrets={secrets} />
      <details className="explain">
        <summary>Terms of use</summary>
        <TermsList />
        <p className="muted small">Questions: contact@keshiwallet.com</p>
      </details>
      <h4 className="group">Advanced</h4>
      <ul className="menu">
        <li>
          <label>
            Network
            <select value={settings.network} onChange={(e) => saveSettings({ network: e.target.value as Settings["network"] })}>
              <option value="mainnet">Pearl mainnet</option>
              <option value="testnet">Testnet (practice coins)</option>
            </select>
          </label>
        </li>
        {!secrets.key && <OldQuantumAddress secrets={secrets} net={core.networkById(settings.network)} />}
        {(["exchange", "bigone"] as const).map(
          (k) =>
            secrets[k] && (
              <li key={k}>
                <button
                  className="plain"
                  onClick={() => setRemoving(k)}
                >
                  Disconnect {k === "bigone" ? "BigONE" : "SafeTrade"}
                </button>
              </li>
            ),
        )}
      </ul>
      <h4 className="group">Support</h4>
      <ul className="menu">
        <li>
          <button className="plain" onClick={() => copy(SUPPORT_EMAIL, "support")}>
            Support address <small>{copied === "support" ? "Copied" : SUPPORT_EMAIL}</small>
          </button>
        </li>
      </ul>
      <p className="muted small pad">
        Something not working, or an idea to make Keshi better? Write to us. Keshi will never ask for your recovery phrase, private key or password: never send them to anyone.
      </p>
      <p className="muted small pad">Keshi {KESHI_VERSION}. Made for the Pearl community.</p>
    </>
  );
}

function Wallets({ secrets, setSecrets, settings, saveSettings, onClose }: { secrets: core.Secrets; setSecrets: (s: core.Secrets) => void; settings: Settings; saveSettings: (p: Partial<Settings>) => Promise<void>; onClose: () => void }) {
  const net = core.networkById(settings.network);
  const list = core.walletsOf(secrets);
  const active = Math.min(settings.wallet ?? 0, list.length - 1);
  const [mode, setMode] = useState<"phrase" | "key" | "new" | "account" | "remove" | null>(null);
  const [notice, setNotice] = useState("");
  const [renaming, setRenaming] = useState<number | null>(null);
  const [newName, setNewName] = useState("");
  const rename = async () => {
    if (renaming === null) return;
    setError("");
    try {
      setSecrets(await store.renameWallet(secrets, renaming, newName));
      setRenaming(null);
    } catch (e) {
      setError(errText(e));
    }
  };
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState("");
  const [createdChecked, setCreatedChecked] = useState(false);
  // A new wallet is written down and checked BEFORE it is saved, like the first one: nothing is kept if the window closes meanwhile.
  const [createdStep, setCreatedStep] = useState<"words" | "check" | "password">("words");
  const [createdSaved, setCreatedSaved] = useState(false);
  const [createdAnswers, setCreatedAnswers] = useState<Record<number, string>>({});
  const createdQuiz = useMemo(() => {
    const n = created ? created.split(" ").length : 0;
    const picks = new Set<number>();
    if (n) {
      const rnd = new Uint32Array(8);
      crypto.getRandomValues(rnd);
      for (const r of rnd) if (picks.size < 3) picks.add(r % n);
    }
    return [...picks].sort((a, b) => a - b);
  }, [created]);
  const address = (i: number) => {
    try {
      return short(core.accountOf(core.selectWallet(secrets, i), net).derive(false, 0).address, 6);
    } catch {
      return "";
    }
  };

  const add = async () => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const label = name.trim() || `Wallet ${list.length + 1}`;
      let entry: core.WalletEntry | core.WalletEntry[];
      let fresh = "";
      let note = "";
      if (mode === "key") entry = { name: label, key: Array.from(core.parsePrivateKey(text), (b) => b.toString(16).padStart(2, "0")).join("") };
      else if (mode === "phrase") {
        if (!core.isValidPhrase(text)) throw new Error("That recovery phrase is not valid. Check the spelling and the order of the words.");
        // Accounts this phrase already used elsewhere come along, so that their funds show up too.
        const { entries, found } = await store.phraseEntries(label, text, true);
        entry = entries;
        if (found === null) note = "Keshi could not check whether this phrase has other accounts in use. You can add them from this screen.";
        else if (found.length) note = `Also added ${found.length === 1 ? "account" : "accounts"} ${found.map((a) => a + 1).join(", ")} of this phrase: ${found.length === 1 ? "it was" : "they were"} used before.`;
      } else {
        // Random enough to be this user's alone; a used one (never seen in practice) is thrown away.
        let tries = 0;
        let unused: boolean | null = null;
        do {
          fresh = core.newPhrase(24);
          unused = await core.phraseIsUnused(fresh);
        } while (unused === false && ++tries < 5);
        if (unused === false) throw new Error("Keshi could not make a fresh wallet. Try again.");
        setCreatedChecked(unused === true);
        setCreatedStep("words");
        setCreatedSaved(false);
        setCreatedAnswers({});
        setCreated(fresh); // shown, checked, then saved by saveCreated
        return;
      }
      const next = await store.importWallet(secrets, entry, pw);
      setSecrets(next);
      // The wallet just imported is put in use: with its accounts, the first one.
      await saveSettings({ wallet: list.length });
      setText("");
      setPw("");
      setName("");
      setMode(null);
      setNotice(note);
      void fresh;
    } catch (e) {
      setError(errText(e) === "Wrong password" ? "Wrong wallet password" : errText(e));
    } finally {
      setBusy(false);
    }
  };

  /** The last step of a new wallet: its words were written down and checked, now it is saved and put in use. */
  const saveCreated = async () => {
    setError("");
    setBusy(true);
    try {
      const label = name.trim() || `Wallet ${list.length + 1}`;
      const next = await store.importWallet(secrets, { name: label, phrase: created, derivation: "pearl" }, pw, "created");
      setSecrets(next);
      await saveSettings({ wallet: list.length });
      setPw("");
      setName("");
      setMode(null);
      setCreated("");
      setNotice(`${label} was created and is in use.`);
    } catch (e) {
      setError(errText(e) === "Wrong password" ? "Wrong wallet password" : errText(e));
    } finally {
      setBusy(false);
    }
  };

  const nextAccount = (() => {
    try {
      return core.nextAccountNumber(secrets, active);
    } catch {
      return null; // a private-key wallet has no other account
    }
  })();

  const addAccount = async () => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const next = await store.addAccount(secrets, active, pw);
      setSecrets(next);
      await saveSettings({ wallet: core.walletsOf(next).length - 1 });
      setPw("");
      setMode(null);
    } catch (e) {
      setError(errText(e) === "Wrong password" ? "Wrong wallet password" : errText(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const gone = list[active]!.name;
      const next = await store.removeWallet(active, pw);
      setSecrets(next);
      await saveSettings({ wallet: 0 });
      setPw("");
      setMode(null);
      setNotice(`${gone} was removed from Keshi.`);
    } catch (e) {
      setError(errText(e) === "Wrong password" ? "Wrong wallet password" : errText(e));
    } finally {
      setBusy(false);
    }
  };

  if (created && createdStep === "words")
    return (
      <>
        <Header title="Your new recovery phrase" onBack={() => setCreated("")} />
        <p className="muted">Write these 24 words on paper, in order. They are the only way to get this wallet back. It is not saved yet: Keshi saves it after you have checked your copy.</p>
        <ol className="words">
          {created.split(" ").map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ol>
        {createdChecked && <p className="fresh small">Checked on the Pearl network: no payment was found on this wallet's first addresses. Its words were made on this device and nowhere else.</p>}
        <label className="check">
          <input type="checkbox" checked={createdSaved} onChange={(e) => setCreatedSaved(e.target.checked)} />
          <span>I wrote the words down and stored them somewhere safe</span>
        </label>
        <button className="btn primary" disabled={!createdSaved} onClick={() => setCreatedStep("check")}>
          Continue
        </button>
      </>
    );
  if (created && createdStep === "check") {
    const words = created.split(" ");
    const ok = createdQuiz.every((i) => (createdAnswers[i] ?? "").trim().toLowerCase() === words[i]);
    return (
      <>
        <Header title="Check your copy" onBack={() => setCreatedStep("words")} />
        <p className="muted">Type these three words from your paper copy.</p>
        {createdQuiz.map((i) => (
          <label className="field" key={i}>
            <span>Word {i + 1}</span>
            <input autoComplete="off" spellCheck={false} value={createdAnswers[i] ?? ""} onChange={(e) => setCreatedAnswers({ ...createdAnswers, [i]: e.target.value })} />
          </label>
        ))}
        <button className="btn primary" disabled={!ok} onClick={() => setCreatedStep("password")}>
          Continue
        </button>
      </>
    );
  }
  if (created && createdStep === "password")
    return (
      <>
        <Header title="Save the new wallet" onBack={() => setCreatedStep("check")} />
        <p className="muted">Your copy is checked. Enter your Keshi password to add this wallet to your vault.</p>
        <label className="field">
          <span>Wallet password</span>
          <input type="password" value={pw} autoFocus onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveCreated()} />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary" disabled={busy || !pw} onClick={saveCreated}>
          {busy ? "Saving…" : "Save wallet"}
        </button>
      </>
    );

  return (
    <>
      <Header title="Wallets" onBack={onClose} />
      <ul className="list wallets">
        {list.map((w, i) =>
          renaming === i ? (
            <li key={i} className="renaming">
              <input
                value={newName}
                maxLength={24}
                autoFocus
                aria-label="Wallet name"
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void rename();
                  if (e.key === "Escape") setRenaming(null);
                }}
              />
              <button className="btn primary small" disabled={!newName.trim()} onClick={rename}>
                Save
              </button>
              <button className="link" onClick={() => setRenaming(null)}>
                Cancel
              </button>
            </li>
          ) : (
            <li key={i} className="with-action">
              <button onClick={() => saveSettings({ wallet: i })} aria-pressed={i === active}>
                <span className={`dot ${i === active ? "in" : "out"}`} aria-hidden="true" />
                <span className="main">
                  <span translate="no">{w.name}</span>
                  <small>
                    {address(i)}, {w.key ? "private key" : core.accountNumber(w) > 0 ? `account ${core.accountNumber(w) + 1}` : "recovery phrase"}
                    {i === active ? " · In use" : ""}
                  </small>
                </span>
              </button>
              <button
                className="link rename"
                aria-label={`Rename ${w.name}`}
                onClick={() => {
                  setError("");
                  setNewName(w.name);
                  setRenaming(i);
                }}
              >
                Rename
              </button>
            </li>
          ),
        )}
      </ul>
      {notice && <p className="fresh small">{notice}</p>}
      <div className="wallet-actions">
        {nextAccount !== null && (
          <button className="link" onClick={() => { setError(""); setMode(mode === "account" ? null : "account"); }}>
            Add an account to {core.phraseName(secrets, active)}
          </button>
        )}
        {list.length > 1 && (
          <button className="link" onClick={() => { setError(""); setMode(mode === "remove" ? null : "remove"); }}>
            Remove {list[active]!.name}
          </button>
        )}
      </div>
      {mode === "account" && nextAccount !== null && (
        <div className="card stack">
          <p className="muted small">
            A recovery phrase holds many accounts, each with its own addresses, history and Ethereum address. This adds account {nextAccount + 1} of the phrase of {core.phraseName(secrets, active)}, numbered the standard way, so
            another wallet restoring the same phrase finds it under the same number. It can be renamed afterwards.
          </p>
          <label className="field">
            <span>Wallet password</span>
            <input type="password" value={pw} autoFocus onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addAccount()} />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn primary" disabled={busy || !pw} onClick={addAccount}>
            {busy ? "Saving…" : `Add account ${nextAccount + 1}`}
          </button>
        </div>
      )}
      {mode === "remove" && list.length > 1 && (
        <div className="card stack">
          {core.phraseKeptElsewhere(secrets, active) ? (
            <p className="muted small">
              {list[active]!.name} will leave this list. Its recovery phrase stays in Keshi with its other accounts, so this account can be added again later. Nothing moves on the
              network.
            </p>
          ) : (
            <p className="muted small">
              Keshi will forget {list[active]!.name} on this device, and disconnect the sites it was connected to. Nothing moves on the network: the funds stay on its addresses, and only
              its {list[active]!.key ? "private key" : "recovery phrase"} can bring them back. Make sure you have it written down before you continue.
            </p>
          )}
          <label className="field">
            <span>Wallet password</span>
            <input type="password" value={pw} autoFocus onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && remove()} />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn primary" disabled={busy || !pw} onClick={remove}>
            {busy ? "Removing…" : `Remove ${list[active]!.name}`}
          </button>
        </div>
      )}
      <h3>Import a wallet</h3>
      <div className="seg">
        <button className={mode === "phrase" ? "on" : ""} onClick={() => setMode("phrase")}>
          Recovery phrase
        </button>
        <button className={mode === "key" ? "on" : ""} onClick={() => setMode("key")}>
          Private key
        </button>
        <button className={mode === "new" ? "on" : ""} onClick={() => setMode("new")}>
          New wallet
        </button>
      </div>
      {mode && mode !== "account" && mode !== "remove" && (
        <>
          <label className="field">
            <span>Name</span>
            <input value={name} placeholder={`Wallet ${list.length + 1}`} onChange={(e) => setName(e.target.value)} />
          </label>
          {mode !== "new" && (
            <label className="field">
              <span>{mode === "phrase" ? "12 or 24 word recovery phrase" : "Private key (64 hex characters or WIF)"}</span>
              <textarea rows={mode === "phrase" ? 4 : 2} autoComplete="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
            </label>
          )}
          {mode === "key" && <p className="muted small">A private-key wallet has a single address. Keep the key somewhere safe: Keshi cannot recover it.</p>}
          {mode === "new" && <p className="muted small">Keshi shows the new words first, checks your copy, then asks your password to save the wallet.</p>}
          {mode !== "new" && (
            <label className="field">
              <span>Wallet password</span>
              <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
            </label>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn primary" disabled={busy || (mode !== "new" && (!pw || !text.trim()))} onClick={add}>
            {busy ? (mode === "new" ? "Making…" : "Saving…") : mode === "new" ? "Create wallet" : "Import wallet"}
          </button>
        </>
      )}
    </>
  );
}

function ShowPhrase({ index, onClose }: { index: number; onClose: () => void }) {
  const [keyText, setKeyText] = useState("");
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [phrase, setPhrase] = useState("");
  const [account, setAccount] = useState(0);
  const [error, setError] = useState("");
  const reveal = async () => {
    try {
      // Same wrong-password delay as the unlock screen: this screen must not allow guessing the password either.
      const s = await store.revealSecrets(pw, code);
      const w = core.selectWallet(s, index);
      if (w.key) setKeyText(w.key);
      else setPhrase(w.phrase);
      setAccount(core.accountNumber(w));
      // Do not leave secrets on screen: hide them again after a minute.
      setTimeout(() => {
        setKeyText("");
        setPhrase("");
        setPw("");
      }, 60_000);
    } catch (e) {
      setError(errText(e));
    }
  };
  return (
    <>
      <Header title={keyText ? "Private key" : "Recovery phrase"} onBack={onClose} />
      {keyText ? (
        <p className="addr left">{keyText}</p>
      ) : !phrase ? (
        <>
          <p className="muted">Make sure nobody can see your screen. Keshi support will never ask for these words.</p>
          <label className="field">
            <span>Wallet password</span>
            <input type="password" value={pw} autoFocus onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && reveal()} />
          </label>
          {error && (error === store.CODE_NEEDED || error === "Wrong code" || code) && (
            <label className="field">
              <span>Code from your authenticator app</span>
              <input inputMode="numeric" placeholder="000000" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === "Enter" && reveal()} />
            </label>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn primary" disabled={!pw} onClick={reveal}>
            Show phrase
          </button>
        </>
      ) : (
        <>
          {account > 0 && <p className="muted small">This wallet is account {account + 1} of these words. The words are the same for every account of the phrase; the account number is what tells them apart.</p>}
          <ol className="words">
            {phrase.split(" ").map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ol>
        </>
      )}
    </>
  );
}

function TwoStep({ secrets, setSecrets, onClose }: { secrets: core.Secrets; setSecrets: (s: core.Secrets) => void; onClose: () => void }) {
  const on = !!secrets.totp;
  const [secret] = useState(() => core.newTotpSecret());
  const [svg, setSvg] = useState("");
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, copy] = useCopy();
  useEffect(() => {
    if (!on) QRCode.toString(core.totpUri(secret), { type: "svg", margin: 0, errorCorrectionLevel: "M" }).then(setSvg);
  }, [on, secret]);
  const save = async () => {
    setError("");
    const active = on ? secrets.totp! : secret;
    if (!core.verifyTotp(active, code)) return setError("That code is not right. Check the app and try again.");
    setBusy(true);
    try {
      setSecrets(
        await store.saveSecrets((s) => {
          const next = { ...s };
          if (on) delete next.totp;
          else next.totp = secret;
          return next;
        }, pw),
      );
      onClose();
    } catch (e) {
      setError(errText(e) === "Wrong password" ? "Wrong wallet password" : errText(e));
      setBusy(false);
    }
  };
  return (
    <>
      <Header title="Two-step unlock" onBack={onClose} />
      {on ? (
        <p className="muted">Two-step unlock is on. To turn it off, enter a code from your authenticator app and your wallet password.</p>
      ) : (
        <>
          <p className="muted">
            Keshi will ask for a 6-digit code from an authenticator app (Google Authenticator, Authy, 1Password) each time you unlock or show your recovery phrase.
          </p>
          <QrImage svg={svg} />
          <p className="muted small">Cannot scan? Type this setup key into the app:</p>
          <p className="addr setup-key">{secret.replace(/(.{4})/g, "$1 ").trim()}</p>
          <button className="link" onClick={() => copy(secret, secret, true)}>
            {copied ? "Copied (cleared from the clipboard after 30 s)" : "Copy the setup key"}
          </button>
          <p className="muted small">
            If you lose the authenticator, restore the wallet with your recovery phrase. This is an extra check at the door, not a second key: it stops someone who knows your password from opening Keshi on this device through its screens. It does not protect a copy of your browser files whose password is known, nor against malware, and your recovery phrase remains the master key.
          </p>
        </>
      )}
      <label className="field">
        <span>6-digit code</span>
        <input inputMode="numeric" placeholder="000000" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} />
      </label>
      <label className="field">
        <span>Wallet password</span>
        <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy || !pw || code.replace(/\s/g, "").length < 6} onClick={save}>
        {busy ? "Saving…" : on ? "Turn off two-step unlock" : "Turn on two-step unlock"}
      </button>
    </>
  );
}

function Contacts({ net, contacts, onClose }: { net: core.Network; contacts: Contact[]; onClose: () => void }) {
  const [list, setList] = useState(contacts);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [error, setError] = useState("");
  useEffect(() => setList(contacts), [contacts]);
  const save = async (next: Contact[]) => {
    setList(next);
    await local.set("contacts", next);
  };
  const add = () => {
    if (!name.trim()) return setError("Give the contact a name");
    if (!core.isValidAddress(address.trim(), net)) return setError(`That is not a valid ${net.hrp}1… address`);
    setError("");
    save([...list, { name: name.trim(), address: address.trim() }]);
    setName("");
    setAddress("");
  };
  return (
    <>
      <Header title="Saved addresses" onBack={onClose} />
      <p className="muted small">People you pay often. They appear as shortcuts when you send.</p>
      <ul className="list plain">
        {list.map((c) => (
          <li key={c.address}>
            <span className="main">
              <span translate="no">{c.name}</span>
              <small>{short(c.address, 10)}</small>
            </span>
            <button className="link" onClick={() => save(list.filter((x) => x.address !== c.address))}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <label className="field">
        <span>Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>Address</span>
        <input value={address} spellCheck={false} placeholder={`${net.hrp}1…`} onChange={(e) => setAddress(e.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn" onClick={add}>
        Add contact
      </button>
    </>
  );
}

/* -------------------------------------------------- Site approval window */

/** Make invisible and direction-changing characters show, so a message cannot hide text. */
const visible = (text: string): string => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

function Approve({ id, secrets, settings }: { id: string; secrets: core.Secrets; settings: Settings }) {
  const net = core.networkById(settings.network);
  const [req, setReq] = useState<DappRequest | null | undefined>(undefined);
  const [snap, setSnap] = useState<core.Snapshot | null>(null);
  const [planned, setPlanned] = useState<core.Plan | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const answered = useRef(false);
  const account = useMemo(() => core.accountOf(secrets, net), [secrets, net.id]);
  const me = useMemo(() => account.derive(false, 0), [account]);

  const [known, setKnown] = useState<string[]>([]);
  const [ack, setAck] = useState(false);
  // The buttons wake up a moment after the window appears, so a click meant for the page cannot land on them.
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setArmed(true), 900);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!/^[0-9a-f-]{36}$/.test(id)) return setReq(null);
    session.get<DappRequest>("req:" + id).then((r) => setReq(r && typeof r.origin === "string" ? r : null));
  }, [id]);

  useEffect(() => {
    if (req?.method !== "sendPayment") return;
    (async () => {
      try {
        const s = await store.refresh(secrets, net);
        setSnap(s);
        store.knownAddresses(s).then(setKnown);
        const amount = parsePrl(String(req.params.amount));
        if (amount === null) throw new Error("The site asked for an invalid amount");
        setPlanned(core.plan(s, net, req.params.to, amount, await new core.Indexer(net).feeRate(3), core.serviceFor(net, "send")));
      } catch (e) {
        setError(errText(e));
      }
    })();
  }, [req]);

  const answer = async (result?: unknown, err?: string) => {
    if (!req || answered.current) return;
    answered.current = true;
    // Answer first, then forget: if this window dies in between, the background still rejects for it.
    if (isExtension) await chrome.tabs.sendMessage(req.tabId, { keshi: "response", id: req.pageId, origin: req.origin, result, error: err }).catch(() => {});
    // A refused connection: the same site may not ask again for a minute.
    if (err && req.method === "connect") await session.set("cool:" + req.origin, Date.now() + 60_000);
    await session.remove("req:" + req.id);
    window.close();
  };

  const approve = async () => {
    if (!req) return;
    setBusy(true);
    setError("");
    try {
      // The wallet may have locked itself while this window was open.
      if (!(await store.stillUnlocked())) throw new Error("Keshi is locked. Close this window, unlock Keshi and ask the site again.");
      // The site may have been told "no" already (window reopened, request expired).
      if (Date.now() - req.at > 10 * 60_000 || !(await session.get("req:" + req.id))) throw new Error("This request has expired. Close this window and ask the site again.");
      if (req.method !== "connect") {
        // Only the wallet the site was connected to may answer it, and only while the site is still connected.
        const sites = (await local.get<Record<string, Site>>("sites")) ?? {};
        const site = siteGrantFor(Object.prototype.hasOwnProperty.call(sites, req.origin) ? sites[req.origin] : undefined, await getSettings());
        if (!site) throw new Error("This site is no longer connected on this wallet and network. Close this window and connect the site again.");
        if (site.address !== me.address) throw new Error("This site is connected to another of your wallets. Switch to that wallet in Keshi, then ask the site again.");
      }
      if (req.method === "connect") {
        const publicKey = Array.from(me.pubkey, (b) => b.toString(16).padStart(2, "0")).join("");
        const sites = (await local.get<Record<string, Site>>("sites")) ?? {};
        const current = await getSettings();
        sites[req.origin] = { address: me.address, publicKey, since: Date.now(), wallet: current.wallet, network: current.network };
        await local.set("sites", sites);
        await answer({ address: me.address, publicKey });
      } else if (req.method === "signMessage") {
        await answer({ address: me.address, signature: core.signMessage(req.params.message, me.address, account.privateKey(false, 0), me.pubkey, net) });
      } else if (planned && snap) {
        await answer({ txid: await store.pay(secrets, net, snap, planned) });
      }
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };

  if (req === undefined) return <div className="screen" />;
  if (req === null)
    return (
      <div className="screen">
        <p className="muted pad">This request has expired. You can close this window.</p>
      </div>
    );
  const host = req.origin.replace(/^https?:\/\//, "");
  return (
    <div className="screen">
      <header className="head">
        <Mark size={22} />
        <span className="wordmark">Keshi</span>
      </header>
      <p className="origin">{host}</p>
      {req.method === "connect" && (
        <>
          <h2 className="ask">wants to connect to your wallet</h2>
          <p className="muted">It will see your address and balance. It cannot move your PRL: every payment and signature still needs your approval here.</p>
          <dl className="rows">
            <Row k="Address shared" v={short(me.address, 10)} />
          </dl>
        </>
      )}
      {req.method === "signMessage" && (
        <>
          <h2 className="ask">asks you to sign a message</h2>
          <p className="muted">Signing proves you own this wallet. It does not move any PRL. Only sign text you understand.</p>
          <pre className="message">{visible(String(req.params.message))}</pre>
          {core.foreignSites(String(req.params.message), req.origin).length > 0 && (
            <p className="hint warn">
              This message mentions <b translate="no">{core.foreignSites(String(req.params.message), req.origin).join(", ")}</b>, but the request comes from <b translate="no">{host}</b>. A site can use your signature to sign in somewhere else as you. Only sign if you trust both.
            </p>
          )}
          {String(req.params.message).length > 300 && <p className="muted small">This is a long message. Scroll to read all of it before you sign.</p>}
          <dl className="rows">
            <Row k="Signing with" v={short(me.address, 10)} />
          </dl>
        </>
      )}
      {req.method === "sendPayment" && (
        <>
          <h2 className="ask">asks you to send a payment</h2>
          <p className="hero-amt">
            {planned ? formatPrl(planned.amount) : "…"} <small>PRL</small>
          </p>
          <dl className="rows">
            <Row k="To" v={<Addr value={String(req.params.to)} className="mono-wrap addr-in" />} />
            <Row k="Network fee" v={planned ? `${formatPrl(planned.fee)} PRL` : error ? "—" : "Calculating…"} />
            {planned && planned.serviceFee > 0n && <Row k={`Keshi fee (${planned.serviceLabel})`} v={`${formatPrl(planned.serviceFee)} PRL`} />}
            {planned && <Row k="Total leaving your wallet" v={`${formatPrl(planned.amount + planned.fee + planned.serviceFee)} PRL`} />}
            <Row k="Paying from" v={`${short(me.address, 8)}${net.id === "testnet" ? " (testnet)" : ""}`} />
          </dl>
          {planned && core.lookalikeOf(planned.to, known) && (
            <p className="hint warn">This address looks like {short(core.lookalikeOf(planned.to, known)!, 6)}, which you have used before, but it is a different address. Check every character.</p>
          )}
          {planned && !known.includes(planned.to) && <p className="muted small">First payment to this address. Payments cannot be reversed.</p>}
          {snap && snap.protectionChecked === false && (
            <label className="check">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              <span>The token index is unreachable. Coins Keshi already knew carry tokens stay aside, but it cannot check newer ones. I received no token coin larger than 0.0005 PRL since the last check.</span>
            </label>
          )}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="grow" />
      <div className="actions">
        <button className="btn" disabled={busy} onClick={() => answer(undefined, "The user rejected the request")}>
          Reject
        </button>
        <button className="btn primary" disabled={busy || !armed || (req.method === "sendPayment" && (!planned || (snap?.protectionChecked === false && !ack)))} onClick={approve}>
          {busy ? "Working…" : req.method === "connect" ? "Connect" : req.method === "signMessage" ? "Sign" : "Send payment"}
        </button>
      </div>
    </div>
  );
}

/* ---------------------------------------- Ethereum: ETH and WPEARL, sending, first ETH */

/**
 * What to do when the Ethereum address is short of ETH for fees. Every
 * Ethereum step (swap, bridge back, Uniswap, send) is paid in ETH, and the
 * first ETH always comes from outside Keshi.
 */
function GetEth({ lead, address, shown = false, label = "Receive ETH" }: { lead: ReactNode; address: string; shown?: boolean; label?: string }) {
  const [show, setShow] = useState(shown);
  return (
    <div className="hint warn get-eth">
      <p>{lead}</p>
      <details className="how">
        <summary>How to get ETH</summary>
        <ul>
          <li>
            <b>From another wallet or an exchange account:</b> send ETH on the Ethereum network to your Ethereum address in Keshi.
          </li>
          <li>
            <b>Buy some:</b> buy ETH on an exchange such as{" "}
            <a href="https://big.one" target="_blank" rel="noreferrer noopener">
              BigONE
            </a>
            , then withdraw it to your Ethereum address in Keshi. Choose the Ethereum (ERC-20) network when you withdraw.
          </li>
        </ul>
      </details>
      {!shown && (
        <button className="btn" onClick={() => setShow(!show)}>
          {show ? "Hide my Ethereum address" : label}
        </button>
      )}
      {show && <EthAddressCard address={address} />}
    </div>
  );
}

/** Today's ETH price in dollars: CoinGecko first, Uniswap's own pool when CoinGecko is busy. */
let ethUsdCache: { at: number; price: number } | null = null;
async function ethUsdNow(): Promise<number | null> {
  // One answer serves every screen for 5 minutes: CoinGecko's free tier refuses frequent calls.
  if (ethUsdCache && Date.now() - ethUsdCache.at < 5 * 60_000) return ethUsdCache.price;
  const g = await new core.MarketData().ethPrice().catch(() => null);
  const price = g ?? (await core.ethUsdOnUniswap(new core.EthRpc()).catch(() => null));
  if (price) ethUsdCache = { at: Date.now(), price };
  return price;
}

type EthAssetName = "ETH" | "WPEARL";

/** One Ethereum asset of the wallet: what it is, how much, and what can be done with it. */
function EthAsset({ asset, secrets, price, open, onClose }: Ctx & { asset: EthAssetName; open: (s: Sheet) => void; onClose: () => void }) {
  const [hold, setHold] = useState<store.EthHoldings | null>(null);
  const [ethUsd, setEthUsd] = useState<number | null>(null);
  const [showAddr, setShowAddr] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    store.ethHoldings(secrets).then(setHold).catch(() => setError("Could not reach Ethereum just now."));
    ethUsdNow().then(setEthUsd);
  }, [secrets]);
  const amount = hold ? (asset === "ETH" ? hold.eth : hold.wprl) : null;
  const value = amount === null ? null : asset === "ETH" ? (ethUsd ? (Number(amount) / 1e18) * ethUsd : null) : price ? prlToNumber(amount) * price : null;
  return (
    <div className="screen">
      <Header title={asset} onBack={onClose} />
      <div className="asset-hero">
        <Coin name={asset} native />
        <p className="hero-amt">
          {amount === null ? "···" : asset === "ETH" ? fmtEth(amount) : formatPrl(amount, 4)} <small>{asset}</small>
        </p>
      </div>
      {value !== null && <p className="muted">{usd(value)}</p>}
      <p className="muted small">
        {asset === "ETH"
          ? "ETH lives on your Ethereum address in Keshi. It pays every Ethereum fee: bridging WPEARL back to Pearl, swaps and sends."
          : "WPEARL is PRL on Ethereum, one for one. Bring it back to Pearl as PRL with the bridge, swap it for ETH, or send it to another Ethereum address."}
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button className="btn primary" disabled={!hold} onClick={() => open({ kind: "ethsend", asset })}>
          Send
        </button>
        <button className="btn" disabled={!hold} onClick={() => setShowAddr(!showAddr)}>
          {showAddr ? "Hide address" : "Receive"}
        </button>
      </div>
      {asset === "WPEARL" && (
        <button className="btn" onClick={() => open({ kind: "bridge" })}>
          Bridge WPEARL to PRL
        </button>
      )}
      {showAddr && hold && <EthAddressCard address={hold.address} />}
    </div>
  );
}

/* ------------------------------------------------- Buy with USDT elsewhere */

/**
 * USDT held on Arbitrum, BNB Chain or Polygon becomes WPEARL on the wallet's
 * Ethereum address through LI.FI, in one signed transaction on the source
 * chain (two when a permission is needed). A second, smaller purchase can bring
 * a little ETH at the same time, so the return to PRL through the bridge can
 * be paid. Keshi never holds the money.
 */
/** How a USDT purchase ended, as remembered once LI.FI said so. */
const OUTCOME: Record<NonNullable<store.UsdtPurchase["outcome"]>, string> = {
  arrived: "Arrived on your Ethereum address.",
  partial: "Arrived, but perhaps not as the token asked for. Check Details.",
  refunded: "Refunded on the source chain. Check Details for the amount returned.",
  failed: "Failed. Check Details: a refund is not automatic in every case.",
};

function UsdtBuy({ secrets, net, snap, price, open, onClose, settings, saveSettings, embedded = false }: Ctx & { open: (s: Sheet) => void; onClose?: () => void; embedded?: boolean }) {
  const [chainId, setChainId] = useState<core.SourceChain["id"]>("arbitrum");
  const chain = core.sourceChain(chainId);
  const [src, setSrc] = useState<{ address: string; usdt: bigint; gas: bigint } | null>(null);
  const [srcError, setSrcError] = useState("");
  const [hold, setHold] = useState<store.EthHoldings | null>(null);
  const [ethUsd, setEthUsd] = useState<number | null>(null);
  const [ethNeed, setEthNeed] = useState<bigint | null>(null);
  const [amount, setAmount] = useState("");
  const [withEth, setWithEth] = useState(true);
  // Step 1 (LI.FI): USDT to Ethereum, and maybe a little ETH. Step 2 (Uniswap, in Keshi): that USDT into WPEARL, estimated here.
  // Each quote carries what it was asked for (chain, typed amount, address, the USDT of each leg): the purchase is signed only
  // if that is still what the screen shows, and an answer that arrives after the form changed is dropped.
  type QuoteIntent = { chainId: core.SourceChain["id"]; amount: string; address: string; usdt: bigint; eth: bigint };
  const [quotes, setQuotes] = useState<{ usdt: core.LifiQuote; eth: core.LifiQuote | null; wprl: bigint; intent: QuoteIntent } | null>(null);
  const quoteGen = useRef(0);
  const [swapNeed, setSwapNeed] = useState<bigint | null>(null);
  const [finishing, setFinishing] = useState("");
  // Purchases whose arrival was not matched on Ethereum, and that the user asked to swap anyway.
  const [unmatched, setUnmatched] = useState<Record<string, boolean>>({});
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState<{ wprl: string; eth?: string } | null>(null);
  const [purchases, setPurchases] = useState<store.UsdtPurchase[]>([]);
  const [status, setStatus] = useState<Record<string, core.LifiStatus>>({});
  const [showAddr, setShowAddr] = useState(false);
  const dec = chain.usdt.decimals;
  const fmtUsdt = (v: bigint) => core.formatUnits(v, dec, 2);
  const typed = core.parseUnits(amount.replace(",", "."), dec);

  // What the quote needs from Ethereum. Read when the screen opens, and read again by "Get a quote" if a first try failed.
  const loadEthSide = useCallback(() => {
    store.ethHoldings(secrets).then(setHold).catch(() => {});
    ethUsdNow().then((v) => v && setEthUsd(v));
    core.bridgeBackEthNeeded(new core.EthRpc()).then(setEthNeed).catch(() => {});
    core.swapEthNeeded(new core.EthRpc()).then(setSwapNeed).catch(() => {});
  }, [secrets]);
  useEffect(() => {
    loadEthSide();
    store.usdtPurchases(core.ethAccountOf(secrets).address).then(setPurchases);
  }, [secrets]);
  // Any change to the form makes a quote still on its way out of date.
  useEffect(() => {
    quoteGen.current++;
    setQuotes(null);
    setQuoting(false);
  }, [amount, chainId, withEth, secrets]);
  useEffect(() => {
    setSrc(null);
    setSrcError("");
    setQuotes(null);
    store.usdtSource(secrets, chain).then(setSrc).catch(() => setSrcError(`Could not reach ${chain.name} just now.`));
  }, [secrets, chainId, sent]);

  // How much ETH the swap on Ethereum and the return to PRL will need, beyond what the address already holds, bought with a few USDT.
  const ethAll = ethNeed !== null && swapNeed !== null ? ethNeed + swapNeed : null;
  const ethShort = hold && ethAll !== null ? (hold.eth < ethAll ? ethAll - hold.eth : 0n) : null;
  // Without ETH for the swap itself, the USDT would wait on Ethereum: the ETH purchase is then not optional.
  const ethRequired = !!hold && swapNeed !== null && hold.eth < swapNeed;
  const ethUsdtNeeded: bigint | null = ethShort === null || !ethUsd ? null : ethShort === 0n ? 0n : BigInt(Math.ceil(Math.min(30, Math.max(2, (Number(ethShort) / 1e18) * ethUsd * 1.5)))) * 10n ** BigInt(dec);
  const ethLegLarge = !!typed && !!ethUsdtNeeded && ethUsdtNeeded * 5n > typed;
  const ethLeg = (withEth || ethRequired) && !!ethUsdtNeeded && ethUsdtNeeded > 0n;
  const wprlPart = typed && ethLeg ? typed - ethUsdtNeeded! : typed;
  // A rough figure before any quote, from today's PRL price and Keshi's fee only (LI.FI's own
  // fees and the price move are not in it): what to expect, never what is promised.
  const buyFee = core.usdtBuyFee();
  const roughPrl = wprlPart && wprlPart > 0n && price ? ((Number(wprlPart) / 10 ** dec) * (1 - Number(buyFee?.bips ?? 0n) / 10_000)) / price : null;
  // What a small purchase pays whatever its size, in dollars: the ETH bought for the bridge fee (or, when the
  // address already holds ETH, the ETH the bridge will burn), LI.FI's route costs (about a dollar on these
  // chains), and PearlBridge's minimum of 4 PRL on the way back. The percentage fees (Keshi 0.5% here, 0.1%
  // on the bridge, PearlBridge 0.5%) come on top. Figures are estimates for guidance, not a quote.
  const LIFI_FIXED_USD = 1;
  const BRIDGE_MIN_PRL = 4;
  const PERCENT_FEES = Number(buyFee?.bips ?? 0n) / 10_000 + 0.006;
  const fixedUsd =
    ethUsdtNeeded === null || !price
      ? null
      : (ethUsdtNeeded > 0n ? Number(ethUsdtNeeded) / 10 ** dec : ethNeed && ethUsd ? (Number(ethNeed) / 1e18) * ethUsd : 0) + LIFI_FIXED_USD + BRIDGE_MIN_PRL * price;
  // From this amount, fixed costs stay under 5% of the purchase (rounded up to 10 USDT).
  const suggestedMin = fixedUsd !== null && Number.isFinite(fixedUsd) ? Math.ceil(fixedUsd / (0.05 - PERCENT_FEES) / 10) * 10 : null;
  const typedUsd = typed ? Number(typed) / 10 ** dec : null;
  const fixedShare = fixedUsd !== null && typedUsd ? Math.round((fixedUsd / typedUsd) * 100) : null;

  // Watch each purchase until LI.FI says it arrived: every 8 s for the first
  // minutes, then once a minute, and no longer than two hours, so a stuck one
  // cannot keep asking LI.FI forever (the shared key has a request allowance).
  useEffect(() => {
    // USDT waiting to be swapped is followed for a week: the Swap button depends on knowing it arrived. One that ended
    // without being matched to a transfer on Ethereum is asked about again (1.0.8): one quiet server must not leave it unmatched.
    const unmatched_ = (p: store.UsdtPurchase) => p.done && p.to === "usdt" && p.received === undefined && !p.swapped && !p.swapping && (p.outcome === "arrived" || p.outcome === "partial");
    const open_ = purchases.filter((p) => (!p.done || unmatched_(p)) && Date.now() - p.at < (p.to === "usdt" ? 7 * 24 : 2) * 3600_000);
    if (!open_.length) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const lifi = new core.LiFi();
    const tick = async () => {
      for (const p of open_) {
        const s = await lifi.status(p.txHash, core.sourceChain(p.chain)).catch(() => null);
        if (!alive || !s) continue;
        setStatus((m) => ({ ...m, [p.txHash]: s }));
        const outcome = store.purchaseOutcome(s);
        if (outcome) {
          // What arrived counts only once Ethereum itself shows the USDT delivered to this address by the transaction LI.FI
          // names, and that transaction is this purchase's own (1.0.8): never the evidence of another one.
          const arrived = await store.verifiedArrival(s, p.from, undefined, { txHash: p.txHash, at: p.at });
          if (!alive) return;
          if (p.done && !arrived) continue;
          // The stored record, not the one this round started with: a swap may have been sent meanwhile.
          const now = (await store.usdtPurchases(p.from)).find((x) => x.txHash === p.txHash) ?? p;
          if (now.swapped || now.swapping) continue;
          await store.recordPurchase({ ...now, done: true, outcome, ...(arrived ?? {}) });
          if (alive) setPurchases(await store.usdtPurchases(p.from));
          // What arrived on Ethereum changes the balances, and the amount the Swap button offers.
          if (alive) store.ethHoldings(secrets).then((h) => alive && setHold(h)).catch(() => {});
        }
      }
      if (!alive) return;
      const youngest = Math.min(...open_.map((p) => Date.now() - p.at));
      timer = setTimeout(tick, youngest < 3 * 60_000 ? 8000 : 60_000);
    };
    void tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [purchases.map((p) => p.txHash + (p.done ? "d" : "") + (p.received !== undefined ? "r" : "")).join(",")]);

  const getQuote = async () => {
    const my = ++quoteGen.current;
    setError("");
    setQuotes(null);
    if (!src) return setError(`Still reading your balance on ${chain.name}.`);
    // The ETH needed for the swap must be known before buying: otherwise the USDT could land on an address that cannot swap it.
    if (!hold || ethNeed === null || swapNeed === null || (ethShort !== null && ethShort > 0n && ethUsdtNeeded === null)) {
      loadEthSide();
      return setError("Still reading your Ethereum address and today's Ethereum fees. Try again in a few seconds.");
    }
    if (!typed || typed <= 0n) return setError("Enter an amount in USDT, for example 50");
    if (typed > src.usdt) return setError(`You have ${fmtUsdt(src.usdt)} USDT on ${chain.name}.`);
    if (ethLeg && wprlPart! <= 10n ** BigInt(dec)) return setError(`Too small: ${fmtUsdt(ethUsdtNeeded!)} USDT of this would go to ETH for fees. Send more, or untick the ETH option.`);
    if (src.gas === 0n) return setError(`Your address on ${chain.name} has no ${chain.gas} to pay that chain's fee. Send a little ${chain.gas} there first (a few cents' worth).`);
    setQuoting(true);
    try {
      const lifi = new core.LiFi();
      const usdt = await lifi.quote(chain, src.address, wprlPart!, "usdt");
      const eth = ethLeg
        ? await lifi.quote(chain, src.address, ethUsdtNeeded!, "eth").catch((e) => {
            throw new Error(`LI.FI has no ETH route from ${chain.name} that Keshi can check right now (${errText(e)}). Send a little ETH to your Ethereum address another way, or try another chain.`);
          })
        : null;
      // Step 2, estimated now with the least USDT that can arrive: Uniswap's price for it in WPEARL.
      const route = await core.findRoute(new core.EthRpc(), core.USDT, core.WPRL_CONTRACT, usdt.toAmountMin);
      const wprl = route.amountOut;
      // Second opinion on the price, from the wallet's own feeds against the USDT typed here (one USDT is a dollar):
      // a quote that disagrees by more than 20% is not signed, and without a price of our own nothing is signed at all.
      if (!price) throw new Error("Keshi could not read today's PRL price to check this quote. Nothing was sent; try again in a moment.");
      {
        const paidUsd = Number(wprlPart!) / 10 ** chain.usdt.decimals;
        const implied = prlToNumber(wprl) * price;
        if (implied < paidUsd * 0.8) throw new Error(`LI.FI's quote is worth about ${usd(implied)} at today's PRL price, far below the ${usd(paidUsd)} paid. Nothing was sent; try again later.`);
      }
      if (eth) {
        if (!ethUsd) throw new Error("Keshi could not read today's ETH price to check this quote. Nothing was sent; try again in a moment.");
        const paidUsd = Number(ethUsdtNeeded!) / 10 ** chain.usdt.decimals;
        const implied = (Number(eth.toAmount) / 1e18) * ethUsd;
        if (implied < paidUsd * 0.8) throw new Error("LI.FI's ETH quote is far below today's ETH price. Nothing was sent; try again later.");
      }
      if (my !== quoteGen.current) return; // the form changed while LI.FI answered
      setQuotes({ usdt, eth, wprl, intent: { chainId, amount, address: src.address, usdt: wprlPart!, eth: eth ? ethUsdtNeeded! : 0n } });
    } catch (e) {
      if (my === quoteGen.current) setError(errText(e));
    } finally {
      if (my === quoteGen.current) setQuoting(false);
    }
  };

  const buy = async () => {
    if (!quotes) return;
    if (Date.now() - quotes.usdt.at > core.QUOTE_LIFETIME_MS) {
      setQuotes(null);
      return setError("That quote is more than a minute old. Ask for a fresh one.");
    }
    const intent = quotes.intent;
    if (intent.chainId !== chainId || intent.amount !== amount || intent.address !== src?.address || (quotes.eth ? intent.eth <= 0n : intent.eth !== 0n)) {
      setQuotes(null);
      return setError("The purchase changed since this quote. Ask for a fresh one; nothing was sent.");
    }
    setBusy(true);
    setError("");
    try {
      const wprlHash = await store.buyWithUsdt(secrets, chain, quotes.usdt, intent.usdt, setStep, "usdt");
      let ethHash: string | undefined;
      if (quotes.eth) {
        try {
          // The first purchase must be in a block before the second is prepared: its nonce and the USDT permission depend on it.
          setStep("Waiting for the USDT transfer to confirm before buying the ETH…");
          const ok = await new core.EthRpc(undefined, chain.rpcs).wait(wprlHash, 180_000, 3000);
          if (!ok) throw new Error("the USDT transfer was rejected by the network, so the ETH purchase was not attempted");
          if (Date.now() - quotes.eth.at > 5 * core.QUOTE_LIFETIME_MS) throw new Error("its quote expired while the first purchase confirmed");
          ethHash = await store.buyWithUsdt(secrets, chain, quotes.eth, intent.eth, (t) => setStep(`ETH for fees: ${t}`), "eth");
        } catch (e) {
          const t = errText(e);
          setError(
            /could not confirm/i.test(t)
              ? `Your USDT is on its way to Ethereum. ${t}`
              : `Your USDT is on its way to Ethereum, but the small ETH purchase did not go through: ${t}. The swap to WPEARL needs a little ETH on your Ethereum address: get some another way, then tap "Swap to WPEARL" below.`,
          );
        }
      }
      setSent({ wprl: wprlHash, eth: ethHash });
      setQuotes(null);
      setAmount("");
      setPurchases(await store.usdtPurchases(core.ethAccountOf(secrets).address));
    } catch (e) {
      setError(errText(e));
      // A purchase that may have gone out is in the stored list: show it, and never leave the same quote ready to sign again.
      setQuotes(null);
      setPurchases(await store.usdtPurchases(core.ethAccountOf(secrets).address).catch(() => purchases));
    } finally {
      setBusy(false);
      setStep("");
    }
  };

  const seconds = (n: number) => (n < 90 ? `about ${Math.max(3, Math.round(n))} s` : `about ${Math.round(n / 60)} min`);
  const wprlOut = quotes ? quotes.wprl : 0n;

  // Step 2: the USDT that arrived on Ethereum becomes WPEARL, from this wallet, after the user taps.
  const finish = async (p: store.UsdtPurchase) => {
    setError("");
    setFinishing(p.txHash);
    try {
      await store.finishUsdtPurchase(secrets, p, setStep, price, !!unmatched[p.txHash]);
      setPurchases(await store.usdtPurchases(core.ethAccountOf(secrets).address));
      store.ethHoldings(secrets).then(setHold).catch(() => {});
    } catch (e) {
      setError(errText(e));
    } finally {
      setFinishing("");
      setStep("");
    }
  };

  const body = (
    <>
      {!embedded && <p className="muted small">Your USDT on {chain.name} becomes WPEARL on your Ethereum address in Keshi, through LI.FI. You sign on {chain.name}; the money never passes through Keshi or an exchange account.</p>}
      <div className="seg">
        {core.SOURCE_CHAINS.map((c) => (
          <button key={c.id} className={chainId === c.id ? "on" : ""} disabled={busy} onClick={() => setChainId(c.id)}>
            {c.name}
          </button>
        ))}
      </div>
      {!settings.usdtIntroSeen && (
        <div className="card intro">
          <strong>How it works</strong>
          <ol className="steps3">
            <li>Send USDT from your exchange to your address on {chain.name} (shown below), with a few cents of {chain.gas} for the fee.</li>
            <li>Buy here: your USDT moves to your Ethereum address in Keshi, then one tap swaps it for WPEARL.</li>
            <li>Then Bridge brings the WPEARL home as PRL.</li>
          </ol>
          <button className="btn small" onClick={() => saveSettings({ usdtIntroSeen: true })}>
            Got it
          </button>
        </div>
      )}
      <dl className="rows">
        <Row k={`Your USDT on ${chain.name}`} v={src ? `${fmtUsdt(src.usdt)} USDT` : srcError ? "?" : "···"} />
        <Row k={`${chain.gas} for ${chain.name}'s fee`} v={src ? (src.gas === 0n ? "none" : `${core.formatUnits(src.gas, 18, 5)} ${chain.gas}`) : "···"} />
      </dl>
      {srcError && <p className="hint">{srcError}</p>}
      <p className="muted small">
        Send USDT to this address on {chain.name} from any exchange (plus a few cents of {chain.gas} for its fee), then buy.{" "}
        <button className="link inline" onClick={() => setShowAddr(!showAddr)}>
          {showAddr ? "Hide the address" : "Show the address"}
        </button>
      </p>
      {showAddr && src && <EthAddressCard address={src.address} title={`Your address on ${chain.name}`} chain={chain.name} />}
      <label className="field">
        <span>
          Amount of USDT to spend <em>{src ? `${fmtUsdt(src.usdt)} available` : ""}</em>
        </span>
        <div className="with-btn">
          <input inputMode="decimal" placeholder="0.00" value={amount} disabled={busy} onChange={(e) => { setAmount(e.target.value); setQuotes(null); }} />
          {src && src.usdt > 0n && (
            <button type="button" disabled={busy} onClick={() => { setAmount(core.formatUnits(src.usdt, dec, dec).replace(/,/g, "")); setQuotes(null); }}>
              Spend all
            </button>
          )}
        </div>
        {!quotes && roughPrl !== null && Number.isFinite(roughPrl) && roughPrl > 0 && (
          <small className="muted">
            About {roughPrl.toLocaleString("en-US", { maximumFractionDigits: roughPrl < 10 ? 2 : 0 })} PRL at today's price{ethLeg ? ", after the ETH part" : ""}. The quote gives the exact figure.
          </small>
        )}
      </label>
      {!quotes && suggestedMin !== null && typedUsd !== null && typedUsd > 0 && typedUsd < suggestedMin && (
        <p className="hint">
          Small amounts cost more: about {usd(fixedUsd!)} of fixed fees (paid to LI.FI, the bridges and the network, not to Keshi) on the way to PRL, around {fixedShare}% of this purchase. From about {suggestedMin} USDT they fall under 5%.
        </p>
      )}
      {ethUsdtNeeded !== null && ethUsdtNeeded > 0n && (
        <label className="check">
          <input type="checkbox" checked={withEth || ethRequired} disabled={busy || ethRequired} onChange={(e) => { setWithEth(e.target.checked); setQuotes(null); }} />
          {ethLegLarge && (withEth || ethRequired) && !ethRequired && <span className="hint warn">That is more than a fifth of this purchase; untick it if you would rather get ETH another way.</span>}
          <span>
            Also buy about {fmtUsdt(ethUsdtNeeded)} USDT of ETH, to pay the Ethereum fees of the swap to WPEARL and of the bridge back to PRL. This is a second, separate purchase: its own permission and transaction on {chain.name}, with its own network fee, sent once the USDT transfer is confirmed.{" "}
            {ethRequired && <strong>Needed: your Ethereum address has no ETH for the swap. </strong>}
            <em className="muted">Your Ethereum address has {hold ? fmtEth(hold.eth) : "···"} ETH; the swap and the bridge need about {ethAll ? core.formatEth(ethAll, 4) : "···"}.</em>
          </span>
        </label>
      )}
      {ethUsdtNeeded === 0n && <p className="muted small">Your Ethereum address already holds enough ETH for the swap and the return to PRL.</p>}
      {!quotes && (
        <button className="btn primary" disabled={quoting || busy || !typed} onClick={getQuote}>
          {quoting ? "Asking LI.FI…" : "Get a quote"}
        </button>
      )}
      {quotes && (
        <>
          <dl className="rows">
            <Row k="You pay" v={`${fmtUsdt(quotes.usdt.fromAmount + (quotes.eth?.fromAmount ?? 0n))} USDT on ${chain.name}`} />
            <Row k="1. Arrives on Ethereum" v={`${core.formatUnits(quotes.usdt.toAmount, 6, 2)} USDT (at least ${core.formatUnits(quotes.usdt.toAmountMin, 6, 2)})`} />
            <Row k="2. Swapped for about" v={`${formatPrl(wprlOut, 4)} WPEARL`} />
            {quotes.eth && <Row k="Plus ETH for fees" v={`${fmtEth(quotes.eth.toAmount)} ETH (${usd(quotes.eth.toAmountUsd)})`} />}
            <Row k="Route" v={`${quotes.usdt.toolName} via LI.FI, ${seconds(quotes.usdt.duration)}, then Uniswap`} />
            {(() => {
              // Two separate lines: what Keshi keeps, and what the route (LI.FI and the bridges) keeps.
              const keshiUsd = quotes.usdt.keshiFeeUsd + (quotes.eth?.keshiFeeUsd ?? 0);
              const routeUsd = Math.max(0, quotes.usdt.includedFeesUsd + (quotes.eth?.includedFeesUsd ?? 0) - keshiUsd);
              return (
                <>
                  {keshiUsd > 0 && <Row k={`Keshi fee (${core.usdtBuyFee()?.label ?? "0.5%"})`} v={usd(keshiUsd)} />}
                  <Row k="Route fees, not Keshi" v={usd(routeUsd)} />
                </>
              );
            })()}
            {quotes.usdt.extraFeesUsd + (quotes.eth?.extraFeesUsd ?? 0) > 0 && <Row k="Other fees on top, not Keshi" v={usd(quotes.usdt.extraFeesUsd + (quotes.eth?.extraFeesUsd ?? 0))} />}
            <Row k={`${chain.name} fee`} v={`about ${usd(quotes.usdt.gasUsd + (quotes.eth?.gasUsd ?? 0))}, paid in ${chain.gas}`} />
            <Row k="Swap fee on Ethereum" v="a few cents to a dollar, paid in ETH; Uniswap's pool fee is in the price" />
            {hold && <Row k="Your WPEARL after" v={<After from={`${formatPrl(hold.wprl, 4)} WPEARL`} to={`${formatPrl(hold.wprl + wprlOut, 4)} WPEARL`} about />} />}
            {hold && quotes.eth && <Row k="Your ETH after" v={<After from={`${fmtEth(hold.eth)} ETH`} to={`${fmtEth(hold.eth + quotes.eth.toAmount)} ETH`} about />} />}
            {src && <Row k={`Your USDT on ${chain.name} after`} v={<After from={`${fmtUsdt(src.usdt)} USDT`} to={`${fmtUsdt(src.usdt - typed!)} USDT`} />} />}
          </dl>
          {price && wprlOut > 0n && (
            <p className="muted small">
              That is about {usd(Number(quotes.usdt.fromAmount) / 10 ** dec / prlToNumber(wprlOut))} per PRL, with every fee except the Ethereum fee of the swap. Exchanges are around {usd(price)} right now.
            </p>
          )}
          <p className="muted small">
            Keshi's {core.usdtBuyFee()?.label ?? "0.5%"} fee is inside the quote.{" "}
            {quotes.eth
              ? `On ${chain.name}: the USDT transfer, then the ETH once the first is confirmed. Each takes one transaction, two if LI.FI first needs permission for its exact amount. Keep Keshi open until both are sent. `
              : `The USDT leaves ${chain.name} in one transaction (two if LI.FI first needs permission for this exact amount). `}
            When the USDT has arrived on Ethereum (usually a few minutes), tap "Swap to WPEARL" in the list below. The price is checked again at that moment.
          </p>
          {step && <p className="muted small">{step}</p>}
          <div className="actions">
            <button className="btn primary" disabled={busy} onClick={buy}>
              {busy ? "Working…" : "Buy"}
            </button>
            <button className="btn" disabled={busy} onClick={() => setQuotes(null)}>
              Change
            </button>
          </div>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      {sent && (
        <div className="card start">
          <strong>Sent</strong>
          <p className="muted">Your USDT is on its way to Ethereum. The list below follows it; when it has arrived, tap "Swap to WPEARL", then bring the WPEARL home as PRL with the bridge.</p>
        </div>
      )}
      {purchases.length > 0 && (
        <>
          <h3>Your USDT purchases</h3>
          <ul className="list plain">
            {purchases.map((p) => {
              const c = core.sourceChain(p.chain);
              const s = status[p.txHash];
              return (
                <li key={p.txHash}>
                  <span className="main">
                    <span>
                      {core.formatUnits(p.amount, c.usdt.decimals, 2)} USDT on {c.name} → {p.to === "wprl" ? `${formatPrl(p.expected, 4)} WPEARL` : p.to === "usdt" ? `${core.formatUnits(p.received ?? p.expected, 6, 2)} USDT on Ethereum` : `${fmtEth(p.expected)} ETH`}
                    </span>
                    <small className={p.outcome === "failed" || p.outcome === "partial" ? "down" : ""}>
                      {p.swapped ? "Swapped for WPEARL. Bring it home as PRL with the bridge." : s ? core.describeStatus(s) : p.outcome ? OUTCOME[p.outcome] : p.done ? "Ended: check Details for the outcome." : Date.now() - p.at > (p.to === "usdt" ? 7 * 24 : 2) * 3600_000 ? "No longer followed here: check Details." : "Checking…"}
                      {/* Who says so (1.0.8): LI.FI's report, or Ethereum itself. */}
                      {!p.swapped && p.to === "usdt" && (p.outcome === "arrived" || p.outcome === "partial") && (p.received !== undefined ? " Checked on Ethereum." : " As LI.FI reports it: not matched on Ethereum yet.")}
                    </small>
                    {p.swapped && hold && hold.wprl > 0n && (
                      <button className="btn small primary" disabled={busy} onClick={() => open({ kind: "bridge", dir: "back" })}>
                        Bring it home as PRL
                      </button>
                    )}
                    {p.to === "usdt" && !p.swapped && (p.outcome === "arrived" || (p.outcome === "partial" && p.received !== undefined)) && (
                      <button className="btn small primary" disabled={!!finishing || busy || (p.received === undefined && !p.swapping && !unmatched[p.txHash])} onClick={() => finish(p)}>
                        {finishing === p.txHash ? "Swapping…" : p.swapping ? "Check the swap" : p.received === undefined && unmatched[p.txHash] ? (hold ? `Swap ${core.formatUnits(store.usdtToSwap(p, hold.usdt), 6, 2)} USDT you hold (a separate swap)` : "Swap USDT you hold (a separate swap)") : hold && hold.usdt > 0n ? `Swap ${core.formatUnits(store.usdtToSwap(p, hold.usdt), 6, 2)} USDT to WPEARL` : "Swap to WPEARL"}
                      </button>
                    )}
                    {p.to === "usdt" && !p.swapped && p.outcome === "arrived" && p.received === undefined && !p.swapping && (
                      <label className="check">
                        <input type="checkbox" checked={!!unmatched[p.txHash]} onChange={(e) => setUnmatched((m) => ({ ...m, [p.txHash]: e.target.checked }))} />
                        <span>
                          <small>
                            LI.FI reports this purchase as done, but Keshi could not match it to a transfer on Ethereum. Ticking this makes a separate swap of USDT your address already holds, up to the quote: it is not proof that this purchase arrived.
                          </small>
                        </span>
                      </label>
                    )}
                    {p.swapped && (
                      <button className="btn small" onClick={() => open({ kind: "bridge" })}>
                        Bridge WPEARL to PRL
                      </button>
                    )}
                  </span>
                  <a className="link" href={(s?.explorer ?? c.explorerTx.replace("{hash}", p.txHash))} target="_blank" rel="noreferrer">
                    Details
                  </a>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <details className="explain">
        <summary>How this works</summary>
        <p>No exchange account, and Keshi never holds the money. LI.FI is a service that finds the cheapest path between chains. Keshi asks it for a quote and shows it to you; if you accept, your wallet signs one transaction on {chain.name} that hands the USDT to LI.FI's contract. LI.FI's partners carry it to Ethereum, to the very same address, which is yours on every Ethereum-compatible chain. Then Keshi swaps it for WPEARL on Uniswap from your own address. Two steps rather than one: Keshi reads, inside every transaction it signs, who receives the money, and a one-step route would hide that in its last step.</p>
        <p>What can go wrong: if a route fails mid-way, LI.FI usually refunds the USDT on {chain.name}, sometimes partly, sometimes only after a while; in rare cases it has to be claimed on LI.FI's site. Each purchase in the list keeps its outcome, and Details opens LI.FI's own page. Quotes move with the market; the "at least" figure is the floor you accept. Keshi's fee is taken inside the quote by LI.FI's contract and paid to Keshi; the rest goes to the bridges and to {chain.name}'s network.</p>
      </details>
    </>
  );
  if (embedded) return body;
  return (
    <div className="screen">
      <Header title="Buy with USDT" onBack={onClose} />
      {body}
    </div>
  );
}

/* ------------------------------------------------------------------ PRL */

const VALUE_PERIODS = HOME_PERIODS.filter((p) => p.id !== "24H");

/** The PRL screen: balance, its value over time, and addresses watched without their keys. */
function PrlAsset({ snap, secrets, net, price, open, onClose, settings, reload }: Ctx & { open: (s: Sheet) => void; onClose: () => void }) {
  const hidden = settings.hideBalance;
  const held = snap ? snap.balance + snap.immature : null;
  const [period, setPeriod] = useState<(typeof VALUE_PERIODS)[number]["id"]>("30D");
  const [points, setPoints] = useState<core.Point[] | null>(null);
  const [inUsd, setInUsd] = useState(true);
  useEffect(() => {
    if (!snap) return;
    let alive = true;
    setPoints(null);
    const p = VALUE_PERIODS.find((x) => x.id === period)!;
    const build = (prices: core.Point[] | null) => alive && setPoints(core.valueSeries(held!, snap.activity, prices, undefined, p.days));
    if (net.id !== "mainnet") {
      setInUsd(false);
      build(null);
      return;
    }
    priceSeries(p)
      .then((r) => { setInUsd(true); build(r.pts); })
      .catch(() => { setInUsd(false); build(null); });
    return () => {
      alive = false;
    };
  }, [period, snap?.updated, net.id]);
  const first = points?.[0]?.value, last = points?.[points.length - 1]?.value;
  const move = first !== undefined && last !== undefined ? last - first : null;
  const fmt = (v: number) => (inUsd ? usd(v) : `${v.toLocaleString("en-US", { maximumFractionDigits: 2 })} PRL`);
  return (
    <div className="screen">
      <Header title="PRL" onBack={onClose} />
      <div className="asset-hero">
        <Coin name="PRL" native />
        <p className="hero-amt">
          {held === null ? "···" : hidden ? "•••" : formatPrl(snap!.balance, 4)} <small>PRL</small>
        </p>
      </div>
      {snap && price && !hidden && <p className="muted">{usd(prlToNumber(snap.balance) * price)}</p>}
      {snap && snap.immature > 0n && !hidden && <p className="muted small">plus {formatPrl(snap.immature)} PRL mined, spendable after 100 blocks</p>}
      <div className="actions three">
        <button className="btn primary" onClick={() => open({ kind: "send" })}>
          Send
        </button>
        <button className="btn" onClick={() => open({ kind: "receive" })}>
          Receive
        </button>
        <button className="btn" onClick={() => open({ kind: "trade", side: "buy" })}>
          Buy
        </button>
      </div>
      <section className="pricecard">
        <div className="row-head">
          <h3>Your PRL over time</h3>
          {move !== null && !hidden && (
            <span className={`delta ${move >= 0 ? "up" : "dn"}`}>
              {move >= 0 ? "+" : "-"}
              {fmt(Math.abs(move))}
            </span>
          )}
        </div>
        {hidden ? (
          <div className="chart empty">Balances are hidden (Settings → Display).</div>
        ) : (
          <Chart points={points} format={fmt} label={inUsd ? "Value of your PRL in dollars" : "Your PRL balance"} />
        )}
        <div className="periods wide">
          {VALUE_PERIODS.map((p) => (
            <button key={p.id} className={period === p.id ? "on" : ""} onClick={() => setPeriod(p.id)}>
              {p.id}
            </button>
          ))}
        </div>
        <p className="muted small">
          {inUsd ? "What the PRL you held was worth at each moment, at that moment's price. " : "How many PRL this wallet held. "}
          Worked out from this wallet's own payments; only the coins Keshi knows about are counted.
        </p>
      </section>
      <Watched net={net} price={price} hidden={hidden} reloadKey={snap?.updated} snap={snap} secrets={secrets} />
    </div>
  );
}

interface WatchedAddress {
  name: string;
  address: string;
}

/** Addresses followed without their keys: a mining payout address, another wallet. Read only, nothing can be spent from here. */
function Watched({ net, price, hidden, reloadKey, snap, secrets }: { net: core.Network; price: number | null; hidden: boolean; reloadKey?: number; snap?: Ctx["snap"]; secrets: core.Secrets }) {
  const [list, setList] = useState<WatchedAddress[]>([]);
  // This wallet's own addresses (receive, change, mining, quantum-ready): already in the balance, so not worth watching.
  const [pqAddress, setPqAddress] = useState<string | null>(null);
  useEffect(() => {
    store.quantumAddress(secrets, net).then((p) => setPqAddress(p?.address ?? null)).catch(() => setPqAddress(null));
  }, [secrets, net.id]);
  const isOwn = (a: string) => {
    const x = a.toLowerCase();
    if (core.accountOf(secrets, net).derive(false, 0).address.toLowerCase() === x) return true;
    if (pqAddress?.toLowerCase() === x) return true;
    if (!snap) return false;
    return [...snap.addresses.map((d) => d.address), snap.receive.address, snap.changeAddr.address].some((o) => o.toLowerCase() === x);
  };
  const [balances, setBalances] = useState<Record<string, bigint | null>>({});
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [error, setError] = useState("");
  const [copied, copy] = useCopy();
  useEffect(() => {
    local.get<WatchedAddress[]>("watched").then((w) => setList(w ?? []));
  }, []);
  useEffect(() => {
    if (!list.length) return;
    const idx = new core.Indexer(net);
    for (const w of list)
      idx
        .address(w.address, false)
        .then((i) => setBalances((b) => ({ ...b, [w.address]: i.balance + i.unconfirmed })))
        .catch(() => setBalances((b) => ({ ...b, [w.address]: b[w.address] ?? null })));
  }, [list, net.id, reloadKey]);
  const save = async (next: WatchedAddress[]) => {
    setList(next);
    await local.set("watched", next);
  };
  const add = () => {
    const a = address.trim();
    if (!core.isValidAddress(a, net)) return setError(`That is not a valid ${net.hrp}1… address`);
    if (list.some((w) => w.address === a)) return setError("You already watch this address");
    if (isOwn(a)) return setError("This is one of your own addresses: it is already in your balance.");
    setError("");
    save([...list, { name: name.trim() || `Watched ${list.length + 1}`, address: a }]);
    setName("");
    setAddress("");
    setAdding(false);
  };
  const total = list.reduce((s, w) => s + (balances[w.address] ?? 0n), 0n);
  return (
    <section>
      <div className="row-head">
        <h3>Watched addresses</h3>
        {list.length > 0 && !hidden && <span className="muted small">{formatPrl(total, 2)} PRL</span>}
      </div>
      <p className="muted small">Follow any Pearl address without its keys: a mining payout address, a cold wallet, a friend. Keshi only reads its balance; nothing can be spent from here, and these coins are not in your total.</p>
      {list.length > 0 && (
        <ul className="list watched">
          {list.map((w) => {
            const b = balances[w.address];
            return (
              <li key={w.address}>
                <div className="row">
                  <span className="main">
                    <span translate="no">{w.name}</span>
                    <small>{short(w.address, 10)}</small>
                  </span>
                  <span className="main end">
                    <span className="amt">{hidden ? "•••" : b === undefined ? "···" : b === null ? "?" : `${formatPrl(b, 4)} PRL`}</span>
                    <small>{hidden || !b || !price ? (b === null ? "could not be read" : "") : usd(prlToNumber(b) * price)}</small>
                  </span>
                </div>
                <div className="tools">
                  <button className="link" onClick={() => copy(w.address, w.address)} aria-label={`Copy ${w.name}`}>
                    {copied === w.address ? "Copied" : "Copy address"}
                  </button>
                  <button className="link" onClick={() => save(list.filter((x) => x.address !== w.address))}>
                    Remove
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {adding ? (
        <>
          <label className="field">
            <span>Name</span>
            <input value={name} placeholder="Mining payouts" onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>Address</span>
            <input value={address} spellCheck={false} placeholder={`${net.hrp}1…`} onChange={(e) => setAddress(e.target.value.replace(/\s/g, ""))} />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions">
            <button className="btn primary" onClick={add}>
              Watch this address
            </button>
            <button className="btn" onClick={() => { setAdding(false); setError(""); }}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <button className="btn" onClick={() => setAdding(true)}>
          Watch an address
        </button>
      )}
    </section>
  );
}

/** Send ETH or WPEARL from the wallet's Ethereum address to another one. No Keshi fee. */
function EthSend({ asset, secrets, price, onClose }: Ctx & { asset: EthAssetName; onClose: () => void }) {
  const own = useMemo(() => core.ethAccountOf(secrets).address, [secrets]);
  const [hold, setHold] = useState<store.EthHoldings | null>(null);
  const [ethUsd, setEthUsd] = useState<number | null>(null);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [max, setMax] = useState(false);
  const [review, setReview] = useState<{ plan: core.EthSendPlan; contract: boolean; twin?: string; first: boolean } | null>(null);
  const [noFee, setNoFee] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [hash, setHash] = useState("");
  const [pasteHint, setPasteHint] = useState("");
  const toRef = useRef<HTMLTextAreaElement>(null);
  // An earlier transaction whose fate is not settled (1.0.8): no new send is prepared until it is.
  const [earlier, setEarlier] = useState<store.EthWait | null>(null);
  useEffect(() => {
    store.ethHoldings(secrets).then(setHold).catch(() => setError("Could not reach Ethereum just now. Try again in a moment."));
    ethUsdNow().then(setEthUsd);
    store.unconfirmedEthSend(secrets).then(setEarlier).catch(() => {});
  }, [secrets]);
  const have = hold ? (asset === "ETH" ? hold.eth : hold.wprl) : null;
  const fmt = (v: bigint) => (asset === "ETH" ? core.formatEth(v, 6).replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, ".0") : formatPrl(v, 4));
  const dollars = (v: bigint) => (asset === "ETH" ? (ethUsd ? (Number(v) / 1e18) * ethUsd : null) : price ? prlToNumber(v) * price : null);
  const feeUsd = (wei: bigint) => (ethUsd ? usd((Number(wei) / 1e18) * ethUsd) : "");
  const parse = (t: string) => (asset === "ETH" ? core.parseUnits(t, 18) : parsePrl(t));
  const typed = max ? null : parse(amount);

  const paste = async () => {
    setPasteHint("");
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) throw new Error("empty");
      setError("");
      setTo(text.replace(/\s/g, ""));
    } catch {
      toRef.current?.focus();
      setPasteHint("Press Ctrl+V (or long-press) to paste the address here.");
    }
  };

  const prepare = async () => {
    setError("");
    setNoFee(false);
    const problem = core.ethRecipientProblem(to, own, await store.ethTokens().catch(() => []));
    if (problem) return setError(problem);
    if (!hold) return setError("Still reading your Ethereum address. Try again in a moment.");
    // A transaction whose answer was lost may still go through: no other one is prepared until its fate is known.
    const waiting = await store.unconfirmedEthSend(secrets).catch(() => null);
    setEarlier(waiting);
    if (waiting) return;
    const value = max ? "max" : parse(amount);
    if (value === null || value === 0n) return setError(asset === "ETH" ? "Enter an amount in ETH, for example 0.01" : "Enter an amount in WPEARL, for example 12.5");
    setBusy(true);
    try {
      const rpc = new core.EthRpc();
      const plan = await core.planEthSend(rpc, own, to.trim(), value, { eth: hold.eth, token: hold.wprl }, asset === "WPEARL" ? core.WPRL_CONTRACT : undefined);
      const [contract, history] = await Promise.all([rpc.isContract(to.trim()).catch(() => false), store.ethActivity(secrets).catch(() => [] as core.EthActivity[])]);
      const known = [...new Set(history.map((h) => h.counterparty?.toLowerCase()).filter((x): x is string => !!x))];
      const twin = core.lookalikeOf(to.trim().toLowerCase(), known);
      setReview({ plan, contract, twin, first: !known.includes(to.trim().toLowerCase()) });
    } catch (e) {
      if (errText(e) === "NO_ETH_FOR_FEE") setNoFee(true);
      else setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    if (!review) return;
    setBusy(true);
    setError("");
    try {
      setHash(await store.sendEth(secrets, review.plan));
    } catch (e) {
      // Fees rose past the reviewed ceiling (1.0.8): back to the form, to review the new figures.
      if (errText(e) === store.FEE_ROSE) setReview(null);
      setError(errText(e));
      setBusy(false);
    }
  };

  if (hash)
    return (
      <div className="screen">
        <div className="done">
          <div className="pearl" aria-hidden="true" />
          <h2>Sent</h2>
          <p className="muted">
            {fmt(review!.plan.amount)} {asset} is on its way to {short(to.trim())}. Ethereum confirms it in a minute or two.
          </p>
        </div>
        <div className="stack">
          <a className="btn" href={`https://etherscan.io/tx/${hash}`} target="_blank" rel="noreferrer noopener">
            View on Etherscan
          </a>
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    );

  if (review) {
    const p = review.plan;
    const value = dollars(p.amount);
    return (
      <div className="screen">
        <Header title={`Review ${asset} send`} onBack={() => !busy && setReview(null)} />
        <p className="hero-amt">
          {fmt(p.amount)} <small>{asset}</small>
        </p>
        <dl className="rows">
          <Row k="To" v={<Addr value={to.trim()} className="mono-wrap addr-in" />} />
          <Row k="Network" v="Ethereum" />
          {value !== null && <Row k="Value" v={usd(value)} />}
          <Row k="Ethereum fee" v={`up to ${core.formatEth(p.fee, 6)} ETH${feeUsd(p.fee) ? ` (${feeUsd(p.fee)})` : ""}`} />
          <Row k="Keshi fee" v="None" />
          {asset === "ETH" && <Row k="Total leaving your address" v={`up to ${core.formatEth(p.amount + p.fee, 6)} ETH`} />}
          {hold && asset === "WPEARL" && <Row k="Your WPEARL after" v={<After from={`${formatPrl(hold.wprl, 4)} WPEARL`} to={`${formatPrl(hold.wprl - p.amount < 0n ? 0n : hold.wprl - p.amount, 4)} WPEARL`} />} />}
          {hold && (() => {
            const left = hold.eth - p.fee - (asset === "ETH" ? p.amount : 0n);
            return <Row k="Your ETH after" v={<After from={`${fmtEth(hold.eth)} ETH`} to={`at least ${fmtEth(left < 0n ? 0n : left)} ETH`} />} />;
          })()}
        </dl>
        {review.twin && (
          <p className="hint warn">
            This address looks like {short(review.twin, 6)}, which you have dealt with before, but it is a different address. Scammers forge look-alikes. Check every character before sending.
          </p>
        )}
        {!review.twin && review.first && <p className="hint">First send to this address from this wallet.</p>}
        {review.contract && (
          <p className="hint">This address is a smart contract, not a simple wallet. Exchanges and smart wallets work this way; make sure it accepts {asset} on Ethereum.</p>
        )}
        <p className="muted small">Ethereum transfers cannot be reversed. Only send to an Ethereum address (0x…): never to a Pearl address, and never to an exchange that does not list {asset}.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="grow" />
        <button className="btn primary" disabled={busy} onClick={send}>
          {busy ? "Sending…" : `Send ${asset}`}
        </button>
      </div>
    );
  }

  return (
    <div className="screen">
      <Header title={`Send ${asset}`} onBack={onClose} />
      <p className="muted small">From your Ethereum address in Keshi, to another Ethereum address (0x…).</p>
      {earlier && (
        <p className="hint warn">
          {store.ethWaitText(earlier)}{" "}
          {earlier.op.chain === "Ethereum" && (
            <a href={`https://etherscan.io/tx/${earlier.op.hash}`} target="_blank" rel="noreferrer noopener">
              Check it on Etherscan
            </a>
          )}
        </p>
      )}
      <label className="field">
        <span>To</span>
        <div className="with-btn">
          <textarea ref={toRef} rows={2} placeholder="0x…" spellCheck={false} value={to} onChange={(e) => {
              setError("");
              setPasteHint("");
              setTo(e.target.value.replace(/\s/g, ""));
            }} />
          {!to && (
            <button type="button" onClick={paste} aria-label="Paste address">
              Paste
            </button>
          )}
        </div>
        {pasteHint && <small className="muted">{pasteHint}</small>}
      </label>
      <label className="field">
        <span>
          Amount <em>{have === null ? "reading…" : `${fmt(have)} ${asset} available`}</em>
        </span>
        <div className="with-btn">
          <input inputMode="decimal" placeholder="0.00" value={max ? (have === null ? "" : asset === "ETH" ? core.formatEth(have, 8) : formatPrl(have)) : amount} readOnly={max} onChange={(e) => setAmount(e.target.value)} />
          <button
            className={max ? "on" : ""}
            onClick={() => {
              setMax(!max);
              setAmount("");
            }}
          >
            Max
          </button>
        </div>
      </label>
      {typed && dollars(typed) !== null ? <p className="muted small">{usd(dollars(typed)!)}</p> : null}
      {max && asset === "ETH" && <p className="muted small">Everything you hold, less the Ethereum fee, which is taken from the same ETH. The exact amount is on the next screen.</p>}
      {max && asset !== "ETH" && <p className="muted small">Everything you hold. The Ethereum fee is paid in ETH, on top.</p>}
      {noFee && hold && (
        <GetEth
          address={own}
          lead={
            asset === "ETH"
              ? `There is not enough ETH left for the Ethereum fee. Send a little less, or add some ETH: you have ${core.formatEth(hold.eth, 6)} ETH.`
              : `Sending WPEARL is an Ethereum transaction: its fee is paid in ETH, and this address has ${core.formatEth(hold.eth, 6)} ETH. Add a little ETH first.`
          }
        />
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="grow" />
      <button className="btn primary" disabled={busy || !to || (!max && !amount)} onClick={prepare}>
        {busy ? "Checking…" : "Review"}
      </button>
    </div>
  );
}

/* ---------------------------------------------- Sending tokens and inscriptions */

/** A Pearl address field with a Paste button, shared by the token and inscription sends. */
function PearlTo({ value, onChange, net }: { value: string; onChange: (v: string) => void; net: core.Network }) {
  const [hint, setHint] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const paste = async () => {
    setHint("");
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) throw new Error("empty");
      onChange(text.replace(/\s/g, ""));
    } catch {
      ref.current?.focus();
      setHint("Press Ctrl+V (or long-press) to paste the address here.");
    }
  };
  return (
    <label className="field">
      <span>To</span>
      <div className="with-btn">
        <textarea ref={ref} rows={2} placeholder={`${net.hrp}1…`} spellCheck={false} value={value} onChange={(e) => onChange(e.target.value.replace(/\s/g, ""))} />
        {!value && (
          <button type="button" onClick={paste} aria-label="Paste address">
            Paste
          </button>
        )}
      </div>
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
}

const pearlAddressProblem = (to: string, net: core.Network): string | null => {
  const a = to.trim();
  if (!a) return `Enter the ${net.hrp}1… address to send to`;
  if (/^0x[0-9a-fA-F]{40}$/.test(a)) return "This is an Ethereum address. PRL-20 tokens and inscriptions live on Pearl: send them to a Pearl address.";
  if (!core.isValidAddress(a, net)) return `That is not a valid ${net.hrp}1… address`;
  return null;
};

/**
 * Send a PRL-20 token. On Pearl this takes two steps: Keshi writes a transfer
 * note for the amount on the address that holds the tokens, and once the
 * token index has accepted it, sends the coin carrying the note to the
 * recipient. The second step happens on its own while this screen is open,
 * and can be finished later from Tokens.
 */
/** The same recipient checks for every kind of transfer: a look-alike of an address used before, or a first transfer to this one. */
function RecipientRisk({ to, known }: { to: string; known: string[] }) {
  const twin = core.lookalikeOf(to, known);
  if (twin)
    return (
      <p className="hint warn">
        This address looks like {short(twin, 6)}, which you have used before, but it is a different address. Scammers forge look-alikes. Check every character before sending.
      </p>
    );
  if (!known.includes(to)) return <p className="hint">First transfer to this address from this wallet.</p>;
  return null;
}

function TokenSend({ token, have, secrets, net, snap, reload, onClose }: Ctx & { token: core.Token; have: bigint; onClose: () => void }) {
  const [to, setTo] = useState("");
  const [known, setKnown] = useState<string[]>([]);
  useEffect(() => {
    store.knownAddresses(snap).then(setKnown).catch(() => {});
  }, [snap]);
  const [amount, setAmount] = useState("");
  const [q, setQ] = useState<store.TransferQuote | null>(null);
  const [phase, setPhase] = useState<"edit" | "review" | "waiting" | "done">("edit");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [txid, setTxid] = useState("");

  // While the screen is open, hand the coin over as soon as the index has accepted the note.
  const ticking = useRef(false);
  useEffect(() => {
    if (phase !== "waiting") return;
    let alive = true;
    const tick = async () => {
      if (ticking.current) return;
      ticking.current = true;
      try {
        if (!(await store.transferReady(net))) return;
        const id = await store.deliverTransfer(secrets, net);
        if (!alive) return;
        setTxid(id);
        setPhase("done");
        reload();
      } catch (e) {
        if (alive) setError(errText(e));
      } finally {
        ticking.current = false;
      }
    };
    void tick();
    const id = setInterval(tick, 15_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [phase]);

  const review = async () => {
    setError("");
    const problem = pearlAddressProblem(to, net);
    if (problem) return setError(problem);
    if (!/^\d+$/.test(amount.trim()) || BigInt(amount.trim()) === 0n) return setError("Enter a whole number of tokens, for example 1000");
    const n = BigInt(amount.trim());
    if (n > have) return setError(`You hold ${have.toLocaleString("en-US")} ${token.name}`);
    if (!snap) return setError("Still loading your wallet. Try again in a moment.");
    setBusy(true);
    try {
      setQ(await store.quoteTokenTransfer(secrets, net, snap, token.ticker, token.name, n, to));
      setPhase("review");
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!q || !snap) return;
    setBusy(true);
    setError("");
    try {
      await store.startTokenTransfer(secrets, net, snap, q);
      setPhase("waiting");
      reload();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  if (phase === "done")
    return (
      <>
        <div className="done">
          <div className="pearl" aria-hidden="true" />
          <h2>Sent</h2>
          <p className="muted">
            {q ? `${q.amount.toLocaleString("en-US")} ${q.name}` : token.name} {q ? `is on its way to ${short(q.to)}` : "is on its way"}. The token index credits it once the payment confirms.
          </p>
        </div>
        <div className="stack">
          <a className="btn" href={net.explorerTx.replace("{txid}", txid)} target="_blank" rel="noreferrer noopener">
            View on the Pearl explorer
          </a>
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </>
    );

  if (phase === "waiting")
    return (
      <>
        <Header title={`Sending ${token.name}`} onBack={onClose} />
        <div className="card">
          <p>
            <b>Step 1 of 2 done.</b> The transfer note for {q?.amount.toLocaleString("en-US")} {token.name} is published.
          </p>
          <p className="muted small">
            Keshi now waits for the token index to accept it, usually one block (a few minutes), then sends the tokens to {q ? short(q.to) : "the recipient"} on its own. You can close this screen: Tokens shows the transfer until it is finished.
          </p>
        </div>
        <p className="muted small">Checking every 15 seconds…</p>
        {error && <p className="hint">{error}</p>}
        <div className="grow" />
        <button className="btn" onClick={onClose}>
          Close, finish later
        </button>
      </>
    );

  if (phase === "review" && q) {
    const fees = q.plan.fee + q.revealFee + q.deliverFee;
    return (
      <>
        <Header title="Review token send" onBack={() => !busy && setPhase("edit")} />
        <p className="hero-amt">
          {q.amount.toLocaleString("en-US")} <small>{q.name}</small>
        </p>
        <dl className="rows">
          <Row k="To" v={<Addr value={q.to} className="mono-wrap addr-in" />} />
          <Row k="Goes with it" v="About 0.0005 PRL, the small coin that carries the tokens" />
          <Row k="Network fees" v={`about ${formatPrl(fees, 8).replace(/0+$/, "").replace(/\.$/, "")} PRL in all`} />
          <Row k="Keshi fee" v="None" />
        </dl>
        <RecipientRisk to={q.to} known={known} />
        <div className="card">
          <p className="small">Sending a PRL-20 token takes two Pearl transactions:</p>
          <ol className="howto">
            <li>Keshi writes a transfer note for this amount on your address.</li>
            <li>Once the token index accepts it, usually one block later, Keshi sends the small coin carrying the note to the recipient. The tokens travel with it.</li>
          </ol>
        </div>
        <p className="muted small">Token sends cannot be reversed. Check the address before you confirm.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="grow" />
        <button className="btn primary" disabled={busy} onClick={confirm}>
          {busy ? "Sending…" : `Send ${q.name}`}
        </button>
      </>
    );
  }

  return (
    <>
      <Header title={`Send ${token.name}`} onBack={onClose} />
      <PearlTo value={to} net={net} onChange={(v) => { setError(""); setTo(v); }} />
      <label className="field">
        <span>
          Amount <em>{have.toLocaleString("en-US")} {token.name} available</em>
        </span>
        <div className="with-btn">
          <input inputMode="numeric" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, ""))} />
          <button onClick={() => setAmount(have.toString())}>Max</button>
        </div>
      </label>
      <p className="muted small">PRL-20 amounts are whole numbers. The recipient needs a Pearl address (prl1…); a wallet that understands PRL-20 tokens will show them.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="grow" />
      <button className="btn primary" disabled={busy || !to || !amount} onClick={review}>
        {busy ? "Calculating…" : "Review"}
      </button>
    </>
  );
}

/** Send an inscription (picture, text, file): the coin that holds it goes to the recipient, as the first output. */
function InscriptionSend({ ins, pic, held, secrets, net, snap, reload, onClose }: Ctx & { ins: core.Inscription; pic?: string; held: core.Inscription[]; onClose: () => void }) {
  const [to, setTo] = useState("");
  const [known, setKnown] = useState<string[]>([]);
  useEffect(() => {
    store.knownAddresses(snap).then(setKnown).catch(() => {});
  }, [snap]);
  const [r, setR] = useState<{ plan: core.Plan; together: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [txid, setTxid] = useState("");
  const title = ins.number >= 0 ? `Inscription #${ins.number.toLocaleString("en-US")}` : "Inscription";

  const review = async () => {
    setError("");
    const problem = pearlAddressProblem(to, net);
    if (problem) return setError(problem);
    if (!snap) return setError("Still loading your wallet. Try again in a moment.");
    setBusy(true);
    try {
      setR(await store.quoteInscriptionSend(net, snap, ins, held, to));
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    if (!r || !snap) return;
    setBusy(true);
    setError("");
    try {
      setTxid(await store.pay(secrets, net, snap, r.plan));
      reload();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };
  const tile = pic ? <img className="thumb big" src={pic} alt="" /> : <span className="thumb glyph big">{ins.image ? "🖼" : ins.contentType === "application/json" ? "{ }" : "Aa"}</span>;

  if (txid)
    return (
      <>
        <div className="done">
          <div className="pearl" aria-hidden="true" />
          <h2>Sent</h2>
          <p className="muted">{title} is on its way to {short(r!.plan.to)}. It belongs to them once the payment confirms.</p>
        </div>
        <div className="stack">
          <a className="btn" href={net.explorerTx.replace("{txid}", txid)} target="_blank" rel="noreferrer noopener">
            View on the Pearl explorer
          </a>
          <button className="btn primary" onClick={onClose}>
            Done
          </button>
        </div>
      </>
    );

  if (r)
    return (
      <>
        <Header title="Review inscription send" onBack={() => !busy && setR(null)} />
        <div className="ins-hero">
          {tile}
          <div>
            <b>{title}</b>
            <p className="muted small">{ins.preview || ins.contentType || "file"}</p>
          </div>
        </div>
        <dl className="rows">
          <Row k="To" v={<Addr value={r.plan.to} className="mono-wrap addr-in" />} />
          <Row k="Goes with it" v={`${formatPrl(r.plan.amount, 8).replace(/0+$/, "").replace(/\.$/, "")} PRL, the small coin that holds it`} />
          <Row k="Network fee" v={`${formatPrl(r.plan.fee, 8).replace(/0+$/, "").replace(/\.$/, "")} PRL`} />
          <Row k="Keshi fee" v="None" />
        </dl>
        <RecipientRisk to={r.plan.to} known={known} />
        {r.together > 1 && <p className="hint warn">This coin holds {r.together} inscriptions. They all go to the recipient together.</p>}
        <p className="muted small">Inscription sends cannot be reversed. Check the address before you confirm.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="grow" />
        <button className="btn primary" disabled={busy} onClick={confirm}>
          {busy ? "Sending…" : "Send inscription"}
        </button>
      </>
    );

  return (
    <>
      <Header title={`Send ${title}`} onBack={onClose} />
      <div className="ins-hero">
        {tile}
        <div>
          <b>{title}</b>
          <p className="muted small">{ins.preview || ins.contentType || "file"}</p>
        </div>
      </div>
      <PearlTo value={to} net={net} onChange={(v) => { setError(""); setTo(v); }} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="grow" />
      <button className="btn primary" disabled={busy || !to} onClick={review}>
        {busy ? "Calculating…" : "Review"}
      </button>
    </>
  );
}
