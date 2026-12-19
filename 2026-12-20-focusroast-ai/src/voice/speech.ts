import type { Persona } from "./roasts";

export class VoiceEngine {
  private muted = false;
  private unlocked = false;

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  unlock(): void {
    if (this.unlocked || !("speechSynthesis" in window)) return;
    const warmup = new SpeechSynthesisUtterance("");
    warmup.volume = 0;
    window.speechSynthesis.speak(warmup);
    this.unlocked = true;
  }

  speak(text: string, persona: Persona): void {
    if (this.muted || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = persona.rate;
    utterance.pitch = persona.pitch;
    utterance.volume = 1;
    const voice = pickVoice(persona.id);
    if (voice) utterance.voice = voice;
    window.speechSynthesis.speak(utterance);
  }
}

function pickVoice(personaId: Persona["id"]): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return null;
  const english = voices.filter((voice) => voice.lang.toLowerCase().startsWith("en"));
  const pool = english.length > 0 ? english : voices;
  const preferMale = personaId === "tech-lead";
  const named = pool.find((voice) => {
    const name = voice.name.toLowerCase();
    return preferMale
      ? name.includes("male") || name.includes("david") || name.includes("daniel") || name.includes("fred")
      : name.includes("female") || name.includes("samantha") || name.includes("karen") || name.includes("moira");
  });
  return named ?? pool[0] ?? null;
}
