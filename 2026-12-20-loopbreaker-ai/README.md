# LoopBreaker AI

Real-time **Roast My Code / Fix My Bug** multi-agent demo with a live runaway-loop circuit breaker.

Everything runs in the browser. No API keys, no backend model calls. Scanner, roast, patch, and verifier agents use deterministic static/heuristic analysis, then a circuit breaker hashes each patch + error signature and trips on retry oscillation.

## Run locally

```bash
npm install
npm run dev -- --host 0.0.0.0 --port 5173
```

Production build:

```bash
npm run build
npm run preview -- --host 0.0.0.0 --port 5173
```

## What to try

1. Click **1-Click Demo Mode** to walk the five built-in buggy presets, then watch the breaker trip.
2. Open any preset tab, or paste your own Python / JS / TS.
3. Toggle **Simulate Runaway Loop** to force Patch → Verifier retries until `CLOSED → HALF-OPEN → OPEN — TRIPPED`.
4. Switch roast intensity between **Polite Senior** and **Brutal Staff Eng**.

## Agents

1. **Scanner** — infinite loops, mutable defaults, SQL injection, eval/exec, unguarded async, missing base cases, hardcoded secrets, bare except, loose equality, console leaks.
2. **Roast** — senior-engineer commentary tailored to the findings.
3. **Patch** — generates a real rewritten file and a unified diff.
4. **Verifier** — re-scans the patch and returns PASS / FAIL.

Telemetry (pipeline latency, average / p95 stage latency, breaker state, loops halted, bugs fixed) is measured with `performance.now()`.
