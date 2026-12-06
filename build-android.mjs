// Builds Keshi for Android into dist/android:
//
//   node build-android.mjs
//
//   dist/android/www                     the wallet's screens (the extension's own, src/ui, with src/android)
//   dist/android/keshi-<version>-unsigned.apk
//
// The extension build (build.mjs) is not touched: its Store files stay exactly the same.
// The package is not signed here. Android installs only a signed package, and an update only when it is signed
// with the same key as the version already on the phone: see android/README.md.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { androidPatches } from "./src/android/patches.mjs";

const OUT = "dist/android";
const fees = JSON.parse(readFileSync("fees.config.json", "utf8"));
const base = JSON.parse(readFileSync("static/manifest.base.json", "utf8"));
const version = base.version;
if (!/^\d+\.\d{1,2}\.\d{1,2}$/.test(version)) throw new Error("Unexpected version: " + version);
const { lifiApiKey: _ignored, ...feesForBuild } = fees;
// Same relay as the extension: the app never carries the LI.FI key.
const LIFI_PROXY = process.env.KESHI_LIFI_PROXY ?? "https://lifi.keshiwallet.com";

// The servers the app may talk to (1.0.8): the extension's own list, read from its content security policy, with
// LI.FI through Keshi's relay, and keshiwallet.com for the "newer version" notice. Anything else is refused by the page.
const HOSTS = [
  ...new Set([
    ...base.content_security_policy.extension_pages.split("connect-src ")[1].split(";")[0].trim().split(/\s+/).map((h) => (h === "https://li.quest" ? LIFI_PROXY : h)),
    "https://keshiwallet.com",
  ]),
];
for (const h of HOSTS) if (!/^https:\/\/[a-z0-9.-]+$/.test(h)) throw new Error("Unexpected host in the list: " + h);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(`${OUT}/www`, { recursive: true });

await build({
  entryPoints: { app: "src/android/main.tsx" },
  bundle: true,
  format: "iife",
  target: ["chrome111"],
  outdir: `${OUT}/www`,
  minify: true,
  banner: { js: "/*! Keshi wallet. Copyright (c) 2026 Keshi (contact@keshiwallet.com). All rights reserved. */" },
  legalComments: "none",
  loader: { ".woff2": "file", ".woff": "empty" },
  assetNames: "fonts/[name]",
  define: {
    "process.env.NODE_ENV": '"production"',
    __KESHI_FEES__: JSON.stringify(feesForBuild),
    __KESHI_UNLOCK__: JSON.stringify(process.env.KESHI_UNLOCK ?? "dial"),
    __KESHI_VERSION__: JSON.stringify(version),
    __KESHI_LIFI_PROXY__: JSON.stringify(LIFI_PROXY),
    __KESHI_LIFI_KEY__: '""',
    __KESHI_HOSTS__: JSON.stringify(HOSTS),
  },
  plugins: [androidPatches(process.cwd())],
  logLevel: "warning",
});
cpSync("android/app.html", `${OUT}/www/app.html`);
cpSync("static/icon", `${OUT}/www/icon`, { recursive: true });

const apk = `${OUT}/keshi-${version}-unsigned.apk`;
execFileSync("python3", ["android/pack.py", "android/shell", `${OUT}/www`, version, apk], { stdio: "inherit" });

// What the package holds, file by file, so anyone can compare it with this code.
const walk = (d) => readdirSync(d).sort().flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
const sums = walk(`${OUT}/www`).map((f) => `${createHash("sha256").update(readFileSync(f)).digest("hex")}  ${f.slice(OUT.length + 1).replace(/\\/g, "/")}`);
writeFileSync(`${OUT}/SHA256SUMS`, sums.join("\n") + "\n");
console.log(`Built ${apk}`);
