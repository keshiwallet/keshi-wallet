import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { isNewer, latestAndroid, UPDATE_INFO, UPDATE_PAGE } from "../src/android/update";

// Keshi for Android, 1.0.8: a newer version is announced, never installed or run by the app itself.
describe("Android update notice", () => {
  it("compares versions as numbers", () => {
    expect(isNewer("1.0.9", "1.0.8")).toBe(true);
    expect(isNewer("1.0.10", "1.0.9")).toBe(true);
    expect(isNewer("1.1.0", "1.0.99")).toBe(true);
    expect(isNewer("1.0.8", "1.0.8")).toBe(false);
    expect(isNewer("1.0.7", "1.0.8")).toBe(false);
    for (const odd of ["", "1.0", "1.0.9-beta", "<b>", "9999.0.0"]) expect(isNewer(odd, "1.0.8"), odd).toBe(false);
  });
  it("reads one small file, and takes nothing from it but a version number", async () => {
    const answer = (body: string, status = 200) => (async () => new Response(body, { status })) as unknown as typeof fetch;
    expect(await latestAndroid(answer('{"android":"1.0.9"}'))).toBe("1.0.9");
    expect(await latestAndroid(answer('{"android":"1.0.9","url":"https://evil.example/x.apk"}'))).toBe("1.0.9");
    expect(await latestAndroid(answer('{"android":"javascript:alert(1)"}'))).toBeNull();
    expect(await latestAndroid(answer("not json"))).toBeNull();
    expect(await latestAndroid(answer('{"android":"1.0.9"}', 404))).toBeNull();
    expect(await latestAndroid(answer(" ".repeat(5000)))).toBeNull();
    expect(await latestAndroid((async () => Promise.reject(new TypeError("offline"))) as unknown as typeof fetch)).toBeNull();
    expect(UPDATE_INFO).toBe("https://keshiwallet.com/android-version.json");
  });
  it("opens only Keshi's own Android page, and downloads nothing itself", () => {
    expect(UPDATE_PAGE).toBe("https://keshiwallet.com/android");
    const src = fs.readFileSync(new URL("../src/android/update.tsx", import.meta.url), "utf8");
    expect(src).toContain("open(UPDATE_PAGE)");
    expect(src).not.toMatch(/eval\(|new Function|\.apk["'`]|href=\{next/);
    expect(fs.readFileSync(new URL("../src/android/main.tsx", import.meta.url), "utf8")).toContain("<UpdateBanner current={__KESHI_VERSION__} open={openUrl} />");
  });
});

// Security review of the Android package (5 December 2026): the page runs and loads only Keshi's own files, and the
// app asks only the servers the extension itself is allowed to ask.
describe("Android: only Keshi's files, only Keshi's servers", () => {
  it("refuses any address outside the list, plain http, and a user name in the address", async () => {
    const { allowedUrl } = await import("../src/android/native");
    const hosts = new Set(["https://blockbook.pearlresearch.ai", "https://keshiwallet.com"]);
    expect(allowedUrl("https://blockbook.pearlresearch.ai/api/v2", hosts)).toBe(true);
    expect(allowedUrl("https://keshiwallet.com/android-version.json", hosts)).toBe(true);
    for (const bad of ["https://evil.example/x", "http://keshiwallet.com/x", "https://keshiwallet.com.evil.example/", "https://keshiwallet.com@evil.example/", "https://user:pw@keshiwallet.com/", "https://keshiwallet.com:8443/", "file:///data/x", "not a url"]) expect(allowedUrl(bad, hosts), bad).toBe(false);
  });
  it("takes its list from the extension's own, with LI.FI through Keshi's relay", () => {
    const b = fs.readFileSync(new URL("../build-android.mjs", import.meta.url), "utf8");
    expect(b).toContain('base.content_security_policy.extension_pages.split("connect-src ")[1]');
    expect(b).toContain('(h === "https://li.quest" ? LIFI_PROXY : h)');
    expect(b).toContain("__KESHI_HOSTS__: JSON.stringify(HOSTS)");
    expect(fs.readFileSync(new URL("../src/android/native.ts", import.meta.url), "utf8")).toContain('if (!allowedUrl(url)) {');
  });
  it("lets the page run no inline script and no code from elsewhere", () => {
    const html = fs.readFileSync(new URL("../android/app.html", import.meta.url), "utf8");
    const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)![1]!;
    for (const d of ["default-src 'none'", "script-src 'self'", "connect-src 'none'", "object-src 'none'", "base-uri 'none'", "form-action 'none'"]) expect(csp, d).toContain(d);
    expect(csp).not.toMatch(/script-src[^;]*('unsafe-inline'|'unsafe-eval'|https:|\*)/);
  });
});

// 6 December 2026: the name under the icon, and a signing key that never leaves the owner's computer or GitHub.
describe("Android: name and signing", () => {
  it("names the app Keshi Wallet under the icon", async () => {
    const { execFileSync } = await import("node:child_process");
    const os = await import("node:os");
    const path = await import("node:path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "keshi-pack-"));
    const www = path.join(dir, "www");
    fs.mkdirSync(www);
    fs.writeFileSync(path.join(www, "app.html"), "<!doctype html>");
    const apk = path.join(dir, "t.apk");
    execFileSync("python3", ["android/pack.py", "android/shell", www, "1.0.8", apk], { cwd: new URL("..", import.meta.url).pathname });
    const arsc = execFileSync("python3", ["-c", "import zipfile,sys;sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read('resources.arsc'))", apk]);
    const text = arsc.toString("latin1");
    expect(text).toContain("Keshi Wallet");
    expect(text).toContain("res/xml/data_extraction_rules.xml");
    expect(arsc.readUInt32LE(4)).toBe(arsc.length); // the table's size is its new size
    fs.rmSync(dir, { recursive: true, force: true });
  });
  it("signs on GitHub only with the pinned certificate, with Google's signer", () => {
    const wf = fs.readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
    const job = wf.slice(wf.indexOf("\n  android-sign:"));
    const build = wf.slice(wf.indexOf("\n  android-build:"), wf.indexOf("\n  android-sign:"));
    // The job that holds the key installs and runs nothing from npm; the one that runs the build tools holds no secret
    // and cannot write to the repository.
    expect(job).not.toMatch(/npm |node |npx /);
    expect(build).not.toContain("secrets.");
    expect(build).toContain("contents: read");
    expect(wf).toContain("permissions: {}");
    expect(wf.slice(wf.indexOf("\n  package:"), wf.indexOf("\n  publish:"))).toContain("contents: read");
    // Every action is pinned to one exact commit.
    for (const f of ["release.yml", "verify.yml"]) {
      const text = fs.readFileSync(new URL("../.github/workflows/" + f, import.meta.url), "utf8");
      for (const m of text.matchAll(/uses: (\S+)/g)) expect(m[1], f).toMatch(/@[0-9a-f]{40}$/);
      expect(text).not.toContain("cache: npm");
    }
    expect(job).toContain("secrets.ANDROID_KEY_P12");
    expect(job).toContain('"$bt/apksigner" sign --ks "$key" --ks-type PKCS12 --ks-pass env:ANDROID_KEY_PASSWORD');
    expect(job).toContain("android/SIGNING-CERT-SHA256.txt");
    expect(job).toContain('if [ "$got" != "$want" ]');
    expect(job).toContain("trap 'rm -f \"$key\"' EXIT");
  });
  it("the key maker cannot connect to anything, and runs only its own two scripts", () => {
    const html = fs.readFileSync(new URL("../android/keymaker/keshi-key-maker.html", import.meta.url), "utf8");
    const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)![1]!;
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toMatch(/'unsafe-inline'[^;]*;?\s*$|script-src[^;]*'unsafe-inline'/);
    expect((csp.match(/'sha256-/g) ?? []).length).toBe(2);
    expect(html).not.toMatch(/<script[^>]+src=/);
    const app = fs.readFileSync(new URL("../android/keymaker/app.js", import.meta.url), "utf8");
    expect(app).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|localStorage/);
  });
});

describe("Android: unlock screen with the keyboard open", () => {
  it("puts the dial in the room above the form and shrinks it when the screen gets shorter", () => {
    const css = fs.readFileSync(new URL("../src/android/android.css", import.meta.url), "utf8");
    expect(css).toContain("[data-app] .unlock .stage { position: relative; flex: 1 1 auto; min-height: 0;");
    expect(css).toContain("transform: scale(var(--k))");
    expect(css).toMatch(/@media \(max-height: 480px\)/);
  });
});
