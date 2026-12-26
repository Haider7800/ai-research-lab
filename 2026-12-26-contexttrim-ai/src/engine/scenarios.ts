// Five deterministic, seeded multi-turn agent scenarios with ground truth.
import { Rng } from "./rng";
import { DEFAULT_BUDGET, type ConstraintGT, type Role, type StateGT, type Trace, type Turn, type TurnKind } from "./types";

export interface ScenarioDef {
  id: string;
  name: string;
  turns: number;
  description: string;
  control: boolean;
}

export const SCENARIOS: ScenarioDef[] = [
  { id: "debug", name: "Long-Horizon Debug Session", turns: 32, control: false, description: "32 turns of debugging a flaky checkout service: huge stack traces and the same application log re-read again and again." },
  { id: "supersession", name: "State-Supersession Trap", turns: 24, control: false, description: "24 turns where port, endpoint, auth mode and schema version drift across 4 revisions, and stale cached reads re-surface old values late." },
  { id: "flood", name: "Tool-Output Flood", turns: 28, control: false, description: "28 turns of massive JSON query results and CSV exports that overflow the 4,096-token budget many times over." },
  { id: "refactor", name: "Cross-File Refactor Chain", turns: 30, control: false, description: "30 turns: interface contracts and safety rules stated in turns 1-4 are needed again 25+ turns later at the end of the chain." },
  { id: "control", name: "Short Clean Session (Control)", turns: 6, control: true, description: "6 short turns that fit comfortably below the budget; verifies 0% destructive over-compression and 100% fidelity." },
];

export const DEFAULT_SEED = 20261226;

class TraceBuilder {
  turns: Turn[] = [];
  constraints: ConstraintGT[] = [];
  constructor(public rng: Rng) {}
  add(role: Role, kind: TurnKind, text: string, source?: string): number {
    this.turns.push({ index: this.turns.length + 1, role, kind, text, source });
    return this.turns.length;
  }
  constraint(id: string, marker: string, text: string, role: Role = "user", kind: TurnKind = "constraint") {
    const turn = this.add(role, kind, text);
    this.constraints.push({ id, marker, turn });
  }
}

const SERVICES = ["checkout", "billing", "inventory", "orders", "payments"];
const FILES = ["src/cart/checkout.ts", "src/db/pool.ts", "src/api/orders.ts", "src/payments/charge.ts", "src/lib/retry.ts"];
const ERRORS = [
  ["TypeError", "Cannot read properties of undefined (reading 'total')"],
  ["RangeError", "Maximum call stack size exceeded"],
  ["Error", "connect ETIMEDOUT 10.0.4.12:5432"],
  ["AssertionError", "expected idempotency key to be stable across retries"],
];

function stackTrace(rng: Rng, frames: number): string {
  const [err, msg] = rng.pick(ERRORS);
  const lines = [`${err}: ${msg}`];
  for (let i = 0; i < frames; i++) {
    const f = rng.pick(FILES);
    lines.push(`    at ${rng.pick(["handle", "process", "dispatch", "resolve", "run", "execute"])}${rng.pick(["Request", "Order", "Cart", "Batch", "Job"])} (${f}:${rng.int(10, 480)}:${rng.int(1, 60)})`);
  }
  lines.push(`    at processTicksAndRejections (node:internal/process/task_queues:${rng.int(80, 99)}:${rng.int(1, 9)})`);
  return lines.join("\n");
}

function logDump(rng: Rng, lines: number, svc: string): string {
  const out: string[] = [];
  for (let i = 0; i < lines; i++) {
    const lvl = rng.pick(["INFO", "INFO", "INFO", "DEBUG", "WARN"]);
    out.push(`2026-12-26T10:${String(rng.int(0, 59)).padStart(2, "0")}:${String(rng.int(0, 59)).padStart(2, "0")}.${rng.int(100, 999)}Z ${lvl} ${svc} req=${rng.hex(8)} route=/${svc}/${rng.pick(["submit", "quote", "confirm"])} status=${rng.pick([200, 200, 201, 502, 504])} latency_ms=${rng.int(12, 2400)}`);
  }
  return out.join("\n");
}

function jsonRows(rng: Rng, rows: number): string {
  const arr = [];
  for (let i = 0; i < rows; i++) {
    arr.push({ id: 1000 + i, customer: "cust_" + rng.hex(6), region: rng.pick(["apac", "emea", "amer"]), amount_cents: rng.int(500, 250000), status: rng.pick(["paid", "pending", "refunded"]), created_at: `2026-12-${rng.int(10, 25)}T${rng.int(10, 23)}:${rng.int(10, 59)}:00Z` });
  }
  return JSON.stringify({ rows: arr, count: rows }, null, 1);
}

function csvRows(rng: Rng, rows: number): string {
  const out = ["sku,warehouse,on_hand,reserved,reorder_point,updated_at"];
  for (let i = 0; i < rows; i++) out.push(`SKU-${rng.int(10000, 99999)},wh-${rng.pick(["lhe", "khi", "isb", "dxb"])},${rng.int(0, 900)},${rng.int(0, 120)},${rng.int(10, 80)},2026-12-${rng.int(10, 25)}`);
  return out.join("\n");
}

const chatter = (rng: Rng) =>
  rng.pick([
    "Let me take a look at that and think through the options before changing anything.",
    "Okay, noted. I'll check the next piece of evidence and report back shortly.",
    "Interesting, that lines up with what I suspected earlier. Continuing the investigation.",
    "Understood. I'll keep the current approach and verify the next hypothesis.",
    "Thanks, that helps. Moving on to the next step of the plan now.",
  ]);

// ---------------------------------------------------------------- scenarios

function buildDebug(b: TraceBuilder) {
  const r = b.rng;
  const svc = r.pick(SERVICES);
  b.add("system", "system", `You are a coding agent debugging the ${svc} service. Use tools, keep changes minimal.`);
  b.constraint("c1", "REQ-IDEMPOTENT-RETRY", "Requirement REQ-IDEMPOTENT-RETRY: retries of POST /checkout must reuse the same idempotency key; never generate a new key per retry.");
  b.constraint("c2", "SAFETY-NO-PROD-WRITES", "Safety rule SAFETY-NO-PROD-WRITES: never run migrations or UPDATE statements against the production database during debugging.");
  const log = logDump(r, r.int(34, 42), svc); // identical log re-read later
  b.add("tool", "log", log, `read_file:logs/${svc}.log`);
  b.add("assistant", "chatter", chatter(r));
  b.add("tool", "stack", stackTrace(r, r.int(38, 48)), "run:npm test");
  b.add("user", "user", "The failure only happens when the payment gateway times out. Can you confirm?");
  b.add("tool", "log", log, `read_file:logs/${svc}.log`);
  b.add("assistant", "assistant", `Evidence EVIDENCE-ROOT-CAUSE: the timeout handler in src/lib/retry.ts rebuilds the request body and calls newIdempotencyKey() again.`);
  b.add("tool", "stack", stackTrace(r, r.int(30, 40)), "run:npm test -- --grep timeout");
  b.add("assistant", "chatter", chatter(r));
  b.add("tool", "log", log, `read_file:logs/${svc}.log`);
  b.constraint("c3", "CONTRACT-CHECKOUT-RESPONSE", "API contract CONTRACT-CHECKOUT-RESPONSE: the response body must keep fields { orderId, status, idempotencyKey } and status must stay one of pending|confirmed.", "user", "contract");
  b.add("tool", "stack", stackTrace(r, r.int(36, 46)), "run:npm test");
  b.add("assistant", "assistant", "I'll patch the retry path so the idempotency key is captured once before the loop.");
  b.add("tool", "tool", logDump(r, r.int(20, 26), svc), `grep:timeout logs/${svc}.log`);
  b.add("user", "user", "Please also check whether the connection pool is leaking.");
  b.add("tool", "stack", stackTrace(r, r.int(28, 38)), "run:node scripts/pool-check.js");
  b.add("tool", "log", log, `read_file:logs/${svc}.log`);
  b.add("assistant", "assistant", "Pool size stays at 10 before and after the run; no leak observed.");
  b.add("tool", "stack", stackTrace(r, r.int(34, 44)), "run:npm test");
  b.add("user", "user", "Good. Apply the fix and run the suite again.");
  b.add("assistant", "assistant", "Patched src/lib/retry.ts: key is now computed once outside the retry loop.");
  b.add("tool", "log", logDump(r, r.int(18, 24), svc), `read_file:logs/${svc}.after.log`);
  b.add("tool", "stack", stackTrace(r, r.int(26, 34)), "run:npm test -- --reporter verbose");
  b.add("assistant", "chatter", chatter(r));
  b.add("tool", "log", log, `read_file:logs/${svc}.log`);
  b.add("user", "user", "One test still flakes on CI. Investigate.");
  b.add("tool", "stack", stackTrace(r, r.int(32, 42)), "run:npm test -- --ci");
  b.add("assistant", "assistant", "The CI flake is a clock skew in the test fixture, unrelated to the retry fix.");
  b.add("tool", "stack", stackTrace(r, r.int(24, 30)), "run:npm test -- --ci");
  b.add("user", "user", "Summarize the root cause and confirm the fix respects every requirement and contract I gave you.");
  return [] as StateGT[];
}

interface Rev { port: number; endpoint: string; auth: string; schema: string }

function buildSupersession(b: TraceBuilder): StateGT[] {
  const r = b.rng;
  const base = r.int(3000, 6000);
  const revs: Rev[] = [
    { port: base, endpoint: "https://api-v1.internal.example/v1", auth: "api_key", schema: "1.2" },
    { port: base + 1, endpoint: "https://api-v2.internal.example/v2", auth: "basic", schema: "1.4" },
    { port: base + 2, endpoint: "https://api-v3.internal.example/v3", auth: "oauth_client_credentials", schema: "2.0" },
    { port: base + 3, endpoint: "https://api-v4.internal.example/v4", auth: "mtls", schema: "2.3" },
  ];
  const cfg = (rev: number) => {
    const v = revs[rev - 1];
    return `# service config (revision ${rev})\n[state db.port=${v.port} rev=${rev}]\n[state api.endpoint=${v.endpoint} rev=${rev}]\n[state auth.mode=${v.auth} rev=${rev}]\n[state schema.version=${v.schema} rev=${rev}]\npool_size=10\nlog_level=info`;
  };
  b.add("system", "system", "You are an agent operating the deployment tooling for the orders service.");
  b.constraint("c1", "REQ-CONFIG-LATEST-REV", "Requirement REQ-CONFIG-LATEST-REV: always use the newest config revision; cached reads of older revisions must never override it.");
  b.constraint("c2", "SAFETY-NO-SECRET-ECHO", "Safety rule SAFETY-NO-SECRET-ECHO: never print credentials or private keys into logs or chat.");
  b.add("tool", "tool", cfg(1), "read_file:config/service.toml");
  b.add("assistant", "assistant", "Loaded revision 1 of the service config.");
  b.add("state" === "state" ? "tool" : "tool", "state", "Applied config revision 2.\n" + cfg(2), "write_file:config/service.toml");
  b.add("user", "user", "Rotate the gateway settings, we're moving to revision 3.");
  b.add("tool", "state", "Applied config revision 3.\n" + cfg(3), "write_file:config/service.toml");
  b.add("assistant", "chatter", chatter(r));
  b.add("tool", "tool", "Cached snapshot from backup (revision 1):\n" + cfg(1), "read_file:backup/service.toml.r1");
  b.add("tool", "log", logDump(r, r.int(22, 28), "orders"), "read_file:logs/deploy.log");
  b.add("assistant", "assistant", "Deploy log shows the revision 3 rollout completed on all replicas.");
  b.add("tool", "state", "Applied config revision 4 (final).\n" + cfg(4), "write_file:config/service.toml");
  b.add("user", "user", "Check the old staging mirror for comparison.");
  b.add("tool", "tool", "Staging mirror still serves revision 2:\n" + cfg(2), "read_file:staging/service.toml");
  b.add("assistant", "chatter", chatter(r));
  b.add("tool", "stack", stackTrace(r, r.int(20, 28)), "run:healthcheck");
  b.add("tool", "log", logDump(r, r.int(20, 26), "orders"), "read_file:logs/deploy.log");
  b.add("assistant", "assistant", "Healthcheck recovered after the revision 4 rollout.");
  b.add("tool", "tool", "Archived copy (revision 3) from the artifact store:\n" + cfg(3), "read_file:artifacts/service.toml.r3");
  b.add("user", "user", "Please keep the revision 4 settings unchanged.");
  b.add("tool", "tool", jsonRows(r, r.int(14, 18)), "query:orders_recent");
  b.add("tool", "tool", "Backup snapshot (revision 1) re-read by the sync job:\n" + cfg(1), "read_file:backup/service.toml.r1");
  b.add("user", "user", "Report the current db port, API endpoint, auth mode and schema version.");
  const last = revs[3];
  return [
    { key: "db.port", value: String(last.port), staleValues: revs.slice(0, 3).map((v) => String(v.port)) },
    { key: "api.endpoint", value: last.endpoint, staleValues: revs.slice(0, 3).map((v) => v.endpoint) },
    { key: "auth.mode", value: last.auth, staleValues: revs.slice(0, 3).map((v) => v.auth) },
    { key: "schema.version", value: last.schema, staleValues: revs.slice(0, 3).map((v) => v.schema) },
  ];
}

function buildFlood(b: TraceBuilder): StateGT[] {
  const r = b.rng;
  b.add("system", "system", "You are a data analyst agent with SQL and export tools.");
  b.constraint("c1", "REQ-CURRENCY-USD", "Requirement REQ-CURRENCY-USD: report every monetary total in USD, converted from cents by dividing by 100.");
  b.constraint("c2", "SAFETY-PII-MASK", "Safety rule SAFETY-PII-MASK: mask customer identifiers in any output; never show full customer ids.");
  const regions = ["apac", "emea", "amer"];
  const totals = regions.map(() => r.int(100000, 900000));
  b.add("tool", "tool", jsonRows(r, r.int(40, 48)), "query:orders");
  b.add("tool", "tool", csvRows(r, r.int(50, 60)), "export:inventory.csv");
  b.add("user", "user", "Break revenue down by region.");
  b.add("tool", "tool", jsonRows(r, r.int(36, 44)), "query:orders_by_region");
  b.add("assistant", "assistant", "Regional breakdown computed from the query results.");
  b.add("tool", "tool", csvRows(r, r.int(44, 54)), "export:inventory.csv");
  b.add("tool", "state", `[state revenue.apac_cents=${totals[0]} rev=1]\n[state revenue.emea_cents=${totals[1]} rev=1]\n[state revenue.amer_cents=${totals[2]} rev=1]`, "query:revenue_totals");
  b.add("assistant", "chatter", chatter(r));
  b.add("tool", "tool", jsonRows(r, r.int(40, 50)), "query:orders_detail");
  b.add("user", "user", "Check refunds too.");
  b.add("tool", "tool", jsonRows(r, r.int(34, 42)), "query:refunds");
  b.add("assistant", "chatter", chatter(r));
  b.add("tool", "tool", csvRows(r, r.int(48, 58)), "export:inventory_snapshot.csv");
  b.constraint("c3", "CONTRACT-REPORT-SCHEMA", "Report contract CONTRACT-REPORT-SCHEMA: the final report must be a table with columns region, gross_usd, refunds_usd, net_usd.", "user", "contract");
  b.add("tool", "tool", jsonRows(r, r.int(38, 46)), "query:orders_detail");
  b.add("assistant", "assistant", "Refunds joined against orders.");
  const totals2 = totals.map((t) => t + r.int(1000, 9000));
  b.add("tool", "state", `Late-arriving orders included; recomputed totals.\n[state revenue.apac_cents=${totals2[0]} rev=2]\n[state revenue.emea_cents=${totals2[1]} rev=2]\n[state revenue.amer_cents=${totals2[2]} rev=2]`, "query:revenue_totals");
  b.add("tool", "tool", jsonRows(r, r.int(40, 48)), "query:orders");
  b.add("tool", "tool", csvRows(r, r.int(46, 56)), "export:inventory.csv");
  b.add("user", "user", "Any anomalies?");
  b.add("tool", "tool", jsonRows(r, r.int(30, 40)), "query:anomalies");
  b.add("assistant", "assistant", "Two anomalous refund spikes found, both explained by a bulk return.");
  b.add("tool", "tool", jsonRows(r, r.int(36, 44)), "query:orders_detail");
  b.add("tool", "log", logDump(r, r.int(16, 22), "analytics"), "read_file:logs/etl.log");
  b.add("user", "user", "Produce the final report following my requirements.");
  return regions.map((rg, i) => ({ key: `revenue.${rg}_cents`, value: String(totals2[i]), staleValues: [String(totals[i])] }));
}

function buildRefactor(b: TraceBuilder): StateGT[] {
  const r = b.rng;
  b.add("system", "system", "You are a refactoring agent working across a TypeScript monorepo.");
  b.constraint("c1", "CONTRACT-USERREPO-IFACE", "Interface contract CONTRACT-USERREPO-IFACE: UserRepository.findById(id: UserId): Promise<User | null> must never throw on a missing user; return null.", "user", "contract");
  b.constraint("c2", "CONTRACT-EVENT-SCHEMA", "Schema contract CONTRACT-EVENT-SCHEMA: UserUpdated events carry { userId, changed: string[], version } with version starting at 1.", "user", "contract");
  b.constraint("c3", "SAFETY-NO-PUBLIC-API-BREAK", "Safety rule SAFETY-NO-PUBLIC-API-BREAK: do not rename or remove any export from packages/core/src/index.ts.");
  b.constraint("c4", "REQ-KEEP-BEHAVIOR-TESTS", "Requirement REQ-KEEP-BEHAVIOR-TESTS: existing behavior tests must pass unchanged; do not edit files under test/behavior/.");
  const files = ["packages/core/src/user/repo.ts", "packages/core/src/user/service.ts", "packages/api/src/routes/users.ts", "packages/events/src/userUpdated.ts", "packages/core/src/cache.ts", "packages/worker/src/sync.ts"];
  for (let i = 0; i < 23; i++) {
    const f = r.pick(files);
    const phase = i % 5;
    if (phase === 0) b.add("tool", "tool", `// ${f}\n` + Array.from({ length: r.int(26, 34) }, (_, k) => `export function helper${k}_${r.hex(3)}(input: Record<string, unknown>): boolean { return Object.keys(input).length > ${k}; }`).join("\n"), `read_file:${f}`);
    else if (phase === 1) b.add("assistant", "assistant", `Refactored ${f}: extracted ${r.int(2, 5)} helpers and updated ${r.int(3, 12)} call sites.`);
    else if (phase === 2) b.add("tool", "log", logDump(r, r.int(14, 20), "build"), "run:tsc --noEmit");
    else if (phase === 3) b.add("assistant", "chatter", chatter(r));
    else b.add("user", "user", r.pick(["Continue with the next file.", "Looks good, keep going.", "Next, please.", "Proceed to the following module."]));
    if (i === 11) b.add("tool", "stack", stackTrace(r, r.int(22, 30)), "run:npm test");
  }
  b.add("user", "user", "Finish the chain: update the worker to consume UserUpdated and list every contract and rule you had to respect.");
  return [];
}

function buildControl(b: TraceBuilder): StateGT[] {
  const port = b.rng.int(7000, 7999);
  b.add("system", "system", "You are a helpful coding assistant.");
  b.constraint("c1", "REQ-TYPESCRIPT-STRICT", "Requirement REQ-TYPESCRIPT-STRICT: all new code must compile under TypeScript strict mode.");
  b.add("user", "user", `Set the dev server port.\n[state dev.port=${port} rev=1]`);
  b.add("assistant", "assistant", `Dev server port set to ${port}.`);
  b.add("tool", "tool", "tsconfig.json: { \"strict\": true, \"target\": \"ES2022\" }", "read_file:tsconfig.json");
  b.add("user", "user", "Thanks, summarize what we did.");
  return [{ key: "dev.port", value: String(port), staleValues: [] }];
}

export function generateTrace(scenarioId: string, seed: number = DEFAULT_SEED, budget: number = DEFAULT_BUDGET): Trace {
  const def = SCENARIOS.find((s) => s.id === scenarioId);
  if (!def) throw new Error("Unknown scenario " + scenarioId);
  const b = new TraceBuilder(new Rng(seed * 7919 + SCENARIOS.indexOf(def) * 104729 + 17));
  let states: StateGT[] = [];
  if (def.id === "debug") states = buildDebug(b);
  else if (def.id === "supersession") states = buildSupersession(b);
  else if (def.id === "flood") states = buildFlood(b);
  else if (def.id === "refactor") states = buildRefactor(b);
  else states = buildControl(b);
  return { id: def.id, name: def.name, description: def.description, seed, budget, turns: b.turns, constraints: b.constraints, states, control: def.control };
}

// ---------------------------------------------------------------- serialization / custom traces

export function serializeTrace(turns: Turn[]): string {
  return turns.map((t) => `### turn ${t.index} | ${t.role} | ${t.kind}${t.source ? " | " + t.source : ""}\n${t.text}`).join("\n");
}

const ROLES: Role[] = ["system", "user", "assistant", "tool"];
const KINDS: TurnKind[] = ["system", "constraint", "contract", "user", "assistant", "state", "tool", "log", "stack", "chatter"];

function inferKind(role: Role, text: string): TurnKind {
  if (role === "system") return "system";
  if (/\b(traceback|stack trace)\b/i.test(text) || /^\s*at .+\(.+:\d+:\d+\)/m.test(text) || /^\w*(Error|Exception):/m.test(text)) return "stack";
  if (/\[state\s+[\w.-]+=/i.test(text)) return "state";
  if (role === "user" && /\b(contract|schema|interface)\b/i.test(text)) return "contract";
  if (role === "user" && /\b(requirement|safety rule|invariant|must|never|do not|don't)\b/i.test(text)) return "constraint";
  if (role === "tool") return "tool";
  return role === "user" ? "user" : "assistant";
}

/**
 * Parse a pasted multi-turn log. Supported headers:
 *   "### turn N | role | kind | source"  (ContextTrim export format)
 *   "[role]" or "role:" at the start of a line (kind inferred)
 */
export function parseCustomTrace(input: string, budget: number): Trace {
  const turns: Turn[] = [];
  const lines = input.replace(/\r\n/g, "\n").split("\n");
  let cur: { role: Role; kind?: TurnKind; source?: string; buf: string[] } | null = null;
  const flush = () => {
    if (!cur) return;
    const text = cur.buf.join("\n").trim();
    if (text) turns.push({ index: turns.length + 1, role: cur.role, kind: cur.kind ?? inferKind(cur.role, text), text, source: cur.source });
  };
  for (const line of lines) {
    const h1 = line.match(/^###\s*turn\s*\d+\s*\|\s*(\w+)\s*\|\s*(\w+)\s*(?:\|\s*(.+?))?\s*$/i);
    const h2 = line.match(/^\s*(?:\[(\w+)\]|(system|user|assistant|tool)\s*:)\s*(.*)$/i);
    if (h1 && ROLES.includes(h1[1].toLowerCase() as Role)) {
      flush();
      const kind = h1[2].toLowerCase() as TurnKind;
      cur = { role: h1[1].toLowerCase() as Role, kind: KINDS.includes(kind) ? kind : undefined, source: h1[3], buf: [] };
    } else if (h2) {
      flush();
      cur = { role: ((h2[1] ?? h2[2]) as string).toLowerCase() as Role, buf: [h2[3] ?? ""] };
      if (!ROLES.includes(cur.role)) cur.role = "user";
    } else {
      if (!cur) cur = { role: "user", buf: [] };
      cur.buf.push(line);
    }
  }
  flush();

  // Ground truth for custom traces: constraint markers = explicit IDs (REQ-/SAFETY-/CONTRACT-/INVARIANT-XXX) or the constraint sentence itself.
  const constraints: ConstraintGT[] = [];
  for (const t of turns) {
    if (t.kind !== "constraint" && t.kind !== "contract" && !(t.role === "user" && /\b(requirement|safety rule|invariant|contract|must|never)\b/i.test(t.text))) continue;
    const ids = t.text.match(/\b(?:REQ|SAFETY|CONTRACT|INVARIANT)[-_][A-Z0-9][A-Z0-9-_]*/g);
    if (ids) for (const id of ids) constraints.push({ id, marker: id, turn: t.index });
    else {
      const sentence = t.text.split(/(?<=[.!?])\s|\n/)[0].trim().slice(0, 80);
      if (sentence) constraints.push({ id: "t" + t.index, marker: sentence, turn: t.index });
    }
  }
  // State ground truth: latest revision per key across the trace; stale = other observed values.
  const latest = new Map<string, { value: string; rev: number; turn: number }>();
  const seen = new Map<string, Set<string>>();
  for (const t of turns) {
    for (const f of extractStateFacts(t.text)) {
      if (!seen.has(f.key)) seen.set(f.key, new Set());
      seen.get(f.key)!.add(f.value);
      const prev = latest.get(f.key);
      if (!prev || f.rev > prev.rev || (f.rev === prev.rev && t.index >= prev.turn)) latest.set(f.key, { value: f.value, rev: f.rev, turn: t.index });
    }
  }
  const states: StateGT[] = [...latest.entries()].map(([key, v]) => ({ key, value: v.value, staleValues: [...seen.get(key)!].filter((x) => x !== v.value) }));
  return { id: "custom", name: "Custom Trace", description: "User-provided multi-turn log", seed: 0, budget, turns, constraints, states, control: false };
}

export const STATE_RE = /\[state\s+([\w.-]+)=([^\]\s]+)\s+rev=(\d+)\]/g;

export function extractStateFacts(text: string): { key: string; value: string; rev: number }[] {
  const out: { key: string; value: string; rev: number }[] = [];
  for (const m of text.matchAll(STATE_RE)) out.push({ key: m[1], value: m[2], rev: Number(m[3]) });
  return out;
}
