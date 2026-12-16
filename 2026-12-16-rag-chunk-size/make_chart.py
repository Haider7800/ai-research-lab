import json, matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
R = json.load(open("results.json")); res = R["results"]
x = [r["chunk_words"] for r in res]; lab = [str(v) for v in x]
BG, FG, A, B, C = "#0d1117", "#e6edf3", "#ff7b29", "#39c5ff", "#8b949e"
fig = plt.figure(figsize=(10.8, 13.5), dpi=100, facecolor=BG)
fig.text(0.06, 0.945, "Your RAG chunk size is a trade-off", color=FG, fontsize=34, weight="bold")
fig.text(0.06, 0.912, "Hit@3 on 2,000 SQuAD v1.1 dev questions · CPU · real run", color=C, fontsize=19)
ax = fig.add_axes([0.1, 0.47, 0.84, 0.39], facecolor=BG)
ax.plot(lab, [r["bm25_hit"] for r in res], "-o", color=A, lw=4, ms=12, label="BM25 (keyword)")
ax.plot(lab, [r["dense_hit"] for r in res], "-o", color=B, lw=4, ms=12, label="Dense (all-MiniLM-L6-v2)")
for i, r in enumerate(res):
    ax.annotate(f'{r["bm25_hit"]}%', (i, r["bm25_hit"]), xytext=(0, 14), textcoords="offset points", ha="center", color=A, fontsize=17, weight="bold")
    ax.annotate(f'{r["dense_hit"]}%', (i, r["dense_hit"]), xytext=(0, -30), textcoords="offset points", ha="center", color=B, fontsize=17, weight="bold")
ax.set_ylim(55, 100); ax.set_ylabel("Answer in top-3 chunks (%)", color=FG, fontsize=18)
ax.set_xlabel("Chunk size (words)", color=FG, fontsize=18)
ax.legend(facecolor=BG, edgecolor=C, labelcolor=FG, fontsize=17, loc="upper left")
ax2 = fig.add_axes([0.1, 0.1, 0.84, 0.27], facecolor=BG)
bars = ax2.bar(lab, [r["avg_context_words"] for r in res], color=C)
for b, r in zip(bars, res):
    ax2.text(b.get_x() + b.get_width()/2, b.get_height() + 25, f'{int(round(r["avg_context_words"]))}', ha="center", color=FG, fontsize=17, weight="bold")
ax2.set_ylim(0, 1750); ax2.set_ylabel("Words sent to LLM (top-3)", color=FG, fontsize=18); ax2.set_xlabel("Chunk size (words)", color=FG, fontsize=18)
for a in (ax, ax2):
    a.tick_params(colors=FG, labelsize=16)
    for s in a.spines.values(): s.set_color(C)
fig.text(0.06, 0.035, "Dense drops past 128 words: MiniLM reads only 256 tokens", color=A, fontsize=18, weight="bold")
fig.savefig("chart.png", facecolor=BG)
