import { useEffect, useState } from "react";
import { langNow } from "../ui/i18n";

// Keshi for Android, 1.0.8: says when a newer version is published, and nothing more. The app reads one small file
// on keshiwallet.com (the latest version number); when it is newer, a banner offers to open the Android page, where
// the user downloads and installs it. Nothing is downloaded or run by the app itself, and the page it opens is fixed
// here, never taken from that file: Android installs an update only when it is signed with Keshi's own key.

export const UPDATE_INFO = "https://keshiwallet.com/android-version.json";
export const UPDATE_PAGE = "https://keshiwallet.com/android";
/** Asked again while the app stays open. */
const EVERY_MS = 12 * 3600_000;

const parts = (v: string) => v.split(".").map((n) => Number(n));
/** Whether `remote` is a later version than `current` ("1.0.10" is later than "1.0.9"). */
export function isNewer(remote: string, current: string): boolean {
  if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(remote) || !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(current)) return false;
  const a = parts(remote), b = parts(current);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return false;
}

/** The latest Android version published on keshiwallet.com, or null when it cannot be read or makes no sense. */
export async function latestAndroid(fetcher: typeof fetch = (...a) => fetch(...a)): Promise<string | null> {
  try {
    const res = await fetcher(UPDATE_INFO, { cache: "no-store", headers: { accept: "application/json" } });
    if (!res.ok) return null;
    const text = await res.text();
    if (text.length > 2048) return null;
    const v = (JSON.parse(text) as { android?: unknown })?.android;
    return typeof v === "string" && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** The banner. "Later" hides it until the app is opened again. */
export function UpdateBanner({ current, open }: { current: string; open: (url: string) => void }) {
  const [next, setNext] = useState<string | null>(null);
  const [later, setLater] = useState(false);
  // Shown in the wallet only (its tabs are on screen), never over the terms, the setup or the unlock screen.
  const [inWallet, setInWallet] = useState(false);
  useEffect(() => {
    const look = () => setInWallet(!!document.querySelector("nav.tabs"));
    look();
    const o = new MutationObserver(look);
    o.observe(document.body, { childList: true, subtree: true });
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    let alive = true;
    const check = () =>
      latestAndroid().then((v) => {
        if (alive && v && isNewer(v, current)) setNext(v);
      });
    void check();
    const t = setInterval(check, EVERY_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [current]);
  if (!next || later || !inWallet) return null;
  const zh = langNow() === "zh";
  return (
    <div className="update-banner" role="status" translate="no">
      <span>{zh ? `Keshi ${next} 已发布。` : `Keshi ${next} is available.`}</span>
      <button className="btn small primary" onClick={() => open(UPDATE_PAGE)}>
        {zh ? "更新" : "Update"}
      </button>
      <button className="link small" onClick={() => setLater(true)}>
        {zh ? "稍后" : "Later"}
      </button>
    </div>
  );
}
