# RAG chunk size: retrieval hit rate vs context cost

**Problem:** Most RAG pipelines pick a chunk size from a tutorial. Chunk size silently changes what the retriever can find and how many tokens you send to the LLM.

**Source / related research:** Bhat et al., *Rethinking Chunk Size for Long-Document Retrieval: A Multi-Dataset Analysis* (Fraunhofer IAIS), https://arxiv.org/abs/2505.21700 · all-MiniLM-L6-v2 model card ("input text longer than 256 word pieces is truncated"), https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2

## Setup (exact)
- Data: SQuAD v1.1 dev (downloaded by the script), 48 articles; each article's paragraphs concatenated, then split into fixed-size word chunks, no overlap
- Questions: 2000 random questions (seed 42)
- Retrievers: BM25 (`rank_bm25` BM25Okapi) and dense (`all-MiniLM-L6-v2`, cosine similarity)
- Metric: hit@3 = a gold answer string (lower-cased, punctuation-normalised) appears in at least one of the top-3 chunks
- Hardware: 8-core Intel Xeon CPU, no GPU. Full run took about 2 minutes.

## Run
```bash
pip install -r requirements.txt   # CPU torch: pip install torch==2.5.1 --index-url https://download.pytorch.org/whl/cpu
python experiment.py              # writes results.json
python make_chart.py              # writes chart.png
```

## Results (real run, 2026-12-16)
| Chunk size (words) | # chunks | BM25 hit@3 | Dense hit@3 | Avg words in top-3 (dense) |
|---|---|---|---|---|
| 32 | 7953 | 66.5% | 66.8% | 95.8 |
| 64 | 3989 | 77.8% | 75% | 191.4 |
| 128 | 2007 | 85.5% | 76.1% | 379.7 |
| 256 | 1016 | 89.8% | 74.2% | 752.1 |
| 512 | 519 | 92.9% | 67% | 1480.4 |

Dense query encoding: 1.11 ms/query (batched, CPU).

![chart](chart.png)

## Takeaways
- BM25 hit@3 rises with chunk size, but the context sent to the LLM grows ~15x (96 -> 1480 words).
- Dense retrieval peaks at 128 words and falls by 512: MiniLM truncates at 256 word pieces, so most of a long chunk is never embedded.

## Limits
- String-match hit@k is a proxy; larger chunks make a match more likely by chance.
- One dataset (short, factual answers), one embedder, no overlap, no semantic chunking, no reranker, no end-to-end LLM answer evaluation.
