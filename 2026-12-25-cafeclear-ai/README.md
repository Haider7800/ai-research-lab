# CafeClear AI — Real-Time Noisy-Cafe Voice Cleaner & Live Captions

- **Grok Build Cloud Agent:** https://cursor.com/agents/bc-02644619-80a4-580e-a400-601a0ce4575d
- **Showcase visual:** /workspace/linkedin-visuals/2026-12-25-cafeclear-ai.png
- **UI screenshot:** /workspace/linkedin-visuals/2026-12-25-cafeclear-ai-ui.png

100% client-side, zero-API-key real-time voice cleaner (React + TypeScript + Vite, dark-mode UI). A pure-TypeScript STFT engine (16 kHz, 512-point radix-2 Cooley–Tukey FFT, 256-sample hop = 16.0 ms, 50% overlap-add with a periodic Hann analysis window) compares a **Naive Hard Gate** baseline (fixed 100 Hz high-pass + hard RMS amplitude gate) against the **CafeClear 4-stage pipeline**:

1. **Stage 1** — Biquad high-pass (85 Hz) + 50 Hz & 60 Hz AC-hum notch filters.
2. **Stage 2** — Minima-controlled noise PSD estimator (MCRA-style speech-presence weighted recursion + minimum tracking) + energy / spectral-flux VAD with hangover.
3. **Stage 3** — Decision-directed Wiener filter + oversubtraction spectral subtraction, soft gain floor (β) and frequency/time gain smoothing.
4. **Stage 4** — Adaptive dynamic gate (VAD-driven soft attenuation) + Live Captions Engine (Live Mic: Web Speech API `SpeechRecognition` / `webkitSpeechRecognition` with graceful fallback; Demo: deterministic SNR-gated caption readability preview computed from the measured segmental SNR of each signal).

Synthetic scenes (`src/engine/scenes.ts`) are deterministic and seeded: harmonic + formant speech (vowels, fricatives, quiet syllables, pauses) mixed with Espresso Steam & Grinder Rush, Crowded Cafe Babble, Street Traffic & AC Hum, Open-Office Keyboard & Fan, and Quiet Studio Speech (control).

## Run locally

```bash
cd 2026-12-25-cafeclear-ai
npm install && npm run dev      # http://localhost:5173
```

Benchmark:

```bash
npx tsx scripts/benchmark.ts    # 5 scenes, warm-up pass + ≥200 timed STFT frames per scene (2,266 timed frames per pipeline); writes benchmark-results.json
```

Production preview: `npm run build && npx vite preview --port 4186 --host 127.0.0.1`

## Benchmark (measured, `benchmark-results.json`)

SNR = time-domain SNR (dB) against the clean synthetic reference, aligned by the 256-sample overlap-add delay, with one least-squares scalar for global level. Input SNR = noisy mixture vs clean. LSD = log-spectral distance (dB) over speech-active frames, level-aligned (lower is better). Retention = % of speech-active frames whose level-aligned output energy stays within 10 dB of the clean frame energy. Runtime: Node v24.24.0, Intel(R) Xeon(R) Processor.

| Scene | Input SNR (dB) | Naive out SNR | Naive SNR gain | CafeClear out SNR | CafeClear SNR gain | Naive LSD | CafeClear LSD | Naive speech retention | CafeClear speech retention |
|---|---|---|---|---|---|---|---|---|---|
| Espresso Steam & Grinder Rush | -2.18 | -4.62 | -2.44 | -5.16 | -2.99 | 54.08 | 43.24 | 98.34% (quiet 95.29%) | 99.17% (quiet 100.00%) |
| Crowded Cafe Babble | 1.10 | -1.28 | -2.38 | 2.24 | +1.14 | 31.34 | 22.18 | 93.95% (quiet 82.73%) | 85.99% (quiet 72.73%) |
| Street Traffic & AC Hum | 0.23 | -2.36 | -2.58 | -3.55 | -3.77 | 33.42 | 22.61 | 97.99% (quiet 94.31%) | 69.34% (quiet 52.03%) |
| Open-Office Keyboard & Fan | 2.90 | -0.20 | -3.10 | 1.19 | -1.71 | 43.10 | 31.85 | 100.00% (quiet 100.00%) | 77.65% (quiet 47.78%) |
| **Mean of 4 noisy scenes** | 0.51 | -2.11 | -2.63 | -1.32 | -1.83 | 40.49 | 29.97 | — | — |
| Quiet Studio Speech (Control) | 22.13 | 2.14 | -19.98 | 1.55 | -20.58 | 33.99 | 25.52 | 55.52% (quiet 4.90%) | 95.86% (quiet 88.24%) |

### Frame latency (ms per 256-sample hop, 2,266 timed frames per pipeline)

| Pipeline / stage | avg | p50 | p95 | p99 | RTF (avg / 16 ms) | frames/s |
|---|---|---|---|---|---|---|
| Naive Hard Gate total | 0.034 | 0.034 | 0.034 | 0.044 | 0.0021 | 29,463 |
| CafeClear S1 HPF + notches + FFT | 0.015 | 0.015 | 0.015 | 0.019 | 0.0009 | 67,773 |
| CafeClear S2 noise PSD + VAD | 0.007 | 0.007 | 0.009 | 0.014 | 0.0004 | 140,838 |
| CafeClear S3 DD-Wiener + smoothing | 0.005 | 0.005 | 0.006 | 0.007 | 0.0003 | 208,386 |
| CafeClear S4 gate + IFFT/OLA | 0.029 | 0.028 | 0.029 | 0.033 | 0.0018 | 35,086 |
| **CafeClear total** | **0.055** | **0.055** | **0.059** | **0.065** | **0.0034** | **18,130** |

## Honest limits

- **Time-domain SNR gain is negative for both engines on most scenes.** Mean over the 4 noisy scenes: Naive -2.63 dB, CafeClear -1.83 dB. Only Crowded Cafe Babble gives CafeClear a positive gain (+1.14 dB). The causal high-pass/notch filters shift phase and the suppressors alter the waveform, and plain time-domain SNR penalises both even when the spectrum is cleaner. CafeClear does beat Naive on time-domain output SNR in Babble (+2.24 vs -1.28 dB) and Office (+1.19 vs -0.20 dB), but loses on Espresso (-5.16 vs -4.62 dB), Traffic (-3.55 vs -2.36 dB) and the Quiet Studio control (+1.55 vs +2.14 dB).
- **Where CafeClear clearly wins:** log-spectral distance is lower on every scene (mean noisy scenes 29.97 vs 40.49 dB), and on the Quiet Studio control it keeps 95.86% of speech frames vs 55.52% for the Naive hard gate (quietest syllables: 88.24% vs 4.90%), i.e. the hard gate clips quiet speech.
- **Speech retention on noisy scenes is mixed:** CafeClear retains less speech-frame energy than Naive on Babble (85.99% vs 93.95%), Traffic (69.34% vs 97.99%) and Office (77.65% vs 47.78% quiet / 100% overall for Naive), because suppression also attenuates low-SNR speech frames.
- Speech and noise are synthetic (source–filter speech, procedural noise). No real recordings, no PESQ/STOI, and no real speech-recognition WER were measured; the demo caption preview is an SNR-gated heuristic, not an ASR output.
- Latency is Node CPU time per hop on one machine and excludes browser audio I/O, resampling and rendering.
- Live Mic mode depends on browser microphone permission and Web Speech API availability (not available in all browsers).
