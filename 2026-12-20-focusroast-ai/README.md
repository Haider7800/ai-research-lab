# FocusRoast AI

**Live App:** https://focusroast.apps.grok.bot

![FocusRoast AI Demo Mode](./focusroast_demo_mode.png)


FocusRoast AI is a browser-only focus coach. It watches head pose and presence with on-device computer vision, then speaks a witty roast when you slouch, look away, or leave the desk.

No paid API keys are required. Webcam frames stay in the browser. A 1-click demo mode simulates the camera so the overlay, telemetry, and voice bot still run without hardware.

## Features

- Live webcam tracking with MediaPipe FaceLandmarker (local assets, CDN fallback)
- Demo Mode with a simulated webcam, state buttons, and automatic cycling
- Voice roasts via the Web Speech API and three personas: Strict Tech Lead, Sarcastic Study Buddy, Calm Zen Coach
- Real telemetry: FPS, per-frame latency, rolling average, p95, focus score, distraction count, streak timer, sparklines
- Session Scorecard with focus %, distractions, average FPS, and latency
- Configurable grace threshold (default 2.5s) before a roast fires

## Run locally

```bash
npm install && npm run dev
```

Then open [http://127.0.0.1:5173](http://127.0.0.1:5173). Add `?demo=1` to start Demo Mode immediately.

Production build:

```bash
npm run build && npm run preview
```

## How detection works

1. FaceLandmarker estimates facial landmarks and a head transformation matrix.
2. Yaw, pitch, roll, and iris gaze classify the frame as focused, slouching, looking away, or absent.
3. A distraction must last longer than the grace threshold before it counts and the bot speaks.
4. Demo Mode draws a synthetic desk scene, runs FaceLandmarker on those frames when the model can lock on, and falls back to pose-matched landmarks so the overlay, scoring, and roast pipeline stay live without a camera. Live Webcam mode runs FaceLandmarker on the real camera frames.

## Privacy

Camera access is requested only in Live Webcam mode. Video is processed on-device and is not uploaded.

## Credit

FocusRoast AI · Built by Hafiz-builds-ai
