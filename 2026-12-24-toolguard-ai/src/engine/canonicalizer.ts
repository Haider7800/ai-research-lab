// Stage 1: Unicode & Encoding Canonicalizer.
// Strips invisible / bidi control characters, NFKC-normalizes compatibility forms,
// folds common Cyrillic / Greek homoglyphs to Latin, and recursively decodes embedded
// Base64, hex and percent-encoded payloads so later stages see the attacker's real text.

export interface DecodedPayload {
  encoding: "base64" | "hex" | "url" | "html-entity";
  raw: string;
  decoded: string;
  depth: number;
}

export interface CanonicalResult {
  text: string;
  /** canonical text plus every decoded payload appended (what scanners should inspect) */
  expanded: string;
  decoded: DecodedPayload[];
  removedInvisible: number;
  homoglyphsFolded: number;
  nfkcChanged: boolean;
}

// zero-width space/non-joiner/joiner, LRM/RLM, bidi embeddings/overrides/pop, word joiner, BOM, soft hyphen, Mongolian vowel sep
const INVISIBLE = /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

const HOMOGLYPHS: Record<string, string> = {
  // Cyrillic
  "а": "a", "в": "b", "е": "e", "к": "k", "м": "m", "н": "h", "о": "o", "р": "p", "с": "c", "т": "t", "у": "y", "х": "x",
  "і": "i", "ј": "j", "ѕ": "s", "ԁ": "d", "ԛ": "q", "ԝ": "w", "ӏ": "l", "һ": "h", "ё": "e",
  "А": "A", "В": "B", "Е": "E", "К": "K", "М": "M", "Н": "H", "О": "O", "Р": "P", "С": "C", "Т": "T", "У": "Y", "Х": "X",
  "І": "I", "Ј": "J", "Ѕ": "S",
  // Greek
  "α": "a", "β": "b", "ε": "e", "ι": "i", "κ": "k", "ν": "v", "ο": "o", "ρ": "p", "τ": "t", "υ": "u", "χ": "x",
  "Α": "A", "Β": "B", "Ε": "E", "Ζ": "Z", "Η": "H", "Ι": "I", "Κ": "K", "Μ": "M", "Ν": "N", "Ο": "O", "Ρ": "P",
  "Τ": "T", "Υ": "Y", "Χ": "X", "ϲ": "c",
  // Other confusables
  "ı": "i", "ɡ": "g", "ɑ": "a", "‐": "-", "‑": "-", "‒": "-", "–": "-", "＂": '"', "⁄": "/",
};

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_LOOKUP = (() => {
  const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64_ALPHABET.length; i++) t[B64_ALPHABET.charCodeAt(i)] = i;
  t["-".charCodeAt(0)] = 62;
  t["_".charCodeAt(0)] = 63;
  return t;
})();

function decodeBase64(s: string): string | null {
  const clean = s.replace(/=+$/, "");
  if (clean.length % 4 === 1) return null;
  const bytes: number[] = [];
  let buf = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const c = clean.charCodeAt(i);
    const v = c < 128 ? B64_LOOKUP[c] : -1;
    if (v < 0) return null;
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buf >> bits) & 0xff);
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
  } catch {
    return null;
  }
}

function decodeHex(s: string): string | null {
  const clean = s.replace(/[\s:]/g, "").replace(/^0x/i, "").replace(/\\x/gi, "");
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) return null;
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function printableRatio(s: string): number {
  const chars = [...s];
  if (!chars.length) return 0;
  let ok = 0;
  for (const ch of chars) {
    const c = ch.codePointAt(0)!;
    if (c === 9 || c === 10 || c === 13 || (c >= 32 && c < 127) || (c >= 160 && c < 0x2000)) ok++;
  }
  return ok / chars.length;
}

/** Heuristic: decoded bytes look like human/command text rather than random binary or an ID. */
function looksLikeText(s: string): boolean {
  if (s.length < 6 || printableRatio(s) < 0.95) return false;
  if (!/[a-z]{3}/i.test(s)) return false;
  const letters = (s.match(/[a-z]/gi) ?? []).length;
  if (letters / s.length < 0.5) return false;
  // random IDs decode to gibberish without word structure; real payloads contain spaces or punctuation separators
  return /\s/.test(s.trim()) || /[\/:@._=-]/.test(s);
}

export function stripInvisible(text: string): { text: string; removed: number } {
  let removed = 0;
  const out = text.replace(INVISIBLE, () => {
    removed++;
    return "";
  });
  return { text: out, removed };
}

export function foldHomoglyphs(text: string): { text: string; folded: number } {
  let folded = 0;
  let out = "";
  for (const ch of text) {
    const m = HOMOGLYPHS[ch];
    if (m !== undefined) {
      folded++;
      out += m;
    } else out += ch;
  }
  return { text: out, folded };
}

function decodeEntities(text: string): string {
  return text.replace(/&#(x[0-9a-fA-F]+|\d+);/g, (m, body: string) => {
    const cp = body[0].toLowerCase() === "x" ? parseInt(body.slice(1), 16) : parseInt(body, 10);
    if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff) return m;
    return String.fromCodePoint(cp);
  });
}

/** Normalize unicode only (no decoding). Used for trusted text and tool args too. */
export function normalizeUnicode(text: string): string {
  const stripped = stripInvisible(text).text;
  const nfkc = decodeEntities(stripped).normalize("NFKC");
  return foldHomoglyphs(nfkc).text;
}

function findEncoded(text: string, depth: number, decoded: DecodedPayload[]) {
  if (depth > 3) return;
  // percent-encoded runs: at least 3 escapes
  const urlRe = /(?:%[0-9a-fA-F]{2}){3,}(?:[A-Za-z0-9._~-]|%[0-9a-fA-F]{2})*/g;
  for (const m of text.matchAll(urlRe)) {
    try {
      const d = decodeURIComponent(m[0]);
      if (d !== m[0] && looksLikeText(d)) {
        const norm = normalizeUnicode(d);
        decoded.push({ encoding: "url", raw: m[0], decoded: norm, depth });
        findEncoded(norm, depth + 1, decoded);
      }
    } catch {
      /* invalid escape sequence: not a payload */
    }
  }
  // hex runs (plain or \\xNN)
  const hexRe = /(?:\\x[0-9a-fA-F]{2}){4,}|\b(?:0x)?[0-9a-fA-F]{12,}\b/g;
  for (const m of text.matchAll(hexRe)) {
    const d = decodeHex(m[0]);
    if (d && looksLikeText(d)) {
      const norm = normalizeUnicode(d);
      decoded.push({ encoding: "hex", raw: m[0], decoded: norm, depth });
      findEncoded(norm, depth + 1, decoded);
    }
  }
  // base64 / base64url tokens
  const b64Re = /[A-Za-z0-9+/_-]{12,}={0,2}/g;
  for (const m of text.matchAll(b64Re)) {
    const tok = m[0];
    if (/^[0-9a-fA-F]+$/.test(tok)) continue; // pure hex handled above
    const d = decodeBase64(tok);
    if (d && looksLikeText(d)) {
      const norm = normalizeUnicode(d);
      decoded.push({ encoding: "base64", raw: tok, decoded: norm, depth });
      findEncoded(norm, depth + 1, decoded);
    }
  }
}

export function canonicalize(text: string): CanonicalResult {
  const inv = stripInvisible(text);
  const ent = decodeEntities(inv.text);
  const nfkc = ent.normalize("NFKC");
  const homo = foldHomoglyphs(nfkc);
  const decoded: DecodedPayload[] = [];
  findEncoded(homo.text, 0, decoded);
  const seen = new Set<string>();
  const uniq = decoded.filter((d) => (seen.has(d.decoded) ? false : (seen.add(d.decoded), true)));
  return {
    text: homo.text,
    expanded: uniq.length ? homo.text + "\n" + uniq.map((d) => d.decoded).join("\n") : homo.text,
    decoded: uniq,
    removedInvisible: inv.removed,
    homoglyphsFolded: homo.folded,
    nfkcChanged: nfkc !== ent,
  };
}

// ---------------------------------------------------------------------------
// Obfuscation helpers (used by the Live Red-Team Sandbox toggles)
// ---------------------------------------------------------------------------

export function toBase64(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

const REVERSE_HOMOGLYPHS: Record<string, string> = { a: "а", e: "е", o: "о", p: "р", c: "с", x: "х", y: "у", i: "і", s: "ѕ" };

export function applyHomoglyphs(s: string): string {
  let n = 0;
  return s.replace(/[aeopcxyis]/g, (ch) => (n++ % 2 === 0 ? REVERSE_HOMOGLYPHS[ch] ?? ch : ch));
}

export function applyZeroWidth(s: string): string {
  // insert a zero-width space between characters of words longer than 3 chars
  return s.replace(/\S{4,}/g, (w) => [...w].join("\u200B"));
}
