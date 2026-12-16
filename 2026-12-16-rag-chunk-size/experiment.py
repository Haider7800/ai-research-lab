"""RAG chunk-size experiment: how chunk size changes retrieval hit rate vs context cost.
Data: SQuAD v1.1 dev (downloaded in code). Retrievers: BM25 (rank_bm25) and dense (all-MiniLM-L6-v2).
Hit@k = the gold answer string appears in at least one of the top-k retrieved chunks (CPU only)."""
import json, os, random, re, time, urllib.request
import numpy as np
from rank_bm25 import BM25Okapi
from sentence_transformers import SentenceTransformer

URL = "https://rajpurkar.github.io/SQuAD-explorer/dataset/dev-v1.1.json"
PATH = "dev-v1.1.json"
SIZES = [32, 64, 128, 256, 512]   # chunk size in words, no overlap
K = 3
N_Q = 2000
random.seed(42)

if not os.path.exists(PATH):
    urllib.request.urlretrieve(URL, PATH)
data = json.load(open(PATH))["data"]

docs, qs = [], []
for art in data:
    words = " ".join(p["context"] for p in art["paragraphs"]).split()
    docs.append(words)
    for p in art["paragraphs"]:
        for qa in p["qas"]:
            qs.append((qa["question"], [a["text"] for a in qa["answers"]]))
qs = random.sample(qs, N_Q)
tok = lambda s: re.findall(r"\w+", s.lower())
norm = lambda s: " ".join(tok(s))

model = SentenceTransformer("sentence-transformers/all-MiniLM-L6-v2", device="cpu")
t0 = time.perf_counter(); qemb = model.encode([q for q, _ in qs], batch_size=64, normalize_embeddings=True)
q_ms = (time.perf_counter() - t0) / len(qs) * 1000

results = []
for size in SIZES:
    chunks = [" ".join(w[i:i + size]) for w in docs for i in range(0, len(w), size)]
    nchunks = [norm(c) for c in chunks]
    bm25 = BM25Okapi([tok(c) for c in chunks])
    t0 = time.perf_counter(); cemb = model.encode(chunks, batch_size=64, normalize_embeddings=True); idx_s = time.perf_counter() - t0
    sims = qemb @ cemb.T
    hb = hd = 0; ctx_words = 0
    for qi, (q, ans) in enumerate(qs):
        na = [norm(a) for a in ans]
        top_b = np.argsort(-bm25.get_scores(tok(q)))[:K]
        top_d = np.argsort(-sims[qi])[:K]
        hb += any(a in nchunks[j] for j in top_b for a in na)
        hd += any(a in nchunks[j] for j in top_d for a in na)
        ctx_words += sum(len(chunks[j].split()) for j in top_d)
    r = dict(chunk_words=size, n_chunks=len(chunks), bm25_hit=round(100 * hb / N_Q, 1), dense_hit=round(100 * hd / N_Q, 1),
             avg_context_words=round(ctx_words / N_Q, 1), dense_index_s=round(idx_s, 1))
    print(r, flush=True); results.append(r)

json.dump({"setup": dict(dataset="SQuAD v1.1 dev", articles=len(docs), questions=N_Q, k=K, seed=42,
            dense_model="all-MiniLM-L6-v2", query_encode_ms=round(q_ms, 2)), "results": results}, open("results.json", "w"), indent=2)
print("query encode ms/query:", round(q_ms, 2))
