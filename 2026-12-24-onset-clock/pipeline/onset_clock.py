#!/usr/bin/env python3
"""Causal seizure-onset detection on CHB-MIT scalp EEG.

The detector only uses samples that have already arrived. Thresholds are
chosen on calibration recordings and then frozen for the held-out test files.
"""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfilt, sosfilt_zi

FS = 256.0
WIN = 512
HOP = 64
GUARD = 40  # 10 s
HIST = 240  # 60 s
MIN_HIST = 80
WARMUP_S = 80.0
PERSIST_HOPS = 16  # 4.0 s
REFRACTORY_S = 45.0
POST_ICTAL_S = 15.0

# Frozen score weights, chosen before looking at test alarms.
SPREAD_CUT = 1.7
W_SPREAD = 1.2
W_RHYTHM = 1.6

SOS = butter(2, [1.0, 25.0], btype="bandpass", fs=FS, output="sos")

RAW = Path("/tmp/chbmit/raw")
OUT = Path(__file__).resolve().parents[1] / "recordings"

# Patient-specific split. Calibration files are never part of the reported test numbers.
SPLIT = {
    "chb01": {
        "cal_seizure": ["chb01_03"],
        "cal_quiet": ["chb01_01"],
        "test_seizure": ["chb01_15", "chb01_16"],
        "test_quiet": ["chb01_05", "chb01_06"],
    },
    "chb03": {
        "cal_seizure": ["chb03_01"],
        "cal_quiet": ["chb03_05"],
        "test_seizure": ["chb03_03", "chb03_04"],
        "test_quiet": ["chb03_06", "chb03_07"],
    },
    "chb05": {
        "cal_seizure": ["chb05_06"],
        "cal_quiet": ["chb05_01"],
        "test_seizure": ["chb05_13", "chb05_16"],
        "test_quiet": ["chb05_02", "chb05_03"],
    },
    "chb08": {
        "cal_seizure": ["chb08_02"],
        "cal_quiet": ["chb08_03"],
        "test_seizure": ["chb08_05", "chb08_11"],
        "test_quiet": ["chb08_04", "chb08_10"],
    },
}

SEIZURES = {
    "chb01_03": [(2996, 3036)],
    "chb01_15": [(1732, 1772)],
    "chb01_16": [(1015, 1066)],
    "chb03_01": [(362, 414)],
    "chb03_03": [(432, 501)],
    "chb03_04": [(2162, 2214)],
    "chb05_06": [(417, 532)],
    "chb05_13": [(1086, 1196)],
    "chb05_16": [(2317, 2413)],
    "chb08_02": [(2670, 2841)],
    "chb08_05": [(2856, 3046)],
    "chb08_11": [(2988, 3122)],
}


def read_edf(path: Path):
    with path.open("rb") as f:
        header = f.read(256)
        rec_dur = float(header[244:252].decode().strip())
        n_sig = int(header[252:256].decode().strip())
        labels = [f.read(16).decode("latin1").strip() for _ in range(n_sig)]
        f.read(80 * n_sig)
        f.read(8 * n_sig)
        phys_min = np.array([float(f.read(8).decode()) for _ in range(n_sig)])
        phys_max = np.array([float(f.read(8).decode()) for _ in range(n_sig)])
        dig_min = np.array([float(f.read(8).decode()) for _ in range(n_sig)])
        dig_max = np.array([float(f.read(8).decode()) for _ in range(n_sig)])
        f.read(80 * n_sig)
        spr = np.array([int(f.read(8).decode()) for _ in range(n_sig)])
        f.read(32 * n_sig)
        raw = np.fromfile(f, dtype="<i2")
    samples_per_rec = int(spr.sum())
    usable = len(raw) // samples_per_rec
    raw = raw[: usable * samples_per_rec].reshape(usable, samples_per_rec)
    gain = (phys_max - phys_min) / np.maximum(dig_max - dig_min, 1.0)
    channels = []
    waves = []
    offset = 0
    seen = set()
    for i, lab in enumerate(labels):
        n = int(spr[i])
        block = raw[:, offset : offset + n].reshape(-1).astype(np.float64)
        offset += n
        if lab in seen or lab in ("-", "") or "ECG" in lab.upper() or "VNS" in lab.upper():
            continue
        seen.add(lab)
        channels.append(lab)
        waves.append((block - dig_min[i]) * gain[i] + phys_min[i])
    fs = float(spr[0] / rec_dur)
    if abs(fs - FS) > 1e-6:
        raise RuntimeError(f"{path.name}: expected {FS} Hz, got {fs}")
    return channels, np.stack(waves, axis=0), fs


def causal_bandpass(x: np.ndarray) -> np.ndarray:
    """Apply the same causal SOS bandpass independently to each channel."""
    out = np.empty_like(x, dtype=np.float64)
    for c in range(x.shape[0]):
        zi = sosfilt_zi(SOS) * x[c, 0]
        y, _ = sosfilt(SOS, x[c], zi=zi)
        out[c] = y
    return out


def median_1d(v: np.ndarray) -> float:
    s = np.sort(v)
    n = len(s)
    mid = n // 2
    if n % 2:
        return float(s[mid])
    return float(0.5 * (s[mid - 1] + s[mid]))


def window_features(seg: np.ndarray):
    """seg: C x WIN, already filtered. Returns line length and 3-12 Hz ratio."""
    ll = np.mean(np.abs(np.diff(seg, axis=1)), axis=1)
    centered = seg - seg.mean(axis=1, keepdims=True)
    hann = np.hanning(seg.shape[1])
    spec = np.abs(np.fft.rfft(centered * hann, axis=1)) ** 2
    freqs = np.fft.rfftfreq(seg.shape[1], 1.0 / FS)
    band = (freqs >= 3.0) & (freqs <= 12.0)
    broad = (freqs >= 1.0) & (freqs <= 25.0)
    rhythm = spec[:, band].sum(axis=1) / (spec[:, broad].sum(axis=1) + 1e-9)
    rms = np.sqrt(np.mean(seg * seg, axis=1))
    return ll, rhythm, rms


def score_stream(filtered: np.ndarray):
    n_ch, n_samp = filtered.shape
    n = 1 + (n_samp - WIN) // HOP
    times = (np.arange(n) * HOP + WIN) / FS
    ll = np.zeros((n, n_ch))
    rhythm = np.zeros((n, n_ch))
    rms = np.zeros((n, n_ch))
    for i in range(n):
        seg = filtered[:, i * HOP : i * HOP + WIN]
        ll[i], rhythm[i], rms[i] = window_features(seg)

    onset_score = np.zeros(n)
    base_score = np.zeros(n)
    focal = np.zeros(n)
    spread = np.zeros(n)
    rhythm_delta = np.zeros(n)
    channel_ratio = np.zeros((n, n_ch))

    for i in range(n):
        a = max(0, i - GUARD - HIST)
        b = max(0, i - GUARD)
        if b - a < MIN_HIST:
            continue
        base_ll = np.median(ll[a:b], axis=0) + 1e-3
        ratio = ll[i] / base_ll
        channel_ratio[i] = ratio
        ordered = np.sort(ratio)
        # Drop the single most extreme channel so one electrode pop cannot alarm alone.
        focal_i = float(np.mean(ordered[-4:-1])) if n_ch >= 4 else float(np.mean(ordered[-3:]))
        spread_i = float(np.mean(ratio > SPREAD_CUT))
        base_r = np.median(rhythm[a:b], axis=0)
        rd = median_1d(rhythm[i] - base_r)
        focal[i] = focal_i
        spread[i] = spread_i
        rhythm_delta[i] = rd
        onset_score[i] = (focal_i - 1.0) + W_SPREAD * spread_i + W_RHYTHM * max(rd, 0.0)

        base_rms = median_1d(np.median(rms[a:b], axis=0)) + 1e-3
        # Baseline uses the median channel RMS, a plain amplitude check.
        base_score[i] = median_1d(rms[i]) / base_rms - 1.0

    return {
        "times": times,
        "onset_score": onset_score,
        "base_score": base_score,
        "focal": focal,
        "spread": spread,
        "rhythm_delta": rhythm_delta,
        "channel_ratio": channel_ratio,
    }


def alarms_from_score(times, score, threshold):
    alarms = []
    run = 0
    last = -1e9
    for t, s in zip(times, score):
        if t < WARMUP_S:
            run = 0
            continue
        if s >= threshold:
            run += 1
        else:
            run = 0
        if run >= PERSIST_HOPS and (t - last) >= REFRACTORY_S:
            alarms.append(float(t))
            last = float(t)
            run = 0
    return alarms


def classify(alarms, seizures):
    detections = []
    false_alarms = []
    missed = []
    used = set()
    for onset, end in seizures:
        hit = None
        for i, t in enumerate(alarms):
            if onset <= t <= end:
                hit = t
                used.add(i)
                break
        if hit is None:
            missed.append({"onset": onset, "end": end})
        else:
            detections.append(
                {
                    "onset": onset,
                    "end": end,
                    "alarm": hit,
                    "delay_s": round(hit - onset, 3),
                }
            )
    for i, t in enumerate(alarms):
        if i in used:
            continue
        near_post = any(end < t <= end + POST_ICTAL_S for _, end in seizures)
        if near_post:
            continue
        false_alarms.append(t)
    return detections, missed, false_alarms


def evaluate_file(path: Path, onset_thr: float, base_thr: float):
    channels, raw, fs = read_edf(path)
    filtered = causal_bandpass(raw)
    stream = score_stream(filtered)
    seizures = SEIZURES.get(path.stem, [])
    onset_alarms = alarms_from_score(stream["times"], stream["onset_score"], onset_thr)
    base_alarms = alarms_from_score(stream["times"], stream["base_score"], base_thr)
    o_det, o_miss, o_fa = classify(onset_alarms, seizures)
    b_det, b_miss, b_fa = classify(base_alarms, seizures)
    duration_s = raw.shape[1] / fs
    return {
        "file": path.stem,
        "channels": channels,
        "duration_s": duration_s,
        "seizures": seizures,
        "onset": {
            "alarms": onset_alarms,
            "detections": o_det,
            "missed": o_miss,
            "false_alarms": o_fa,
        },
        "baseline": {
            "alarms": base_alarms,
            "detections": b_det,
            "missed": b_miss,
            "false_alarms": b_fa,
        },
        "stream": stream,
        "raw": raw,
        "filtered_unused": None,
    }


def choose_threshold(files_scored, key, grid):
    """Pick a threshold on calibration files only.

    Prefer detecting the calibration seizure. Among those, fewest false alarms,
    then the higher threshold, then the shorter delay.
    """
    best = None
    for thr in grid:
        detections = []
        missed = 0
        fa = 0
        delays = []
        for item in files_scored:
            alarms = alarms_from_score(item["times"], item[key], thr)
            det, miss, false_alarms = classify(alarms, item["seizures"])
            detections.extend(det)
            missed += len(miss)
            fa += len(false_alarms)
            delays.extend(d["delay_s"] for d in det)
        detected = missed == 0 and len(detections) > 0
        delay = float(np.median(delays)) if delays else 1e9
        # Rank: detected first, then fewer FA, then higher threshold, then shorter delay.
        rank = (
            0 if detected else 1,
            missed,
            fa,
            -thr,
            delay,
        )
        cand = {
            "threshold": thr,
            "detected": detected,
            "missed": missed,
            "false_alarms": fa,
            "median_delay_s": None if delay == 1e9 else delay,
            "rank": rank,
        }
        if best is None or rank < best["rank"]:
            best = cand
    best.pop("rank")
    return best


def summarize(rows, detector):
    seizures = 0
    detected = 0
    missed = 0
    delays = []
    fa = 0
    hours = 0.0
    per_file = []
    for row in rows:
        seizures += len(row["seizures"])
        det = row[detector]["detections"]
        detected += len(det)
        missed += len(row[detector]["missed"])
        delays.extend(d["delay_s"] for d in det)
        fa += len(row[detector]["false_alarms"])
        hours += row["duration_s"] / 3600.0
        per_file.append(
            {
                "file": row["file"],
                "duration_s": row["duration_s"],
                "seizures": row["seizures"],
                "detections": det,
                "missed": row[detector]["missed"],
                "false_alarms": row[detector]["false_alarms"],
                "alarms": row[detector]["alarms"],
            }
        )
    return {
        "seizures": seizures,
        "detected": detected,
        "missed": missed,
        "delays_s": delays,
        "median_delay_s": None if not delays else round(float(np.median(delays)), 3),
        "mean_delay_s": None if not delays else round(float(np.mean(delays)), 3),
        "min_delay_s": None if not delays else round(float(np.min(delays)), 3),
        "max_delay_s": None if not delays else round(float(np.max(delays)), 3),
        "false_alarms": fa,
        "hours": round(hours, 4),
        "false_alarms_per_hour": round(fa / hours, 4) if hours else None,
        "files": per_file,
    }


def export_clip(patient, stem, raw, channels, onset, end, thresholds, clip_id, lead=100, tail=25):
    start = max(0, int((onset - lead) * FS))
    stop = min(raw.shape[1], int((end + tail) * FS))
    clip = raw[:, start:stop]
    # Store microvolts as int16. Values outside int16 are clipped and counted.
    clipped = int(np.sum((clip < -32767) | (clip > 32767)))
    packed = np.clip(np.rint(clip), -32767, 32767).astype("<i2")
    # Interleaved samples: t0c0, t0c1, ...
    interleaved = packed.T.reshape(-1)
    bin_name = f"{clip_id}.i16"
    (OUT / bin_name).write_bytes(interleaved.tobytes())
    meta = {
        "id": clip_id,
        "patient": patient,
        "source_file": stem,
        "channels": channels,
        "fs": FS,
        "samples": int(clip.shape[1]),
        "source_start_s": start / FS,
        "duration_s": clip.shape[1] / FS,
        "seizure_onset_s": onset - start / FS,
        "seizure_end_s": end - start / FS,
        "onset_threshold": thresholds["onset"],
        "baseline_threshold": thresholds["baseline"],
        "clipped_samples": clipped,
        "binary": bin_name,
        "kind": "seizure",
    }
    return meta


def export_quiet(patient, stem, raw, channels, thresholds, clip_id, start_s=600, dur_s=180):
    start = int(start_s * FS)
    stop = min(raw.shape[1], start + int(dur_s * FS))
    clip = raw[:, start:stop]
    clipped = int(np.sum((clip < -32767) | (clip > 32767)))
    packed = np.clip(np.rint(clip), -32767, 32767).astype("<i2")
    interleaved = packed.T.reshape(-1)
    bin_name = f"{clip_id}.i16"
    (OUT / bin_name).write_bytes(interleaved.tobytes())
    return {
        "id": clip_id,
        "patient": patient,
        "source_file": stem,
        "channels": channels,
        "fs": FS,
        "samples": int(clip.shape[1]),
        "source_start_s": start / FS,
        "duration_s": clip.shape[1] / FS,
        "seizure_onset_s": None,
        "seizure_end_s": None,
        "onset_threshold": thresholds["onset"],
        "baseline_threshold": thresholds["baseline"],
        "clipped_samples": clipped,
        "binary": bin_name,
        "kind": "quiet",
    }


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    cache = {}

    def load_score(stem):
        if stem in cache:
            return cache[stem]
        print("scoring", stem, flush=True)
        channels, raw, fs = read_edf(RAW / f"{stem}.edf")
        filtered = causal_bandpass(raw)
        stream = score_stream(filtered)
        cache[stem] = {
            "channels": channels,
            "raw": raw,
            "times": stream["times"],
            "onset_score": stream["onset_score"],
            "base_score": stream["base_score"],
            "seizures": SEIZURES.get(stem, []),
            "duration_s": raw.shape[1] / fs,
            "stream": stream,
        }
        return cache[stem]

    onset_grid = [round(x, 2) for x in np.arange(1.6, 5.01, 0.1)]
    base_grid = [round(x, 2) for x in np.arange(0.15, 3.01, 0.05)]

    calibration = {}
    thresholds = {}
    for patient, split in SPLIT.items():
        cal_items = []
        for stem in split["cal_seizure"] + split["cal_quiet"]:
            item = load_score(stem)
            cal_items.append(item)
        onset_choice = choose_threshold(cal_items, "onset_score", onset_grid)
        base_choice = choose_threshold(cal_items, "base_score", base_grid)
        calibration[patient] = {"onset": onset_choice, "baseline": base_choice}
        thresholds[patient] = {
            "onset": onset_choice["threshold"],
            "baseline": base_choice["threshold"],
        }
        print(patient, "thresholds", thresholds[patient], flush=True)

    test_rows_by_patient = {}
    all_test_rows = []
    for patient, split in SPLIT.items():
        rows = []
        for stem in split["test_seizure"] + split["test_quiet"]:
            item = load_score(stem)
            onset_alarms = alarms_from_score(
                item["times"], item["onset_score"], thresholds[patient]["onset"]
            )
            base_alarms = alarms_from_score(
                item["times"], item["base_score"], thresholds[patient]["baseline"]
            )
            o_det, o_miss, o_fa = classify(onset_alarms, item["seizures"])
            b_det, b_miss, b_fa = classify(base_alarms, item["seizures"])
            row = {
                "file": stem,
                "patient": patient,
                "duration_s": item["duration_s"],
                "seizures": item["seizures"],
                "onset": {
                    "alarms": onset_alarms,
                    "detections": o_det,
                    "missed": o_miss,
                    "false_alarms": o_fa,
                },
                "baseline": {
                    "alarms": base_alarms,
                    "detections": b_det,
                    "missed": b_miss,
                    "false_alarms": b_fa,
                },
            }
            rows.append(row)
            all_test_rows.append(row)
            print(
                stem,
                "onset",
                o_det,
                "miss",
                o_miss,
                "fa",
                o_fa,
                "base",
                b_det,
                "bmiss",
                b_miss,
                "bfa",
                b_fa,
                flush=True,
            )
        test_rows_by_patient[patient] = rows

    # Demo clips come from held-out test seizure files, plus one quiet test stretch.
    clips = []
    demo_sources = [
        ("chb01", "chb01_15"),
        ("chb03", "chb03_04"),
        ("chb05", "chb05_13"),
        ("chb08", "chb08_05"),
    ]
    for patient, stem in demo_sources:
        item = load_score(stem)
        onset, end = item["seizures"][0]
        clips.append(
            export_clip(
                patient,
                stem,
                item["raw"],
                item["channels"],
                onset,
                end,
                thresholds[patient],
                f"{stem}_onset",
            )
        )
    quiet = load_score("chb01_05")
    clips.append(
        export_quiet(
            "chb01",
            "chb01_05",
            quiet["raw"],
            quiet["channels"],
            thresholds["chb01"],
            "chb01_05_quiet",
        )
    )

    metrics = {
        "dataset": "CHB-MIT Scalp EEG Database v1.0.0",
        "license": "Open Data Commons Attribution License v1.0 (ODC-By)",
        "source": "https://physionet.org/content/chbmit/1.0.0/",
        "doi": "10.13026/C2K01R",
        "sampling_hz": FS,
        "method": {
            "filter": "causal 2nd-order Butterworth bandpass, 1-25 Hz, SOS, initial state scaled by first sample",
            "window_s": WIN / FS,
            "hop_s": HOP / FS,
            "baseline": "causal median of the previous 60 s, excluding the most recent 10 s",
            "warmup_s": WARMUP_S,
            "persist_s": PERSIST_HOPS * HOP / FS,
            "refractory_s": REFRACTORY_S,
            "onset_score": "(focal line-length ratio - 1) + 1.2 * channel spread + 1.6 * max(rhythm rise, 0)",
            "baseline_score": "median-channel RMS / causal baseline median RMS - 1",
            "detection_window": "alarm time within [annotated onset, annotated end]",
            "false_alarm": "alarm outside every [onset, end] and outside the 15 s after seizure end",
            "threshold_rule": "patient-specific; chosen on calibration files only to detect the calibration seizure, then fewest false alarms, then higher threshold",
        },
        "split": SPLIT,
        "calibration": calibration,
        "thresholds": thresholds,
        "test": {
            "overall_onset": summarize(all_test_rows, "onset"),
            "overall_baseline": summarize(all_test_rows, "baseline"),
            "by_patient": {
                patient: {
                    "onset": summarize(rows, "onset"),
                    "baseline": summarize(rows, "baseline"),
                }
                for patient, rows in test_rows_by_patient.items()
            },
        },
        "clips": clips,
        "sos": SOS.tolist(),
    }
    # Drop bulky per-file alarm lists? Keep them; they are the audit trail.
    (OUT / "metrics.json").write_text(json.dumps(metrics, indent=2))
    (OUT / "detector.json").write_text(
        json.dumps(
            {
                "fs": FS,
                "win": WIN,
                "hop": HOP,
                "guard": GUARD,
                "hist": HIST,
                "min_hist": MIN_HIST,
                "warmup_s": WARMUP_S,
                "persist_hops": PERSIST_HOPS,
                "refractory_s": REFRACTORY_S,
                "spread_cut": SPREAD_CUT,
                "w_spread": W_SPREAD,
                "w_rhythm": W_RHYTHM,
                "sos": SOS.tolist(),
            },
            indent=2,
        )
    )
    print("wrote", OUT / "metrics.json")
    print("ONSET", json.dumps(metrics["test"]["overall_onset"], indent=2)[:2000])
    print("BASE", json.dumps(metrics["test"]["overall_baseline"], indent=2)[:2000])


if __name__ == "__main__":
    main()
