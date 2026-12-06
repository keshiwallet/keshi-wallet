import "@fontsource/bodoni-moda/latin-500.css";
import "@fontsource/bodoni-moda/latin-500-italic.css";
import "@fontsource-variable/hanken-grotesk/wght.css";
import "../ui/styles.css";
import "./android.css";
import { createRoot } from "react-dom/client";
import { App } from "../ui/app";
import { TermsGate } from "../ui/terms";
import { getSettings, useNativeStorage } from "../ext/platform";
import { agreeWithSetting, startLanguage } from "../ui/i18n";
import { openUrl, phoneClipboard, phoneFetch, phoneStore, refused, setBack, shell } from "./native";
import { UpdateBanner } from "./update";

declare const __KESHI_VERSION__: string;

// Keshi for Android: the extension's own wallet screens (src/ui), inside the phone app's shell.
// The wallet's files are the app's private files, the network is asked of the phone (https only),
// and the unlocked wallet lives in memory: closing the app locks it.
document.documentElement.dataset.app = "android";
if (shell) {
  // For checks: the addresses the app refused to ask since it opened.
  (globalThis as { __keshiRefused?: string[] }).__keshiRefused = refused;
  useNativeStorage(phoneStore);
  globalThis.fetch = phoneFetch as typeof fetch;
  try {
    Object.defineProperty(navigator, "clipboard", { value: phoneClipboard, configurable: true });
  } catch {}
  // A link opens in the phone's browser, never inside the wallet.
  document.addEventListener(
    "click",
    (e) => {
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!a) return;
      const href = a.getAttribute("href") ?? "";
      if (/^https?:\/\//i.test(href)) {
        e.preventDefault();
        openUrl(href);
      }
    },
    true,
  );
  setBack(() => {
    const b = document.querySelector<HTMLButtonElement>("button[data-back]");
    if (!b) return false;
    b.click();
    return true;
  });
  // The phone's bars follow the wallet's theme.
  const native = shell;
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const paint = () => {
    const t = document.documentElement.dataset.theme;
    native.theme(t === "dark" || (t !== "light" && dark.matches));
  };
  new MutationObserver(paint).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  dark.addEventListener("change", paint);
  paint();

  // A file cannot be saved from here: what the screens would download (history, payouts) is copied instead,
  // and the screen says so. Only text made by the wallet itself takes this road.
  const urls = new Map<string, Blob>();
  const create = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (o: Blob | MediaSource) => {
    const u = create(o);
    if (o instanceof Blob) urls.set(u, o);
    return u;
  };
  const revoke = URL.revokeObjectURL.bind(URL);
  URL.revokeObjectURL = (u: string) => {
    setTimeout(() => urls.delete(u), 5000);
    revoke(u);
  };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    const blob = this.download ? urls.get(this.href) : undefined;
    if (!blob) return click.call(this);
    void blob.text().then((text) => {
      native.copy(text);
      say(`${this.download}: copied. Paste it into a note, a message to yourself or a spreadsheet app.`);
    });
  };
}

/** A short line at the bottom of the screen, gone after a few seconds. */
function say(text: string): void {
  const el = document.createElement("div");
  el.className = "app-toast";
  el.setAttribute("role", "status");
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 6000);
}

startLanguage();
void getSettings().then((s) => agreeWithSetting(s.language)).catch(() => {});

createRoot(document.getElementById("root")!).render(
  <>
    <TermsGate>
      <App />
    </TermsGate>
    {/* A newer version on keshiwallet.com (1.0.8): said, never installed by the app itself. */}
    {shell && <UpdateBanner current={__KESHI_VERSION__} open={openUrl} />}
  </>,
);
