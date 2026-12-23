/**
 * BoliSwitch AI — 4-stage client-side Voice AI pipeline for Urdu-English
 * code-switched commands. Zero API keys, fully deterministic, shared by the
 * React UI and scripts/benchmark.ts.
 *
 *   Stage 1  Acoustic VAD & speech cadence evaluator (per audio frame)
 *   Stage 2  Roman-Urdu / English phonetic & spelling-drift normalizer
 *   Stage 3  Token-level Language-ID tagger + Gambäck-Das CMI
 *   Stage 4  Bilingual intent & slot router  (+ Naive English-only baseline)
 */

export type Intent =
  | "schedule_meeting"
  | "devops_ticket"
  | "invoice_status"
  | "smart_home"
  | "flight_status"
  | "out_of_domain";

export type SlotKey = "time" | "person" | "id" | "value" | "device" | "action" | "flight";
export type Slots = Partial<Record<SlotKey, string>>;
export type LidTag = "EN" | "UR" | "NUM" | "ENT";

export const INTENTS: Intent[] = [
  "schedule_meeting",
  "devops_ticket",
  "invoice_status",
  "smart_home",
  "flight_status",
  "out_of_domain",
];

/* ------------------------------------------------------------------ */
/* Stage 1 — Acoustic VAD & Speech Cadence evaluator                   */
/* ------------------------------------------------------------------ */

export interface VadFrameResult {
  dbfs: number;
  zcr: number;
  /** Energy in 300–3400 Hz (telephone speech band) / total energy. */
  speechBandRatio: number;
  speech: boolean;
}

/**
 * Evaluate one PCM frame (mono, -1..1). Uses a real radix-2 FFT for the
 * spectral speech-band ratio, time-domain zero-crossing rate and RMS dBFS.
 */
export function evaluateVadFrame(frame: Float32Array, sampleRate: number): VadFrameResult {
  const n = frame.length;
  let sumSq = 0;
  let crossings = 0;
  for (let i = 0; i < n; i++) {
    sumSq += frame[i] * frame[i];
    if (i > 0 && (frame[i] >= 0) !== (frame[i - 1] >= 0)) crossings++;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, n));
  const dbfs = 20 * Math.log10(Math.max(rms, 1e-9));
  const zcr = n > 1 ? crossings / (n - 1) : 0;

  // FFT size = largest power of two <= n
  let size = 1;
  while (size * 2 <= n) size *= 2;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)); // Hann window
    re[i] = frame[i] * w;
  }
  fft(re, im);
  let band = 0;
  let total = 0;
  for (let k = 1; k < size / 2; k++) {
    const f = (k * sampleRate) / size;
    const p = re[k] * re[k] + im[k] * im[k];
    total += p;
    if (f >= 300 && f <= 3400) band += p;
  }
  const speechBandRatio = total > 0 ? band / total : 0;
  const speech = dbfs > -45 && speechBandRatio > 0.5 && zcr > 0.01 && zcr < 0.35;
  return { dbfs, zcr, speechBandRatio, speech };
}

/** Same VAD features computed from a Web Audio AnalyserNode frequency spectrum (dB bins). */
export function evaluateVadSpectrum(
  freqDb: Float32Array,
  timeDomain: Float32Array,
  sampleRate: number,
): VadFrameResult {
  let sumSq = 0;
  let crossings = 0;
  for (let i = 0; i < timeDomain.length; i++) {
    sumSq += timeDomain[i] * timeDomain[i];
    if (i > 0 && (timeDomain[i] >= 0) !== (timeDomain[i - 1] >= 0)) crossings++;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, timeDomain.length));
  const dbfs = 20 * Math.log10(Math.max(rms, 1e-9));
  const zcr = timeDomain.length > 1 ? crossings / (timeDomain.length - 1) : 0;
  const binHz = sampleRate / 2 / freqDb.length;
  let band = 0;
  let total = 0;
  for (let k = 1; k < freqDb.length; k++) {
    const f = k * binHz;
    const p = Math.pow(10, freqDb[k] / 10);
    total += p;
    if (f >= 300 && f <= 3400) band += p;
  }
  const speechBandRatio = total > 0 ? band / total : 0;
  const speech = dbfs > -45 && speechBandRatio > 0.5 && zcr > 0.01 && zcr < 0.35;
  return { dbfs, zcr, speechBandRatio, speech };
}

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - ar;
        im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar;
        im[i + k] += ai;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* Stage 2 — Roman-Urdu / English spelling-drift normalizer             */
/* ------------------------------------------------------------------ */

/** Canonical Roman-Urdu form -> known spelling / phonetic variants. */
export const VARIANT_TABLE: Record<string, string[]> = {
  karo: ["kro", "kardo", "krdo", "kerdo", "karoo", "kar do", "kr do", "kar dena", "karden", "karden a"],
  batao: ["btao", "btado", "batado", "bata do", "bta do", "batayen", "btayen", "bataen", "btaye"],
  baje: ["bjay", "bje", "bajay", "bajey", "baji"],
  kal: ["kl"],
  subah: ["subha", "suba", "subh"],
  sham: ["shaam", "shamm"],
  aaj: ["aj"],
  kitna: ["kitne", "kitni", "ktna", "ktne", "kitnay"],
  mera: ["meri", "mere", "mery"],
  chalao: ["chala", "chlao", "chlado", "chala do", "chalao"],
  band: ["bnd", "bund"],
  bhejo: ["bhej", "bhej do", "bhejdo", "bhjdo", "bhejden"],
  lagao: ["laga", "lgao", "lgado", "laga do", "lagado", "lga do"],
  kar: ["kr"],
  hai: ["hy", "he", "hain", "hn", "hein"],
  ke: ["k"],
  kya: ["kia", "kyaa"],
  mujhe: ["mujhay", "mujy", "mjhe", "mujhy"],
  dikhao: ["dkhao", "dikha do", "dikhado", "dikhayen", "dkha do"],
  bata: ["bta"],
  ki: ["kee"],
  ko: ["koo"],
  par: ["pr"],
  aur: ["or", "aor"],
  nahi: ["nhi", "nahin", "nai"],
  mein: ["main", "mai", "me", "mey"],
  liye: ["lye", "lie"],
  abhi: ["abi", "abhee"],
  pichla: ["pichle", "pichli", "pichlay"],
  karna: ["krna", "krni"],
  rakho: ["rkho", "rakh do", "rakhdo", "rkh do"],
  kamre: ["kamray", "kamrey", "kmre"],
  taaza: ["taza", "tazaa"],
  ho: ["hoga", "hogi"],
  gaya: ["gya", "gayi", "gyi"],
  hua: ["hwa", "hui"],
  banao: ["bnao", "bana do", "bnado", "bana"],
  wala: ["walay", "wale", "wali"],
  batti: ["btti", "bati", "batii"],
  se: ["say"],
  ka: ["kaa"],
  raat: ["rat"],
  dopahar: ["dopehar", "dopaher", "dupahar"],
  yaad: ["yad"],
  dilao: ["dila do", "dilado", "dilao"],
  kholo: ["khol do", "kholdo", "kholo"],
};

const MULTI_WORD: [RegExp, string][] = [
  [/\bkar do\b/g, "karo"],
  [/\bkr do\b/g, "karo"],
  [/\bbata do\b/g, "batao"],
  [/\bbta do\b/g, "batao"],
  [/\bbhej do\b/g, "bhejo"],
  [/\blaga do\b/g, "lagao"],
  [/\blga do\b/g, "lagao"],
  [/\bchala do\b/g, "chalao"],
  [/\bdikha do\b/g, "dikhao"],
  [/\bdkha do\b/g, "dikhao"],
  [/\brakh do\b/g, "rakho"],
  [/\bbana do\b/g, "banao"],
  [/\bkhol do\b/g, "kholo"],
  [/\bdila do\b/g, "dilao"],
  [/\bchla do\b/g, "chalao"],
  [/\bchala dena\b/g, "chalao"],
];

const VARIANT_LOOKUP = new Map<string, string>();
for (const [canon, variants] of Object.entries(VARIANT_TABLE)) {
  VARIANT_LOOKUP.set(canon, canon);
  for (const v of variants) if (!v.includes(" ")) VARIANT_LOOKUP.set(v, canon);
}
// Ambiguity guards: English words that collide with Roman-Urdu variants are kept as-is.
const ENGLISH_KEEP = new Set(["main", "me", "or", "he", "lie", "rat", "say", "to", "is", "a", "do", "on", "off", "in", "at", "the"]);

/** Roman-Urdu phonetic key: collapses vowel length, aspiration and common consonant swaps. */
export function phoneticKey(word: string): string {
  let s = word.toLowerCase();
  s = s.replace(/ph/g, "f").replace(/kh/g, "k").replace(/gh/g, "g").replace(/th/g, "t").replace(/dh/g, "d").replace(/bh/g, "b");
  s = s.replace(/q/g, "k").replace(/z/g, "j").replace(/w/g, "v").replace(/c(?!h)/g, "k");
  s = s.replace(/aa+/g, "a").replace(/ee+/g, "i").replace(/oo+/g, "u").replace(/ay|ey|ai/g, "e");
  s = s.replace(/h/g, "");
  s = s.replace(/(.)\1+/g, "$1");
  if (s.length > 2) s = s[0] + s.slice(1).replace(/[aeiou]/g, "");
  return s;
}

const PHONETIC_LOOKUP = new Map<string, string>();
for (const canon of Object.keys(VARIANT_TABLE)) {
  const key = phoneticKey(canon);
  if (!PHONETIC_LOOKUP.has(key)) PHONETIC_LOOKUP.set(key, canon);
}

const CANON_LIST = Object.keys(VARIANT_TABLE);

export function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j++) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= a.length; i++) {
      const tmp = dp[i];
      dp[i] = Math.min(dp[i] + 1, dp[i - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[a.length];
}

export interface NormToken {
  raw: string;
  norm: string;
  method: "identity" | "variant" | "phonetic" | "edit" | "split";
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[“”"'’]/g, "")
    .replace(/[?.!,;:()]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function normalizeWord(tok: string, prev: string | undefined): NormToken {
  if (/^\d/.test(tok) || tok.includes("-") || ENGLISH_KEEP.has(tok)) return { raw: tok, norm: tok, method: "identity" };
  // "k" only means "ke" between words; "main" only means "mein" (I) after subject context is ambiguous -> handled in LID.
  if (tok === "k" && prev === undefined) return { raw: tok, norm: tok, method: "identity" };
  const v = VARIANT_LOOKUP.get(tok);
  if (v) return { raw: tok, norm: v, method: v === tok ? "identity" : "variant" };
  // Known English / Roman-Urdu words are never rewritten by the fuzzy fallbacks.
  if (ENGLISH_LEXICON.has(tok) || ROMAN_URDU_LEXICON.has(tok) || ENTITY_WORDS.has(tok)) return { raw: tok, norm: tok, method: "identity" };
  if (tok.length >= 4) {
    const p = PHONETIC_LOOKUP.get(phoneticKey(tok));
    if (p) return { raw: tok, norm: p, method: "phonetic" };
    let best: string | null = null;
    let bestD = 2;
    for (const c of CANON_LIST) {
      if (Math.abs(c.length - tok.length) > 1 || c.length < 4 || c[0] !== tok[0]) continue;
      const d = editDistance(tok, c);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    if (best) return { raw: tok, norm: best, method: "edit" };
  }
  return { raw: tok, norm: tok, method: "identity" };
}

/** Stage 2: normalize a raw utterance into canonical tokens. */
export function normalize(text: string): NormToken[] {
  let t = " " + text.toLowerCase().replace(/[?.!,;:()]/g, " ").replace(/\s+/g, " ") + " ";
  const splitMarks = new Set<string>();
  for (const [re, canon] of MULTI_WORD) {
    t = t.replace(re, () => {
      splitMarks.add(canon);
      return " " + canon + " ";
    });
  }
  const toks = t.split(/\s+/).filter(Boolean);
  // Split fused time tokens like "5baje" / "6pm" is kept; "5baje" -> "5" "baje"
  const expanded: string[] = [];
  for (const tok of toks) {
    const m = tok.match(/^(\d{1,2})(baje|bjay|bje|bajay|am|pm)$/);
    if (m) {
      expanded.push(m[1], m[2]);
    } else expanded.push(tok);
  }
  return expanded.map((tok, i) => {
    const r = normalizeWord(tok, expanded[i - 1]);
    if (r.method === "identity" && splitMarks.has(tok) && VARIANT_TABLE[tok]) return { ...r, method: "split" };
    return r;
  });
}

/* ------------------------------------------------------------------ */
/* Stage 3 — Token-level Language-ID + Gambäck–Das CMI                   */
/* ------------------------------------------------------------------ */

const ROMAN_URDU_LEXICON = new Set<string>([
  ...Object.keys(VARIANT_TABLE),
  ...Object.values(VARIANT_TABLE).flat().filter((v) => !v.includes(" ")),
  "ko", "ka", "ki", "ke", "se", "par", "pe", "mein", "aur", "wala", "wali", "wale", "kya", "mujhe", "hum", "tum", "aap", "ap",
  "yeh", "ye", "woh", "wo", "nahi", "nhi", "abhi", "phir", "lekin", "magar", "kyun", "kyunki", "agar", "toh", "to", "bhi", "hi",
  "tha", "thi", "the", "hoga", "hogi", "raha", "rahi", "rahe", "gaya", "gayi", "hua", "hui", "karo", "karna", "kar", "karein",
  "batao", "dikhao", "bhejo", "lagao", "chalao", "band", "rakho", "banao", "kholo", "do", "dena", "lo", "lena", "jao", "ao",
  "kal", "aaj", "parson", "subah", "sham", "raat", "dopahar", "baje", "bajay", "ghante", "ghanta", "din", "hafta", "mahina",
  "kamra", "kamre", "pankha", "batti", "light", "darwaza", "paani", "chai", "khana", "dost", "bhai", "yaar", "scene", "mast",
  "theek", "thik", "acha", "achha", "bohat", "bahut", "bohot", "zyada", "kam", "thora", "thoda", "jaldi", "ab", "phir", "sab", "chahiye", "ya", "karegi", "karega", "mahine", "aaye", "mazay", "maza", "land",
  "koi", "kuch", "kitna", "kab", "kahan", "kaise", "kaisa", "kaisi", "mera", "tera", "uska", "iska", "unka", "hamara", "apna",
  "paisa", "paise", "rupay", "rupaye", "hisab", "bill", "safar", "jahaz", "gaari", "gari", "ticket", "sardi", "garmi", "mausam",
  "yaad", "dilao", "schedule", "set", "saath", "sath", "sang", "liye", "wala", "dekho", "dekh", "suno", "bolo", "boli", "baat",
  "kaam", "masla", "theek", "chal", "chalo", "chalta", "chalti", "ruk", "ruko", "band", "khol", "on", "off", "speed", "tez",
  "dheemi", "dhimi", "pichla", "agla", "agli", "naya", "nayi", "purana", "shukriya", "salam", "assalam", "allah", "hafiz",
  "hua", "hogaya", "hogya", "hogayi", "mila", "mili", "aaya", "aya", "aayi", "ghar", "office", "daftar", "meeting", "mulakaat",
  "baithak", "kar", "kr", "hy", "hain", "hai", "haan", "han", "ji", "na", "mat", "nah", "zaroor", "bilkul", "shayad", "pata",
  "maloom", "check", "dikha", "bata", "bhej", "laga", "chala", "karwao", "karwa", "karwana", "dal", "daal", "dalo", "daalo",
]);

// Domain entities / loan words that are language-independent in this pipeline.
const ENTITY_WORDS = new Set<string>([
  "ali", "ahmed", "ahmad", "sara", "sarah", "usman", "bilal", "ayesha", "aisha", "fatima", "hamza", "zain", "hassan", "hussain",
  "omar", "umer", "maryam", "sana", "imran", "kamran", "nadeem", "faisal", "hina", "rabia", "tariq", "asad", "noor", "zara",
  "karachi", "lahore", "islamabad", "dubai", "london", "jeddah", "riyadh", "doha", "istanbul", "multan", "peshawar", "faisalabad",
  "pia", "airsial", "serene", "emirates", "qatar", "etihad", "flydubai", "turkish",
]);

const ENGLISH_LEXICON = new Set<string>([
  "schedule", "meeting", "with", "at", "set", "up", "book", "call", "remind", "reminder", "create", "add", "for", "the", "a",
  "an", "please", "can", "you", "me", "my", "status", "of", "what", "is", "check", "show", "tell", "invoice", "payment", "paid",
  "pending", "ticket", "close", "open", "resolve", "assign", "deploy", "bug", "issue", "server", "build", "turn", "on", "off",
  "light", "lights", "fan", "ac", "heater", "tv", "switch", "flight", "to", "from", "delayed", "delay", "time", "tomorrow",
  "today", "morning", "evening", "night", "and", "in", "about", "how", "much", "when", "where", "who", "will", "be", "it",
  "this", "that", "get", "send", "update", "mark", "as", "done", "room", "bedroom", "kitchen", "living", "speed", "temperature",
  "degrees", "increase", "decrease", "set", "next", "last", "week", "monday", "tuesday", "wednesday", "thursday", "friday",
  "saturday", "sunday", "pm", "am", "noon", "appointment", "sync", "team", "client", "weather", "joke", "play", "song", "music",
  "order", "food", "pizza", "news", "hello", "hi", "thanks", "thank", "good", "was", "were", "are", "have", "has", "did",
  "do", "does", "i", "we", "they", "he", "she", "our", "your", "their", "number", "id", "details", "info", "want", "need",
  "would", "like", "could", "let", "know", "if", "whether", "arrived", "left", "landing", "gate", "cancel", "reschedule",
  "move", "shift", "new", "high", "priority", "low", "urgent", "production", "prod", "staging", "incident", "outage", "fix",
  "balance", "due", "amount", "total", "overdue", "receipt", "bill", "lamp", "curtains", "door", "lock", "unlock", "volume",
  "brightness", "percent", "arrival", "departure", "landed", "boarding", "price", "weather", "movie", "game", "cricket",
  "match", "score", "yesterday", "very", "really", "so", "just", "not", "no", "yes", "ok", "okay", "cool", "nice", "great",
]);

export interface TaggedToken {
  raw: string;
  norm: string;
  tag: LidTag;
  method: NormToken["method"];
}

const NUMBER_WORDS = new Set(["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"]);

export function tagTokens(norm: NormToken[], rawText: string): TaggedToken[] {
  const rawWords = rawText.split(/\s+/);
  return norm.map((t, i) => {
    const w = t.norm;
    let tag: LidTag;
    if (/^\d/.test(w) || /^\d{1,2}(:\d{2})?(am|pm)$/.test(w) || NUMBER_WORDS.has(w)) tag = "NUM";
    else if (/^[a-z]{2}-?\d{2,4}$/.test(w) || /^(inv|tkt|tk|bug|inc)-?\d+$/.test(w) || ENTITY_WORDS.has(w) || ENTITY_WORDS.has(t.raw)) tag = "ENT";
    else if (/^[A-Z][a-z]+$/.test(rawWords[i] ?? "") && i > 0 && !ENGLISH_LEXICON.has(w) && !ROMAN_URDU_LEXICON.has(w)) tag = "ENT";
    else if ((w === "main" || t.raw === "main") && false) tag = "UR";
    else if (t.method !== "identity" && t.method !== "split") tag = "UR";
    else if (ROMAN_URDU_LEXICON.has(w) && !ENGLISH_LEXICON.has(w)) tag = "UR";
    else if (ENGLISH_LEXICON.has(w)) tag = "EN";
    else if (ROMAN_URDU_LEXICON.has(w)) tag = "UR";
    else tag = "EN";
    return { raw: t.raw, norm: w, tag, method: t.method };
  });
}

/**
 * Gambäck & Das (2014/2016) Code-Mixing Index:
 *   CMI = 100 * ( 1 - max_i(w_i) / (n - u) )   if n > u, else 0
 * where w_i = tokens of language i, n = total tokens, u = language-independent tokens (NUM, ENT).
 */
export function codeMixingIndex(tags: TaggedToken[]): number {
  const n = tags.length;
  const u = tags.filter((t) => t.tag === "NUM" || t.tag === "ENT").length;
  if (n <= u) return 0;
  const en = tags.filter((t) => t.tag === "EN").length;
  const ur = tags.filter((t) => t.tag === "UR").length;
  return Math.round(100 * (1 - Math.max(en, ur) / (n - u)) * 10) / 10;
}

/* ------------------------------------------------------------------ */
/* Stage 4 — Bilingual intent & slot router + Naive English baseline     */
/* ------------------------------------------------------------------ */

export interface RouteResult {
  intent: Intent;
  slots: Slots;
  scores: Record<string, number>;
  reason: string;
}

const has = (toks: string[], words: string[]) => words.some((w) => toks.includes(w));
const count = (toks: string[], words: string[]) => toks.filter((w) => words.includes(w)).length;

const ASK_WORDS = ["batao", "dikhao", "kya", "status", "check", "show", "tell", "what", "kitna", "kab", "update", "details", "info"];

function scoreIntents(toks: string[], bilingual: boolean): Record<Intent, number> {
  const s: Record<Intent, number> = {
    schedule_meeting: 0,
    devops_ticket: 0,
    invoice_status: 0,
    smart_home: 0,
    flight_status: 0,
    out_of_domain: 0,
  };
  const joined = toks.join(" ");
  // schedule_meeting
  if (has(toks, ["meeting", "mulakaat", "appointment", "call", "baithak", "sync", "interview"])) s.schedule_meeting += 2;
  if (has(toks, ["schedule", "book", "arrange", "reschedule"])) s.schedule_meeting += 1;
  if (bilingual && has(toks, ["rakho", "rakh"]) && has(toks, ["meeting", "call", "mulakaat"])) s.schedule_meeting += 1;
  if (/\b(meeting|call|mulakaat)\b.*\b(karo|rakho|set|schedule|book|fix|lagao|arrange)\b/.test(joined) || /\b(schedule|book|set|arrange)\b.*\b(meeting|call)\b/.test(joined))
    s.schedule_meeting += 1.5;
  // devops_ticket
  if (has(toks, ["ticket", "bug", "issue", "incident", "jira", "deploy", "deployment", "outage", "server"])) s.devops_ticket += 2;
  if (has(toks, ["close", "resolve", "reopen", "assign", "escalate", "fix"]) && s.devops_ticket > 0) s.devops_ticket += 1;
  if (toks.some((t) => /^(tkt|bug|inc)-?\d+$/.test(t))) s.devops_ticket += 2;
  // invoice_status
  if (has(toks, ["invoice", "bill", "payment", "receipt", "hisab"])) s.invoice_status += 2;
  if (has(toks, ["paid", "pending", "due", "overdue", "unpaid", "balance"])) s.invoice_status += 0.5;
  if (toks.some((t) => /^inv-?\d+$/.test(t))) s.invoice_status += 2;
  if (toks.some((t, i) => t === "inv" && /^\d+$/.test(toks[i + 1] ?? ""))) s.invoice_status += 2;
  // smart_home
  if (has(toks, ["light", "lights", "fan", "ac", "heater", "geyser", "tv", "lamp", "pankha", "batti", "curtains", "thermostat", "bulb"])) s.smart_home += 2;
  if (has(toks, ["chalao", "band", "on", "off", "turn", "switch", "lagao", "kholo", "dim"]) && s.smart_home > 0) s.smart_home += 1;
  if (!bilingual && has(toks, ["chalao", "band", "lagao"]) && s.smart_home > 0) s.smart_home += 0; // no extra credit for UR verbs
  // flight_status
  if (has(toks, ["flight", "jahaz", "airline", "boarding", "pk", "airsial"])) s.flight_status += 2;
  if (toks.some((t) => /^(pk|pa|er|sv|qr|ek|fz|tk|9p|pf)-?\d{2,4}$/.test(t))) s.flight_status += 2;
  if (has(toks, ["delayed", "delay", "landed", "departed", "arrival", "departure"]) && s.flight_status > 0) s.flight_status += 0.5;
  return s;
}

function pickIntent(scores: Record<Intent, number>): Intent {
  let best: Intent = "out_of_domain";
  let bestScore = 1.99; // require at least a domain noun (score >= 2)
  for (const intent of INTENTS) {
    if (intent === "out_of_domain") continue;
    if (scores[intent] > bestScore) {
      bestScore = scores[intent];
      best = intent;
    }
  }
  return best;
}

const DEVICES: [string, string][] = [
  ["lights", "light"], ["light", "light"], ["batti", "light"], ["lamp", "light"], ["bulb", "light"],
  ["fan", "fan"], ["pankha", "fan"], ["ac", "ac"], ["heater", "heater"], ["geyser", "geyser"], ["tv", "tv"],
  ["curtains", "curtains"], ["thermostat", "thermostat"],
];

const NUMBER_WORD_MAP: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12" };

function extractTime(toks: string[], bilingual: boolean): string | undefined {
  const parts: string[] = [];
  const day = toks.find((t) => ["kal", "aaj", "parson", "tomorrow", "today"].includes(t) && (bilingual || ["tomorrow", "today"].includes(t)));
  const tod = toks.find((t) =>
    bilingual ? ["subah", "sham", "raat", "dopahar", "morning", "evening", "night", "afternoon"].includes(t) : ["morning", "evening", "night", "afternoon"].includes(t),
  );
  let clock: string | undefined;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const m = t.match(/^(\d{1,2})(:\d{2})?(am|pm)$/);
    if (m) {
      clock = t;
      break;
    }
    if (/^\d{1,2}:\d{2}$/.test(t)) {
      clock = t + (toks[i + 1] === "am" || toks[i + 1] === "pm" ? toks[i + 1] : "");
      break;
    }
    if (/^\d{1,2}$/.test(t) || NUMBER_WORD_MAP[t]) {
      const num = NUMBER_WORD_MAP[t] ?? t;
      const next = toks[i + 1];
      if (bilingual && (next === "baje" || next === "bjay")) {
        clock = num + " baje";
        break;
      }
      if (next === "am" || next === "pm" || next === "o'clock" || next === "oclock") {
        clock = num + (next === "am" || next === "pm" ? next : "");
        break;
      }
      if (toks[i - 1] === "at") {
        clock = num;
        break;
      }
    }
  }
  if (day) parts.push(day === "tomorrow" ? "kal" : day === "today" ? "aaj" : day);
  if (tod) parts.push(tod);
  if (clock) parts.push(clock);
  return parts.length ? parts.join(" ") : undefined;
}

function extractPerson(rawTokens: string[], norm: string[]): string | undefined {
  const bad = new Set(["the", "my", "a", "ke", "k", "with", "sath", "wala", "ki", "ka"]);
  for (let i = 0; i < norm.length; i++) {
    let cand: string | undefined;
    if (norm[i] === "sath" || norm[i] === "saath") {
      // "Ahmed ke sath" -> person precedes the postposition
      const j = norm[i - 1] === "ke" ? i - 2 : i - 1;
      cand = norm[j];
    } else if (norm[i] === "with") {
      cand = norm[i + 1] === "the" ? norm[i + 2] : norm[i + 1];
    } else if ((norm[i] === "ki" || norm[i] === "ka" || norm[i] === "ke") && ["invoice", "bill", "payment"].includes(norm[i + 1] ?? "")) {
      cand = norm[i - 1];
      if (cand && !ENTITY_WORDS.has(cand)) cand = undefined;
    }
    if (cand && !bad.has(cand) && !/^\d/.test(cand)) return cand;
  }
  return undefined;
}

function extractId(toks: string[], prefix: RegExp): string | undefined {
  const m = toks.find((t) => prefix.test(t));
  if (m) return m.replace(/^([a-z]+)-?(\d+)$/, "$1-$2");
  // spaced ids: "inv 2201", "tkt 318"
  for (let i = 0; i < toks.length - 1; i++) {
    if (/^\d+$/.test(toks[i + 1]) && prefix.test(toks[i] + "-" + toks[i + 1])) return toks[i] + "-" + toks[i + 1];
  }
  for (let i = 0; i < toks.length; i++) {
    if ((toks[i] === "number" || toks[i] === "no" || toks[i] === "#" || toks[i] === "id") && /^\d+$/.test(toks[i + 1] ?? "")) return toks[i + 1];
    if (/^\d{2,}$/.test(toks[i]) && ["invoice", "ticket", "bill"].includes(toks[i - 1] ?? "")) return toks[i];
    if (/^\d{2,}$/.test(toks[i]) && ["invoice", "ticket", "bill", "ka", "ki"].includes(toks[i + 1] ?? "")) return toks[i];
  }
  return undefined;
}

function extractFlight(toks: string[]): string | undefined {
  const re = /^(pk|pa|er|sv|qr|ek|fz|tk|9p|pf)-?\d{2,4}$/;
  let f = toks.find((t) => re.test(t));
  for (let i = 0; !f && i < toks.length - 1; i++) if (/^\d{2,4}$/.test(toks[i + 1]) && re.test(toks[i] + toks[i + 1])) f = toks[i] + toks[i + 1];
  return f ? f.replace(/^([a-z0-9]{2})-?(\d+)$/, "$1-$2").toUpperCase() : undefined;
}

function extractDevice(toks: string[]): { device?: string; idx: number } {
  for (let i = 0; i < toks.length; i++) {
    const d = DEVICES.find(([w]) => w === toks[i]);
    if (d) return { device: d[1], idx: i };
  }
  return { idx: -1 };
}

function extractAction(toks: string[], bilingual: boolean): string | undefined {
  if (has(toks, bilingual ? ["band", "off", "bnd"] : ["off"]) || (toks.includes("turn") && toks.includes("off"))) return "off";
  if (has(toks, bilingual ? ["chalao", "lagao", "on", "kholo"] : ["on"])) return "on";
  return undefined;
}

function extractValue(toks: string[]): string | undefined {
  for (let i = 0; i < toks.length; i++) {
    if (/^\d{1,3}%$/.test(toks[i])) return toks[i];
    if (/^\d{1,2}$/.test(toks[i]) && ["speed", "level", "par", "pe", "to", "at"].includes(toks[i - 1] ?? "") ) return toks[i];
    if (/^\d{1,2}$/.test(toks[i]) && ["degree", "degrees", "c"].includes(toks[i + 1] ?? "")) return toks[i];
  }
  return undefined;
}

function extractSlots(intent: Intent, rawTokens: string[], norm: string[], bilingual: boolean): Slots {
  const slots: Slots = {};
  const toks = bilingual ? norm : rawTokens;
  if (intent === "schedule_meeting") {
    const time = extractTime(toks, bilingual);
    if (time) slots.time = time;
    const person = extractPerson(rawTokens, bilingual ? norm : rawTokens);
    if (person) slots.person = person;
  } else if (intent === "devops_ticket") {
    const id = extractId(toks, /^(tkt|bug|inc)-?\d+$/);
    if (id) slots.id = id;
    if (has(toks, ["close", "band", "resolve", "done"]) && (bilingual || has(toks, ["close", "resolve", "done"]))) slots.action = "close";
    else if (has(toks, ["open", "banao", "create", "file", "raise", "kholo"])) slots.action = "create";
    else if (has(toks, ["assign"])) slots.action = "assign";
    else if (has(toks, ["status", "batao", "dikhao", "check", "show", "kya"])) slots.action = "status";
  } else if (intent === "invoice_status") {
    const id = extractId(toks, /^inv-?\d+$/);
    if (id) slots.id = id;
    const person = extractPerson(rawTokens, toks);
    if (person) slots.person = person;
  } else if (intent === "smart_home") {
    const { device } = extractDevice(toks);
    if (device) slots.device = device;
    const action = extractAction(toks, bilingual);
    if (action) slots.action = action;
    const value = extractValue(toks);
    if (value) slots.value = value;
  } else if (intent === "flight_status") {
    const f = extractFlight(toks);
    if (f) slots.flight = f;
    const time = extractTime(toks, bilingual);
    if (time && /kal|aaj|parson|subah|sham|raat/.test(time)) slots.time = time;
  }
  return slots;
}

export interface PipelineResult {
  text: string;
  normalized: NormToken[];
  tagged: TaggedToken[];
  cmi: number;
  boli: RouteResult;
  naive: RouteResult;
  timings: { normalizeMs: number; lidMs: number; routeMs: number; naiveMs: number; totalMs: number };
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Full BoliSwitch pipeline on a transcript (stages 2–4; stage 1 runs on audio frames). */
export function runPipeline(text: string): PipelineResult {
  const t0 = now();
  const normalized = normalize(text);
  const t1 = now();
  const tagged = tagTokens(normalized, text);
  const cmi = codeMixingIndex(tagged);
  const t2 = now();
  const boli = routeBoliSwitch(normalized, tagged);
  const t3 = now();
  const naive = routeNaiveEnglish(text);
  const t4 = now();
  return {
    text,
    normalized,
    tagged,
    cmi,
    boli,
    naive,
    timings: { normalizeMs: t1 - t0, lidMs: t2 - t1, routeMs: t3 - t2, naiveMs: t4 - t3, totalMs: t3 - t0 },
  };
}

export function routeBoliSwitch(normalized: NormToken[], tagged: TaggedToken[]): RouteResult {
  const norm = normalized.map((t) => t.norm);
  const scores = scoreIntents(norm, true);
  // Questions / statements about past events are not commands: "kal meeting kaisi thi" etc.
  let intent = pickIntent(scores);
  let reason = intent === "out_of_domain" ? "no domain intent ≥ threshold" : "bilingual normalized match";
  // Conversational guard: narrative / reminiscing / small-talk markers without any
  // imperative or status-question cue indicate chatter, not a command.
  const narrative = has(norm, ["tha", "thi", "scene", "yaad", "tabiyat", "mazay", "maza", "shukriya"]);
  const commandCue = has(norm, ["kya", "kitna", "kab", "karo", "rakho", "batao", "dikhao", "bhejo", "lagao", "chalao", "band", "banao", "schedule", "set", "book", "close", "open", "assign", "resolve", "status", "check", "show", "on", "off", "turn", "switch", "fix"]);
  const pastTense = has(norm, ["tha", "thi"]);
  const imperativeCue = has(norm, ["karo", "rakho", "batao", "dikhao", "schedule", "set", "book", "close", "open"]);
  if (intent !== "out_of_domain" && narrative && (!commandCue || (pastTense && !imperativeCue && !has(norm, ["kitna", "status", "kab"])))) {
    intent = "out_of_domain";
    reason = "conversational guard: narrative marker without command cue";
  }
  const slots = extractSlots(intent, normalized.map((t) => t.raw), norm, true);
  return { intent, slots, scores, reason };
}

/** Naive English-only baseline: English keywords/regex on raw tokens, no Roman-Urdu normalization, no bilingual patterns. */
export function routeNaiveEnglish(text: string): RouteResult {
  const raw = tokenize(text);
  const scores = scoreIntents(raw, false);
  // English-only: require an English command/question cue? No — keep it a fair keyword router.
  const intent = pickIntent(scores);
  const slots = extractSlots(intent, raw, raw, false);
  return { intent, slots, scores, reason: "english keyword match" };
}
