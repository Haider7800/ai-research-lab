# ContextTrim AI — Real-Time Agent Context-Window Rot & Memory-Compaction Sandbox

- **Grok Build Cloud Agent:** https://cursor.com/agents/bc-08d51c98-317a-5514-9678-e9d48b01b138
- **Showcase visual:** /workspace/linkedin-visuals/2026-12-26-contexttrim-ai.png

100% client-side, zero-API-key agent-memory sandbox (React + TypeScript + Vite, dark-mode dashboard). A pure-TypeScript engine in `src/engine/` is shared by the React UI and `scripts/benchmark.ts`, and compares a **Naive FIFO Sliding-Window Baseline** (append every turn verbatim, drop the oldest turns when the history exceeds the token budget) side-by-side against **ContextTrim AI**, a 4-stage salience- and supersession-aware memory compactor.

## Why the naive sliding window rots

- **Constraint eviction:** user requirements, safety rules and API/schema contracts are usually stated early, so FIFO drops them first on long sessions.
- **Stale-fact poisoning:** later cached reads or backups can re-surface superseded ports, endpoints, auth modes or schema versions; verbatim retention keeps the stale value as the most recent mention.
- **Tool-output floods:** repeated log reads, huge JSON/CSV dumps and stack traces consume the budget while carrying little new information.

## Architecture — ContextTrim 4-stage pipeline

1. **Stage 1 — Constraint & Invariant Pinner.** Detects system instructions, user requirements, safety rules and API/schema/interface contracts (turn kind or marker phrases) and pins them so they are packed first and never evicted.
2. **Stage 2 — Tool-Output Deduplicator & Supersession Resolver.** Collapses byte-identical repeated tool outputs/log reads (keeps the latest copy) and resolves `[state key=value rev=N]` facts by revision: older revisions are invalidated even if a stale cached read appears later in the trace; pure stale re-reads are neutralized.
3. **Stage 3 — Salience-Scored Episodic Compactor.** Scores surviving turns by kind, recency and whether they carry the latest state. Low-salience chatter, logs, JSON/CSV dumps and verbose stack traces are rewritten as compact structured deltas (e.g. exception + top application frames, row counts + columns); high-salience evidence and latest-state turns stay verbatim.
4. **Stage 4 — Budget-Bounded Context Packer.** Packs pinned invariants, a synthesized *latest active state* snapshot, recent verbatim turns, then high-salience turns and compacted deltas, strictly within the token budget (checked on the joined text).

**Passthrough guarantee:** if the raw history already fits the budget, ContextTrim returns it verbatim (no compression), which is what the Short Clean Session control verifies.

Token counts use a deterministic BPE-like estimator (alpha words split into ≤4-char pieces, digit runs into ≤3-digit pieces, each punctuation char and newline = 1 token).

## Modes

- **Demo Mode:** 5 deterministic seeded scenarios — Long-Horizon Debug Session (32 turns), State-Supersession Trap (24 turns, 4 config revisions), Tool-Output Flood (28 turns), Cross-File Refactor Chain (30 turns), Short Clean Session (Control, 6 turns). Play turns, scrub the turn slider, change the seed.
- **Test Your Own Trace:** paste a multi-turn log (`### turn N | role | kind | source`, or `[user]` / `assistant:` headers), load any scenario as a preset, and move the Token Budget slider (1,024–16,384) in real time.
- **Benchmark tab:** the measured results from `benchmark-results.json`.

The dashboard shows a live telemetry strip (constraint recall, stale-fact poisoning rate, tokens saved, compaction latency, active turns retained), side-by-side color-coded context-window visualizers (Pinned Constraint, Latest State, Compacted Delta, Verbatim, Evicted, Stale/Superseded) and an SVG trajectory chart of token utilization and constraint recall across turns.

## Run locally

```bash
cd 2026-12-26-contexttrim-ai
npm install && npm run dev
```

Benchmark:

```bash
npm run build && npx tsx scripts/benchmark.ts   # warm-up pass + 5 scenarios x 40 seeds = 200 timed episodes; writes benchmark-results.json
```

## Benchmark (measured, `benchmark-results.json`)

Runtime: Node v24.24.0, Intel(R) Xeon(R) Processor (8 logical CPUs). Generated 2026-12-26 11:29 PKT. Budget 4,096 tokens; 40 seeds per scenario (20261226–20261265), 200 episodes, 4,800 evaluated turns per method.

Constraint recall = % of ground-truth critical constraints/contracts/safety rules whose marker is present in the final packed context. Latest-state accuracy = % of state keys whose last visible assertion (reading order, including the active-state snapshot) equals the ground-truth latest value. Stale-fact poisoning = (episode, key) pairs whose last visible assertion is a superseded value (overall rate: Naive 50.00% of 320 key checks, ContextTrim 0.00%).

| Scenario | Turns | Constraint recall % Naive | Constraint recall % ContextTrim | Latest-state acc. % Naive | Latest-state acc. % ContextTrim | Stale poisoned Naive | Stale poisoned ContextTrim |
|---|---|---|---|---|---|---|---|
| Long-Horizon Debug Session | 32 | 0.00 | 100.00 | n/a | n/a | 0 | 0 |
| State-Supersession Trap | 24 | 0.00 | 100.00 | 0.00 | 100.00 | 160 | 0 |
| Tool-Output Flood | 28 | 0.00 | 100.00 | 0.00 | 100.00 | 0 | 0 |
| Cross-File Refactor Chain | 30 | 0.00 | 100.00 | n/a | n/a | 0 | 0 |
| Short Clean Session (Control) | 6 | 100.00 | 100.00 | 100.00 | 100.00 | 0 | 0 |
| **Overall (mean; poisoned = total)** | 4800 turns | **20.00** | **100.00** | **33.33** | **100.00** | **160** | **0** |

| Scenario | Mean raw history tokens | Final context tokens Naive | Final context tokens ContextTrim | Tokens saved % Naive | Tokens saved % ContextTrim | Verbatim fidelity % Naive | Verbatim fidelity % ContextTrim | Budget overflow turns N / CT |
|---|---|---|---|---|---|---|---|---|
| Long-Horizon Debug Session | 17425.30 | 3807.60 | 2622.48 | 78.13 | 84.93 | 24.61 | 40.63 | 0 / 0 |
| State-Supersession Trap | 5488.25 | 3607.48 | 2241.60 | 34.28 | 59.16 | 54.17 | 37.50 | 0 / 0 |
| Tool-Output Flood | 33812.57 | 1498.63 | 2346.53 | 95.57 | 93.06 | 8.21 | 38.84 | 0 / 0 |
| Cross-File Refactor Chain | 12314.60 | 3184.20 | 3256.85 | 74.15 | 73.55 | 26.67 | 38.92 | 0 / 0 |
| Short Clean Session (Control) | 161.00 | 161.00 | 161.00 | 0.00 | 0.00 | 100.00 | 100.00 | 0 / 0 |
| **Overall (mean)** | 13840.34 | 2451.78 | 2125.69 | 56.43 | 62.14 | | | 0 / 0 |

Control scenario: ContextTrim verbatim turn fidelity **100.00%**, destructive over-compression **0.00%**, tokens saved 0.00%.

### Latency (ms per turn compaction, avg / p50 / p95 / p99)

Each timed call re-compacts the history prefix after one turn.

| Pipeline / stage | avg | p50 | p95 | p99 |
|---|---|---|---|---|
| Naive FIFO total (4800 turns, 1984.13 turns/s) | 0.504 | 0.418 | 1.539 | 1.883 |
| ContextTrim stage 1 (constraint & invariant pinner, incl. render + token counting) | 0.385 | 0.270 | 1.482 | 1.799 |
| ContextTrim stage 2 (dedup + supersession resolver) | 0.086 | 0.073 | 0.283 | 0.356 |
| ContextTrim stage 3 (salience-scored episodic compactor) | 0.057 | 0.016 | 0.314 | 0.418 |
| ContextTrim stage 4 (budget-bounded packer) | 0.189 | 0.190 | 0.409 | 0.476 |
| **ContextTrim total (4800 turns, 1396.65 turns/s)** | **0.716** | **0.597** | **2.429** | **2.965** |

| Scenario | Naive total avg / p50 / p95 / p99 (ms) | Naive turns/s | ContextTrim total avg / p50 / p95 / p99 (ms) | ContextTrim turns/s |
|---|---|---|---|---|
| Long-Horizon Debug Session | 0.571 / 0.586 / 1.089 / 1.172 | 1751.31 | 0.808 / 0.827 / 1.550 / 1.773 | 1237.62 |
| State-Supersession Trap | 0.193 / 0.176 / 0.453 / 0.690 | 5181.35 | 0.169 / 0.097 / 0.677 / 0.874 | 5917.16 |
| Tool-Output Flood | 0.944 / 0.923 / 1.851 / 2.162 | 1059.32 | 1.502 / 1.521 / 2.939 / 3.733 | 665.78 |
| Cross-File Refactor Chain | 0.369 / 0.394 / 0.675 / 0.744 | 2710.03 | 0.465 / 0.512 / 1.035 / 1.111 | 2150.54 |
| Short Clean Session (Control) | 0.010 / 0.010 / 0.017 / 0.022 | 100000.00 | 0.005 / 0.005 / 0.009 / 0.010 | 200000.00 |

## Honest limits

- ContextTrim is not uniformly smaller: on Tool-Output Flood the Naive final context is 1498.63 tokens vs ContextTrim 2346.53 (saved 95.57% vs 93.06%), and on Cross-File Refactor Chain 3184.20 vs 3256.85 (74.15% vs 73.55%). Naive saves tokens by dropping old turns wholesale, including the constraints; ContextTrim spends tokens on pinned constraints and the latest-state snapshot.
- On State-Supersession Trap, ContextTrim verbatim turn fidelity is 37.50% vs Naive 54.17%, because stale re-reads and superseded facts are intentionally removed or rewritten.
- ContextTrim is slower per turn: 0.716 ms avg vs Naive 0.504 ms (1396.65 vs 1984.13 turns/s), still under a millisecond on average. Stage 1 timing includes rendering and token counting of the prefix.
- Scenarios are deterministic synthetic traces with explicit `[state key=value rev=N]` tags and constraint IDs (`REQ-…`, `SAFETY-…`, `CONTRACT-…`). Custom pasted traces rely on those tags plus keyword heuristics, so untagged facts are not tracked.
- Recall is measured by marker presence in the packed context, not by running an LLM on it.

Built by Hafiz Haider Ali (Hafiz-builds-ai).
