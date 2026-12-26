// Ground-truth evaluation of a packed context window.
import { naiveFifo, contextTrim, renderTurn } from "./pipelines";
import { extractStateFacts, STATE_RE } from "./scenarios";
import type { CompactionResult, Trace, TurnEvaluation } from "./types";

export interface ContextScore {
  constraintsTotal: number;
  constraintsRecalled: number;
  recallPct: number;
  statesTotal: number;
  statesCorrect: number;
  stateAccuracyPct: number;
  poisoned: number; // keys whose last visible assertion is a superseded value (or snapshot disagrees)
  poisoningRatePct: number;
  missingConstraints: string[];
  poisonedKeys: string[];
}

const SNAP_RE = /^([\w.-]+)=([^\s]+) rev=(\d+) \(from turn \d+\)$/gm;

/** Last assertion per key in reading order: inline [state k=v rev=r] tags and active-state snapshot lines. */
export function lastAssertions(text: string): Map<string, string> {
  const events: { pos: number; key: string; value: string }[] = [];
  for (const m of text.matchAll(STATE_RE)) events.push({ pos: m.index ?? 0, key: m[1], value: m[2] });
  for (const m of text.matchAll(SNAP_RE)) events.push({ pos: m.index ?? 0, key: m[1], value: m[2] });
  events.sort((a, b) => a.pos - b.pos);
  const last = new Map<string, string>();
  for (const e of events) last.set(e.key, e.value);
  return last;
}

export function scoreContext(trace: Trace, upToTurn: number, text: string): ContextScore {
  const cons = trace.constraints.filter((c) => c.turn <= upToTurn);
  const missing = cons.filter((c) => !text.includes(c.marker)).map((c) => c.id);
  // Ground truth as of upToTurn for custom/partial prefixes: recompute latest values from prefix turns.
  const latest = new Map<string, { value: string; rev: number; turn: number }>();
  for (const t of trace.turns.slice(0, upToTurn)) {
    for (const f of extractStateFacts(t.text)) {
      const p = latest.get(f.key);
      if (!p || f.rev > p.rev || (f.rev === p.rev && t.index >= p.turn)) latest.set(f.key, { value: f.value, rev: f.rev, turn: t.index });
    }
  }
  const last = lastAssertions(text);
  let correct = 0;
  const poisonedKeys: string[] = [];
  for (const [k, v] of latest) {
    const got = last.get(k);
    if (got === v.value) correct++;
    else if (got !== undefined) poisonedKeys.push(k);
  }
  const pct = (a: number, b: number) => (b === 0 ? 100 : (100 * a) / b);
  return {
    constraintsTotal: cons.length,
    constraintsRecalled: cons.length - missing.length,
    recallPct: pct(cons.length - missing.length, cons.length),
    statesTotal: latest.size,
    statesCorrect: correct,
    stateAccuracyPct: pct(correct, latest.size),
    poisoned: poisonedKeys.length,
    poisoningRatePct: pct(poisonedKeys.length, latest.size),
    missingConstraints: missing,
    poisonedKeys,
  };
}

export interface EpisodeResult {
  trace: Trace;
  budget: number;
  perTurn: TurnEvaluation[];
  finalNaive: CompactionResult;
  finalTrim: CompactionResult;
  naiveScore: ContextScore;
  trimScore: ContextScore;
  fidelity: { naive: number; trim: number }; // % of raw turns whose rendered text appears verbatim in the final context
}

export function verbatimFidelity(trace: Trace, res: CompactionResult): number {
  if (!trace.turns.length) return 100;
  const kept = trace.turns.filter((t) => res.text.includes(renderTurn(t))).length;
  return (100 * kept) / trace.turns.length;
}

/** Run both methods incrementally after every turn (real-time compaction). */
export function runEpisode(trace: Trace, budget = trace.budget): EpisodeResult {
  const perTurn: TurnEvaluation[] = [];
  let finalNaive!: CompactionResult;
  let finalTrim!: CompactionResult;
  for (let k = 1; k <= trace.turns.length; k++) {
    const prefix = trace.turns.slice(0, k);
    const n = naiveFifo(prefix, budget, false);
    const c = contextTrim(prefix, budget, false);
    const sn = scoreContext(trace, k, n.text);
    const sc = scoreContext(trace, k, c.text);
    perTurn.push({
      turn: k,
      rawTokens: n.rawTokens,
      naiveTokens: n.tokens,
      trimTokens: c.tokens,
      naiveRecall: sn.recallPct,
      trimRecall: sc.recallPct,
      naivePoisoned: sn.poisoned,
      trimPoisoned: sc.poisoned,
      naiveStateAcc: sn.stateAccuracyPct,
      trimStateAcc: sc.stateAccuracyPct,
    });
    finalNaive = n;
    finalTrim = c;
  }
  return {
    trace,
    budget,
    perTurn,
    finalNaive,
    finalTrim,
    naiveScore: scoreContext(trace, trace.turns.length, finalNaive.text),
    trimScore: scoreContext(trace, trace.turns.length, finalTrim.text),
    fidelity: { naive: verbatimFidelity(trace, finalNaive), trim: verbatimFidelity(trace, finalTrim) },
  };
}
