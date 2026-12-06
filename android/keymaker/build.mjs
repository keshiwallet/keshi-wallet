// Builds keshi-key-maker.html: one file, both scripts inline, each allowed by its hash and nothing else.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
const here = new URL(".", import.meta.url);
const forge = readFileSync(new URL("forge-1.4.4.min.js", here), "utf8").replace(/\/\/# sourceMappingURL=.*$/m, "").replace(/<\/script/gi, "<\\/script");
const app = readFileSync(new URL("app.js", here), "utf8");
const h = (s) => `'sha256-${createHash("sha256").update(s).digest("base64")}'`;
const html = readFileSync(new URL("template.html", here), "utf8")
  .replace("__HASHES__", `${h(forge)} ${h(app)}`)
  .replace("__FORGE__", () => forge)
  .replace("__APP__", () => app);
writeFileSync(new URL("keshi-key-maker.html", here), html);
console.log("keshi-key-maker.html", html.length, "bytes");
