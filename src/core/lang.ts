// Languages (1.0.7): English, and Simplified Chinese. The screens are written in English; a phrasebook turns a whole
// English text into its Chinese one. A text the phrasebook does not know stays in English, whole: never half of each.
// Nothing here touches amounts, addresses or anything typed: only texts that match a phrasebook entry exactly.

export type Lang = "en" | "zh";
export type LangChoice = "auto" | Lang;

/** The language in use: the one chosen in Settings, or the browser's when the choice is "same as browser". */
export function resolveLang(choice: unknown, browser: string | undefined): Lang {
  if (choice === "en" || choice === "zh") return choice;
  return /^zh\b/i.test(browser ?? "") ? "zh" : "en";
}

/**
 * A phrasebook: fixed texts, and texts with holes. A hole is written {} on the English side; on the other side {} takes
 * the holes in order and {2} takes one by its number, so a sentence can change its word order or drop a plural "s".
 * A short text with a hole ("Send {}") lets the hole hold one word only: it must not swallow the start of a sentence.
 * Written {*}, the hole of a short text may hold several words: for a name ("Rename {*}").
 */
export interface Phrasebook {
  exact: Record<string, string>;
  patterns: [english: string, other: string][];
  /**
   * The few words of Keshi's own that the screens put in a hole ("Payouts per {}" with day, week or month). Only
   * these are translated inside a hole; anything else in a hole is shown as it is.
   */
  holes?: Record<string, string>;
}
export type Translator = (text: string) => string | null;

/** Under this many letters of fixed text, a hole is one word. */
const SHORT = 14;
/** No text longer than this is tried against the texts with holes: a screen's own sentences are far shorter. */
const LONGEST = 1500;

/**
 * The holes of `text` when it is `parts` joined by holes, or null. Each fixed part is looked for once, left to right,
 * so the work grows with the length of the text and nothing else: a long text from outside cannot stall the screen.
 */
export function holesOf(text: string, parts: string[]): string[] | null {
  const first = parts[0]!;
  const last = parts[parts.length - 1]!;
  if (parts.length < 2 || text.length < first.length + last.length || !text.startsWith(first) || !text.endsWith(last)) return null;
  const end = text.length - last.length;
  const holes: string[] = [];
  let at = first.length;
  for (let i = 1; i < parts.length - 1; i++) {
    const next = text.indexOf(parts[i]!, at);
    if (next < 0 || next + parts[i]!.length > end) return null;
    holes.push(text.slice(at, next));
    at = next + parts[i]!.length;
  }
  holes.push(text.slice(at, end));
  return holes;
}

/** Reads a phrasebook once; the function it returns answers with the translation, or null when there is none. */
export function translator(book: Phrasebook): Translator {
  const exact = new Map<string, string>();
  // A text is known with or without the spaces around it. An entry written with its space ("On " before a name) is
  // that piece of a sentence only, and leaves the word alone ("On", a switch) its own entry.
  for (const [k, v] of Object.entries(book.exact)) if (k !== k.trim()) exact.set(k, v);
  for (const [k, v] of Object.entries(book.exact)) if (k === k.trim() || !exact.has(k.trim())) exact.set(k.trim(), exact.get(k.trim()) ?? v);
  const patterns = book.patterns.map(([en, other]) => {
    const parts = en.trim().split(/\{\*?\}/);
    return { parts, oneWord: parts.join("").length < SHORT && !en.includes("{*}"), other };
  });
  // What fills a hole is shown as it is: an amount, an address, a name chosen by somebody else. The one exception
  // is the short list of Keshi's own words a screen puts there.
  const own = new Map(Object.entries(book.holes ?? {}));
  const fill = (other: string, holes: string[]): string => {
    let next = 0;
    return other.replace(/\{(\d*)\}/g, (_m, n: string) => {
      const value = holes[n ? Number(n) - 1 : next++] ?? "";
      return own.get(value) ?? value;
    });
  };
  return (text) => {
    if (!/[A-Za-z]/.test(text)) return null;
    // A piece of a sentence written with its own space.
    const piece = exact.get(text);
    if (piece !== undefined) return piece;
    // The spaces around a text are kept.
    const plain = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
    const whole = exact.get(plain[2]!);
    if (whole !== undefined) return plain[1] + whole + plain[3];
    // So is the middle dot that joins a text to what stands before it (" · In use").
    const m = /^(\s*(?:·\s*)?)([\s\S]*?)(\s*)$/.exec(text);
    if (!m || !m[2] || !/[A-Za-z]/.test(m[2])) return null;
    const core = m[2];
    const hit = exact.get(core);
    if (hit !== undefined) return m[1] + hit + m[3];
    if (core.length > LONGEST) return null;
    for (const p of patterns) {
      const holes = holesOf(core, p.parts);
      if (!holes || (p.oneWord && holes.some((h) => /\s/.test(h)))) continue;
      return m[1] + fill(p.other, holes) + m[3];
    }
    return null;
  };
}

/**
 * A piece of a sentence that carries no words to translate: a number, an amount with its ticker, an address, a
 * transaction ID. Such a piece may stand between translated pieces without making the sentence half English.
 */
export function wordless(piece: string): boolean {
  const t = piece.trim();
  if (!t) return true;
  // Tickers and other words in capitals ("PPLNS", "USDT", "PPS+ / SOLO") are names, not words to translate.
  if (!/[A-Za-z]{3,}/.test(t.replace(/\b(WPEARL|kWh|[A-Z][A-Z0-9]+)\b/g, ""))) return true;
  // One unbroken run with a digit in it: an address, a hash, "1.0.7".
  return !/\s/.test(t) && /\d/.test(t);
}
