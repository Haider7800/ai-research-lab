# BoliSwitch AI — Real-Time Urdu-English Code-Switched Voice Command & Intent Router

A 100% client-side, zero-API-key **Voice AI / NLP** web app that routes Urdu-English (Roman-Urdu) code-switched voice commands to structured intents and slots, and compares itself side-by-side with a Naive English-Only baseline router.

Built by **Hafiz Haider Ali** ([Hafiz-builds-ai](https://www.linkedin.com/in/hafiz-builds-ai/)) — BS Artificial Intelligence (final semester, graduating June 2027) & Junior AI Engineer @ AI Instant Labs.

![BoliSwitch AI Demo](boliswitch-demo.png)

- **Grok Build Cloud Agent:** https://cursor.com/agents/bc-c5782988-7ad7-50e2-ad96-57cf92c069cb
- **LinkedIn Post:** Not posted yet

## The Problem

Pakistani users routinely mix Urdu and English in one sentence ("Kal 5 baje Ahmed ke sath meeting set karo"), and Roman-Urdu spelling is wildly inconsistent (`karo/kro/kardo/krdo`, `batao/btao/btado`, `baje/bjay/bje`). English-only keyword routers still catch the English loan nouns (meeting, ticket, invoice, flight), but they miss Roman-Urdu times, actions and drifted device names, and they fire on casual bilingual chatter that merely mentions a domain word.

## Architecture (4 stages, `src/engine/boliswitch.ts`)

1. **Acoustic VAD & Speech Cadence** (`evaluateVadFrame`): per audio frame, radix-2 FFT → 300–3400 Hz speech-band energy ratio, zero-crossing rate and dBFS; speech = dBFS > −45, band ratio > 0.5, 0.01 < ZCR < 0.35.
2. **Roman-Urdu / English Spelling-Drift Normalizer**: multi-word joins (`kar do` → `karo`, `bta do` → `batao`), a canonical variant table, then a Roman-Urdu phonetic key and an edit-distance ≤ 1 fallback (same first letter). Known English/Roman-Urdu lexicon words are never rewritten, which stops false rewrites such as `call` → `kal`.
3. **Token-level Language-ID + Code-Mixing Index**: tags each token `EN`, `UR`, `NUM` or `ENT`, then computes the Gambäck–Das CMI = 100 × (1 − max(wᵢ) / (n − u)), with NUM/ENT as language-independent tokens u.
4. **Bilingual Intent & Slot Router**: 6 intents (`schedule_meeting`, `devops_ticket`, `invoice_status`, `smart_home`, `flight_status`, `out_of_domain`), slots `time`, `person`, `id`, `value`, `device`, `action`, `flight`, plus a conversational guard for narrative chatter. The **Naive English-Only Baseline** uses the same English keywords/regexes on raw tokens, without Roman-Urdu normalization or bilingual patterns.

The React UI and `scripts/benchmark.ts` import the exact same engine.

## Real Measured Benchmark (`scripts/benchmark.ts`, Node v24.24.0, linux x64)

Corpus: 60 labelled utterances — 50 active commands (10 per intent) + 10 out-of-domain, including 16 spelling-drift and 12 English-only controls. Slots are scored by exact key=value match (case-insensitive), micro-averaged.

| Metric | Naive English-Only Baseline | BoliSwitch AI |
|---|---|---|
| Overall Intent Accuracy (60) | 56/60 (93.3%) | **60/60 (100%)** |
| Active-Command Intent Accuracy (50) | 49/50 (98%) | **50/50 (100%)** |
| Spelling-Drift Subset Accuracy (16) | 14/16 (87.5%) | **16/16 (100%)** |
| Heavy Code-Mix Subset (measured CMI ≥ 30%, 28) | 27/28 (96.4%) | **28/28 (100%)** |
| English-Only Controls (12) | 12/12 (100%) | **12/12 (100%)** |
| Out-of-Domain False-Trigger Rate (10, lower is better) | 3/10 (30%) | **0/10 (0%)** |
| Slot Precision | 98.3% | **100%** |
| Slot Recall | 72.8% | **100%** |
| Slot F1 | 83.7% | **100%** |

Slot counts — Naive EN: tp 59, fp 1, fn 22; BoliSwitch: tp 81, fp 0, fn 0.

### Routing latency (50 warm-up passes, then 500 passes × 60 = 30,000 timed routings)

| Component | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) |
|---|---|---|---|---|
| BoliSwitch total (Normalize + LID/CMI + Route) | 0.0167 | 0.0151 | 0.0261 | 0.0375 |
| Stage 2 · Normalize | 0.0071 | 0.006 | 0.0128 | 0.0202 |
| Stage 3 · LID + CMI | 0.0028 | 0.0025 | 0.0043 | 0.0057 |
| Stage 4 · Route | 0.0069 | 0.0063 | 0.0102 | 0.0137 |
| Naive EN router | 0.0064 | 0.0058 | 0.01 | 0.0133 |
| Stage 1 · VAD per 1024-sample frame (FFT) | 0.054 | 0.0454 | 0.0742 | 0.0875 |

Latency varies slightly between runs because of CPU scheduling/JIT; the table is from the committed `benchmark-results.json`.

### Stage 1 VAD on synthetic frames (deterministic)

| Frame | dBFS | ZCR | 300–3400 Hz ratio | Decision |
|---|---|---|---|---|
| speech | -19.8 | 0.059 | 0.998 | speech |
| silence | -76.8 | 0.5 | 0.413 | non-speech |
| hiss | -24.9 | 0.494 | 0.477 | non-speech |

## Failure Cases (honest)

**BoliSwitch AI:** 0 intent or slot mismatches on the 60 utterances.

**Naive English-Only baseline:** 21 utterances with an intent or slot mismatch. Intent errors:
- #35 "btti bnd krdo" — drifted Roman-Urdu for "light off"; no English keyword → `out_of_domain`.
- #55, #58, #59 — casual chatter mentioning "meeting", "flight" and "light" falsely triggers a domain intent (3/10 OOD false triggers).

All Naive EN mismatches (including missing Roman-Urdu time/action/person slots):

- #1 "Kal 5 baje Ahmed ke sath meeting set karo" — gold `schedule_meeting` {"time": "kal 5 baje", "person": "ahmed"}, predicted `schedule_meeting` {"person": "ahmed"}
- #2 "kl 6 bjay Sara k sath meeting rakh do" — gold `schedule_meeting` {"time": "kal 6 baje", "person": "sara"}, predicted `schedule_meeting` {}
- #4 "Aaj sham Usman ke sath call schedule kar do" — gold `schedule_meeting` {"time": "aaj sham", "person": "usman"}, predicted `schedule_meeting` {"person": "usman"}
- #5 "subha 9 bje Bilal k sath meeting fix krdo" — gold `schedule_meeting` {"time": "subah 9 baje", "person": "bilal"}, predicted `schedule_meeting` {}
- #6 "Mujhe kal subah team ke sath meeting chahiye, please schedule kar do" — gold `schedule_meeting` {"time": "kal subah", "person": "team"}, predicted `schedule_meeting` {"person": "team"}
- #8 "Parson dopahar Ayesha ke sath meeting rakho" — gold `schedule_meeting` {"time": "parson dopahar", "person": "ayesha"}, predicted `schedule_meeting` {"person": "ayesha"}
- #9 "aj shaam 7 bjay Zain k sath call set kr do" — gold `schedule_meeting` {"time": "aaj sham 7 baje", "person": "zain"}, predicted `schedule_meeting` {}
- #10 "Kal raat 10 baje client ke sath meeting schedule karo please" — gold `schedule_meeting` {"time": "kal raat 10 baje", "person": "client"}, predicted `schedule_meeting` {"person": "client"}
- #19 "ticket 512 bnd kr do" — gold `devops_ticket` {"id": "512", "action": "close"}, predicted `devops_ticket` {"id": "512"}
- #31 "Kamre ki light band kar do" — gold `smart_home` {"device": "light", "action": "off"}, predicted `smart_home` {"device": "light"}
- #32 "pankha chla do" — gold `smart_home` {"device": "fan", "action": "on"}, predicted `smart_home` {"device": "fan"}
- #35 "btti bnd krdo" — gold `smart_home` {"device": "light", "action": "off"}, predicted `out_of_domain` {}
- #36 "Fan ki speed 3 par lagao" — gold `smart_home` {"device": "fan", "action": "on", "value": "3"}, predicted `smart_home` {"device": "fan", "value": "3"}
- #38 "Geyser band karo, subah 6 baje chala dena" — gold `smart_home` {"device": "geyser", "action": "off"}, predicted `smart_home` {"device": "geyser"}
- #39 "living room ki lights chalao" — gold `smart_home` {"device": "light", "action": "on"}, predicted `smart_home` {"device": "light"}
- #40 "TV bnd kr do aur heater lga do" — gold `smart_home` {"device": "tv", "action": "off"}, predicted `smart_home` {"device": "tv"}
- #44 "Kal subah wali flight ER-502 kab land karegi?" — gold `flight_status` {"flight": "ER-502", "time": "kal subah"}, predicted `flight_status` {"flight": "ER-502"}
- #48 "Aaj raat ki Lahore flight PK-388 delayed hai ya on time" — gold `flight_status` {"flight": "PK-388", "time": "aaj raat"}, predicted `flight_status` {"flight": "PK-388"}
- #55 "kl meeting mein kya hua tha, scene kya tha" — gold `out_of_domain` {}, predicted `schedule_meeting` {}
- #58 "us flight wala scene yaad hai? bohat mazay aaye" — gold `out_of_domain` {}, predicted `flight_status` {}
- #59 "Meri light si tabiyat kharab hai aaj" — gold `out_of_domain` {}, predicted `smart_home` {"device": "light"}

## Honest Limits

- The 60-utterance corpus was written by the author and the rules were iterated on it, so the BoliSwitch score is an in-sample result, not a held-out generalization estimate. A larger unseen test set (and real ASR transcripts) is needed.
- Input is text/transcripts: transcription comes from the browser Web Speech API (`en-PK`) in Live Mic Mode; there is no trained acoustic Urdu ASR model. The demo waveform is synthesized audio, not recorded speech.
- The normalizer, LID lexicon and router are rule/lexicon based; unseen vocabulary, Urdu script, or new domains will not be handled.
- Stage 1 VAD is an energy/spectral heuristic, not a neural VAD.
- Timings are Node.js CPU timings on this machine and exclude ASR latency.

## Run Locally

```bash
npm install && npm run dev
```

Benchmark: `npm run benchmark` (writes `benchmark-results.json`). Production build: `npm run build && npm run preview`.

## License

MIT
