# Stop Trusting Raw Softmax Thresholds: Temperature Scaling & Split Conformal Prediction

## Problem
Production ML systems routinely threshold raw softmax probabilities (for example, `if max(p) >= 0.95: auto_approve()`) assuming 95% confidence means a 5% error rate. Modern neural networks are systematically overconfident, so naive probability thresholds silently violate accuracy SLAs.

This experiment measures:
1. How badly raw softmax probabilities lie on a 20-class text-routing task (20 Newsgroups).
2. How much post-hoc **Temperature Scaling** (1 scalar parameter, zero retraining) reduces Expected Calibration Error (ECE).
3. Whether **Split Conformal Prediction (LAC and APS)** hits target 90% and 95% coverage guarantees where naive cumulative softmax fails.
4. What happens when **distribution shift** breaks exchangeability (truncating test documents to 20 words).

## Papers & Sources
- Guo, Pleiss, Sun, Weinberger (2017) — *On Calibration of Modern Neural Networks* (ICML 2017): https://arxiv.org/abs/1706.04599
- Romano, Sesia, Candès (2020) — *Classification with Valid and Adaptive Coverage* (NeurIPS 2020, APS): https://arxiv.org/abs/2006.02544
- Angelopoulos & Bates (2021) — *A Gentle Introduction to Conformal Prediction and Distribution-Free Uncertainty Quantification*: https://arxiv.org/abs/2107.07511

## Exact Setup
- **Dataset**: `20 Newsgroups` (`remove=("headers", "footers", "quotes")`, downloaded automatically by `scikit-learn`), 20 classes.
- **Splits**: 11,314 train / 2,259 stratified calibration / 5,273 held-out test (`seed=42`).
- **Model**: `TfidfVectorizer(max_features=8000, sublinear_tf=True, ngram_range=(1, 2), min_df=2)` + `MLPClassifier(hidden_layer_sizes=(128,), activation="relu", alpha=1e-4, batch_size=128, max_iter=20, random_state=42)`.
- **Hardware**: 8-core x86_64 Linux CPU (42.16s training, 47.46s total runtime).

## How to Run
```bash
pip install -r requirements.txt
python experiment.py
python make_chart.py
```

## Measured Results (5,273 Held-Out Test Documents)

### 1. Calibration (Top-1 Accuracy = 63.93%)
| Method | Mean Confidence | 15-Bin ECE | NLL |
|--------|----------------|------------|-----|
| Raw Softmax | 76.22% | 12.32% | 1.3771 |
| Temperature Scaling (`T = 1.678`) | 62.34% | **3.56%** | **1.2309** |

- On the **40.9% of test predictions** (2,158 / 5,273) where raw softmax claimed **≥ 95% confidence** (mean stated confidence **99.04%**), actual accuracy was **91.71%** (8.29% error vs 0.96% claimed — over 8× higher error than stated).

### 2. Prediction Sets: Naive Cumulative Softmax vs Split Conformal (In-Distribution)
| Target SLA | Method | Coverage | Avg Set Size | Auto-Routed (Size 1) | Size-1 Accuracy |
|------------|--------|----------|--------------|----------------------|-----------------|
| 90% (`α=0.10`) | Naive Raw Softmax | 84.68% (FAIL) | 3.04 | 48.2% | 89.3% |
| 90% (`α=0.10`) | Split Conformal LAC (TS) | **91.75%** (PASS) | 4.45 | 25.3% | **94.8%** |
| 90% (`α=0.10`) | Split Conformal APS (TS) | **93.31%** (PASS) | 5.74 | 29.0% | 93.3% |
| 95% (`α=0.05`) | Naive Raw Softmax | 89.02% (FAIL) | 3.92 | 40.9% | 91.7% |
| 95% (`α=0.05`) | Split Conformal LAC (TS) | **95.54%** (PASS) | 6.48 | 18.1% | **96.3%** |
| 95% (`α=0.05`) | Split Conformal APS (TS) | **95.87%** (PASS) | 7.51 | 21.7% | 95.1% |

### 3. Distribution Shift Stress Test (Test Docs Truncated to First 20 Words, Top-1 Acc = 43.88%)
Using the original calibration quantiles (without recalibrating on shifted data):
| Target SLA | Method | Coverage | Avg Set Size |
|------------|--------|----------|--------------|
| 90% | Naive Raw Softmax | 75.78% | 4.63 |
| 90% | Split Conformal LAC (TS) | 83.94% | 6.34 |
| 90% | Split Conformal APS (TS) | **90.20%** | 9.21 (↑ from 5.74) |
| 95% | Naive Raw Softmax | 82.55% | 6.22 |
| 95% | Split Conformal LAC (TS) | 92.72% | 9.84 |
| 95% | Split Conformal APS (TS) | 94.03% | 11.28 (↑ from 7.51) |

![Calibration and Conformal Prediction Results](chart.png)

## Limits
- Split conformal coverage is **marginal** (averaged across the test distribution), not guaranteed per individual class without Mondrian/class-conditional calibration.
- The finite-sample guarantee assumes **exchangeability** between calibration and production traffic. As the 20-word truncation test shows, covariate shift degrades coverage — though monitoring average prediction set size provides an immediate, label-free drift signal.
- Only one model family (TF-IDF + 2-layer MLP) and one dataset (20 Newsgroups) were tested here; larger transformer classifiers show similar overconfidence patterns but different set-size efficiency.
