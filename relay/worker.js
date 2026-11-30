// Keshi LI.FI relay — a Cloudflare Worker that forwards quote and status
// requests from the Keshi extension to LI.FI, adding Keshi's API key on the
// way. The key never leaves Cloudflare. It signs nothing and moves no money.
//
// Only two read-only paths are allowed. The Origin check keeps browsers other
// than the Keshi extension out; a script can still forge it, so the relay is
// best seen as a public, read-only, rate-limited door to two LI.FI endpoints.
// For a hard quota, add a Cloudflare Rate Limiting rule on this route.

const ALLOWED_PATHS = new Set(["/v1/quote", "/v1/status"]);
// NEAR Intents (1.0.7): the same door for 1Click, under /near. Two questions (a price, a status) and one courtesy
// (telling 1Click which transaction paid a deposit address). The relay still signs nothing and moves no money.
const NEAR_GET = new Set(["/near/v0/status"]);
const NEAR_POST = new Set(["/near/v0/quote", "/near/v0/deposit/submit"]);
const NEAR_MAX_BODY = 4096;
const ALLOWED_ORIGINS = new Set([
  "chrome-extension://mmjkdbdkgikbhbgcmpaaahhjhmdknpnb", // Keshi on the Chrome Web Store
]);
const PER_MINUTE = 30; // requests per minute from one IP

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("origin") ?? "";
    // EXTRA_ORIGINS (optional, comma-separated): for testing a copy loaded by hand before it is in the Store. Remove it afterwards.
    const extra = String(env.EXTRA_ORIGINS ?? "").split(",").map((o) => o.trim()).filter((o) => /^chrome-extension:\/\/[a-p]{32}$/.test(o));
    const originOk = ALLOWED_ORIGINS.has(origin) || extra.includes(origin) || (!!env.ALLOW_FIREFOX_ORIGIN && /^moz-extension:\/\/[a-f0-9-]+$/.test(origin));
    const cors = {
      "access-control-allow-origin": originOk ? origin : "null",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "accept, content-type",
      "access-control-max-age": "600",
    };
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const near = url.pathname.startsWith("/near/");
    const known = near ? NEAR_GET.has(url.pathname) || NEAR_POST.has(url.pathname) : ALLOWED_PATHS.has(url.pathname);
    if (!known) return json({ message: "Not found" }, 404, cors);
    const method = near && NEAR_POST.has(url.pathname) ? "POST" : "GET";
    if (request.method !== method) return json({ message: "Method not allowed" }, 405, cors);
    if (!originOk) return json({ message: "Forbidden" }, 403, cors);

    // A gentle per-IP allowance, kept in Cloudflare's cache: no database needed.
    const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
    const bucket = `https://ratelimit.keshi.invalid/${ip}/${Math.floor(Date.now() / 60_000)}`;
    const cache = caches.default;
    const seen = Number((await (await cache.match(bucket))?.text()) ?? "0") + 1;
    await cache.put(bucket, new Response(String(seen), { headers: { "cache-control": "max-age=60" } }));
    if (seen > PER_MINUTE) return json({ message: "Too many requests. Try again in a minute." }, 429, cors);

    // Any failure inside is answered in words, not as Cloudflare's bare error page, so the wallet can show the cause.
    if (near) return nearForward(request, url, env, cors).catch((e) => json({ message: `Relay error: ${String(e?.message ?? e).slice(0, 160)}` }, 502, cors));

    // Forward exactly the query the extension sent, nothing more.
    const target = new URL("https://li.quest" + url.pathname);
    for (const [k, v] of url.searchParams) target.searchParams.set(k, v);
    if (url.pathname === "/v1/quote") {
      // Keshi's integrator name and fee are fixed here, so a copied request cannot redirect the fee.
      // The fee applies to the purchase leg only, as in the extension: USDT delivered on Ethereum since 1.0.5
      // (wPRL directly before it). The small ETH-for-fees leg carries none.
      target.searchParams.set("integrator", env.INTEGRATOR ?? "keshi");
      target.searchParams.delete("fee");
      const to = (url.searchParams.get("toToken") ?? "").toLowerCase();
      const purchase = to === "0xdac17f958d2ee523a2206206994597c13d831ec7" || to === "0x07696dcab55e62cfef953666b29fe1970518cb00";
      if (env.FEE && purchase) target.searchParams.set("fee", env.FEE);
    }
    const upstream = await fetch(target.toString(), {
      headers: { accept: "application/json", "x-lifi-api-key": env.LIFI_API_KEY },
      // The key must never follow a redirect elsewhere. Cloudflare has no "error" mode ("manual" is its way): a redirect
      // comes back as a 3xx answer, which is refused below instead of being followed.
      redirect: "manual",
      cf: { cacheTtl: 0 },
    });
    if (upstream.status >= 300 && upstream.status < 400) return json({ message: "LI.FI answered with a redirect, which the relay does not follow." }, 502, cors);
    const body = await upstream.text();
    return new Response(body, { status: upstream.status, headers: { ...cors, "content-type": upstream.headers.get("content-type") ?? "application/json", "cache-control": "no-store" } });
  },
};

// 1Click, with Keshi's partner key (NEAR_API_KEY). A quote may carry one fee entry of 1% at most, and nothing
// that changes where the money goes beyond what the extension itself shows the user and checks in the answer.
async function nearForward(request, url, env, cors) {
  if (!env.NEAR_API_KEY) return json({ message: "Not configured" }, 503, cors);
  const target = new URL("https://1click.chaindefuser.com" + url.pathname.slice("/near".length));
  const init = { headers: { accept: "application/json", authorization: `Bearer ${env.NEAR_API_KEY}` }, redirect: "manual", cf: { cacheTtl: 0 } };
  if (request.method === "GET") {
    const deposit = url.searchParams.get("depositAddress") ?? "";
    if (!/^[0-9A-Za-z]{20,120}$/.test(deposit)) return json({ message: "Bad request" }, 400, cors);
    target.searchParams.set("depositAddress", deposit);
  } else {
    const text = await request.text();
    if (text.length > NEAR_MAX_BODY) return json({ message: "Request too large" }, 413, cors);
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return json({ message: "Bad request" }, 400, cors);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return json({ message: "Bad request" }, 400, cors);
    if (url.pathname === "/near/v0/quote") {
      const fees = body.appFees === undefined ? [] : body.appFees;
      // The fee can only go to Keshi's own address: an Origin header is easy to fake outside a browser, so without
      // this anyone could use Keshi's partner key and send the fee to themselves.
      const feeTo = String(env.NEAR_FEE_ADDRESS ?? "0x6aaf0c62238e5270314cb40906fd7c2b04e80c63").toLowerCase();
      const ok = Array.isArray(fees) && fees.length <= 1 && fees.every((f) => f && typeof f.recipient === "string" && f.recipient.toLowerCase() === feeTo && Number.isInteger(f.fee) && f.fee >= 1 && f.fee <= 100);
      if (!ok) return json({ message: "Bad request" }, 400, cors);
      // Only the plain swap Keshi makes: from and to a chain address, an exact amount in. No memo, no custom message.
      if (body.swapType !== "EXACT_INPUT" || body.depositType !== "ORIGIN_CHAIN" || body.refundType !== "ORIGIN_CHAIN" || body.recipientType !== "DESTINATION_CHAIN") return json({ message: "Bad request" }, 400, cors);
      // A private swap (1.0.7) is the one option passed on, and only at its "basic" level: near.com's own, the only way some coins are quoted.
      if (body.confidentiality !== undefined && body.confidentiality !== "public" && body.confidentiality !== "basic") return json({ message: "Bad request" }, 400, cors);
      for (const k of ["customRecipientMsg", "rebates", "virtualChainRecipient", "virtualChainRefundRecipient", "depositMode", "insured"]) delete body[k];
      body.referral = env.NEAR_REFERRAL ?? "keshi";
    }
    init.method = "POST";
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  let upstream;
  try {
    upstream = await fetch(target.toString(), init);
  } catch (e) {
    return json({ message: `The relay could not reach NEAR Intents: ${String(e?.message ?? e).slice(0, 160)}` }, 502, cors);
  }
  // A redirect is never followed with the key: refused here.
  if (upstream.status >= 300 && upstream.status < 400) return json({ message: "NEAR Intents answered with a redirect, which the relay does not follow." }, 502, cors);
  const out = await upstream.text();
  return new Response(out, { status: upstream.status, headers: { ...cors, "content-type": upstream.headers.get("content-type") ?? "application/json", "cache-control": "no-store" } });
}

const json = (o, status, headers) => new Response(JSON.stringify(o), { status, headers: { ...headers, "content-type": "application/json" } });
