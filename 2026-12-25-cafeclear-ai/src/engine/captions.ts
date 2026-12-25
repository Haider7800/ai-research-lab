/**
 * Stage 4 — Live Captions Engine.
 *  - Live Mic mode: Web Speech API (SpeechRecognition / webkitSpeechRecognition) with graceful fallback.
 *  - Demo mode: deterministic SNR-gated caption preview. Words are dropped/substituted as a
 *    deterministic function of the measured segmental SNR of the signal being captioned,
 *    so the preview is driven by the actual DSP output, not hardcoded text.
 */

export interface CaptionPreview {
  text: string;
  words: { word: string; ok: boolean }[];
  readability: number; // 0..100
  wer: number; // 0..1 estimated word error rate
}

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}

/** Map measured SNR (dB) to an estimated word error probability (logistic). */
export function werFromSnr(snrDb: number): number {
  const p = 1 / (1 + Math.exp((snrDb - 1.5) / 3.2));
  return Math.max(0.02, Math.min(0.95, p));
}

const CONFUSIONS: Record<string, string> = {
  latte: "ladder", shot: "shop", table: "cable", noon: "moon", left: "lift", call: "ball",
  report: "airport", friday: "fry day", fox: "box", dog: "log", window: "winter", please: "peas",
};

export function previewCaptions(transcript: string, measuredSnrDb: number, salt: string): CaptionPreview {
  const wer = werFromSnr(measuredSnrDb);
  const words = transcript.split(/\s+/).map((w, i) => {
    const key = w.toLowerCase();
    const r = hash(salt + ":" + i + ":" + key);
    if (r < wer) {
      const sub = CONFUSIONS[key];
      return { word: sub && r < wer * 0.5 ? sub : "…", ok: false };
    }
    return { word: w, ok: true };
  });
  const errors = words.filter((w) => !w.ok).length;
  return {
    text: words.map((w) => w.word).join(" "),
    words,
    readability: Math.round(100 * (1 - errors / Math.max(1, words.length))),
    wer: errors / Math.max(1, words.length),
  };
}

type SR = new () => {
  continuous: boolean; interimResults: boolean; lang: string;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void;
};

export function getSpeechRecognition(): SR | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: SR; webkitSpeechRecognition?: SR };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}
