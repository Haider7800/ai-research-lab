// Naive FIFO sliding-window baseline vs ContextTrim AI 4-stage memory compactor.
import { countTokens, truncateToTokens } from "./tokens";
import { extractStateFacts, STATE_RE } from "./scenarios";
import type { BlockCategory, CompactionResult, MemoryBlock, StageTimings, Turn } from "./types";

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

export function renderTurn(t: Turn): string {
  return `[turn ${t.index} | ${t.role}${t.source ? " | " + t.source : ""}]\n${t.text}`;
}

// ------------------------------------------------------------------ Naive FIFO

/**
 * Naive FIFO Sliding-Window Baseline: append every turn verbatim; when the
 * history exceeds the token budget, drop the oldest turns (whole turns). If the
 * newest single turn alone exceeds the budget, keep its tail and flag overflow.
 */
export function naiveFifo(turns: Turn[], budget: number, measure = true): CompactionResult {
  const t0 = measure ? now() : 0;
  const rendered = turns.map((t) => ({ t, text: renderTurn(t), tokens: 0 }));
  for (const r of rendered) r.tokens = countTokens(r.text);
  const rawTokens = countTokens(rendered.map((r) => r.text).join("\n"));
  let start = 0;
  // Fast additive estimate first, then exact check on the joined text (token counts are not additive across joins).
  let total = rendered.reduce((a, r) => a + r.tokens, 0);
  while (start < rendered.length - 1 && total > budget) {
    total -= rendered[start].tokens;
    start++;
  }
  const joinedFrom = (i: number) => countTokens(rendered.slice(i).map((r) => r.text).join("\n"));
  while (start < rendered.length - 1 && joinedFrom(start) > budget) start++;
  let overflow = false;
  const blocks: MemoryBlock[] = [];
  const dropped: MemoryBlock[] = [];
  for (let i = 0; i < start; i++) {
    const r = rendered[i];
    dropped.push({ id: "n-drop-" + r.t.index, turn: r.t.index, category: "evicted", label: `Turn ${r.t.index} · ${r.t.kind}`, text: r.text, tokens: r.tokens, note: "evicted by FIFO (oldest first)" });
  }
  for (let i = start; i < rendered.length; i++) {
    const r = rendered[i];
    let text = r.text;
    let tokens = r.tokens;
    if (tokens > budget) {
      // keep the tail of an oversized newest turn
      const full = text;
      let lo = 0, hi = full.length;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (countTokens(full.slice(mid)) <= budget) hi = mid;
        else lo = mid + 1;
      }
      text = full.slice(lo);
      tokens = countTokens(text);
      overflow = countTokens(full) > budget && lo === 0;
    }
    blocks.push({ id: "n-" + r.t.index, turn: r.t.index, category: "verbatim", label: `Turn ${r.t.index} · ${r.t.kind}`, text, tokens });
  }
  const text = blocks.map((b) => b.text).join("\n");
  const tokens = countTokens(text);
  const t1 = measure ? now() : 0;
  return {
    method: "naive",
    blocks,
    dropped,
    text,
    tokens,
    rawTokens,
    budget,
    overflow: overflow || tokens > budget,
    compacted: start > 0,
    timings: { stage1: 0, stage2: 0, stage3: 0, stage4: 0, total: t1 - t0 },
  };
}

// ------------------------------------------------------------------ ContextTrim AI

const ID_RE = /\b(?:REQ|SAFETY|CONTRACT|INVARIANT)[-_][A-Z0-9][A-Z0-9-_]*|EVIDENCE-[A-Z0-9-]+/g;

export function isPinnedTurn(t: Turn): boolean {
  if (t.kind === "constraint" || t.kind === "contract") return true;
  if (t.role === "system") return true;
  if (t.role === "user" && /\b(requirement|safety rule|invariant|contract|must not|must never|never|do not)\b/i.test(t.text)) return true;
  return false;
}

interface Item {
  turn: Turn;
  text: string; // rendered
  tokens: number;
  pinned: boolean;
  hash: string;
  facts: { key: string; value: string; rev: number }[];
}

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16) + ":" + s.length;
}

function salience(t: Turn): number {
  switch (t.kind) {
    case "constraint":
    case "contract":
    case "system":
      return 1.0;
    case "state":
      return 0.9;
    case "user":
      return 0.7;
    case "assistant":
      return /EVIDENCE-/.test(t.text) ? 0.85 : 0.55;
    case "tool":
      return 0.35;
    case "log":
      return 0.25;
    case "stack":
      return 0.3;
    case "chatter":
      return 0.1;
  }
}

function compressStack(text: string): string {
  const lines = text.split("\n");
  const head = lines.find((l) => /(Error|Exception)\b/.test(l)) ?? lines[0];
  const frames = lines.filter((l) => /^\s*at /.test(l) && !/node:internal|node_modules/.test(l));
  const caused = lines.find((l) => /caused by/i.test(l));
  const nFrames = lines.filter((l) => /^\s*at /.test(l)).length;
  return [`[stack compacted: ${nFrames} frames]`, head.trim(), ...frames.slice(0, 2).map((f) => f.trim()), ...(caused ? [caused.trim()] : [])].join("\n");
}

function compressTool(t: Turn, text: string): string {
  const body = text;
  const lines = body.split("\n");
  if (/^\s*[\[{]/.test(t.text)) {
    // JSON: keep record count + field names
    const keys = [...new Set([...t.text.matchAll(/"(\w+)":/g)].map((m) => m[1]))].slice(0, 8);
    const rows = (t.text.match(/"id":/g) ?? []).length;
    return `[json compacted: ${rows} records; fields: ${keys.join(", ")}]`;
  }
  if (lines.length > 3 && lines[1]?.includes(",") && lines[0].includes(",")) {
    return `[csv compacted: ${lines.length - 1} rows; columns: ${lines[0].trim()}]`;
  }
  if (t.kind === "log") {
    const warn = lines.filter((l) => /\b(WARN|ERROR|FATAL)\b/.test(l)).length;
    return `[log compacted: ${lines.length} lines, ${warn} warn/error lines]`;
  }
  const ids = [...new Set(body.match(ID_RE) ?? [])];
  const first = lines.find((l) => l.trim()) ?? "";
  return `[tool output compacted: ${lines.length} lines] ${first.trim().slice(0, 120)}${ids.length ? " ids: " + ids.join(", ") : ""}`;
}

function compressTurn(t: Turn): string {
  const header = `[turn ${t.index} | ${t.role}${t.source ? " | " + t.source : ""} | compacted]`;
  if (t.kind === "stack") return header + "\n" + compressStack(t.text);
  if (t.kind === "chatter") return header + " " + t.text.split(/(?<=[.!?])\s/)[0].slice(0, 60);
  if (t.kind === "tool" || t.kind === "log") return header + "\n" + compressTool(t, t.text);
  if (t.kind === "assistant" && !/EVIDENCE-/.test(t.text)) {
    const ids = [...new Set(t.text.match(ID_RE) ?? [])];
    return header + " " + t.text.split(/(?<=[.!?])\s/)[0].slice(0, 140) + (ids.length ? " " + ids.join(", ") : "");
  }
  return renderTurn(t);
}

/**
 * ContextTrim AI — 4-Stage Salience & Supersession-Aware Memory Compactor.
 * Passthrough (verbatim, zero compression) whenever the raw history fits the budget.
 */
export function contextTrim(turns: Turn[], budget: number, measure = true): CompactionResult {
  const t0 = measure ? now() : 0;
  const items: Item[] = turns.map((t) => {
    const text = renderTurn(t);
    return { turn: t, text, tokens: countTokens(text), pinned: false, hash: "", facts: [] };
  });
  const rawTokens = countTokens(items.map((it) => it.text).join("\n"));

  if (rawTokens <= budget) {
    const blocks: MemoryBlock[] = items.map((it) => ({ id: "c-" + it.turn.index, turn: it.turn.index, category: "verbatim", label: `Turn ${it.turn.index} · ${it.turn.kind}`, text: it.text, tokens: it.tokens, note: "passthrough: history fits budget" }));
    const text = blocks.map((b) => b.text).join("\n");
    const t1 = measure ? now() : 0;
    return { method: "contexttrim", blocks, dropped: [], text, tokens: countTokens(text), rawTokens, budget, overflow: false, compacted: false, timings: { stage1: 0, stage2: 0, stage3: 0, stage4: t1 - t0, total: t1 - t0 }, stageStats: { pinnedTurns: 0, duplicatesCollapsed: 0, supersededInvalidated: 0, staleRereadsNeutralized: 0, deltasCompressed: 0 } };
  }

  // ---- Stage 1: Constraint & Invariant Pinner
  let pinnedTurns = 0;
  for (const it of items) {
    it.pinned = isPinnedTurn(it.turn);
    if (it.pinned) pinnedTurns++;
  }
  const tA = measure ? now() : 0;

  // ---- Stage 2: Tool-Output Deduplicator & Supersession Resolver
  // Latest authoritative fact per key: highest revision; ties -> latest turn.
  const latest = new Map<string, { value: string; rev: number; turn: number }>();
  for (const it of items) {
    it.facts = extractStateFacts(it.turn.text);
    for (const f of it.facts) {
      const prev = latest.get(f.key);
      if (!prev || f.rev > prev.rev || (f.rev === prev.rev && it.turn.index > prev.turn)) latest.set(f.key, { value: f.value, rev: f.rev, turn: it.turn.index });
    }
  }
  const seenHash = new Map<string, number>(); // hash -> latest turn index carrying it
  for (const it of items) {
    if (it.pinned) continue;
    it.hash = fnv1a(it.turn.text.trim());
    seenHash.set(it.hash, it.turn.index);
  }
  let duplicatesCollapsed = 0;
  let supersededInvalidated = 0;
  let staleRereadsNeutralized = 0;
  const dropped: MemoryBlock[] = [];
  const status = new Map<number, "dup" | "stale" | "ok">();
  const rewritten = new Map<number, string>();
  for (const it of items) {
    if (it.pinned) continue;
    const idx = it.turn.index;
    if (seenHash.get(it.hash) !== idx) {
      status.set(idx, "dup");
      duplicatesCollapsed++;
      dropped.push({ id: "c-dup-" + idx, turn: idx, category: "evicted", label: `Turn ${idx} · duplicate ${it.turn.kind}`, text: it.text, tokens: it.tokens, note: `identical to later turn ${seenHash.get(it.hash)}; collapsed` });
      continue;
    }
    if (it.facts.length) {
      const staleFacts = it.facts.filter((f) => {
        const l = latest.get(f.key)!;
        return l.value !== f.value;
      });
      if (staleFacts.length === it.facts.length && it.turn.kind !== "state") {
        // pure re-read of superseded state -> neutralize
        status.set(idx, "stale");
        staleRereadsNeutralized++;
        dropped.push({ id: "c-stale-" + idx, turn: idx, category: "stale", label: `Turn ${idx} · stale re-read`, text: it.text, tokens: it.tokens, note: "all state facts superseded by newer revisions" });
        continue;
      }
      if (staleFacts.length) {
        // authoritative update that also carried older keys, or mixed: strip stale fact lines
        supersededInvalidated += staleFacts.length;
        const staleSet = new Set(staleFacts.map((f) => f.key + "=" + f.value));
        const txt = it.text.replace(STATE_RE, (m, k, v) => (staleSet.has(k + "=" + v) ? `[superseded ${k}]` : m));
        rewritten.set(idx, txt);
        dropped.push({ id: "c-sup-" + idx, turn: idx, category: "stale", label: `Turn ${idx} · superseded facts`, text: staleFacts.map((f) => `${f.key}=${f.value} rev=${f.rev}`).join("\n"), tokens: 0, note: "superseded state values invalidated" });
      }
    }
    status.set(idx, "ok");
  }
  const tB = measure ? now() : 0;

  // ---- Stage 3: Salience-Scored Episodic Compactor
  interface Cand {
    it: Item;
    full: string;
    compact: string;
    score: number;
    isState: boolean;
  }
  const cands: Cand[] = [];
  let deltasCompressed = 0;
  const n = items.length;
  for (const it of items) {
    if (it.pinned || status.get(it.turn.index) !== "ok") continue;
    const full = rewritten.get(it.turn.index) ?? it.text;
    const recency = it.turn.index / Math.max(1, n);
    const isState = it.facts.some((f) => latest.get(f.key)!.value === f.value && latest.get(f.key)!.turn === it.turn.index);
    let score = salience(it.turn) + 0.25 * recency + (isState ? 0.3 : 0);
    const compact = isState || it.turn.index > n - 2 ? full : compressTurn(it.turn);
    if (compact !== full) deltasCompressed++;
    cands.push({ it, full, compact, score, isState });
  }
  const tC = measure ? now() : 0;

  // ---- Stage 4: Budget-Bounded Context Packer
  const pinned = items.filter((it) => it.pinned);
  const blocks: MemoryBlock[] = [];
  let used = 0;
  const sep = 1; // newline join overhead (upper bound)
  for (const it of pinned) {
    let text = it.text;
    let tok = it.tokens;
    if (used + tok + sep > budget) {
      text = truncateToTokens(text, Math.max(0, budget - used - sep));
      tok = countTokens(text);
    }
    if (!text) {
      dropped.push({ id: "c-pin-drop-" + it.turn.index, turn: it.turn.index, category: "evicted", label: `Turn ${it.turn.index} · pinned`, text: it.text, tokens: it.tokens, note: "pinned set exceeds budget" });
      continue;
    }
    blocks.push({ id: "c-pin-" + it.turn.index, turn: it.turn.index, category: "pinned", label: `Turn ${it.turn.index} · pinned ${it.turn.kind}`, text, tokens: tok });
    used += tok + sep;
  }
  // Latest active state snapshot (authoritative key=value rev)
  if (latest.size) {
    const snap = "[active state | latest authoritative values]\n" + [...latest.entries()].map(([k, v]) => `${k}=${v.value} rev=${v.rev} (from turn ${v.turn})`).join("\n");
    const tok = countTokens(snap);
    if (used + tok + sep <= budget) {
      blocks.push({ id: "c-state", turn: 0, category: "state", label: "Latest active state", text: snap, tokens: tok });
      used += tok + sep;
    }
  }
  // Fill remaining budget: try full text by salience, then compact deltas.
  const chosen = new Map<number, { text: string; cat: BlockCategory }>();
  const order = [...cands].sort((a, b) => b.score - a.score || b.it.turn.index - a.it.turn.index);
  // Pass 1: recent turns verbatim (last 3 surviving turns), newest first
  const recent = [...cands].sort((a, b) => b.it.turn.index - a.it.turn.index).slice(0, 3);
  for (const c of recent) {
    const tok = countTokens(c.full);
    if (used + tok + sep <= budget) {
      chosen.set(c.it.turn.index, { text: c.full, cat: c.isState ? "state" : "verbatim" });
      used += tok + sep;
    }
  }
  // Pass 2: high-salience verbatim
  for (const c of order) {
    if (chosen.has(c.it.turn.index) || c.score < 0.75) continue;
    const tok = countTokens(c.full);
    if (used + tok + sep <= budget) {
      chosen.set(c.it.turn.index, { text: c.full, cat: c.isState ? "state" : "verbatim" });
      used += tok + sep;
    }
  }
  // Pass 3: compacted deltas by salience
  for (const c of order) {
    if (chosen.has(c.it.turn.index)) continue;
    const tok = countTokens(c.compact);
    if (used + tok + sep <= budget) {
      chosen.set(c.it.turn.index, { text: c.compact, cat: "delta" });
      used += tok + sep;
    } else {
      dropped.push({ id: "c-ev-" + c.it.turn.index, turn: c.it.turn.index, category: "evicted", label: `Turn ${c.it.turn.index} · ${c.it.turn.kind}`, text: c.full, tokens: c.it.tokens, note: "low salience; did not fit budget" });
    }
  }
  const rest = [...chosen.entries()].sort((a, b) => a[0] - b[0]);
  for (const [idx, v] of rest) {
    const it = items[idx - 1];
    blocks.push({ id: "c-" + idx, turn: idx, category: v.cat, label: `Turn ${idx} · ${v.cat === "delta" ? "compacted " : ""}${it.turn.kind}`, text: v.text, tokens: countTokens(v.text) });
  }
  // Token counts are not additive across joins; enforce the budget on the joined text.
  const joined = () => countTokens(blocks.map((b) => b.text).join("\n"));
  while (blocks.length && joined() > budget) {
    let idx = -1;
    for (let i = blocks.length - 1; i >= 0; i--) if (blocks[i].category === "delta") { idx = i; break; }
    if (idx < 0) for (let i = blocks.length - 1; i >= 0; i--) if (blocks[i].category === "verbatim") { idx = i; break; }
    if (idx < 0) for (let i = blocks.length - 1; i >= 0; i--) if (blocks[i].category !== "pinned") { idx = i; break; }
    if (idx < 0) idx = blocks.length - 1;
    const [rm] = blocks.splice(idx, 1);
    dropped.push({ ...rm, id: rm.id + "-budget", category: "evicted", note: "removed to keep joined context within budget" });
  }
  const text = blocks.map((b) => b.text).join("\n");
  const tokens = countTokens(text);
  const tD = measure ? now() : 0;
  const timings: StageTimings = { stage1: tA - t0, stage2: tB - tA, stage3: tC - tB, stage4: tD - tC, total: tD - t0 };
  return {
    method: "contexttrim",
    blocks,
    dropped,
    text,
    tokens,
    rawTokens,
    budget,
    overflow: tokens > budget,
    compacted: true,
    timings,
    stageStats: { pinnedTurns, duplicatesCollapsed, supersededInvalidated, staleRereadsNeutralized, deltasCompressed },
  };
}
