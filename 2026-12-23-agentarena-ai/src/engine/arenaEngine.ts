/**
 * AgentArena AI — deterministic multi-agent debate & orchestration engine.
 *
 * Pure TypeScript, zero dependencies, zero API keys. Used by BOTH the browser UI
 * (src/App.tsx) and the Node benchmark (scripts/benchmark.ts).
 *
 * Pipeline per debate:
 *   Round 1  : Architect (proposer), Security Critic, Systems Pragmatist each emit
 *              scored claims (position on the A<->B spectrum + 4-axis engineering scores).
 *   Analysis : claim graph -> contradiction edges, normalized Shannon disagreement
 *              entropy H over the specialists' positions.
 *   Round 2  : rebuttals. Sequential & Parallel always run it. Early-Exit Parallel runs it
 *              ONLY if H > consensusThreshold (default 0.35).
 *   Verdict  : Arbiter Judge synthesizes weighted axis scores + specialist positions.
 *
 * Latency modes:
 *   "cpu"   : no artificial delay, every stage resolved synchronously (pure JS overhead).
 *   "async" : seeded, deterministic per-agent latencies scheduled with real setTimeout,
 *             optional straggler fault injection.
 */

export type Axis = "latency" | "cost" | "reliability" | "maintainability";
export const AXES: Axis[] = ["latency", "cost", "reliability", "maintainability"];

export type Topology = "sequential" | "parallel" | "early_exit_parallel";
export const TOPOLOGIES: Topology[] = ["sequential", "parallel", "early_exit_parallel"];
export const TOPOLOGY_LABELS: Record<Topology, string> = {
  sequential: "Sequential",
  parallel: "Parallel Fan-Out",
  early_exit_parallel: "Parallel + Early-Exit + CB",
};

export type SpecialistId = "architect" | "security" | "pragmatist";
export type AgentId = SpecialistId | "judge";
export const SPECIALISTS: SpecialistId[] = ["architect", "security", "pragmatist"];

export interface Persona {
  id: AgentId;
  name: string;
  role: string;
  color: string;
  focus: string;
}

export const PERSONAS: Record<AgentId, Persona> = {
  architect: {
    id: "architect",
    name: "Architect",
    role: "Proposer · system design",
    color: "#60a5fa",
    focus: "Long-term design integrity, evolvability, correctness guarantees",
  },
  security: {
    id: "security",
    name: "Security Critic",
    role: "Adversarial reviewer",
    color: "#f472b6",
    focus: "Attack surface, data exposure, blast radius, failure containment",
  },
  pragmatist: {
    id: "pragmatist",
    name: "Systems Pragmatist",
    role: "Ops & delivery reality check",
    color: "#fbbf24",
    focus: "Latency budgets, cost, operational load, team capacity",
  },
  judge: {
    id: "judge",
    name: "Arbiter Judge",
    role: "Consensus synthesizer",
    color: "#34d399",
    focus: "Weighs the claim graph against the scenario rubric",
  },
};

/** Specialist influence on the final verdict (sums to 1). */
export const SPECIALIST_WEIGHTS: Record<SpecialistId, number> = {
  architect: 0.34,
  security: 0.3,
  pragmatist: 0.36,
};

export type AxisWeights = Record<Axis, number>;
/** 4-axis engineering score for an option, each 0..10 (higher = better). */
export type AxisScores = Record<Axis, number>;

export interface DebateOption {
  key: "A" | "B";
  name: string;
  scores: AxisScores;
  strengths: string[];
  weaknesses: string[];
  keywords: string[];
}

export interface Scenario {
  id: string;
  title: string;
  context: string;
  constraints: string[];
  weights: AxisWeights;
  options: [DebateOption, DebateOption];
  custom: boolean;
  seed: number;
  /**
   * Persona priors on the A<->B spectrum (-1 = A, +1 = B). They encode each specialist's
   * professional lens (e.g. an architect values future extensibility, a security critic
   * values a small attack surface), which is what creates genuine disagreement to debate.
   */
  personaBias: Record<SpecialistId, number>;
}

export interface Claim {
  id: string;
  agent: AgentId;
  round: 1 | 2 | 3;
  option: "A" | "B" | "hybrid";
  optionName: string;
  text: string;
  /** Position on the A<->B spectrum: -1 = fully A, +1 = fully B. */
  position: number;
  confidence: number;
  axisScores: AxisScores;
  axisFocus: Axis;
  tokens: number;
  rebuts?: string[];
  straggler?: boolean;
  timedOut?: boolean;
}

export interface Contradiction {
  id: string;
  a: string;
  b: string;
  agentA: AgentId;
  agentB: AgentId;
  severity: number;
  reason: string;
}

export type ArenaEventType =
  | "start"
  | "agent_start"
  | "claim"
  | "agent_timeout"
  | "analysis"
  | "round2_skip"
  | "verdict"
  | "done";

export interface ArenaEvent {
  type: ArenaEventType;
  t: number;
  agent?: AgentId;
  round?: 1 | 2 | 3;
  claim?: Claim;
  topology: Topology;
  message?: string;
  entropy?: number;
  contradictions?: Contradiction[];
}

export interface LatencyConfig {
  mode: "cpu" | "async";
  seed: number;
  specialistMinMs: number;
  specialistMaxMs: number;
  rebuttalFactor: number;
  judgeMs: number;
  injectStraggler: boolean;
  stragglerAgent: SpecialistId;
  stragglerMs: number;
}

export interface ArenaOptions {
  topology: Topology;
  latency?: Partial<LatencyConfig>;
  consensusThreshold?: number;
  stragglerTimeoutMs?: number;
  onEvent?: (e: ArenaEvent) => void;
}

export interface AgentTiming {
  agent: AgentId;
  round: 1 | 2 | 3;
  scheduledMs: number;
  startedAt: number;
  finishedAt: number | null;
  timedOut: boolean;
}

export interface Verdict {
  winner: "A" | "B" | "hybrid";
  winnerName: string;
  confidence: number;
  margin: number;
  utility: { A: number; B: number };
  axisComparison: Record<Axis, { A: number; B: number; edge: "A" | "B" | "tie" }>;
  consensusPosition: number;
  rationale: string[];
  risks: string[];
  dissenting: SpecialistId[];
}

export interface ArenaResult {
  scenario: Scenario;
  topology: Topology;
  mode: "cpu" | "async";
  claims: Claim[];
  contradictions: Contradiction[];
  entropy: number;
  threshold: number;
  round2Ran: boolean;
  round2Skipped: boolean;
  stragglerInjected: boolean;
  timedOutAgents: AgentId[];
  participatingSpecialists: SpecialistId[];
  verdict: Verdict;
  wallClockMs: number;
  ttftMs: number;
  computeMs: number;
  tokensUsed: number;
  tokensFullDebate: number;
  tokenSavingsPct: number;
  timings: AgentTiming[];
  events: ArenaEvent[];
  stragglerTimeoutMs: number;
}

export const DEFAULT_THRESHOLD = 0.35;
export const DEFAULT_STRAGGLER_TIMEOUT_MS = 280;

export const DEFAULT_LATENCY: LatencyConfig = {
  mode: "async",
  seed: 1337,
  specialistMinMs: 120,
  specialistMaxMs: 240,
  rebuttalFactor: 0.8,
  judgeMs: 90,
  injectStraggler: false,
  stragglerAgent: "security",
  stragglerMs: 650,
};

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

export const SCENARIOS: Scenario[] = [
  {
    id: "rag-vs-finetune",
    title: "RAG vs Fine-Tuning",
    context:
      "Enterprise knowledge assistant over 50k internal docs. Answers must reflect edits within < 1 hour and every claim needs strict, verifiable citations.",
    constraints: ["50k internal docs", "freshness < 1h", "strict citations", "access-controlled corpora"],
    weights: { latency: 0.15, cost: 0.2, reliability: 0.4, maintainability: 0.25 },
    options: [
      {
        key: "A",
        name: "RAG",
        scores: { latency: 6.5, cost: 8.0, reliability: 9.0, maintainability: 8.0 },
        strengths: [
          "re-indexing a changed doc takes minutes, so sub-hour freshness is routine",
          "every answer can cite chunk IDs and source URLs for audit",
          "document-level ACLs can be enforced at retrieval time",
        ],
        weaknesses: ["retrieval quality depends on chunking and hybrid search tuning", "adds ~300-600 tokens of context per query"],
        keywords: ["rag", "retrieval", "vector", "embedding", "citation", "index"],
      },
      {
        key: "B",
        name: "Fine-Tuning",
        scores: { latency: 8.0, cost: 4.5, reliability: 4.0, maintainability: 5.0 },
        strengths: ["internalizes domain tone and format", "shorter prompts reduce per-token latency"],
        weaknesses: [
          "knowledge is frozen at training time; hourly retrains are costly and unstable",
          "cannot natively cite sources and is prone to confident hallucinated facts",
          "unlearning or permission changes require retraining",
        ],
        keywords: ["fine-tuning", "finetune", "lora", "sft", "training"],
      },
    ],
    personaBias: { architect: -0.1, security: -0.5, pragmatist: -0.2 },
    custom: false,
    seed: 11,
  },
  {
    id: "edge-onnx-vs-cloud-gpu",
    title: "Edge ONNX vs Cloud GPU",
    context:
      "Factory defect detection on a production line at 30 FPS (33 ms frame budget). The plant WAN link is intermittent and drops several times per shift.",
    constraints: ["30 FPS (33 ms/frame)", "intermittent WAN", "zero missed frames on line stop", "ruggedized edge box"],
    weights: { latency: 0.4, cost: 0.15, reliability: 0.35, maintainability: 0.1 },
    options: [
      {
        key: "A",
        name: "Edge ONNX",
        scores: { latency: 8.5, cost: 7.5, reliability: 9.0, maintainability: 6.0 },
        strengths: [
          "INT8 ONNX Runtime inference stays on-device, ~8-20 ms per frame on an edge NPU/CPU",
          "keeps inspecting while the WAN is down",
          "no per-inference cloud bill and no image egress",
        ],
        weaknesses: ["model updates must be rolled out to every device", "quantization needs calibration to avoid recall loss"],
        keywords: ["edge", "onnx", "on-device", "embedded", "npu", "int8", "local inference"],
      },
      {
        key: "B",
        name: "Cloud GPU",
        scores: { latency: 4.0, cost: 5.0, reliability: 3.5, maintainability: 8.0 },
        strengths: ["larger models and central rollout", "elastic capacity for batch re-inspection"],
        weaknesses: [
          "WAN round trip plus jitter routinely exceeds the 33 ms budget",
          "an intermittent link stalls the line or forces blind pass-through",
          "streaming 30 FPS video off-site is bandwidth heavy",
        ],
        keywords: ["cloud", "gpu", "hosted", "remote inference", "server"],
      },
    ],
    personaBias: { architect: 1.0, security: -0.6, pragmatist: -0.4 },
    custom: false,
    seed: 23,
  },
  {
    id: "swarm-vs-single-agent",
    title: "Multi-Agent Swarm vs Single-Agent Loop",
    context:
      "Automated pull-request code review that must return comments in under 15 seconds. Reviews run on every push, so cost and tail latency matter.",
    constraints: ["< 15 s end-to-end", "every push", "low false-positive comments", "bounded token spend"],
    weights: { latency: 0.4, cost: 0.25, reliability: 0.15, maintainability: 0.2 },
    options: [
      {
        key: "A",
        name: "Multi-Agent Swarm",
        scores: { latency: 4.5, cost: 4.0, reliability: 7.5, maintainability: 5.0 },
        strengths: ["specialized reviewers (security, style, tests) can raise recall", "cross-checking reduces some hallucinated comments"],
        weaknesses: [
          "fan-out multiplies token spend 3-5x",
          "tail latency is gated by the slowest reviewer plus an aggregation pass",
          "coordination bugs and duplicated comments add maintenance load",
        ],
        keywords: ["swarm", "multi-agent", "multi agent", "crew", "orchestrator"],
      },
      {
        key: "B",
        name: "Single-Agent Loop",
        scores: { latency: 8.5, cost: 8.0, reliability: 6.5, maintainability: 8.0 },
        strengths: [
          "one model call plus a tool loop fits comfortably inside 15 s",
          "predictable token cost per PR",
          "one prompt and one trace to debug",
        ],
        weaknesses: ["may miss niche issues a specialist reviewer would catch", "single point of reasoning failure"],
        keywords: ["single-agent", "single agent", "agent loop", "react loop", "one agent"],
      },
    ],
    personaBias: { architect: -1.0, security: -0.2, pragmatist: 0.3 },
    custom: false,
    seed: 37,
  },
  {
    id: "sqlite-vs-postgres",
    title: "SQLite vs Postgres",
    context:
      "Local-first state store for an AI agent running on edge hardware (ARM boxes, intermittent connectivity). Must survive power loss and sync opportunistically.",
    constraints: ["local-first", "edge ARM hardware", "crash safety", "opportunistic sync", "tiny ops footprint"],
    weights: { latency: 0.25, cost: 0.2, reliability: 0.25, maintainability: 0.3 },
    options: [
      {
        key: "A",
        name: "SQLite",
        scores: { latency: 9.0, cost: 9.0, reliability: 7.5, maintainability: 8.5 },
        strengths: [
          "in-process reads in microseconds with zero network hop",
          "single-file database, WAL mode for crash safety, trivial backups",
          "no daemon to provision, patch or monitor on each device",
        ],
        weaknesses: ["single writer", "multi-device sync and concurrent server access need an extra layer"],
        keywords: ["sqlite", "embedded database", "duckdb", "local-first db"],
      },
      {
        key: "B",
        name: "Postgres",
        scores: { latency: 5.5, cost: 5.0, reliability: 8.0, maintainability: 5.0 },
        strengths: ["rich concurrency, extensions like pgvector", "mature replication for central sync"],
        weaknesses: [
          "server process consumes RAM and needs upgrades on every edge box",
          "socket/TCP round trips add latency for small state reads",
          "operational burden multiplies with fleet size",
        ],
        keywords: ["postgres", "postgresql", "pgvector", "mysql"],
      },
    ],
    personaBias: { architect: 1.0, security: -0.2, pragmatist: -0.3 },
    custom: false,
    seed: 41,
  },
  {
    id: "monolith-vs-microservices",
    title: "Monolith vs Microservices",
    context:
      "A 6-engineer AI startup shipping v1 of an LLM product. The priority is learning speed, one deploy pipeline and a small on-call rotation.",
    constraints: ["6 engineers", "ship v1 fast", "small on-call rotation", "requirements still changing"],
    weights: { latency: 0.1, cost: 0.25, reliability: 0.2, maintainability: 0.45 },
    options: [
      {
        key: "A",
        name: "Monolith",
        scores: { latency: 8.0, cost: 8.5, reliability: 7.5, maintainability: 8.5 },
        strengths: [
          "one repo, one deploy, in-process calls and simple transactions",
          "refactors across module boundaries stay cheap while the product pivots",
          "low infra cost and a single dashboard to watch",
        ],
        weaknesses: ["scaling is all-or-nothing", "module discipline is needed to avoid a big ball of mud"],
        keywords: ["monolith", "monolithic", "single service", "modular monolith"],
      },
      {
        key: "B",
        name: "Microservices",
        scores: { latency: 6.0, cost: 4.5, reliability: 6.0, maintainability: 4.5 },
        strengths: ["independent scaling and deploys per team", "fault isolation between services"],
        weaknesses: [
          "6 engineers would own service discovery, tracing, CI pipelines and network failure modes",
          "distributed debugging slows iteration before product-market fit",
          "infra and observability costs rise",
        ],
        keywords: ["microservices", "microservice", "service mesh", "kubernetes", "distributed services"],
      },
    ],
    personaBias: { architect: 1.0, security: -0.3, pragmatist: -0.4 },
    custom: false,
    seed: 53,
  },
];

export function getScenario(id: string): Scenario {
  const s = SCENARIOS.find((x) => x.id === id);
  if (!s) throw new Error("Unknown scenario: " + id);
  return s;
}

// ---------------------------------------------------------------------------
// Deterministic helpers
// ---------------------------------------------------------------------------

export function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const now: () => number =
  typeof performance !== "undefined" && typeof performance.now === "function" ? () => performance.now() : () => Date.now();

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round = (v: number, d = 3) => Math.round(v * 10 ** d) / 10 ** d;

export function estimateTokens(text: string): number {
  // Deterministic proxy for tokenizer output: ~4 chars/token plus message framing.
  return Math.ceil(text.length / 4) + 8;
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9+#.\-\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1);
}

// ---------------------------------------------------------------------------
// Custom topic analyzer (deterministic keyword / token extraction)
// ---------------------------------------------------------------------------

interface AxisLexicon {
  axis: Axis;
  words: string[];
}

const CONSTRAINT_LEXICON: AxisLexicon[] = [
  { axis: "latency", words: ["latency", "fps", "realtime", "real-time", "real", "ms", "millisecond", "fast", "speed", "throughput", "streaming", "interactive", "budget", "p99", "tail", "quick", "responsive"] },
  { axis: "cost", words: ["cost", "cheap", "budget", "gpu", "bill", "spend", "token", "tokens", "price", "pricing", "startup", "bootstrap", "affordable", "expensive", "free", "frugal"] },
  { axis: "reliability", words: ["reliability", "reliable", "offline", "intermittent", "uptime", "fault", "failure", "crash", "safety", "secure", "security", "privacy", "compliance", "citation", "citations", "audit", "accuracy", "correct", "hallucination", "freshness", "consistency", "availability", "outage", "wan"] },
  { axis: "maintainability", words: ["maintainability", "maintain", "team", "engineers", "engineers", "small", "ops", "devops", "simple", "simplicity", "v1", "mvp", "ship", "iterate", "hiring", "on-call", "oncall", "developer", "complexity", "startup"] },
];

interface TraitLexicon {
  trait: "local" | "distributed" | "simple" | "complex" | "managed" | "heavy";
  words: string[];
}

const TRAIT_LEXICON: TraitLexicon[] = [
  { trait: "local", words: ["edge", "local", "local-first", "on-device", "embedded", "sqlite", "offline", "device", "browser", "client", "onnx", "wasm", "in-process"] },
  { trait: "distributed", words: ["cloud", "distributed", "remote", "server", "hosted", "saas", "cluster", "kubernetes", "microservices", "swarm", "multi-agent", "postgres", "gpu"] },
  { trait: "simple", words: ["monolith", "single", "sqlite", "simple", "minimal", "vanilla", "script", "static", "rules", "heuristic", "regex", "bm25", "keyword", "rest", "sql"] },
  { trait: "complex", words: ["microservices", "swarm", "multi-agent", "kubernetes", "mesh", "distributed", "fine-tuning", "fine-tune", "finetuning", "agents", "orchestration", "graphql", "nosql", "kafka"] },
  { trait: "managed", words: ["managed", "saas", "serverless", "hosted", "cloud", "openai", "api", "proprietary", "paid"] },
  { trait: "heavy", words: ["gpu", "fine-tuning", "fine-tune", "training", "large", "llm", "70b", "cluster", "swarm", "multi-agent"] },
];

function countHits(tokens: string[], text: string, words: string[]): number {
  let n = 0;
  for (const w of words) {
    if (w.includes("-") || w.includes(" ")) {
      if (text.includes(w)) n++;
    } else if (tokens.includes(w)) n++;
  }
  return n;
}

function splitTopic(topic: string): [string, string] {
  const m = topic.split(/\s+(?:vs\.?|versus|or|vs)\s+/i);
  if (m.length >= 2 && m[0].trim() && m[1].trim()) {
    const b = m.slice(1).join(" vs ");
    // Strip trailing context after comma / "for" / "when" from B.
    const bName = b.split(/[,:;?]|\s+(?:for|when|with|in|under|given|on)\s+/i)[0].trim();
    return [m[0].trim(), bName || b.trim()];
  }
  const clean = topic.replace(/[?]/g, "").trim();
  return [clean || "Option A", "Alternative approach"];
}

function optionProfile(name: string, topic: string): { scores: AxisScores; traits: Record<string, number> } {
  const text = (name + " " + topic).toLowerCase();
  const nameTokens = tokenize(name);
  const traits: Record<string, number> = {};
  for (const t of TRAIT_LEXICON) traits[t.trait] = countHits(nameTokens, name.toLowerCase(), t.words);
  const local = traits.local, dist = traits.distributed, simple = traits.simple, complex = traits.complex;
  const managed = traits.managed, heavy = traits.heavy;
  // Small deterministic jitter from the name hash so unknown options are not identical.
  const rnd = mulberry32(hashString(name.toLowerCase()));
  const j = () => (rnd() - 0.5) * 1.2;
  const scores: AxisScores = {
    latency: clamp(6.5 + 1.1 * local - 0.9 * dist + 0.6 * simple - 0.6 * complex + j(), 1, 10),
    cost: clamp(6.5 + 0.8 * local + 0.9 * simple - 0.8 * complex - 1.0 * managed - 0.8 * heavy + j(), 1, 10),
    reliability: clamp(6.5 + 0.7 * local - 0.3 * dist + 0.4 * simple - 0.5 * complex + 0.3 * managed + j(), 1, 10),
    maintainability: clamp(6.5 + 1.2 * simple - 1.3 * complex + 0.5 * managed + 0.3 * local - 0.3 * heavy + j(), 1, 10),
  };
  void text;
  return { scores, traits };
}

export const PERSONA_BIAS_GAIN = 0.8;

/** Custom topics: persona priors follow which option looks richer/more distributed vs simpler/local. */
function customPersonaBias(aName: string, bName: string): Record<SpecialistId, number> {
  const richness = (n: string) => {
    const toks = tokenize(n);
    const low = n.toLowerCase();
    let r = 0;
    for (const t of TRAIT_LEXICON) {
      const h = countHits(toks, low, t.words);
      if (t.trait === "distributed" || t.trait === "complex" || t.trait === "heavy") r += h;
      if (t.trait === "simple" || t.trait === "local") r -= h;
    }
    return r;
  };
  const dir = Math.sign(richness(bName) - richness(aName)) || 1; // +1 => B is the richer option
  return {
    architect: round(0.45 * dir, 3),
    security: round(-0.25 * dir, 3),
    pragmatist: round(-0.35 * dir, 3),
  };
}

/** Build a deterministic scenario from any free-text topic. */
export function analyzeCustomTopic(topic: string): Scenario {
  const raw = topic.trim() || "Custom topic";
  const [aName, bName] = splitTopic(raw);
  const lower = raw.toLowerCase();
  const tokens = tokenize(raw);
  const hits: AxisWeights = { latency: 0, cost: 0, reliability: 0, maintainability: 0 };
  for (const lex of CONSTRAINT_LEXICON) hits[lex.axis] += countHits(tokens, lower, lex.words);
  const base = 1.0;
  const total = AXES.reduce((s, a) => s + base + hits[a], 0);
  const weights: AxisWeights = { latency: 0, cost: 0, reliability: 0, maintainability: 0 };
  for (const a of AXES) weights[a] = round((base + hits[a]) / total, 4);

  const pa = optionProfile(aName, raw);
  const pb = optionProfile(bName, raw);
  const constraints = CONSTRAINT_LEXICON.filter((l) => hits[l.axis] > 0).map((l) => l.axis + " constraints detected");
  const mk = (key: "A" | "B", name: string, p: { scores: AxisScores; traits: Record<string, number> }): DebateOption => {
    const strengths: string[] = [];
    const weaknesses: string[] = [];
    if (p.traits.local) strengths.push("keeps compute and data close to the user");
    if (p.traits.simple) strengths.push("small operational and cognitive footprint");
    if (p.traits.managed) strengths.push("offloads undifferentiated operations");
    if (p.traits.distributed) weaknesses.push("network hops and coordination overhead");
    if (p.traits.complex) weaknesses.push("more moving parts to build, test and operate");
    if (p.traits.heavy) weaknesses.push("higher compute cost");
    if (!strengths.length) strengths.push("fits the stated requirements on " + bestAxis(p.scores));
    if (!weaknesses.length) weaknesses.push("weaker on " + worstAxis(p.scores) + " relative to the alternative");
    return { key, name, scores: { latency: round(p.scores.latency, 2), cost: round(p.scores.cost, 2), reliability: round(p.scores.reliability, 2), maintainability: round(p.scores.maintainability, 2) }, strengths, weaknesses, keywords: tokenize(name) };
  };
  return {
    id: "custom-" + hashString(lower).toString(16),
    title: aName + " vs " + bName,
    context: raw,
    constraints: constraints.length ? constraints : ["no explicit constraints; balanced rubric"],
    weights,
    options: [mk("A", aName, pa), mk("B", bName, pb)],
    custom: true,
    seed: hashString(lower) % 100000,
    personaBias: customPersonaBias(aName, bName),
  };
}

function bestAxis(s: AxisScores): Axis {
  return AXES.reduce((b, a) => (s[a] > s[b] ? a : b), AXES[0]);
}
function worstAxis(s: AxisScores): Axis {
  return AXES.reduce((b, a) => (s[a] < s[b] ? a : b), AXES[0]);
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

const PERSONA_AXIS_TILT: Record<SpecialistId, AxisWeights> = {
  architect: { latency: 0.85, cost: 0.85, reliability: 1.15, maintainability: 1.2 },
  security: { latency: 0.7, cost: 0.75, reliability: 1.6, maintainability: 0.95 },
  pragmatist: { latency: 1.3, cost: 1.25, reliability: 0.9, maintainability: 1.0 },
};

export function weightedUtility(scores: AxisScores, weights: AxisWeights, tilt?: AxisWeights): number {
  let num = 0;
  let den = 0;
  for (const a of AXES) {
    const w = weights[a] * (tilt ? tilt[a] : 1);
    num += w * scores[a];
    den += w;
  }
  return den > 0 ? num / den : 0;
}

function personaPosition(s: Scenario, agent: SpecialistId): { position: number; uA: number; uB: number } {
  const tilt = PERSONA_AXIS_TILT[agent];
  const uA = weightedUtility(s.options[0].scores, s.weights, tilt);
  const uB = weightedUtility(s.options[1].scores, s.weights, tilt);
  const position = clamp((uB - uA) / 6 + PERSONA_BIAS_GAIN * s.personaBias[agent], -1, 1);
  return { position: round(position, 4), uA, uB };
}

function personaAxisFocus(s: Scenario, agent: SpecialistId): Axis {
  const tilt = PERSONA_AXIS_TILT[agent];
  return AXES.reduce((b, a) => (s.weights[a] * tilt[a] > s.weights[b] * tilt[b] ? a : b), AXES[0]);
}

function optionOf(position: number): "A" | "B" | "hybrid" {
  if (position < -0.15) return "A";
  if (position > 0.15) return "B";
  return "hybrid";
}

function optionName(s: Scenario, o: "A" | "B" | "hybrid"): string {
  if (o === "A") return s.options[0].name;
  if (o === "B") return s.options[1].name;
  return "Hybrid (" + s.options[0].name + " + " + s.options[1].name + ")";
}

function fmt(n: number): string {
  return n.toFixed(1);
}

function axisLine(s: Scenario, focus: Axis): string {
  const a = s.options[0], b = s.options[1];
  return focus + " " + a.name + " " + fmt(a.scores[focus]) + " vs " + b.name + " " + fmt(b.scores[focus]);
}

function buildRound1Claim(s: Scenario, agent: SpecialistId): Claim {
  const { position, uA, uB } = personaPosition(s, agent);
  const opt = optionOf(position);
  const focus = personaAxisFocus(s, agent);
  const pick = opt === "B" ? s.options[1] : s.options[0];
  const other = opt === "B" ? s.options[0] : s.options[1];
  const confidence = round(clamp(0.55 + Math.abs(uA - uB) / 6, 0.5, 0.97), 3);
  const constraint = s.constraints[0] ?? "the stated constraints";
  let text: string;
  if (agent === "architect") {
    text =
      opt === "hybrid"
        ? "Architect: " + s.options[0].name + " and " + s.options[1].name + " score within noise on the design rubric (" + fmt(uA) + " vs " + fmt(uB) + "). I propose a hybrid: default to " + (uA >= uB ? s.options[0].name : s.options[1].name) + " behind a clean interface so we can swap later. Key property: " + pick.strengths[0] + "."
        : "Architect: I propose " + pick.name + " for \"" + s.title + "\". Under " + constraint + ", it " + pick.strengths[0] + ". Weighted design utility " + fmt(Math.max(uA, uB)) + " vs " + fmt(Math.min(uA, uB)) + " for " + other.name + "; " + other.name + " " + other.weaknesses[0] + ".";
  } else if (agent === "security") {
    text =
      opt === "hybrid"
        ? "Security Critic: Neither option dominates on reliability (" + axisLine(s, "reliability") + "). Require guardrails on either path: audit logging, least privilege and a tested rollback before production."
        : "Security Critic: Stress-testing the proposal against " + (s.constraints[1] ?? constraint) + ": " + pick.name + " is the safer posture because it offers " + pick.strengths[Math.min(1, pick.strengths.length - 1)] + ", while " + other.name + ": " + other.weaknesses[Math.min(1, other.weaknesses.length - 1)] + ". Reliability axis: " + axisLine(s, "reliability") + ".";
  } else {
    text =
      opt === "hybrid"
        ? "Systems Pragmatist: Operationally it is a toss-up (" + fmt(uA) + " vs " + fmt(uB) + "). Pick whichever the team can run this week and measure; revisit after real traffic."
        : "Systems Pragmatist: Reality check on " + focus + " and cost: " + pick.name + " wins for the team because it offers " + pick.strengths[Math.min(2, pick.strengths.length - 1)] + ". " + axisLine(s, "latency") + "; cost " + s.options[0].name + " " + fmt(s.options[0].scores.cost) + " vs " + s.options[1].name + " " + fmt(s.options[1].scores.cost) + ". Watch out: " + pick.name + ": " + pick.weaknesses[0] + ".";
  }
  return {
    id: "r1-" + agent,
    agent,
    round: 1,
    option: opt,
    optionName: optionName(s, opt),
    text,
    position,
    confidence,
    axisScores: { ...pick.scores },
    axisFocus: focus,
    tokens: estimateTokens(text) + 180, // prompt + scenario context overhead
  };
}

// ---------------------------------------------------------------------------
// Claim graph: contradictions + disagreement entropy
// ---------------------------------------------------------------------------

export function buildContradictions(claims: Claim[]): Contradiction[] {
  const out: Contradiction[] = [];
  const r1 = claims.filter((c) => c.round === 1);
  for (let i = 0; i < r1.length; i++) {
    for (let j = i + 1; j < r1.length; j++) {
      const a = r1[i], b = r1[j];
      const diff = Math.abs(a.position - b.position);
      const opposed = (a.option === "A" && b.option === "B") || (a.option === "B" && b.option === "A");
      if (opposed || diff > 0.45) {
        out.push({
          id: "x-" + a.agent + "-" + b.agent,
          a: a.id,
          b: b.id,
          agentA: a.agent,
          agentB: b.agent,
          severity: round(clamp(diff / 2, 0, 1), 3),
          reason: PERSONAS[a.agent].name + " backs " + a.optionName + " while " + PERSONAS[b.agent].name + " backs " + b.optionName + " (position gap " + fmt(diff) + ")",
        });
      }
    }
  }
  return out;
}

/**
 * Normalized Shannon disagreement entropy over specialist positions.
 * Positions in [-1, 1] are binned into 5 buckets (strong A, lean A, hybrid, lean B, strong B);
 * H = -sum p log2 p, normalized by log2(5) -> [0, 1]. Identical positions -> 0.
 */
export const ENTROPY_BINS = 5;
export function disagreementEntropy(positions: number[]): number {
  if (positions.length <= 1) return 0;
  const counts = new Array<number>(ENTROPY_BINS).fill(0);
  for (const p of positions) {
    const idx = clamp(Math.floor(((clamp(p, -1, 1) + 1) / 2) * ENTROPY_BINS), 0, ENTROPY_BINS - 1);
    counts[idx]++;
  }
  let h = 0;
  for (const c of counts) {
    if (!c) continue;
    const pr = c / positions.length;
    h -= pr * Math.log2(pr);
  }
  return round(h / Math.log2(ENTROPY_BINS), 4);
}

// ---------------------------------------------------------------------------
// Round 2 rebuttals
// ---------------------------------------------------------------------------

function buildRebuttal(s: Scenario, agent: SpecialistId, own: Claim, peers: Claim[], contradictions: Contradiction[]): Claim {
  const involved = contradictions.filter((c) => c.agentA === agent || c.agentB === agent);
  let position = own.position;
  let text: string;
  if (involved.length && peers.length) {
    const peerMean = peers.reduce((acc, p) => acc + p.position * p.confidence, 0) / peers.reduce((acc, p) => acc + p.confidence, 0);
    // Concede partially toward peers when contradicted, proportional to severity.
    const sev = Math.max(...involved.map((c) => c.severity));
    position = round(own.position + (peerMean - own.position) * 0.35 * sev, 4);
    const peerNames = involved.map((c) => PERSONAS[c.agentA === agent ? c.agentB : c.agentA].name).join(" and ");
    text =
      PERSONAS[agent].name + " rebuttal: " + peerNames + " disagree with my Round 1 stance (" + own.optionName + "). " +
      "I hold that " + (own.option === "hybrid" ? "a hybrid" : own.optionName) + " addresses " + (s.constraints[0] ?? "the core constraint") +
      ", but concede ground on " + own.axisFocus + " where the evidence is close; revised position " + position.toFixed(2) + ".";
  } else {
    position = round(own.position * 1.05 > 1 ? 1 : own.position * 1.05 < -1 ? -1 : own.position * 1.05, 4);
    text =
      PERSONAS[agent].name + " rebuttal: no material contradiction found in the claim graph; I reinforce " + own.optionName +
      " and add a guardrail: monitor " + own.axisFocus + " in production and define a rollback trigger.";
  }
  const opt = optionOf(position);
  return {
    id: "r2-" + agent,
    agent,
    round: 2,
    option: opt,
    optionName: optionName(s, opt),
    text,
    position,
    confidence: round(clamp(own.confidence + (involved.length ? -0.05 : 0.03), 0.4, 0.98), 3),
    axisScores: own.axisScores,
    axisFocus: own.axisFocus,
    tokens: estimateTokens(text) + 260, // includes Round 1 transcript context
    rebuts: involved.map((c) => (c.agentA === agent ? c.b : c.a)),
  };
}

// ---------------------------------------------------------------------------
// Judge
// ---------------------------------------------------------------------------

function judgeVerdict(s: Scenario, finalClaims: Claim[], contradictions: Contradiction[], entropy: number, round2Ran: boolean, timedOut: AgentId[]): Verdict {
  const uA = weightedUtility(s.options[0].scores, s.weights);
  const uB = weightedUtility(s.options[1].scores, s.weights);
  const rubricPos = clamp((uB - uA) / 6, -1, 1);
  let wsum = 0, psum = 0;
  for (const c of finalClaims) {
    const w = SPECIALIST_WEIGHTS[c.agent as SpecialistId] * c.confidence;
    wsum += w;
    psum += w * c.position;
  }
  const agentPos = wsum > 0 ? psum / wsum : 0;
  const consensus = round(0.6 * rubricPos + 0.4 * agentPos, 4);
  const winner = optionOf(consensus);
  const margin = Math.abs(consensus);
  const confidence = round(clamp(0.5 + margin * 0.45 + (1 - entropy) * 0.1 - timedOut.length * 0.05, 0.5, 0.98), 3);
  const axisComparison = {} as Verdict["axisComparison"];
  for (const a of AXES) {
    const A = s.options[0].scores[a], B = s.options[1].scores[a];
    axisComparison[a] = { A, B, edge: Math.abs(A - B) < 0.3 ? "tie" : A > B ? "A" : "B" };
  }
  const winnerName = optionName(s, winner);
  const winOpt = winner === "B" ? s.options[1] : s.options[0];
  const loseOpt = winner === "B" ? s.options[0] : s.options[1];
  const decisive = AXES.filter((a) => axisComparison[a].edge === (winner === "B" ? "B" : "A")).sort((x, y) => s.weights[y] - s.weights[x]);
  const rationale: string[] = [];
  rationale.push(
    winner === "hybrid"
      ? "Rubric utilities are close (" + s.options[0].name + " " + fmt(uA) + " vs " + s.options[1].name + " " + fmt(uB) + "); recommend a hybrid with a clear decision boundary."
      : winnerName + " wins with rubric utility " + fmt(winner === "B" ? uB : uA) + " vs " + fmt(winner === "B" ? uA : uB) + " under weights " + AXES.map((a) => a + " " + Math.round(s.weights[a] * 100) + "%").join(", ") + ".",
  );
  if (decisive.length && winner !== "hybrid") rationale.push("Decisive axes: " + decisive.map((a) => a + " (" + fmt(winOpt.scores[a]) + " vs " + fmt(loseOpt.scores[a]) + ")").join(", ") + ".");
  rationale.push("Specialist consensus position " + agentPos.toFixed(2) + " (‑1 = " + s.options[0].name + ", +1 = " + s.options[1].name + "); disagreement entropy H = " + entropy.toFixed(3) + (round2Ran ? "; Round 2 rebuttals were weighed." : "; Round 2 was skipped (consensus already reached)."));
  if (timedOut.length) rationale.push("Circuit breaker excluded straggler(s): " + timedOut.map((t) => PERSONAS[t].name).join(", ") + ".");
  const risks = (winner === "hybrid" ? s.options[0].weaknesses : winOpt.weaknesses).slice(0, 2).map((w) => winnerName + " " + w + ".");
  if (contradictions.length) risks.push(contradictions.length + " contradiction(s) in the claim graph were " + (round2Ran ? "debated in Round 2." : "left unresolved."));
  const dissenting = finalClaims.filter((c) => winner !== "hybrid" && c.option !== "hybrid" && c.option !== winner).map((c) => c.agent as SpecialistId);
  return {
    winner,
    winnerName,
    confidence,
    margin: round(margin, 4),
    utility: { A: round(uA, 3), B: round(uB, 3) },
    axisComparison,
    consensusPosition: consensus,
    rationale,
    risks,
    dissenting,
  };
}

// ---------------------------------------------------------------------------
// Latency model
// ---------------------------------------------------------------------------

export function scheduledLatency(s: Scenario, agent: AgentId, round: 1 | 2 | 3, cfg: LatencyConfig): number {
  if (cfg.mode === "cpu") return 0;
  if (agent === "judge") return cfg.judgeMs;
  if (round === 1 && cfg.injectStraggler && agent === cfg.stragglerAgent) return cfg.stragglerMs;
  const rnd = mulberry32(hashString(cfg.seed + ":" + s.id + ":" + agent + ":" + round));
  const base = cfg.specialistMinMs + rnd() * (cfg.specialistMaxMs - cfg.specialistMinMs);
  return Math.round(round === 2 ? base * cfg.rebuttalFactor : base);
}

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------

interface Settled<T> {
  value: T;
  finishedAt: number;
}

/** Run tasks concurrently; with a timeout, stop waiting for stragglers after timeoutMs. */
async function fanOut<T>(
  tasks: { agent: AgentId; run: () => Promise<Settled<T>> }[],
  timeoutMs: number | null,
): Promise<{ done: Map<AgentId, Settled<T>>; timedOut: AgentId[] }> {
  const done = new Map<AgentId, Settled<T>>();
  const promises = tasks.map((t) =>
    t.run().then((v) => {
      done.set(t.agent, v);
      return true;
    }),
  );
  if (timeoutMs === null) {
    await Promise.all(promises);
    return { done, timedOut: [] };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<false>((res) => {
    timer = setTimeout(() => res(false), timeoutMs);
  });
  await Promise.race([Promise.all(promises).then(() => true), timeout]);
  if (timer !== undefined) clearTimeout(timer);
  const timedOut = tasks.filter((t) => !done.has(t.agent)).map((t) => t.agent);
  return { done, timedOut };
}

export async function runArena(scenario: Scenario, opts: ArenaOptions): Promise<ArenaResult> {
  const cfg: LatencyConfig = { ...DEFAULT_LATENCY, ...(opts.latency ?? {}) };
  const topology = opts.topology;
  const threshold = opts.consensusThreshold ?? DEFAULT_THRESHOLD;
  const stragglerTimeoutMs = opts.stragglerTimeoutMs ?? DEFAULT_STRAGGLER_TIMEOUT_MS;
  const cpu = cfg.mode === "cpu";
  const events: ArenaEvent[] = [];
  const timings: AgentTiming[] = [];
  const claims: Claim[] = [];
  const t0 = now();
  let computeMs = 0;
  let ttftMs = -1;
  const emit = (e: Omit<ArenaEvent, "t" | "topology">) => {
    const ev: ArenaEvent = { ...e, t: round(now() - t0, 3), topology };
    events.push(ev);
    opts.onEvent?.(ev);
  };
  const compute = <T,>(fn: () => T): T => {
    const c0 = now();
    const v = fn();
    computeMs += now() - c0;
    return v;
  };

  emit({ type: "start", message: TOPOLOGY_LABELS[topology] + " · " + scenario.title });

  const execAgent = async (agent: SpecialistId, round: 1 | 2, build: () => Claim): Promise<Settled<Claim>> => {
    const scheduledMs = scheduledLatency(scenario, agent, round, cfg);
    const startedAt = round_(now() - t0);
    emit({ type: "agent_start", agent, round });
    if (!cpu && scheduledMs > 0) await sleep(scheduledMs);
    const claim = compute(build);
    const finishedAt = round_(now() - t0);
    if (ttftMs < 0) ttftMs = finishedAt;
    timings.push({ agent, round, scheduledMs, startedAt, finishedAt, timedOut: false });
    return { value: claim, finishedAt };
  };
  const round_ = (v: number) => Math.round(v * 1000) / 1000;

  // ---------------- Round 1 ----------------
  const r1Claims = new Map<SpecialistId, Claim>();
  const timedOutAgents: AgentId[] = [];
  if (topology === "sequential") {
    for (const agent of SPECIALISTS) {
      const r = await execAgent(agent, 1, () => buildRound1Claim(scenario, agent));
      r1Claims.set(agent, r.value);
      claims.push(r.value);
      emit({ type: "claim", agent, round: 1, claim: r.value });
    }
  } else {
    const useBreaker = topology === "early_exit_parallel" && !cpu;
    const { done, timedOut } = await fanOut(
      SPECIALISTS.map((agent) => ({ agent, run: () => execAgent(agent, 1, () => buildRound1Claim(scenario, agent)) })),
      useBreaker ? stragglerTimeoutMs : null,
    );
    for (const agent of SPECIALISTS) {
      const d = done.get(agent);
      if (d) {
        r1Claims.set(agent, d.value);
        claims.push(d.value);
        emit({ type: "claim", agent, round: 1, claim: d.value });
      }
    }
    for (const agent of timedOut) {
      timedOutAgents.push(agent);
      const tm = timings.find((t) => t.agent === agent && t.round === 1);
      if (tm) tm.timedOut = true;
      else timings.push({ agent, round: 1, scheduledMs: scheduledLatency(scenario, agent, 1, cfg), startedAt: 0, finishedAt: null, timedOut: true });
      emit({ type: "agent_timeout", agent, round: 1, message: PERSONAS[agent].name + " exceeded the " + stragglerTimeoutMs + " ms straggler timeout; circuit breaker opened." });
    }
  }

  // ---------------- Analysis ----------------
  const contradictions = compute(() => buildContradictions(claims));
  const entropy = compute(() => disagreementEntropy([...r1Claims.values()].map((c) => c.position)));
  emit({ type: "analysis", round: 1, entropy, contradictions, message: "Claim graph: " + contradictions.length + " contradiction(s), H = " + entropy.toFixed(3) });

  // ---------------- Round 2 ----------------
  const participants = SPECIALISTS.filter((a) => r1Claims.has(a));
  let round2Ran = false;
  const alwaysRound2 = topology !== "early_exit_parallel";
  const shouldRunRound2 = alwaysRound2 || entropy > threshold || contradictions.length > 0 && entropy > threshold;
  const finalBySpec = new Map<SpecialistId, Claim>();
  for (const [a, c] of r1Claims) finalBySpec.set(a, c);

  if (shouldRunRound2 && participants.length) {
    round2Ran = true;
    const mk = (agent: SpecialistId) => () => {
      const own = r1Claims.get(agent)!;
      const peers = participants.filter((p) => p !== agent).map((p) => r1Claims.get(p)!);
      return buildRebuttal(scenario, agent, own, peers, contradictions);
    };
    if (topology === "sequential") {
      for (const agent of participants) {
        const r = await execAgent(agent, 2, mk(agent));
        finalBySpec.set(agent, r.value);
        claims.push(r.value);
        emit({ type: "claim", agent, round: 2, claim: r.value });
      }
    } else {
      const useBreaker = topology === "early_exit_parallel" && !cpu;
      const { done, timedOut } = await fanOut(
        participants.map((agent) => ({ agent, run: () => execAgent(agent, 2, mk(agent)) })),
        useBreaker ? stragglerTimeoutMs : null,
      );
      for (const agent of participants) {
        const d = done.get(agent);
        if (d) {
          finalBySpec.set(agent, d.value);
          claims.push(d.value);
          emit({ type: "claim", agent, round: 2, claim: d.value });
        }
      }
      for (const agent of timedOut) {
        if (!timedOutAgents.includes(agent)) timedOutAgents.push(agent);
        emit({ type: "agent_timeout", agent, round: 2, message: PERSONAS[agent].name + " rebuttal timed out." });
      }
    }
  } else {
    emit({ type: "round2_skip", round: 2, entropy, message: "H = " + entropy.toFixed(3) + " <= threshold " + threshold.toFixed(2) + ": consensus reached, skipping Round 2 rebuttals." });
  }

  // ---------------- Judge ----------------
  const judgeScheduled = scheduledLatency(scenario, "judge", 3, cfg);
  emit({ type: "agent_start", agent: "judge", round: 3 });
  const jStart = round_(now() - t0);
  if (!cpu && judgeScheduled > 0) await sleep(judgeScheduled);
  const finalClaims = SPECIALISTS.filter((a) => finalBySpec.has(a)).map((a) => finalBySpec.get(a)!);
  const verdict = compute(() => judgeVerdict(scenario, finalClaims, contradictions, entropy, round2Ran, timedOutAgents));
  const judgeText = "Arbiter Judge verdict: " + verdict.winnerName + ". " + verdict.rationale.join(" ");
  const judgeClaim: Claim = {
    id: "judge",
    agent: "judge",
    round: 3,
    option: verdict.winner,
    optionName: verdict.winnerName,
    text: judgeText,
    position: verdict.consensusPosition,
    confidence: verdict.confidence,
    axisScores: verdict.winner === "B" ? { ...scenario.options[1].scores } : { ...scenario.options[0].scores },
    axisFocus: "reliability",
    tokens: estimateTokens(judgeText) + 320,
  };
  claims.push(judgeClaim);
  timings.push({ agent: "judge", round: 3, scheduledMs: judgeScheduled, startedAt: jStart, finishedAt: round_(now() - t0), timedOut: false });
  emit({ type: "claim", agent: "judge", round: 3, claim: judgeClaim });
  emit({ type: "verdict", agent: "judge", round: 3, claim: judgeClaim, message: verdict.winnerName });

  const wallClockMs = round_(now() - t0);

  // Token accounting: full debate = 3 round-1 claims + 3 round-2 rebuttals + judge.
  const tokensUsed = claims.reduce((s, c) => s + c.tokens, 0);
  const allR1 = SPECIALISTS.map((a) => r1Claims.get(a) ?? compute(() => buildRound1Claim(scenario, a)));
  const allContra = compute(() => buildContradictions(allR1));
  const fullR2 = SPECIALISTS.map((a) => {
    const own = allR1[SPECIALISTS.indexOf(a)];
    const peers = allR1.filter((c) => c.agent !== a);
    return compute(() => buildRebuttal(scenario, a, own, peers, allContra));
  });
  const tokensFullDebate = allR1.reduce((s, c) => s + c.tokens, 0) + fullR2.reduce((s, c) => s + c.tokens, 0) + judgeClaim.tokens;
  const tokenSavingsPct = round(((tokensFullDebate - tokensUsed) / tokensFullDebate) * 100, 2);

  emit({ type: "done", message: "Debate finished in " + wallClockMs.toFixed(1) + " ms" });

  return {
    scenario,
    topology,
    mode: cfg.mode,
    claims,
    contradictions,
    entropy,
    threshold,
    round2Ran,
    round2Skipped: !round2Ran,
    stragglerInjected: cfg.mode === "async" && cfg.injectStraggler,
    timedOutAgents,
    participatingSpecialists: participants,
    verdict,
    wallClockMs,
    ttftMs: ttftMs < 0 ? wallClockMs : ttftMs,
    computeMs: round_(computeMs),
    tokensUsed,
    tokensFullDebate,
    tokenSavingsPct,
    timings,
    events,
    stragglerTimeoutMs,
  };
}

/** Run all three topologies on the same scenario (used by the race view and the benchmark). */
export async function runTopologyRace(
  scenario: Scenario,
  shared: Omit<ArenaOptions, "topology"> & { onEventFor?: (t: Topology, e: ArenaEvent) => void } = {},
): Promise<Record<Topology, ArenaResult>> {
  const { onEventFor, ...rest } = shared;
  const results = await Promise.all(
    TOPOLOGIES.map((t) => runArena(scenario, { ...rest, topology: t, onEvent: onEventFor ? (e) => onEventFor(t, e) : rest.onEvent })),
  );
  return { sequential: results[0], parallel: results[1], early_exit_parallel: results[2] };
}
