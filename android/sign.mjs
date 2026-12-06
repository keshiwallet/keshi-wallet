// Signs the Keshi APK (APK signature scheme v2 and v3) with your own key.
//
//   npm install --no-save apk_sign_ts
//   node android/sign.mjs dist/android/keshi-1.0.8-unsigned.apk keshi-1.0.8.apk key.pem cert.pem
//
// key.pem is the private key (keep it secret, keep a copy offline), cert.pem its certificate.
// An update installs over an earlier Keshi only when it is signed with the same key.
import { createHash, X509Certificate } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const [, , input, output, keyFile, certFile] = process.argv;
if (!input || !output || !keyFile || !certFile) {
  console.error("Usage: node android/sign.mjs in.apk out.apk key.pem cert.pem");
  process.exit(1);
}
const { ApkSigner, SigningKey } = await import("apk_sign_ts");
// Only the PEM block itself: openssl's PKCS#12 export puts "Bag Attributes" lines above it, which the signer refuses.
const block = (text) => {
  const m = /-----BEGIN [A-Z ]+-----[\s\S]+?-----END [A-Z ]+-----/.exec(text);
  if (!m) throw new Error("No PEM block found");
  return m[0] + "\n";
};
const cert = block(readFileSync(certFile, "utf8"));
const signer = new ApkSigner({ signingKey: SigningKey.fromPEM(block(readFileSync(keyFile, "utf8")), cert), digestAlgorithm: "SHA-256" });
const { signedApk } = await signer.sign(new Uint8Array(readFileSync(input)));
writeFileSync(output, signedApk);
console.log(`Signed ${output} (${signedApk.length} bytes)`);
console.log(`  package SHA-256:     ${createHash("sha256").update(signedApk).digest("hex")}`);
console.log(`  certificate SHA-256: ${createHash("sha256").update(new X509Certificate(cert).raw).digest("hex")}`);
