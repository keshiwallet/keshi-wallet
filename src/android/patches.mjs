// Keshi for Android: the few places where the shared screens differ on the phone.
//
// They are changed here, for the Android build only, so that the extension's code (and therefore its
// published, reproducible Store files) stays exactly as it is. Each text must be found exactly once:
// if a later version of app.tsx changes one of them, the Android build stops instead of shipping a
// screen that promises a notification that will never come, or an unlock button that does nothing.

const NOTE = '<p className="muted small">Alerts when a worker stops or a payment arrives need the Keshi extension for Chrome: the phone app checks nothing once it is closed.</p>';

const BIO_BUTTON = `{bioOn && (
            <button className="bio" disabled={busy} onClick={byFinger}>
              <Icon name="fingerprint" size={18} /> Use fingerprint or face
            </button>
          )}
          `;

export const PATCHES = [
  {
    why: "The phone's Back button presses the screen's own Back, whatever language its label is shown in.",
    find: `<button className="icon" onClick={onBack} aria-label="Back">`,
    replace: `<button className="icon" onClick={onBack} aria-label="Back" data-back="">`,
  },
  {
    why: "The fingerprint icon.",
    find: `  lock: "M7 10.5V8a5 5 0 0 1 10 0v2.5M6 10.5h12v9H6v-9Z",`,
    replace: `  lock: "M7 10.5V8a5 5 0 0 1 10 0v2.5M6 10.5h12v9H6v-9Z",
  fingerprint: "M6.5 8.5a6.5 6.5 0 0 1 11.5 2.5v2M4.5 12.5a8 8 0 0 1 1-4M12 7a4.5 4.5 0 0 1 4.5 4.5c0 3-.5 5.5-1.5 8M9.5 11.5c0 3.5-.5 6-1.5 8M12 11.5c0 2.7-.4 5.4-1.3 7.5M14.5 14.5c-.2 1.8-.6 3.5-1.3 5",`,
  },
  {
    why: "Unlock: the password may come from the phone's secure hardware instead of the keyboard.",
    find: `  const go = async () => {
    if (running.current || !pw) return; // one attempt at a time, so each wrong password is counted`,
    replace: `  const go = async (given?: unknown) => {
    const word = typeof given === "string" ? given : pw;
    if (running.current || !word) return; // one attempt at a time, so each wrong password is counted`,
  },
  {
    why: "Unlock: that password is the one tried.",
    find: `      const s = await store.unlock(pw, code);
      if (UNLOCK_STYLE) {`,
    replace: `      const s = await store.unlock(word, code);
      if (UNLOCK_STYLE) {`,
  },
  {
    why: "Unlock: fingerprint or face, asked at once when it is on.",
    find: `  const typed = pw.length;
  if (forgot) return <ForgotPassword onBack={() => setForgot(false)} onErased={onErased} />;`,
    replace: `  const typed = pw.length;
  const [bioOn, setBioOn] = useState(() => bio.enabled());
  const byFinger = async () => {
    if (running.current) return;
    setError("");
    try {
      const word = await bio.unlock();
      setPw(word);
      await go(word);
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "cancel") return;
      if (code === "invalidated") {
        bio.forget();
        setBioOn(false);
        setError("The fingerprints or faces on this phone changed. Enter your password, then turn fingerprint or face unlock on again in Settings.");
      } else setError(errText(e));
    }
  };
  useEffect(() => {
    if (bioOn) void byFinger();
  }, []);
  if (forgot) return <ForgotPassword onBack={() => setForgot(false)} onErased={onErased} />;`,
  },
  {
    why: "Unlock (plain screen): the fingerprint button.",
    find: `          <button className="link" onClick={() => setForgot(true)}>
            Forgot your password?`,
    replace: `          ${BIO_BUTTON}<button className="link" onClick={() => setForgot(true)}>
            Forgot your password?`,
  },
  {
    why: "Unlock (pearl screen): the fingerprint button.",
    find: `        <button className="forgot" onClick={() => setForgot(true)}>
          Forgot your password?`,
    replace: `        ${BIO_BUTTON}<button className="forgot" onClick={() => setForgot(true)}>
          Forgot your password?`,
  },
  {
    why: "Settings: one more screen.",
    find: `useState<"menu" | "phrase" | "contacts" | "sites" | "twostep" | "wallets">("menu");`,
    replace: `useState<"menu" | "phrase" | "contacts" | "sites" | "twostep" | "wallets" | "biometric">("menu");`,
  },
  {
    why: "Settings: the fingerprint or face screen.",
    find: `  if (view === "twostep") return <TwoStep secrets={secrets} setSecrets={setSecrets} onClose={() => setView("menu")} />;`,
    replace: `  if (view === "twostep") return <TwoStep secrets={secrets} setSecrets={setSecrets} onClose={() => setView("menu")} />;
  if (view === "biometric") return <BioSetting secrets={secrets} onClose={() => setView("menu")} />;`,
  },
  {
    why: "Settings: its line in the menu, under two-step unlock.",
    find: `            Two-step unlock <small>{secrets.totp ? "On" : "Off"}</small>
          </button>
        </li>`,
    replace: `            Two-step unlock <small>{secrets.totp ? "On" : "Off"}</small>
          </button>
        </li>
        <li>
          <button onClick={() => setView("biometric")}>
            Fingerprint or face unlock <small>{bio.enabled() ? "On" : bio.state() === "ready" ? "Off" : "Not available"}</small>
          </button>
        </li>`,
  },
  {
    why: "Miner alerts run in the extension's background, which the phone app does not have.",
    find: `            <div className="card">
              <label className="check">
                <input type="checkbox" checked={m.alert} onChange={(e) => save({ ...m, alert: e.target.checked })} />`,
    replace: `            ${NOTE}
            {BACKGROUND && (<><div className="card">
              <label className="check">
                <input type="checkbox" checked={m.alert} onChange={(e) => save({ ...m, alert: e.target.checked })} />`,
  },
  {
    why: "End of the two alert cards opened above.",
    find: `              </label>
            </div>
            <button className="btn" onClick={() => save(null)}>
              Stop following`,
    replace: `              </label>
            </div></>)}
            <button className="btn" onClick={() => save(null)}>
              Stop following`,
  },
  {
    why: "Bridge arrival notifications need the background too.",
    find: `<p className="muted small">{alertOn ? "Keshi notifies you when a crossing arrives, even closed. Settings, Privacy, to turn it off." : "Arrival notifications are off (Settings, Privacy). Your crossings are listed here."}</p>`,
    replace: `<p className="muted small">Your crossings are listed here. The list updates each time you open Keshi.</p>`,
  },
  {
    why: "The setting for those notifications has nothing to turn on in the phone app.",
    find: `          <BridgeAlertSetting />`,
    replace: `          {BACKGROUND && <BridgeAlertSetting />}`,
  },
  {
    why: "The Pearl price alert is watched by the extension's background.",
    find: `      {settings.network === "mainnet" && (
        <>
          <h4 className="group">Alerts</h4>`,
    replace: `      {BACKGROUND && settings.network === "mainnet" && (
        <>
          <h4 className="group">Alerts</h4>`,
  },
];

/** Added at the end of app.tsx in the Android build. */
export const APPEND = `
import { bio } from "../android/native";

/** The phone app has no background task: what needs one is not offered. */
const BACKGROUND: boolean = false;

/** Keshi for Android: unlock with a fingerprint or face. The password is kept by the phone's secure hardware. */
function BioSetting({ secrets, onClose }: { secrets: core.Secrets; onClose: () => void }) {
  const [on, setOn] = useState(() => bio.enabled());
  const state = bio.state();
  const [pw, setPw] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const turnOn = async () => {
    setBusy(true);
    setError("");
    try {
      await store.revealSecrets(pw, code); // the password is proved right before the phone is given it
      await bio.enroll(pw);
      setOn(true);
      setPw("");
      setCode("");
    } catch (e) {
      if ((e as { code?: string }).code !== "cancel") setError(errText(e) === "Wrong password" ? "Wrong wallet password" : errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Header title="Fingerprint or face unlock" onBack={onClose} />
      {on ? (
        <>
          <p className="muted">On. Your wallet password is kept in this phone's secure hardware and released only by a fingerprint or face registered on the phone; the password itself still works.</p>
          <p className="muted small">If you add or remove a fingerprint or face on the phone, Android destroys the stored copy and Keshi asks for the password again.</p>
          <button className="btn" onClick={() => { bio.forget(); setOn(false); }}>
            Turn off
          </button>
        </>
      ) : state !== "ready" ? (
        <p className="muted">
          {state === "unenrolled"
            ? "No fingerprint or face is registered on this phone. Add one in the phone's settings (Security), then come back here."
            : state === "none"
              ? "This phone has no fingerprint reader or strong face unlock, so this option is not available."
              : "The phone's fingerprint or face unlock is not available right now."}
        </p>
      ) : (
        <>
          <p className="muted">Unlock Keshi with a fingerprint or face instead of typing your password. Your password is encrypted by a key that lives in the phone's secure hardware and can only be used after the phone recognises you. Keshi never sees your fingerprint or face.</p>
          <p className="muted small">Android only allows this with a fingerprint or a face unlock of the strong class; anyone whose fingerprint or face is registered on this phone will be able to open the wallet. Two-step unlock, when on, is still asked for. Your recovery phrase stays the only way to restore the wallet elsewhere.</p>
          {secrets.totp && (
            <label className="field">
              <span>6-digit code</span>
              <input inputMode="numeric" placeholder="000000" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} />
            </label>
          )}
          <label className="field">
            <span>Wallet password</span>
            <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === "Enter" && turnOn()} />
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn primary" disabled={busy || !pw || (!!secrets.totp && code.replace(/\\s/g, "").length < 6)} onClick={turnOn}>
            {busy ? "Waiting for the phone…" : "Turn on"}
          </button>
        </>
      )}
    </>
  );
}
`;

/** The Android text of app.tsx: PATCHES applied (each found exactly once, or the build stops), then APPEND. */
export function patched(text) {
  for (const p of PATCHES) {
    const n = text.split(p.find).length - 1;
    if (n !== 1) throw new Error(`Keshi Android patch not applied (${p.why}): found ${n} times in app.tsx. Update src/android/patches.mjs.`);
    text = text.replace(p.find, () => p.replace);
  }
  return text + APPEND;
}

/** esbuild plugin for the Android build. */
export function androidPatches(root) {
  return {
    name: "keshi-android-patches",
    setup(build) {
      build.onLoad({ filter: /src[\\/]ui[\\/]app\.tsx$/ }, async (args) => {
        const { readFile } = await import("node:fs/promises");
        return { contents: patched(await readFile(args.path, "utf8")), loader: "tsx", resolveDir: `${root}/src/ui` };
      });
    },
  };
}
