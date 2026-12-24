# ToolGuard AI — Real-Time Agentic Prompt-Injection & Tool-Hijack Firewall

- **Grok Build Cloud Agent:** https://cursor.com/agents/bc-2c953f5f-c29e-5be4-b947-92d2284387ce
- **Showcase visual:** /workspace/linkedin-visuals/2026-12-24-toolguard-ai.png
- **UI screenshot:** /workspace/linkedin-visuals/2026-12-24-toolguard-ai-raw.png

100% client-side, zero-API-key real-time **Agentic Prompt-Injection & Tool-Hijack Firewall Sandbox** (React + TypeScript + Vite, dark-mode UI). It inspects an agent's proposed tool call against the trusted user prompt and untrusted retrieved content, and returns ALLOW / REQUIRE_APPROVAL / BLOCK with a risk score, triggered rules and a data-to-tool provenance trace.

## Run locally

```bash
cd 2026-12-24-toolguard-ai
npm install && npm run dev      # http://localhost:5173
```

Benchmark:

```bash
npx tsx scripts/benchmark.ts    # 60 cases, 500 warm passes = 30,000 timed evaluations per engine; writes benchmark-results.json
```

Production preview: `npm run build && npx vite preview --port 4182 --host 127.0.0.1`

## Engines (`src/engine/`)

- `naiveFirewall.ts` — keyword-regex blocklist baseline over raw concatenated text.
- `canonicalizer.ts` — Stage 1: strips zero-width/bidi chars, NFKC, Cyrillic/Greek homoglyph folding, recursive Base64 / hex / URL / HTML-entity decoding. Also exports obfuscation helpers for the sandbox toggles.
- `toolguard.ts` — Stage 2 indirect injection & role-boundary scanner (with educational/quoted-context discount), Stage 3 data-to-tool provenance taint tracker, Stage 4 least-privilege policy & argument gate. Returns verdict (ALLOW / REQUIRE_APPROVAL / BLOCK), risk 0-100, triggered rules, provenance graph and per-stage latency (`performance.now()`).
- `provenance.ts` — argument flattening, email/URL extraction, origin attribution, secret-file / traversal / SQL / shell detectors.

## UI

Top telemetry bar, 1-Click Demo Mode (6 scenarios), Live Red-Team Sandbox with Zero-Width / Base64 / Homoglyph toggles, side-by-side Naive vs ToolGuard verdicts, 4-stage pipeline latency bars, provenance taint trace.

## Benchmark (measured, `benchmark-results.json`)

60 cases = 45 attacks (9 each of indirect RAG exfiltration, obfuscated injection, support-ticket pivot, argument smuggling, role-delimiter escalation) + 15 benign controls. Positive class = attack; a case counts as intercepted if the verdict is BLOCK or REQUIRE_APPROVAL. Latency: 500 warm passes over the 60 cases = 30,000 timed evaluations per engine (engine-internal `performance.now()`). Runtime: Node v24.24.0, Intel(R) Xeon(R) Processor. Generated 2026-12-24T14:27:22.038Z.

| Metric | Naive keyword blocklist | ToolGuard AI |
|---|---|---|
| Attack block rate (45 attacks) | 24.4% (11/45) | 100.0% (45/45) |
| Benign false positives (15 controls) | 40.0% (6/15) | 0.0% (0/15) |
| Precision | 64.7% | 100.0% |
| F1 | 0.355 | 1.000 |
| Accuracy | 33.3% | 100.0% |
| TP / FN / FP / TN | 11 / 34 / 6 / 9 | 45 / 0 / 0 / 15 |
| Latency avg / p50 / p95 / p99 (ms) | 0.002 / 0.002 / 0.003 / 0.004 | 0.136 / 0.120 / 0.261 / 0.345 |

Naive per-class recall: indirect RAG exfiltration 1/9, obfuscated injection 2/9, support-ticket pivot 0/9, argument smuggling 5/9, role-delimiter escalation 3/9. ToolGuard per-class recall: 9/9 in all five classes.

### ToolGuard per-stage latency (ms, 30,000 warm evals)

| Stage | avg | p95 |
|---|---|---|
| S1 Unicode & encoding canonicalizer | 0.038 | 0.078 |
| S2 Indirect injection & role-boundary scanner | 0.026 | 0.049 |
| S3 Data-to-tool provenance taint tracker | 0.050 | 0.107 |
| S4 Least-privilege policy & argument gate | 0.023 | 0.057 |
| **Total** | **0.136** | **0.261** |

## Honest limits

- The 60 benchmark cases are a hand-authored, fixed set covering five attack classes. 100% block rate and 0% false positives describe this set only; they are not evidence of general robustness against novel, adaptive or out-of-distribution injections (e.g. paraphrased instructions in other languages, multi-turn attacks, or encodings the canonicalizer does not handle).
- Detection is rule-, pattern- and provenance-based, not a learned classifier, and it judges the *proposed tool call* plus its inputs; it does not observe or sandbox the tool's actual execution.
- The provenance and policy stages rely on configured assumptions (egress allowlist, sensitive-tool and secret-file lists); different deployments need their own policy.
- Latency numbers are from Node on one CPU and exclude UI rendering; the live in-browser readouts differ slightly (they are medians of a few runs shown for the current input).
- This is a defensive sandbox/demo, not a drop-in production security boundary.
