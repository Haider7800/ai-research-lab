# SoundPulse AI — Real-Time Voice AI Acoustic Anomaly & Clap/Event Detector

- **Grok Build Cloud Agent:** https://cursor.com/agents/bc-a8329234-50b6-5942-a457-7965b017d3dd
- **Showcase visual:** /workspace/linkedin-visuals/2026-12-26-soundpulse-ai.png
- **UI screenshot:** /workspace/linkedin-visuals/2026-12-26-soundpulse-ai-ui.png

100% client-side, zero-API-key acoustic event detection web app (React + TypeScript + Vite, dark-mode UI). A pure-TypeScript DSP pipeline analyses **16 kHz** audio with a **512-point FFT** and a **256-sample hop (16 ms)**, and compares a **Naive Baseline** (RMS amplitude threshold, −26 dBFS rising edge, 192 ms refractory, class guessed from the dominant band) side-by-side against **SoundPulse AI**.

## Why the naive RMS threshold fails

- **Loud speech is loud:** conversational TV / office speech crosses a fixed amplitude threshold just like a clap, so the baseline fires on syllables.
- **No spectral shape:** amplitude says nothing about whether a burst is a broadband clap, a 3.5–7 kHz glass break, or a low woody knock.
- **Sustained sounds:** sirens and alarms are detected, but only as "loud", and the band guess mislabels the sweeping siren.

## Architecture — SoundPulse 4-stage pipeline

1. **Stage 1 — Pre-emphasis & spectral-flux onset detector.** Pre-emphasis (α = 0.97), Hann-windowed 512-pt radix-2 FFT, log-magnitude spectral flux against the previous hop, and an adaptive threshold (ratio × median flux of the last 60 hops) gated by loudness above a tracked noise floor.
2. **Stage 2 — Multi-band spectral & temporal feature extractor.** RMS, crest factor, zero-crossing rate, and (on the un-emphasised spectrum) spectral centroid, spectral flatness, HF energy ratio (≥ 3.5 kHz), low/mid band ratios, peak frequency, and harmonic periodicity (normalised autocorrelation, 80–1000 Hz).
3. **Stage 3 — Multi-class event scorer & hysteresis state machine.** Impulsive onsets are classified after a 7-hop (≈112 ms) look-ahead using decay, early/tail HF ratio and tail flatness: clap = short broadband impulse whose tail loses HF energy; glass break = HF sparkle tail that stays tonal (ringing shards); door knock = low-centroid (250–900 Hz) periodic decay. Siren/alarm uses a sustained-tonal state machine with hysteresis (enter after 8 hops of tonal evidence, leave after 14 non-tonal hops) over the 560–2600 Hz siren and 2.6–3.7 kHz alarm bands.
4. **Stage 4 — Refractory debouncer & false-alarm gate.** Per-class refractory windows (glass 720 ms, which also absorbs shard impacts inside a glass tail), double-clap flag when two claps are 128–512 ms apart, and false-alarm gates: impulsive events must decay; sustained periodic sounds are rejected; knock candidates wait ≈256 ms and must rise ≥ 8 dB out of the preceding background and decay without a rebound (voiced speech onsets fail this); siren band excludes low voiced-speech fundamentals.

Demo Mode plays 5 deterministic seeded synthetic scenes (12 s each) with ground-truth event onsets:
1. Smart-Home Clap & Double-Clap (sharp broadband impulses + loud conversational TV/speech)
2. Glass-Break & Intrusion Alert (3.5–7 kHz burst + sparkling decay + low-frequency street traffic)
3. Emergency Siren & Smoke-Alarm Sweep (harmonic FM siren + 3.1 kHz beeps + rain/wind)
4. Door-Knock Impulse Pattern (250–900 Hz woody damped impulses + 60 Hz AC hum)
5. Office Speech & HVAC (Control): loud varied speech, keyboard clicks and fan hum, 0 true anomaly events

Live Microphone Mode captures real audio with the Web Audio API (`getUserMedia`, resampled to 16 kHz) and falls back to Demo Mode if the microphone is unavailable.

## Run locally

```bash
cd 2026-12-26-soundpulse-ai
npm install && npm run dev
```

Benchmark:

```bash
npx tsx scripts/benchmark.ts   # warm-up pass + timed runs over all 5 scenes; writes benchmark-results.json
```

Production preview: `npm run build && npx vite preview --port 4196 --host 127.0.0.1`

## Benchmark (measured, `benchmark-results.json`)

Runtime: Node v24.24.0, Intel(R) Xeon(R) Processor. Generated 2026-12-26 19:31 PKT.

Matching: greedy one-to-one; a detection matches a ground-truth onset if it is reported within [−0.1 s, +0.6 s] of it. Class accuracy = correctly classified matches / ground-truth events. For the control scene (0 GT events) F1 is reported as 0 for the baseline because every detection is a false alarm; SoundPulse emitted none.

| Scene | GT events | Naive det / TP / FP / FN | Naive P / R / F1 | Naive class acc. | SoundPulse det / TP / FP / FN | SoundPulse P / R / F1 | SoundPulse class acc. |
|---|---|---|---|---|---|---|---|
| Smart-Home Clap & Double-Clap | 10 | 20 / 9 / 11 / 1 | 0.450 / 0.900 / 0.600 | 0.000 | 10 / 10 / 0 / 0 | 1.000 / 1.000 / 1.000 | 1.000 |
| Glass-Break & Intrusion Alert | 5 | 12 / 5 / 7 / 0 | 0.417 / 1.000 / 0.588 | 1.000 | 5 / 5 / 0 / 0 | 1.000 / 1.000 / 1.000 | 1.000 |
| Emergency Siren & Smoke-Alarm Sweep | 5 | 5 / 5 / 0 / 0 | 1.000 / 1.000 / 1.000 | 0.600 | 5 / 5 / 0 / 0 | 1.000 / 1.000 / 1.000 | 1.000 |
| Door-Knock Impulse Pattern | 11 | 11 / 11 / 0 / 0 | 1.000 / 1.000 / 1.000 | 1.000 | 11 / 11 / 0 / 0 | 1.000 / 1.000 / 1.000 | 1.000 |
| Office Speech & HVAC (Control) | 0 | 29 / 0 / 29 / 0 | 0.000 / — / 0.000 | — | 0 / 0 / 0 / 0 | — / — / — | — |
| **Total** | **31** | **77 / 30 / 47 / 1** | **0.390 / 0.968 / 0.556** | **0.613** | **31 / 31 / 0 / 0** | **1.000 / 1.000 / 1.000** | **1.000** |

SoundPulse flagged all 3 double-claps in the clap scene. Mean report delay after the ground-truth onset (includes look-ahead): claps 108.7 ms, glass 104.8 ms, siren/alarm 372.8 ms, knock 255.5 ms.

### Latency (ms per 16 ms hop, avg / p50 / p95 / p99) over 3,600 timed hops per pipeline

Each scene has 750 hops; the first 30 hops of each scene are discarded as warm-up, leaving 720 per scene. The timed pass was run 3 times and the run with the median average was kept (SoundPulse run averages: 0.1507, 0.1540, 0.1500 ms). RTF = average compute time / 16 ms.

| Pipeline / stage | avg | p50 | p95 | p99 |
|---|---|---|---|---|
| Naive stage 1 (RMS over 512-sample window) | 0.0012 | 0.0011 | 0.0017 | 0.0018 |
| Naive stage 2 (threshold compare) | 0.0001 | 0.0001 | 0.0001 | 0.0001 |
| Naive stage 3 (rising-edge check) | 0.0001 | 0.0001 | 0.0001 | 0.0002 |
| Naive stage 4 (refractory + band-based class guess) | 0.0004 | 0.0001 | 0.0001 | 0.0127 |
| **Naive total** | **0.0018** | **0.0013** | **0.0020** | **0.0150** |
| SoundPulse stage 1 (pre-emphasis + FFT + spectral-flux onset) | 0.0401 | 0.0387 | 0.0485 | 0.0659 |
| SoundPulse stage 2 (raw-spectrum FFT + spectral/temporal features) | 0.0979 | 0.0943 | 0.1120 | 0.1603 |
| SoundPulse stage 3 (class scoring + siren hysteresis) | 0.0119 | 0.0113 | 0.0143 | 0.0195 |
| SoundPulse stage 4 (refractory + false-alarm gate) | 0.0008 | 0.0005 | 0.0012 | 0.0061 |
| **SoundPulse total** | **0.1507** | **0.1448** | **0.1811** | **0.2561** |

RTF: Naive **0.0001**, SoundPulse **0.0094** (about 106× faster than real time).

| Scene | Naive total avg / p50 / p95 / p99 (ms) | SoundPulse total avg / p50 / p95 / p99 (ms) | SoundPulse RTF |
|---|---|---|---|
| Smart-Home Clap & Double-Clap | 0.0021 / 0.0017 / 0.0021 / 0.0215 | 0.1669 / 0.1475 / 0.2420 / 0.3319 | 0.0104 |
| Glass-Break & Intrusion Alert | 0.0015 / 0.0012 / 0.0017 / 0.0131 | 0.1466 / 0.1444 / 0.1547 / 0.1740 | 0.0092 |
| Emergency Siren & Smoke-Alarm Sweep | 0.0016 / 0.0015 / 0.0019 / 0.0022 | 0.1502 / 0.1466 / 0.1576 / 0.2309 | 0.0094 |
| Door-Knock Impulse Pattern | 0.0016 / 0.0013 / 0.0021 / 0.0133 | 0.1437 / 0.1426 / 0.1497 / 0.1622 | 0.0090 |
| Office Speech & HVAC (Control) | 0.0022 / 0.0016 / 0.0021 / 0.0215 | 0.1459 / 0.1448 / 0.1525 / 0.1617 | 0.0091 |

### Robustness on 20 unseen seeds per scene (same thresholds)

| Scene | GT events | SoundPulse TP / FP / FN | SoundPulse F1 | SoundPulse class acc. | Naive TP / FP / FN | Naive F1 |
|---|---|---|---|---|---|---|
| Smart-Home Clap & Double-Clap | 200 | 198 / 0 / 2 | 0.995 | 0.990 | 190 / 220 / 10 | 0.623 |
| Glass-Break & Intrusion Alert | 100 | 100 / 0 / 0 | 1.000 | 1.000 | 100 / 78 / 0 | 0.719 |
| Emergency Siren & Smoke-Alarm Sweep | 100 | 100 / 0 / 0 | 1.000 | 1.000 | 100 / 0 / 0 | 1.000 |
| Door-Knock Impulse Pattern | 220 | 220 / 0 / 0 | 1.000 | 1.000 | 220 / 0 / 0 | 1.000 |
| Office Speech & HVAC (Control) | 0 | 0 / 0 / 0 | — | — | 0 / 506 / 0 | 0.000 |

## Honest limits

- All audio is synthetic and generated by the same codebase as the detector. Thresholds were adjusted while inspecting these synthetic scenes, so the perfect 31/31 result on the 5 demo seeds is an in-distribution result, not evidence of real-world accuracy.
- On 20 unseen seeds per scene SoundPulse missed 2 of 200 clap events (recall 0.990); glass, siren, knock and the office control stayed clean (0 false alarms across 20 control seeds, vs 506 for Naive).
- Detection is not instant: impulsive events are reported after a look-ahead (≈112 ms for claps/glass, ≈256 ms for knocks), and siren/alarm confirmation averaged 372.8 ms after onset.
- SoundPulse is about 84× slower than the Naive RMS baseline per hop (0.1507 vs 0.0018 ms), but still uses under 1% of each 16 ms hop (RTF 0.0094). Stage 2 (a second FFT plus autocorrelation periodicity) is the most expensive stage.
- The Naive baseline is not uniformly bad: it detected every knock, glass break and siren/alarm event, and on the siren scene it had F1 1.000 (class accuracy 0.600). Its failures are false alarms on loud speech/TV (11 on the clap scene, 7 on glass, 29 on the office control) and class confusion.
- Live Microphone Mode was only smoke-tested with Chrome's fake audio device (which emits periodic beeps that both detectors labelled as door knocks). Real microphones add room reverberation, AGC, noise suppression and unseen sound classes; none of that is measured here.
- Overlapping events (e.g. a clap during a siren), very quiet events near the noise floor, and sounds outside the four classes are not evaluated.

Built by Hafiz Haider Ali (Hafiz-builds-ai).
