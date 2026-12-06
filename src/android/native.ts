// The phone app's link to Android. The app's shell (android/shell) offers one object to the page, `KeshiAndroid`;
// everything the wallet asks of the phone goes through it: its files, the network, the fingerprint or face
// reader, the clipboard, and opening a link in the browser. Answers that take time come back through
// `__keshiNative.done(id, answer)`.
import type { NativeStore } from "../ext/platform";

interface Shell {
  storeGet(key: string): string | null;
  storeSet(key: string, value: string): boolean;
  storeRemove(key: string): void;
  storeClear(): void;
  fetch(id: string, url: string, method: string, headers: string, body: string | null): void;
  fetchAbort(id: string): void;
  fetchTake(id: string): string;
  biometricState(): string;
  biometricEnabled(): boolean;
  biometricEnroll(id: string, secret: string): void;
  biometricUnlock(id: string): void;
  biometricForget(): void;
  openUrl(url: string): void;
  copy(text: string): void;
  paste(): string | null;
  theme(dark: boolean): void;
}
declare const KeshiAndroid: Shell | undefined;
export const shell: Shell | undefined = typeof KeshiAndroid !== "undefined" ? KeshiAndroid : undefined;

type Answer = Record<string, any>;
const waiting = new Map<string, (a: Answer) => void>();
let n = 0;
const nextId = () => `${Date.now().toString(36)}-${(n++).toString(36)}`;
function ask(start: (id: string) => void): Promise<Answer> {
  return new Promise((resolve) => {
    const id = nextId();
    waiting.set(id, resolve);
    try {
      start(id);
    } catch (e) {
      waiting.delete(id);
      resolve({ error: e instanceof Error ? e.message : String(e) });
    }
  });
}

let onBack: (() => boolean) | null = null;
/** What the phone's Back button does inside the app; returns false to let Android leave the app. */
export function setBack(f: () => boolean): void {
  onBack = f;
}
(globalThis as any).__keshiNative = {
  done(id: string, answer: unknown) {
    const f = waiting.get(id);
    waiting.delete(id);
    if (!f) return;
    try {
      f(typeof answer === "string" ? JSON.parse(answer) : (answer as Answer));
    } catch {
      f({ error: "Unreadable answer from the phone" });
    }
  },
  back() {
    try {
      return !!onBack && onBack();
    } catch {
      return false;
    }
  },
};

export const phoneStore: NativeStore = {
  async get(key) {
    const v = shell!.storeGet(key);
    return typeof v === "string" ? v : null;
  },
  async set(key, value) {
    if (!shell!.storeSet(key, value)) throw new Error("The phone could not save this. Check the free space on the phone.");
  },
  async remove(key) {
    shell!.storeRemove(key);
  },
  async clear() {
    shell!.storeClear();
  },
};

const b64 = {
  encode(b: Uint8Array): string {
    let s = "";
    for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768));
    return btoa(s);
  },
  decode(s: string): Uint8Array<ArrayBuffer> {
    const t = atob(s);
    const out = new Uint8Array(new ArrayBuffer(t.length));
    for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i);
    return out;
  },
};
async function bytesOf(body: unknown): Promise<Uint8Array | null> {
  if (body == null) return null;
  if (typeof body === "string") return new TextEncoder().encode(body);
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof URLSearchParams) return new TextEncoder().encode(body.toString());
  if (body instanceof Blob) return new Uint8Array(await body.arrayBuffer());
  throw new TypeError("Unsupported request body");
}
const NO_BODY = new Set([101, 103, 204, 205, 304]);
const aborted = (s: AbortSignal) => (s.reason instanceof Error ? s.reason : new DOMException("The operation was aborted.", "AbortError"));

/** Addresses refused since the app opened (the last few), for checks. */
export const refused: string[] = [];
declare const __KESHI_HOSTS__: string[] | undefined;
const HOSTS: ReadonlySet<string> | null = typeof __KESHI_HOSTS__ !== "undefined" && Array.isArray(__KESHI_HOSTS__) ? new Set(__KESHI_HOSTS__) : null;
/**
 * Whether the app may ask this address (1.0.8): https, no user name in it, and one of the servers Keshi names (the
 * same list as the browser extension). In the extension the browser enforces that list; on the phone the page does.
 */
export function allowedUrl(url: string, hosts: ReadonlySet<string> | null = HOSTS): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  return !hosts || hosts.has(u.origin);
}

/** `fetch`, made by the phone itself: https only, to Keshi's listed servers only, and no cookies of any site. */
export async function phoneFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const req = input instanceof Request ? input : null;
  const url = req ? req.url : String(input);
  if (!/^https:\/\//i.test(url)) throw new TypeError("Only https:// requests are made from the phone");
  if (!allowedUrl(url)) {
    if (refused.length < 20) refused.push(url.slice(0, 120));
    throw new TypeError("Keshi does not talk to this server");
  }
  const method = (init.method ?? req?.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers ?? req?.headers);
  const body = method === "GET" || method === "HEAD" ? null : await bytesOf(init.body ?? (req ? await req.arrayBuffer() : null));
  const signal = init.signal ?? req?.signal ?? null;
  if (signal?.aborted) throw aborted(signal);
  const list: [string, string][] = [];
  headers.forEach((v, k) => list.push([k, v]));
  let id = "";
  const stop = () => shell!.fetchAbort(id);
  signal?.addEventListener("abort", stop, { once: true });
  const a = await ask((i) => {
    id = i;
    shell!.fetch(i, url, method, JSON.stringify(list), body ? b64.encode(body) : null);
  });
  signal?.removeEventListener("abort", stop);
  if (a.error) throw signal?.aborted ? aborted(signal) : new TypeError(`Network request failed: ${a.error}`);
  const status = Number(a.status);
  const data = b64.decode(shell!.fetchTake(id));
  const out = new Headers();
  for (const [k, v] of (a.headers ?? []) as [string, string][]) {
    try {
      out.append(k, v);
    } catch {}
  }
  return new Response(NO_BODY.has(status) || method === "HEAD" ? null : data, { status, statusText: typeof a.statusText === "string" ? a.statusText : "", headers: out });
}

/** Fingerprint or face unlock. The wallet password is kept by the phone's secure hardware, never by the page. */
export const bio = {
  state: (): string => shell?.biometricState() ?? "none",
  enabled: (): boolean => !!shell?.biometricEnabled(),
  async enroll(secret: string): Promise<void> {
    const a = await ask((id) => shell!.biometricEnroll(id, secret));
    if (a.error) throw Object.assign(new Error(a.error), { code: a.code });
  },
  async unlock(): Promise<string> {
    const a = await ask((id) => shell!.biometricUnlock(id));
    if (a.error) throw Object.assign(new Error(a.error), { code: a.code });
    return String(a.secret ?? "");
  },
  forget(): void {
    shell?.biometricForget();
  },
};

export const openUrl = (url: string): void => {
  if (/^https?:\/\//i.test(url)) shell?.openUrl(url);
};
export const phoneClipboard = {
  async writeText(text: string): Promise<void> {
    shell!.copy(text);
  },
  async readText(): Promise<string> {
    return shell!.paste() ?? "";
  },
};
