# AgentArena AI — Real-Time Multi-Agent Debate & Consensus Orchestration Arena

A 100% client-side, zero-API-key **AI Agents** web app that benchmarks three multi-agent orchestration topologies live in the browser: **Sequential Chain**, **Parallel Fan-Out**, and **Parallel + Entropy-Gated Early-Exit + Straggler Circuit Breaker**.

Built by **Hafiz Haider Ali** ([Hafiz-builds-ai](https://www.linkedin.com/in/hafiz-builds-ai/)) — BS Artificial Intelligence (final semester, graduating June 2027) & Junior AI Engineer @ AI Instant Labs.

![AgentArena AI Demo](agentarena-demo.png)

- **Grok Build Cloud Agent:** https://cursor.com/agents/bc-2bd5a6a0-840c-577a-a42c-af67085f81e1
- **LinkedIn Post:** https://www.linkedin.com/feed/update/urn:li:activity:7541390809066237954/

## Why Multi-Agent Debates Feel Slow in Production

Running specialist agents (Architect, Security Critic, Systems Pragmatist, Arbiter Judge) sequentially stacks round-trip latency linearly and forces unnecessary rebuttal rounds even when specialists already agree. Even plain parallel fan-out stalls whenever a single slow straggler agent degrades tail latency.

## What AgentArena AI Does (Zero Paid API Keys)

- **4 Specialist Agent Personas:** Architect, Security Critic, Systems Pragmatist, and Arbiter Judge.
- **Deterministic Local Reasoning Engine (`src/engine/arenaEngine.ts`):** Shared by both the React UI and `scripts/benchmark.ts`. Scores claims across 4 axes (Latency, Cost, Reliability, Maintainability), builds a contradiction graph, computes normalized Shannon disagreement entropy `H`, and skips Round 2 rebuttals when `H <= 0.35`.
- **Straggler Timeout Circuit Breaker:** Isolates any specialist exceeding the timeout budget (default `280 ms`) so tail latency stays bounded without losing consensus verdict accuracy.
- **1-Click Demo Mode + 5 Engineering Scenarios + Custom Topic Input:** RAG vs Fine-Tuning, Edge ONNX vs Cloud GPU, Multi-Agent Swarm vs Single-Agent Loop, SQLite vs Postgres, Monolith vs Microservices, or any custom architecture question.

## Real Measured Benchmark Results (`scripts/benchmark.ts`, Node v24.24.0)

### 1. Realistic Async Latency Profile (5 scenarios × 10 reps, 120–240 ms specialists + 90 ms judge)

| Condition | Topology | Avg Wall-Clock | Avg TTFT | Speedup vs Seq | Token Savings | Verdict Match | Straggler Isolation |
|-----------|----------|----------------|----------|----------------|---------------|---------------|---------------------|
| Clean | Sequential Chain | 1,084.0 ms | 163.2 ms | 1.00× | 0.0% | 5/5 (100%) | — |
| Clean | Parallel Fan-Out | 471.8 ms | 143.4 ms | 2.30× | 0.0% | 5/5 (100%) | — |
| Clean | Parallel + Early-Exit + CB | **433.7 ms** | **143.4 ms** | **2.56×** | **8.7%** (43.6% on unanimous RAG) | **5/5 (100%)** | — |
| 650 ms Straggler | Sequential Chain | 1,539.8 ms | 163.2 ms | 1.00× | 0.0% | 5/5 (100%) | 0/5 (0%) |
| 650 ms Straggler | Parallel Fan-Out | 918.2 ms | 144.4 ms | 1.68× | 0.0% | 5/5 (100%) | 0/5 (0%) |
| 650 ms Straggler | Parallel + Early-Exit + CB | **505.9 ms** | **144.5 ms** | **3.11×** | **32.9%** (55.7% on RAG) | **5/5 (100%)** | **5/5 (100%)** |

### 2. Pure CPU Orchestration Engine Overhead (200 warm runs/scenario, 0 ms I/O)

- **Sequential:** `0.0364 ms` avg (`p50: 0.0312 ms`, `p95: 0.0470 ms`)
- **Parallel Fan-Out:** `0.0348 ms` avg (`p50: 0.0300 ms`, `p95: 0.0432 ms`)
- **Parallel + Early-Exit + CB:** `0.0314 ms` avg (`p50: 0.0280 ms`, `p95: 0.0388 ms`)

## Quick Start (1-Command Local Run)

```bash
npm install && npm run dev
```

Run the reproducible Node/V8 benchmark:

```bash
npx tsx scripts/benchmark.ts
```
