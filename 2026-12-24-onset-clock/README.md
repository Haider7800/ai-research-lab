# Onset Clock

Onset Clock is a research demo that replays public scalp EEG as a live stream and asks a real-time question: how many seconds after seizure onset does an alarm fire, while the recording is still arriving?

It is not a medical device. It is not for diagnosis, patient monitoring, or treatment decisions.

Built by Hafiz Haider Ali (Hafiz-builds-ai).

## Run

No API key and no build step.

```bash
cd 2026-12-24-onset-clock
python3 -m http.server 8765
```

Open `http://127.0.0.1:8765`.

Press **Play live**. The first 80 seconds of each replay warm up the causal baseline, and no alarm can fire before that. Speed defaults to 4× so a short visit can still see the onset; 1× is real time.

The annotated onset stays hidden until the playhead reaches it. After that, the clock shows seconds since onset, then the detection delay if the onset detector alarms inside the annotated seizure.

## Data source and license

- Dataset: CHB-MIT Scalp EEG Database, version 1.0.0
- Source: [PhysioNet](https://physionet.org/content/chbmit/1.0.0/), public mirror `s3://physionet-open/chbmit/1.0.0/`
- DOI: [10.13026/C2K01R](https://doi.org/10.13026/C2K01R)
- License: Open Data Commons Attribution License v1.0 (ODC-By)
- Citation: Guttag, J. (2010). CHB-MIT Scalp EEG Database (version 1.0.0). PhysioNet.

The recordings are pediatric scalp EEG from Children’s Hospital Boston, sampled at 256 Hz, with expert seizure onset and end times. This demo uses a subset of cases chb01, chb03, chb05, and chb08. Dummy channels, ECG, and VNS channels are dropped. Duplicate channel names are kept once.

The short clips in `recordings/` are excerpts of held-out recordings, stored as int16 microvolts for the browser replay. The reported scores below were measured on the full one-hour files, not on those excerpts.

## Method

Both detectors are causal. They use only samples that have already arrived.

1. Each channel is filtered with a causal 2nd-order Butterworth bandpass, 1–25 Hz.
2. Every 0.25 s, a 2 s window is scored.
3. The baseline for that score is the median of the previous 60 s, excluding the most recent 10 s.
4. An alarm requires the score to stay at or above threshold for 4.0 s. After an alarm, the same detector waits 45 s before it can alarm again.
5. No alarm is allowed in the first 80 s of a recording.

**Onset detector.** For each channel, line length is divided by that channel’s causal baseline. The single most extreme channel is dropped, and the next three ratios are averaged. The score adds channel spread (fraction of channels whose line-length ratio is above 1.7) and any rise in 3–12 Hz power relative to 1–25 Hz power:

`(focal line-length ratio − 1) + 1.2 × spread + 1.6 × max(rhythm rise, 0)`

**Amplitude baseline.** The score is the median channel RMS divided by its causal baseline, minus 1. It uses the same filter, window, persistence, and refractory rule.

**Thresholds.** Each patient has its own pair of thresholds. They were chosen only on that patient’s calibration files: one recording with a seizure and one without. The rule prefers a threshold that detects the calibration seizure, then the fewest false alarms, then the higher threshold. Those thresholds were then frozen.

| Patient | Calibration files | Held-out test files | Onset threshold | Baseline threshold |
| --- | --- | --- | --- | --- |
| chb01 | chb01_03, chb01_01 | chb01_15, chb01_16, chb01_05, chb01_06 | 4.5 | 3.0 |
| chb03 | chb03_01, chb03_05 | chb03_03, chb03_04, chb03_06, chb03_07 | 5.0 | 3.0 |
| chb05 | chb05_06, chb05_01 | chb05_13, chb05_16, chb05_02, chb05_03 | 3.6 | 1.15 |
| chb08 | chb08_02, chb08_03 | chb08_05, chb08_11, chb08_04, chb08_10 | 4.1 | 3.0 |

A detection is an alarm whose time falls inside `[annotated onset, annotated end]`. Delay is alarm time minus annotated onset, and is reported only for detected seizures. A miss is a seizure with no such alarm. A false alarm is an alarm outside every annotated seizure and outside the 15 s after seizure end. False alarms per hour use the full duration of the held-out files, 16.0 hours.

The replay threshold slider changes only the current clip. It does not change the frozen evaluation.

To repeat the measurement, place the listed EDF files in `/tmp/chbmit/raw` and run:

```bash
python3 pipeline/onset_clock.py
```

## Measured results

Held-out test set: 8 seizures, 16 one-hour recordings, 16.0 hours. Calibration files are not included in these numbers.

| Detector | Detected | Missed | Median delay | Mean delay | Delay range | False alarms | FA / hour |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Onset detector | 5 / 8 | 3 | 11.25 s | 12.35 s | 4.25–20.0 s | 34 | 2.125 |
| Amplitude baseline | 3 / 8 | 5 | 11.5 s | 12.417 s | 11.0–14.75 s | 6 | 0.375 |

Detected onset-detector delays: 20.0 s, 11.25 s, 16.25 s, 4.25 s, 10.0 s.

| Patient | Detector | Detected | Missed | Median delay | False alarms | FA / hour |
| --- | --- | --- | --- | --- | --- | --- |
| chb01 | Onset | 1 / 2 | 1 | 20.0 s | 1 | 0.25 |
| chb01 | Baseline | 0 / 2 | 2 | — | 0 | 0.00 |
| chb03 | Onset | 2 / 2 | 0 | 13.75 s | 5 | 1.25 |
| chb03 | Baseline | 1 / 2 | 1 | 14.75 s | 2 | 0.50 |
| chb05 | Onset | 2 / 2 | 0 | 7.125 s | 26 | 6.50 |
| chb05 | Baseline | 2 / 2 | 0 | 11.25 s | 4 | 1.00 |
| chb08 | Onset | 0 / 2 | 2 | — | 2 | 0.50 |
| chb08 | Baseline | 0 / 2 | 2 | — | 0 | 0.00 |

On this held-out slice, the onset detector caught more seizures than the amplitude baseline, and it false-alarmed more often. Most of those extra false alarms are on chb05.

The browser replay restarts the filter at the start of each clip, so a clip can disagree with the full-hour score. On the exported clips, with the frozen thresholds:

- `chb05_13` excerpt: onset detector alarm at 4.25 s after the clip’s annotated onset; baseline alarm at 11.0 s.
- `chb03_04` excerpt: onset detector alarm at 16.25 s after onset; baseline did not alarm.
- `chb01_15` excerpt: neither detector alarmed.
- `chb08_05` excerpt: neither detector alarmed.
- `chb01_05` quiet excerpt: neither detector alarmed.

## Limits

- The evaluation is 4 patients and 8 held-out seizures, not the full CHB-MIT collection.
- Thresholds are patient-specific. A new patient would need a new calibration, and this demo does not claim a patient-independent detector.
- The onset detector’s higher detection count comes with more false alarms, especially for chb05.
- chb08 seizures in this split were missed by both detectors.
- Annotations are the dataset’s expert onset and end times. Delay is measured against those marks, not against a clinical response.
- The page replays stored recordings. It is not connected to a live EEG device.
- This is a research demo, not a medical device and not a diagnosis.

## What to try

1. Play the chb05 held-out seizure and watch the onset score cross its threshold before the amplitude baseline.
2. Play the chb01 or chb08 held-out seizure and watch a miss: the clock runs through the annotated window with no onset alarm.
3. Play the quiet stretch and confirm that a stretch with no annotated seizure can stay silent.
4. Move the replay threshold and see the tradeoff on that clip only. The table below the replay stays at the frozen measurement.

## Screenshots and walkthrough

- `artifacts/desktop-initial.png` — desktop layout before playback
- `artifacts/desktop-alarm-delay.png` — chb05 replay alarm, 4.25 s after annotated onset
- `artifacts/held-out-measurement.png` — held-out measured results
- `artifacts/phone-initial.png` — phone layout
- `artifacts/chb01-miss.png` — chb01 replay ending as a miss
- `artifacts/onset-clock-walkthrough.webm` — short desktop walkthrough of the chb05 replay
