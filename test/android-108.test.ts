import { createHash } from "node:crypto";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain .mjs build file
import { PATCHES, patched } from "../src/android/patches.mjs";

// Keshi for Android (1.0.8): the extension's screens inside the phone app's shell of 1.0.5.
const read = (p: string) => fs.readFileSync(new URL(p, import.meta.url));
const sha = (p: string) => createHash("sha256").update(read(p)).digest("hex");
const app = read("../src/ui/app.tsx").toString();

describe("the Android shell", () => {
  it("is the one published in Keshi 1.0.5 for Android, byte for byte", () => {
    expect(sha("../android/shell/classes.dex")).toBe("73b68e1f90f7482038f830f38e14a373459a9adae8f839fced57cb690ad2c59c");
    expect(sha("../android/shell/resources.arsc")).toBe("8f33a0ff5ea653803d3eb4866df6ab00f97b045e2576e97c3085a1eed7a8974f");
    expect(sha("../android/shell/AndroidManifest.xml")).toBe("2ec43edbee0afbf7be4ff38aa46dac77b0a238b7f3762bddb261919fd2ff02c8");
  });
  it("asks the phone for the network and the fingerprint reader, and nothing else", () => {
    const m = read("../android/shell/AndroidManifest.xml").toString("utf16le");
    expect([...new Set(m.match(/android\.permission\.[A-Z_]+/g))].sort()).toEqual(["android.permission.INTERNET", "android.permission.USE_BIOMETRIC"]);
  });
});

describe("the Android screens", () => {
  const out: string = patched(app);
  it("apply every change exactly once, or the build stops", () => {
    expect(PATCHES.length).toBeGreaterThan(10);
    expect(() => patched(app.replace("<BridgeAlertSetting />", ""))).toThrow("Keshi Android patch not applied");
  });
  it("leave the extension's own file as it is", () => {
    expect(app).not.toContain("BioSetting");
    expect(app).not.toContain("android/native");
  });
  it("offer nothing that needs a background task", () => {
    expect(out).toContain("{BACKGROUND && settings.network === \"mainnet\" && (");
    expect(out).toContain("{BACKGROUND && <BridgeAlertSetting />}");
    expect(out).toContain("const BACKGROUND: boolean = false;");
    expect(out).not.toContain("Keshi notifies you when a crossing arrives, even closed.");
  });
  it("prove the password before the phone's secure hardware is given it", () => {
    const s = out.slice(out.indexOf("function BioSetting"));
    expect(s.indexOf("await store.revealSecrets(pw, code)")).toBeGreaterThan(0);
    expect(s.indexOf("await store.revealSecrets(pw, code)")).toBeLessThan(s.indexOf("await bio.enroll(pw)"));
  });
  it("count a fingerprint unlock like a typed one: through store.unlock, one attempt at a time", () => {
    expect(out).toContain("const s = await store.unlock(word, code);");
    expect(out).toContain("if (running.current || !word) return;");
  });
});

describe("the phone's network", () => {
  const native = read("../src/android/native.ts").toString();
  it("is https only", () => {
    expect(native).toContain('if (!/^https:\\/\\//i.test(url)) throw new TypeError("Only https:// requests are made from the phone");');
  });
  it("opens only web links outside the wallet", () => {
    expect(native).toContain("if (/^https?:\\/\\//i.test(url)) shell?.openUrl(url);");
  });
});
