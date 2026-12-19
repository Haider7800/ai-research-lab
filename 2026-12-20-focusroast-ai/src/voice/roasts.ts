import type { PersonaId, RoastKind } from "../types";

export interface Persona {
  id: PersonaId;
  name: string;
  blurb: string;
  rate: number;
  pitch: number;
}

export const PERSONAS: Persona[] = [
  {
    id: "tech-lead",
    name: "Strict Tech Lead",
    blurb: "Ships standards, not excuses.",
    rate: 1.05,
    pitch: 0.85,
  },
  {
    id: "study-buddy",
    name: "Sarcastic Study Buddy",
    blurb: "Roasts with love. Mostly.",
    rate: 1.12,
    pitch: 1.15,
  },
  {
    id: "zen-coach",
    name: "Calm Zen Coach",
    blurb: "Returns you to the breath.",
    rate: 0.88,
    pitch: 0.95,
  },
];

const LINES: Record<PersonaId, Record<RoastKind, string[]>> = {
  "tech-lead": {
    slouching: [
      "Your spine just opened a ticket with HR. Sit up.",
      "That slouch is not a shipping strategy. Posture, now.",
      "We do not merge hunched code. Lengthen the back.",
      "If your neck files a bug, I am assigning it to you.",
      "Upright is the baseline. You are currently below baseline.",
    ],
    looking_away: [
      "Eyes on the work. The phone will survive without you.",
      "That glance was not a standup update. Back to the task.",
      "Context switching to your notifications is still a distraction.",
      "The screen in front of you is the one with the deadline.",
      "I saw that. Focus is a feature. Ship it.",
    ],
    absent: [
      "You left the desk. The compiler did not leave with you.",
      "Empty chair is not a valid pull request. Come back.",
      "The work is still here. Your presence is the missing dependency.",
      "Stepping away is fine. Vanishing mid-session is not the plan.",
      "Desk check failed. Return to frame and continue.",
    ],
  },
  "study-buddy": {
    slouching: [
      "Wow, gravity really won that round. Come back up.",
      "If slouching burned calories, you would be a fitness influencer.",
      "Your chair called. It wants its person back, not a question mark.",
      "That posture is giving melted candle. Sit like you mean it.",
      "I have seen commas with better structure than that spine.",
    ],
    looking_away: [
      "Checking your phone again? Bold strategy for finishing this.",
      "The notification can wait. Your focus score cannot.",
      "Oh good, the void beside the monitor needed attention too.",
      "Your eyes took a field trip. Recess is over.",
      "If looking away counted as studying, you would be valedictorian.",
    ],
    absent: [
      "The desk misses you. I, however, am taking notes.",
      "You vanished. Did the snack dimension win again?",
      "Empty frame. Very avant-garde. Also very unfocused.",
      "I would roast you, but you left before the punchline.",
      "Come back. The chair is getting lonely and so is the timer.",
    ],
  },
  "zen-coach": {
    slouching: [
      "Notice the curve in your back. Soften, lengthen, return.",
      "Let the shoulders drop, then let the crown rise.",
      "A gentle reset: feet down, spine tall, breath easy.",
      "The body drifted. Invite it back with one calm breath.",
      "Posture is a quiet kindness you can offer yourself now.",
    ],
    looking_away: [
      "Your attention wandered. Gently bring it home.",
      "See the pull of the glance, then choose the work again.",
      "Nothing to chase. Rest the eyes on what is in front of you.",
      "Awareness first, then return. You are already doing it.",
      "The mind left for a moment. Welcome it back without judgment.",
    ],
    absent: [
      "The chair is still here. Come sit with your breath.",
      "A pause is fine. Presence is the practice.",
      "When you return, arrive fully. The session is waiting.",
      "Step back in, feel the seat, and begin again.",
      "The frame is open. Come back and settle in.",
    ],
  },
};

const lastIndex = new Map<string, number>();

export function personaById(id: PersonaId): Persona {
  return PERSONAS.find((persona) => persona.id === id) ?? PERSONAS[0]!;
}

export function nextRoast(persona: PersonaId, kind: RoastKind): string {
  const pool = LINES[persona][kind];
  const key = `${persona}:${kind}`;
  const previous = lastIndex.get(key) ?? -1;
  let index = Math.floor(Math.random() * pool.length);
  if (pool.length > 1 && index === previous) {
    index = (index + 1) % pool.length;
  }
  lastIndex.set(key, index);
  return pool[index] ?? pool[0]!;
}

export function kindFromState(state: "slouching" | "looking_away" | "absent"): RoastKind {
  return state;
}
