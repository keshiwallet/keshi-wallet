import { resolveLang, translator, wordless, type Lang, type LangChoice, type Translator } from "../core/lang";
import { ZH } from "./zh";

// Shows Keshi's screens in Chinese (1.0.7). The screens themselves are untouched: they are drawn in English, and each
// text is then replaced by its phrasebook entry, on the page. A text with no entry stays in English. Only texts and
// three labels (placeholder, title, aria-label) are read; fields, amounts and addresses are never rewritten.
//
// With English in use nothing below runs: no observer is installed.

const MIRROR = "keshi:ui-lang";

/** The language choice as last saved, read without waiting for the storage so the first screen is drawn once. */
export function savedChoice(): LangChoice {
  try {
    const v = globalThis.localStorage?.getItem(MIRROR);
    return v === "en" || v === "zh" ? v : "auto";
  } catch {
    return "auto";
  }
}
export function rememberChoice(choice: LangChoice | undefined): void {
  try {
    if (choice === "en" || choice === "zh") globalThis.localStorage?.setItem(MIRROR, choice);
    else globalThis.localStorage?.removeItem(MIRROR);
  } catch {
    /* no storage: the browser's language is used */
  }
}
export const langNow = (): Lang => resolveLang(savedChoice(), globalThis.navigator?.language);

const ATTRS = ["placeholder", "title", "aria-label"] as const;
/** The longest piece taken for a name when it has no Chinese text. */
const NAME = 40;
const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "CODE", "PRE"]);
/**
 * Places that show something Keshi did not write: the message a site asks to sign, the site's name, addresses,
 * transaction IDs, recovery words, a name somebody chose. They are shown exactly as they are, in any language: a
 * message to sign that happened to read like one of Keshi's own texts must never be shown as another text.
 * `translate="no"` marks one such place in the screens; the classes are the ones addresses and keys are drawn with.
 */
const VERBATIM = '[translate="no"], pre, code, textarea, .message, .origin, .addr, .addr-in, .addr-box, .mono-wrap, .hash-big, .words, .setup-key';
const verbatim = (el: Element): boolean => !!el.closest?.(VERBATIM);

/**
 * Translates what is on the page under `root`, and keeps doing so as the page changes. What the page wrote is
 * remembered per text, so a text the page changes later is read fresh, and a sentence drawn in several pieces is
 * matched as one.
 */
export function translatePage(root: Node, tr: Translator): MutationObserver | null {
  // What the page itself last wrote in a text, and what was put in its place.
  const original = new WeakMap<Text, string>();
  const written = new WeakMap<Text, string>();
  const attrOriginal = new WeakMap<Element, Map<string, string>>();
  const attrWritten = new WeakMap<Element, Map<string, string>>();

  const put = (node: Text, value: string) => {
    written.set(node, value);
    if (node.data !== value) node.data = value;
  };
  const english = (node: Text): string => {
    // A value that is not the one put there was written by the page: it is the new English text.
    if (written.get(node) !== node.data) original.set(node, node.data);
    return original.get(node) ?? node.data;
  };

  const texts = (parent: Node) => {
    if (parent.nodeType !== 1 || SKIP.has((parent as Element).tagName) || verbatim(parent as Element)) return;
    let run: Text[] = [];
    const flush = () => {
      if (!run.length) return;
      const sources = run.map(english);
      const filled = run.filter((_n, i) => sources[i]!.trim()).length;
      // A sentence drawn in several pieces: matched as one, shown in the first piece.
      const whole = filled > 1 ? tr(sources.join("")) : null;
      if (whole !== null) run.forEach((n, i) => put(n, i === 0 ? whole : ""));
      else {
        // Piece by piece. A piece without a Chinese text may be a name or an amount drawn inside the sentence ("Keshi
        // will forget" + a wallet's name + "on this device"): it stays as it is. But when a long piece has none, the
        // sentence is one the phrasebook does not know: it is left whole, in English, never half in each language.
        const each = sources.map((s) => tr(s));
        const all = filled < 2 || sources.every((s, i) => each[i] !== null || wordless(s) || s.trim().length <= NAME);
        run.forEach((n, i) => put(n, all ? (each[i] ?? sources[i]!) : sources[i]!));
      }
      run = [];
    };
    for (let c = parent.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) run.push(c as Text);
      else if (c.nodeType !== 8) flush();
    }
    flush();
  };

  const attrs = (el: Element) => {
    for (const a of ATTRS) {
      const now = el.getAttribute(a);
      if (now === null) continue;
      const wrote = attrWritten.get(el) ?? new Map<string, string>();
      const orig = attrOriginal.get(el) ?? new Map<string, string>();
      if (wrote.get(a) !== now) orig.set(a, now);
      const source = orig.get(a) ?? now;
      const value = tr(source) ?? source;
      wrote.set(a, value);
      attrOriginal.set(el, orig);
      attrWritten.set(el, wrote);
      if (value !== now) el.setAttribute(a, value);
    }
  };

  const whole = (node: Node) => {
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (verbatim(el)) return;
    if (SKIP.has(el.tagName)) return void attrs(el);
    attrs(el);
    texts(el);
    for (let c = el.firstElementChild; c; c = c.nextElementSibling) whole(c);
  };

  whole(root);
  if (typeof MutationObserver === "undefined") return null;
  const observer = new MutationObserver((list) => {
    const parents = new Set<Node>();
    for (const m of list) {
      if (m.type === "characterData") m.target.parentNode && parents.add(m.target.parentNode);
      else if (m.type === "attributes") verbatim(m.target as Element) || attrs(m.target as Element);
      else {
        parents.add(m.target);
        m.addedNodes.forEach((n) => whole(n));
      }
    }
    parents.forEach(texts);
  });
  observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS] });
  return observer;
}

/** Called once, before the first screen is drawn. Does nothing in English. */
export function startLanguage(): Lang {
  const lang = langNow();
  if (lang !== "zh" || typeof document === "undefined") return lang;
  document.documentElement.lang = "zh-CN";
  translatePage(document.body, translator(ZH));
  return lang;
}

/**
 * The saved setting is the reference; the quick copy read at start can be missing (a new browser profile, cleared
 * site data). When the two disagree the copy is put right and the page drawn again, once.
 */
export function agreeWithSetting(choice: LangChoice | undefined, reload: () => void = () => globalThis.location?.reload()): void {
  const wanted = choice === "en" || choice === "zh" ? choice : "auto";
  if (wanted === savedChoice()) return;
  const before = langNow();
  rememberChoice(wanted);
  if (langNow() !== before) reload();
}
