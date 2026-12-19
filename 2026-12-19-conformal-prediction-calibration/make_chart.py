"""Render 1200x1200 LinkedIn visual from measured results.json."""
import json
import os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(HERE, "results.json")) as f:
    R = json.load(f)

BG = "#0B1120"
PANEL = "#111A2E"
GRID = "#1E293B"
TEXT = "#F8FAFC"
MUTED = "#94A3B8"
RED = "#F43F5E"
AMBER = "#F59E0B"
CYAN = "#22D3EE"
GREEN = "#34D399"

plt.rcParams["font.family"] = "DejaVu Sans"

fig = plt.figure(figsize=(12, 12), dpi=100, facecolor=BG)

# Header
fig.text(0.05, 0.948, "Stop Trusting Raw Softmax Thresholds",
         color=TEXT, fontsize=30, fontweight="bold", ha="left", va="top")
fig.text(0.05, 0.896,
         "At ≥95% raw confidence (avg 99.0%), actual accuracy was 91.7% — Split Conformal fixes SLA coverage",
         color=CYAN, fontsize=12.4, fontweight="bold", ha="left", va="top")
fig.text(0.05, 0.866,
         "Measured: 20 Newsgroups (5,273 test / 2,259 cal docs, 20 classes) · TF-IDF + 2-Layer MLP · Guo (2017) & Angelopoulos/Bates (2021)",
         color=MUTED, fontsize=10.3, ha="left", va="top")

# ---- PANEL A (Left): Reliability Diagram ----
ax1 = fig.add_axes([0.075, 0.34, 0.405, 0.465], facecolor=PANEL)
for spine in ax1.spines.values():
    spine.set_color(GRID)
    spine.set_linewidth(1.2)

ax1.plot([0, 1], [0, 1], linestyle="--", color=MUTED, linewidth=1.6, label="Perfect calibration", zorder=1)

raw_bins = R["calibration"]["raw_softmax"]["bins"]
ts_bins = R["calibration"]["temp_scaled"]["bins"]

rx = [b["avg_conf"] for b in raw_bins if b["count"] >= 20]
ry = [b["avg_acc"] for b in raw_bins if b["count"] >= 20]
tx = [b["avg_conf"] for b in ts_bins if b["count"] >= 20]
ty = [b["avg_acc"] for b in ts_bins if b["count"] >= 20]

ax1.fill_between(rx, ry, rx, color=RED, alpha=0.14, zorder=2)
ax1.plot(rx, ry, "o-", color=RED, linewidth=2.8, markersize=7,
         label=f"Raw Softmax (ECE {R['calibration']['raw_softmax']['ece']*100:.1f}%)", zorder=4)
ax1.plot(tx, ty, "s-", color=CYAN, linewidth=2.8, markersize=7,
         label=f"Temp Scaled T={R['calibration']['temperature_T']:.2f} (ECE {R['calibration']['temp_scaled']['ece']*100:.1f}%)", zorder=5)

ax1.annotate("Raw ≥95% conf\n99.0% → 91.7% acc",
             xy=(0.985, 0.917), xytext=(0.48, 0.69),
             color=TEXT, fontsize=10.5, fontweight="bold",
             bbox=dict(boxstyle="round,pad=0.35", fc="#2A121F", ec=RED, lw=1.3),
             arrowprops=dict(arrowstyle="->", color=RED, lw=1.8))

ax1.set_xlim(0.05, 1.03)
ax1.set_ylim(0.05, 1.03)
ax1.set_xlabel("Predicted Confidence", color=TEXT, fontsize=12, fontweight="bold", labelpad=8)
ax1.set_ylabel("Actual Test Accuracy", color=TEXT, fontsize=12, fontweight="bold", labelpad=8)
ax1.set_title("1. Calibration Gap (Reliability Diagram)", color=TEXT, fontsize=13.5, fontweight="bold", pad=12, loc="left")
ax1.tick_params(colors=MUTED, labelsize=10.5)
ax1.grid(color=GRID, linestyle="-", linewidth=0.7, alpha=0.8)
ax1.legend(loc="upper left", frameon=True, facecolor="#0F172A", edgecolor=GRID, labelcolor=TEXT, fontsize=9.8)

# ---- PANEL B (Right): Target Coverage vs Actual Coverage ----
ax2 = fig.add_axes([0.555, 0.34, 0.405, 0.465], facecolor=PANEL)
for spine in ax2.spines.values():
    spine.set_color(GRID)
    spine.set_linewidth(1.2)

t90 = R["prediction_sets"]["target_90"]["id_test"]
t95 = R["prediction_sets"]["target_95"]["id_test"]

groups = ["90% Target\n(α = 0.10)", "95% Target\n(α = 0.05)"]
x = np.arange(len(groups))
w = 0.24

vals_naive = [t90["naive_raw_softmax"]["coverage"] * 100, t95["naive_raw_softmax"]["coverage"] * 100]
vals_lac = [t90["conformal_lac_ts"]["coverage"] * 100, t95["conformal_lac_ts"]["coverage"] * 100]
vals_aps = [t90["conformal_aps_ts"]["coverage"] * 100, t95["conformal_aps_ts"]["coverage"] * 100]

b1 = ax2.bar(x - w, vals_naive, w, color=RED, label="Naive Raw Softmax", zorder=3)
b2 = ax2.bar(x, vals_lac, w, color=CYAN, label="Split Conformal (LAC)", zorder=3)
b3 = ax2.bar(x + w, vals_aps, w, color=GREEN, label="Split Conformal (APS)", zorder=3)

ax2.plot([-0.42, 0.42], [90, 90], linestyle="--", color=AMBER, linewidth=2.0, zorder=4)
ax2.plot([0.58, 1.42], [95, 95], linestyle="--", color=AMBER, linewidth=2.0, zorder=4)
ax2.text(-0.40, 90.45, "90% SLA", color=AMBER, fontsize=9.8, fontweight="bold", ha="left")
ax2.text(0.60, 95.45, "95% SLA", color=AMBER, fontsize=9.8, fontweight="bold", ha="left")

for bars in (b1, b2, b3):
    for bar in bars:
        h = bar.get_height()
        ax2.text(bar.get_x() + bar.get_width() / 2, h + 0.45, f"{h:.1f}%",
                 ha="center", va="bottom", color=TEXT, fontsize=10.5, fontweight="bold")

ax2.set_xticks(x)
ax2.set_xticklabels(groups, color=TEXT, fontsize=11.5, fontweight="bold")
ax2.set_ylim(78, 101)
ax2.set_ylabel("Empirical Test Coverage (%)", color=TEXT, fontsize=12, fontweight="bold", labelpad=8)
ax2.set_title("2. SLA Coverage: Naive vs Conformal", color=TEXT, fontsize=13.5, fontweight="bold", pad=12, loc="left")
ax2.tick_params(axis="y", colors=MUTED, labelsize=10.5)
ax2.grid(axis="y", color=GRID, linestyle="-", linewidth=0.7, alpha=0.8)
ax2.legend(loc="lower right", frameon=True, facecolor="#0F172A", edgecolor=GRID, labelcolor=TEXT, fontsize=9.6)

# ---- BOTTOM STRIP: 3 Key Engineering Takeaways + Shift Limit ----
ax3 = fig.add_axes([0.05, 0.068, 0.91, 0.205], facecolor=BG)
ax3.set_xlim(-0.02, 1.02)
ax3.set_ylim(0, 1)
ax3.axis("off")

cards = [
    (0.00, 0.305, RED, "THE SILENT FAILURE",
     "Naive 95% raw softmax",
     "89.0% coverage (-6.0 pts)",
     "Overconfident logits break SLAs silently"),
    (0.347, 0.305, CYAN, "CONFORMAL AUTO-ROUTING",
     "LAC @ 95% target (T=1.68)",
     "95.5% cov · 96.3% size-1 acc",
     "Auto-ship size-1 sets; escalate size >1"),
    (0.695, 0.305, AMBER, "THE LIMIT: SHIFT BREAKS IT",
     "20-word truncated inputs",
     "LAC 91.8→83.9% | APS 90.2%",
     "APS set size 5.7→9.2 = free drift signal"),
]

for x0, width, accent, tag, line1, big, foot in cards:
    rect = FancyBboxPatch((x0, 0.08), width, 0.84,
                          boxstyle="round,pad=0.012,rounding_size=0.03",
                          facecolor="#131F38", edgecolor=accent, linewidth=1.8)
    ax3.add_patch(rect)
    ax3.text(x0 + 0.014, 0.82, tag, color=accent, fontsize=10.2, fontweight="bold", ha="left", va="top")
    ax3.text(x0 + 0.014, 0.62, line1, color=MUTED, fontsize=10.8, ha="left", va="top")
    ax3.text(x0 + 0.014, 0.42, big, color=TEXT, fontsize=11.8, fontweight="bold", ha="left", va="top")
    ax3.text(x0 + 0.014, 0.19, foot, color=MUTED, fontsize=9.6, ha="left", va="top")

# Footer
fig.text(0.05, 0.025,
         "Hafiz Haider Ali · github.com/Haider7800/ai-research-lab · Reproducible Python experiment (seed=42, 8-core CPU)",
         color=MUTED, fontsize=10.5, ha="left")

out_repo = os.path.join(HERE, "chart.png")
out_vis = "/workspace/linkedin-visuals/conformal-prediction-2026-12-19.png"
os.makedirs(os.path.dirname(out_vis), exist_ok=True)
fig.savefig(out_repo, dpi=100, facecolor=BG)
fig.savefig(out_vis, dpi=100, facecolor=BG)
print("Saved:", out_repo, "and", out_vis)
