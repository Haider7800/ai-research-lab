# SchemaHeal AI

![SchemaHeal AI Demo Mode](./schemaheal-demo.png)

Real-time self-healing JSON and tool-call agent dashboard by **Hafiz-builds-ai**.

SchemaHeal AI repairs malformed LLM tool-call payloads in the browser with a deterministic 5-stage pipeline. It requires **zero API keys**, makes zero external network calls, and never fabricates missing identity keys such as `incident_id`.

## 5-Stage Agent Pipeline

1. **Lexical & Envelope Sanitizer** — strips conversational preamble/postscript, markdown fences, comments, smart quotes, trailing commas, unquoted keys, and single-quoted strings.
2. **AST Brace & Bracket Balancer** — closes truncated strings and balances missing `}` / `]` from `max_tokens` cutoffs.
3. **Schema Type Coercer & Key Aligner** — maps camelCase/snake_case key aliases and coerces mismatched primitive/array types.
4. **Semantic Enum & Range Repair** — maps hallucinated enum values via similarity matching and clamps out-of-range numeric bounds.
5. **Strict Validator & Escalation Gate** — emits `PASS`, `HEALED`, or `ESCALATE` (safely escalating when un-inferable required IDs are missing).

## Measured Local Benchmark

Run via `npx tsx scripts/benchmark.ts` (Node/V8, 6 built-in scenarios + 500-iteration warm benchmark):

- **Scenario Accuracy:** 6/6 (`PASS`, `HEALED`, `ESCALATE`), cold first-pass 0.17–2.00 ms
- **Warm 500-iteration Total:** **0.0379 ms avg** | **0.0323 ms p50** | **0.0558 ms p95** (19.46 ms wall clock for 500 runs)
- **Per-Stage Warm Avg:** Sanitize 0.0084 ms | Balance 0.0046 ms | Coerce 0.0108 ms | Semantic 0.0052 ms | Validate 0.0018 ms

## Run Locally

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:5173`.

## Verify

```bash
npm run build
npx tsx scripts/benchmark.ts
```

## Controls

- **1-Click Demo Mode** cycles all 6 production tool-call failure scenarios live.
- **Inject Chaos** mutates the current buffer with realistic LLM failure modes.
- **Run Repair** re-executes the pipeline (`Ctrl/Cmd + Enter`).
