# EchoRadar AI

EchoRadar AI turns a regular laptop or phone **speaker + microphone** into a contactless ultrasonic Doppler radar. It tracks approaching and receding hand motion and classifies **PUSH**, **PULL**, and **DOUBLE-SWIPE** gestures. There is no camera, no LiDAR, and no cloud API.

**EchoRadar AI · Built by Hafiz-builds-ai**

![EchoRadar AI in 1-Click Demo Mode](./echoradar-demo.png)

## What it does

- Emits a gentle continuous-wave carrier near **18.5 kHz** (adjustable from 17,000 Hz to 20,000 Hz) and listens for reflections with the Web Audio API.
- Runs a real **4096-point radix-2 FFT** on microphone (or demo) frames.
- Measures Doppler shift `Δf` in the sidebands `f0 ± 300 Hz`.
- Converts shift to radial velocity with the monostatic sonar equation.
- Drives a live spectrogram, velocity gauge, sonar scope, and gesture-controlled mission deck.
- Includes **1-Click Demo Mode**, which synthesizes a physics-accurate carrier, Doppler-shifted echoes, and room noise, then feeds those samples through the **same FFT and classifier**. Demo numbers are measured, not painted on.

## Doppler physics

A stationary speaker emits frequency `f0`. A hand moving at radial speed `v` reflects a shifted tone. For a co-located speaker and microphone the round-trip Doppler shift is:

```
Δf = 2 · v · f0 / c
v  = c · Δf / (2 · f0)
```

where `c = 343 m/s` is the speed of sound in air.

- **Positive shift** (`Δf > 0`): the hand is approaching. EchoRadar labels this **PUSH**.
- **Negative shift** (`Δf < 0`): the hand is receding. EchoRadar labels this **PULL**.
- **DOUBLE-SWIPE**: two classified swipes inside a short window.

Example: at `f0 = 18500 Hz`, a hand closing at `40 cm/s` produces

```
Δf = 2 · 0.40 · 18500 / 343 ≈ 43.1 Hz
```

The analyser uses a Hann window, tracks the carrier peak, ignores a narrow guard band around `f0`, and estimates the sideband peak with parabolic interpolation so the reported hertz and cm/s come from the spectrum.

## Signal path

1. **Live Sonar** requests the microphone with echo cancellation, noise suppression, and auto gain **off**, then plays the carrier through an `OscillatorNode` at low gain.
2. An audio worklet collects 4096-sample frames with a 1024-sample hop.
3. The radix-2 FFT produces a power spectrum.
4. Sideband energy, peak `Δf`, SNR, and velocity are computed every hop.
5. The gesture classifier requires a confident, sustained sideband before it fires.
6. **Demo Mode** writes synthetic PCM into that same analyser. Simulate PUSH, PULL, DOUBLE-SWIPE, or Auto-Cycle to watch the waterfall and deck respond.

## Setup

```bash
npm install
npm run dev
```

Open the local URL Vite prints. Use **1-Click Demo Mode** if you have no microphone, or if the browser blocks audio capture.

```bash
npm run build
npm run preview
```

## Live use tips

- Prefer a quiet room and a laptop whose speakers and mic can reach ~18–19 kHz.
- Keep the carrier gain low. Mute or Stop immediately if the tone is uncomfortable.
- Move a hand toward the screen for PUSH and away for PULL.
- Some devices roll off above 17 kHz. If live sidebands stay flat, Demo Mode still exercises the full DSP pipeline.
- Headphones plus the built-in mic can work, but speaker-to-mic leakage of the carrier is expected and is used as the Doppler reference.

## Controls

| Control | Action |
| --- | --- |
| Start Live Sonar | Mic capture + near-ultrasonic carrier |
| 1-Click Demo Mode | Synthetic CW sonar through the real FFT |
| Mute / Stop | Silence the speaker or shut the pipeline down |
| Simulate PUSH / PULL / DOUBLE-SWIPE | Inject a measured Doppler burst in Demo Mode |
| Auto-Cycle Gestures | Repeat the three demo gestures |
| Carrier slider | 17–20 kHz |
| Gain slider | Speaker level, capped at a low ceiling |

## Telemetry

The HUD reports values timed with `performance.now()`:

- FFT analysis rate (Hz)
- DSP frame latency: live / average / p95 (ms)
- Carrier frequency (Hz)
- Peak Doppler shift (±Hz)
- Estimated hand velocity (cm/s)
- Sideband SNR (dB)
- Gesture counts and a timestamped event log

## Stack

Vite, React, TypeScript, Tailwind CSS, and the Web Audio API. No API keys.
