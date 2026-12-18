"""Generate a 1200x1200 high-contrast chart from results.json."""

import json
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np

HERE = Path(__file__).resolve().parent
data = json.loads((HERE / "results.json").read_text())
variants = {v["key"]: v for v in data["variants"]}

order = [
    ("fp32", "FP32 baseline\n(13.32 MB)", "#64748B"),
    ("dynamic_int8", "Dynamic INT8\n(3.43 MB)", "#F97316"),
    ("static_noise_minmax", "Static INT8\nRandom noise calib", "#EF4444"),
    ("static_real_minmax", "Static INT8\nReal calib (MinMax)", "#10B981"),
    ("static_real_percentile", "Static INT8\nReal calib (Percentile)", "#38BDF8"),
    ("static_real_entropy", "Static INT8\nReal calib (Entropy)", "#22D3EE"),
]

labels = [lbl for _, lbl, _ in order]
acc = [variants[k]["top1_pct"] for k, _, _ in order]
lat = [variants[k]["latency_median_ms"] for k, _, _ in order]
colors = [c for _, _, c in order]

plt.rcParams["font.family"] = "DejaVu Sans"
fig = plt.figure(figsize=(12, 12), dpi=100, facecolor="#0B1120")

# Title block
fig.text(
    0.055, 0.945,
    "INT8 Quantization on CPU: Two Silent Traps",
    color="#F8FAFC", fontsize=28, fontweight="bold", va="top"
)
fig.text(
    0.055, 0.892,
    "MobileNetV2-12 · ONNX Runtime 1.32 · 8-core Intel Xeon (4 threads) · 500 real Imagenette val images",
    color="#94A3B8", fontsize=13.5, va="top"
)

# Two stacked horizontal bar panels for maximum phone readability
ax1 = fig.add_axes([0.26, 0.505, 0.695, 0.33], facecolor="#111827")
ax2 = fig.add_axes([0.26, 0.10, 0.695, 0.33], facecolor="#111827")

y = np.arange(len(order))[::-1]

# Panel 1: Top-1 Accuracy
bars1 = ax1.barh(y, acc, height=0.62, color=colors, edgecolor="none", zorder=3)
ax1.set_yticks(y)
ax1.set_yticklabels(labels, color="#E2E8F0", fontsize=12.5, fontweight="bold")
ax1.set_xlim(0, 98)
ax1.set_title("Top-1 Accuracy on 1,000-class ImageNet Labels (%, higher is better)", color="#F8FAFC", fontsize=15, fontweight="bold", loc="left", pad=10)
ax1.grid(axis="x", color="#1E293B", linestyle="--", linewidth=1, zorder=0)
ax1.tick_params(axis="x", colors="#94A3B8", labelsize=11.5)
ax1.tick_params(axis="y", length=0, pad=8)
for spine in ["top", "right"]:
    ax1.spines[spine].set_visible(False)
for spine in ["left", "bottom"]:
    ax1.spines[spine].set_color("#334155")

for bar, (k, _, _), val in zip(bars1, order, acc):
    extra = ""
    txt_color = "#F8FAFC"
    if k == "static_noise_minmax":
        extra = "  (-51.2 pts!)"
        txt_color = "#FCA5A5"
    elif k == "static_real_minmax":
        extra = "  (matches FP32)"
        txt_color = "#6EE7B7"
    ax1.text(
        val + 1.2, bar.get_y() + bar.get_height() / 2,
        f"{val:.1f}%{extra}",
        va="center", ha="left", color=txt_color, fontsize=12.5, fontweight="bold"
    )

# Panel 2: Median CPU Latency
bars2 = ax2.barh(y, lat, height=0.62, color=colors, edgecolor="none", zorder=3)
ax2.set_yticks(y)
ax2.set_yticklabels(labels, color="#E2E8F0", fontsize=12.5, fontweight="bold")
ax2.set_xlim(0, 23.0)
ax2.set_title("Single-Image CPU Latency — Median (ms, lower is better)", color="#F8FAFC", fontsize=15, fontweight="bold", loc="left", pad=10)
ax2.grid(axis="x", color="#1E293B", linestyle="--", linewidth=1, zorder=0)
ax2.tick_params(axis="x", colors="#94A3B8", labelsize=11.5)
ax2.tick_params(axis="y", length=0, pad=8)
for spine in ["top", "right"]:
    ax2.spines[spine].set_visible(False)
for spine in ["left", "bottom"]:
    ax2.spines[spine].set_color("#334155")

for bar, (k, _, _), val in zip(bars2, order, lat):
    extra = ""
    txt_color = "#F8FAFC"
    if k == "dynamic_int8":
        extra = "  (7.4x slower!)"
        txt_color = "#FDBA74"
    elif k == "static_real_minmax":
        extra = "  (1.5x faster)"
        txt_color = "#6EE7B7"
    ax2.text(
        val + 0.3, bar.get_y() + bar.get_height() / 2,
        f"{val:.2f} ms{extra}",
        va="center", ha="left", color=txt_color, fontsize=12.5, fontweight="bold"
    )

# Footer
fig.text(
    0.055, 0.042,
    "All INT8 models: 3.43 MB vs 13.32 MB FP32 (3.9x smaller)  ·  Static INT8 FP32 agreement: 79.0% (MinMax/Entropy)",
    color="#94A3B8", fontsize=11.5, va="bottom"
)
fig.text(
    0.055, 0.018,
    "Measured run by Hafiz-builds-ai  ·  Code & data: github.com/Haider7800/ai-research-lab",
    color="#38BDF8", fontsize=11.5, fontweight="bold", va="bottom"
)

out_path = HERE / "chart.png"
fig.savefig(out_path, dpi=100, facecolor=fig.get_facecolor())
print(f"Saved {out_path}")
