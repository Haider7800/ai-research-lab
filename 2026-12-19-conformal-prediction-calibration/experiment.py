"""
Split Conformal Prediction & Temperature Scaling vs Naive Softmax Thresholding
on 20-Class Real-World Text Routing (20 Newsgroups).

Papers:
- Guo et al. (2017), On Calibration of Modern Neural Networks (arXiv:1706.04599)
- Romano, Sesia, Candes (2020), Classification with Valid and Adaptive Coverage (arXiv:2006.02544)
- Angelopoulos & Bates (2021), A Gentle Introduction to Conformal Prediction (arXiv:2107.07511)
"""

import json
import os
import platform
import time
import numpy as np
from scipy.optimize import minimize_scalar
from scipy.special import softmax
from sklearn.datasets import fetch_20newsgroups
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.model_selection import train_test_split
from sklearn.neural_network import MLPClassifier


SEED = 42


def get_logits_mlp(clf: MLPClassifier, X) -> np.ndarray:
    """Compute pre-softmax logits from a trained sklearn MLPClassifier."""
    A = X
    for i in range(len(clf.coefs_) - 1):
        A = A @ clf.coefs_[i] + clf.intercepts_[i]
        if clf.activation == "relu":
            A = np.maximum(A, 0.0)
        elif clf.activation == "tanh":
            A = np.tanh(A)
        elif clf.activation == "logistic":
            A = 1.0 / (1.0 + np.exp(-A))
    logits = A @ clf.coefs_[-1] + clf.intercepts_[-1]
    return np.asarray(logits, dtype=np.float64)


def nll_loss(probs: np.ndarray, y: np.ndarray) -> float:
    eps = 1e-12
    p_true = np.clip(probs[np.arange(len(y)), y], eps, 1.0)
    return float(-np.mean(np.log(p_true)))


def expected_calibration_error(probs: np.ndarray, y: np.ndarray, n_bins: int = 15) -> dict:
    conf = probs.max(axis=1)
    preds = probs.argmax(axis=1)
    acc = (preds == y).astype(np.float64)

    bin_edges = np.linspace(0.0, 1.0, n_bins + 1)
    ece = 0.0
    bins_out = []
    n = len(y)
    for i in range(n_bins):
        lo, hi = bin_edges[i], bin_edges[i + 1]
        mask = (conf > lo) & (conf <= hi) if i > 0 else (conf >= lo) & (conf <= hi)
        cnt = int(mask.sum())
        if cnt > 0:
            avg_conf = float(conf[mask].mean())
            avg_acc = float(acc[mask].mean())
            ece += (cnt / n) * abs(avg_acc - avg_conf)
            bins_out.append({
                "bin_lo": round(float(lo), 4),
                "bin_hi": round(float(hi), 4),
                "count": cnt,
                "avg_conf": round(avg_conf, 4),
                "avg_acc": round(avg_acc, 4),
            })
    return {
        "ece": round(float(ece), 4),
        "mean_conf": round(float(conf.mean()), 4),
        "accuracy": round(float(acc.mean()), 4),
        "bins": bins_out,
    }


def fit_temperature(logits_cal: np.ndarray, y_cal: np.ndarray) -> float:
    def obj(t):
        probs = softmax(logits_cal / t, axis=1)
        return nll_loss(probs, y_cal)

    res = minimize_scalar(obj, bounds=(0.1, 20.0), method="bounded")
    return float(res.x)


def naive_cumulative_sets(probs: np.ndarray, target: float) -> list[np.ndarray]:
    """Take highest-probability classes until cumulative probability >= target."""
    order = np.argsort(-probs, axis=1)
    sorted_p = np.take_along_axis(probs, order, axis=1)
    cumsum = np.cumsum(sorted_p, axis=1)
    sets = []
    for i in range(len(probs)):
        # First index where cumsum >= target
        idx = int(np.searchsorted(cumsum[i], target, side="left"))
        idx = min(idx, probs.shape[1] - 1)
        sets.append(order[i, : idx + 1])
    return sets


def conformal_lac(probs_cal: np.ndarray, y_cal: np.ndarray, probs_test: np.ndarray, alpha: float):
    """Split Conformal Prediction (LAC): score s(x,y) = 1 - p(y|x)."""
    n = len(y_cal)
    scores_cal = 1.0 - probs_cal[np.arange(n), y_cal]
    q_level = min(np.ceil((n + 1) * (1.0 - alpha)) / n, 1.0)
    q_hat = float(np.quantile(scores_cal, q_level, method="higher"))

    # Prediction set: {y : 1 - p(y|x) <= q_hat} == {y : p(y|x) >= 1 - q_hat}
    thresh = 1.0 - q_hat
    sets = []
    for i in range(len(probs_test)):
        chosen = np.where(probs_test[i] >= thresh)[0]
        if len(chosen) == 0:
            chosen = np.array([int(np.argmax(probs_test[i]))])
        sets.append(chosen)
    return q_hat, sets


def conformal_aps(probs_cal: np.ndarray, y_cal: np.ndarray, probs_test: np.ndarray, alpha: float, rng: np.random.Generator):
    """Adaptive Prediction Sets (Romano et al., NeurIPS 2020) with randomized tie-breaking."""
    n = len(y_cal)
    order_cal = np.argsort(-probs_cal, axis=1)
    sorted_cal = np.take_along_axis(probs_cal, order_cal, axis=1)
    cumsum_cal = np.cumsum(sorted_cal, axis=1)

    u_cal = rng.uniform(0.0, 1.0, size=n)
    scores_cal = np.empty(n, dtype=np.float64)
    for i in range(n):
        rank = int(np.where(order_cal[i] == y_cal[i])[0][0])
        prev_mass = cumsum_cal[i, rank - 1] if rank > 0 else 0.0
        scores_cal[i] = prev_mass + u_cal[i] * sorted_cal[i, rank]

    q_level = min(np.ceil((n + 1) * (1.0 - alpha)) / n, 1.0)
    q_hat = float(np.quantile(scores_cal, q_level, method="higher"))

    order_test = np.argsort(-probs_test, axis=1)
    sorted_test = np.take_along_axis(probs_test, order_test, axis=1)
    cumsum_test = np.cumsum(sorted_test, axis=1)
    u_test = rng.uniform(0.0, 1.0, size=len(probs_test))

    sets = []
    for i in range(len(probs_test)):
        # Include rank k while prev_mass + u * p_k <= q_hat (or include first class reaching q_hat)
        prev = np.concatenate(([0.0], cumsum_test[i, :-1]))
        scores_i = prev + u_test[i] * sorted_test[i]
        included = np.where(scores_i <= q_hat)[0]
        if len(included) == 0:
            sets.append(order_test[i, :1])
        else:
            k = int(included[-1])
            sets.append(order_test[i, : k + 1])
    return q_hat, sets


def eval_sets(sets: list[np.ndarray], y: np.ndarray) -> dict:
    covered = np.array([y[i] in sets[i] for i in range(len(y))], dtype=np.float64)
    sizes = np.array([len(s) for s in sets], dtype=np.float64)
    singleton_mask = sizes == 1
    singleton_rate = float(singleton_mask.mean())
    singleton_acc = float(covered[singleton_mask].mean()) if singleton_mask.any() else 0.0
    escalated_coverage = float(covered[~singleton_mask].mean()) if (~singleton_mask).any() else 0.0
    return {
        "coverage": round(float(covered.mean()), 4),
        "avg_set_size": round(float(sizes.mean()), 3),
        "median_set_size": round(float(np.median(sizes)), 1),
        "singleton_rate": round(singleton_rate, 4),
        "singleton_acc": round(singleton_acc, 4),
        "escalated_rate": round(1.0 - singleton_rate, 4),
        "escalated_coverage": round(escalated_coverage, 4),
    }


def truncate_text(texts: list[str], max_words: int) -> list[str]:
    return [" ".join(t.split()[:max_words]) for t in texts]


def main():
    t0 = time.time()
    rng = np.random.default_rng(SEED)

    print("Loading 20 Newsgroups (headers/footers/quotes stripped)...")
    train_data = fetch_20newsgroups(subset="train", remove=("headers", "footers", "quotes"))
    test_data = fetch_20newsgroups(subset="test", remove=("headers", "footers", "quotes"))

    X_cal_txt, X_test_txt, y_cal, y_test = train_test_split(
        test_data.data,
        test_data.target,
        test_size=0.70,
        stratify=test_data.target,
        random_state=SEED,
    )

    print(f"Split sizes: train={len(train_data.data)}, cal={len(X_cal_txt)}, test={len(X_test_txt)}")

    vec = TfidfVectorizer(max_features=8000, sublinear_tf=True, ngram_range=(1, 2), min_df=2)
    X_train = vec.fit_transform(train_data.data)
    X_cal = vec.transform(X_cal_txt)
    X_test = vec.transform(X_test_txt)
    X_shift = vec.transform(truncate_text(X_test_txt, max_words=20))

    print("Training MLPClassifier(hidden_layer_sizes=(128,), max_iter=20)...")
    t_train = time.time()
    clf = MLPClassifier(
        hidden_layer_sizes=(256,),
        activation="relu",
        alpha=1e-4,
        batch_size=128,
        learning_rate_init=1e-3,
        max_iter=20,
        early_stopping=False,
        random_state=SEED,
    )
    clf.fit(X_train, train_data.target)
    train_sec = round(time.time() - t_train, 2)
    print(f"Trained in {train_sec}s (n_iter={clf.n_iter_})")

    logits_cal = get_logits_mlp(clf, X_cal)
    logits_test = get_logits_mlp(clf, X_test)
    logits_shift = get_logits_mlp(clf, X_shift)

    probs_cal_raw = softmax(logits_cal, axis=1)
    probs_test_raw = softmax(logits_test, axis=1)
    probs_shift_raw = softmax(logits_shift, axis=1)

    T = fit_temperature(logits_cal, y_cal)
    probs_cal_ts = softmax(logits_cal / T, axis=1)
    probs_test_ts = softmax(logits_test / T, axis=1)
    probs_shift_ts = softmax(logits_shift / T, axis=1)

    raw_cal_metrics = expected_calibration_error(probs_test_raw, y_test)
    ts_cal_metrics = expected_calibration_error(probs_test_ts, y_test)
    raw_nll = round(nll_loss(probs_test_raw, y_test), 4)
    ts_nll = round(nll_loss(probs_test_ts, y_test), 4)

    # High-confidence bucket check: when raw softmax >= 0.90, what is actual accuracy?
    conf_raw = probs_test_raw.max(axis=1)
    pred_raw = probs_test_raw.argmax(axis=1)
    hi90_mask = conf_raw >= 0.90
    hi95_mask = conf_raw >= 0.95
    hi90_stats = {
        "fraction": round(float(hi90_mask.mean()), 4),
        "count": int(hi90_mask.sum()),
        "mean_conf": round(float(conf_raw[hi90_mask].mean()), 4),
        "actual_acc": round(float((pred_raw[hi90_mask] == y_test[hi90_mask]).mean()), 4),
    }
    hi95_stats = {
        "fraction": round(float(hi95_mask.mean()), 4),
        "count": int(hi95_mask.sum()),
        "mean_conf": round(float(conf_raw[hi95_mask].mean()), 4),
        "actual_acc": round(float((pred_raw[hi95_mask] == y_test[hi95_mask]).mean()), 4),
    }

    # Evaluate prediction sets at alpha = 0.10 (90% target) and alpha = 0.05 (95% target)
    conformal_results = {}
    for target in (0.90, 0.95):
        alpha = round(1.0 - target, 4)
        key = f"target_{int(target * 100)}"
        naive_raw_sets = naive_cumulative_sets(probs_test_raw, target)
        naive_ts_sets = naive_cumulative_sets(probs_test_ts, target)
        q_lac_raw, lac_raw_sets = conformal_lac(probs_cal_raw, y_cal, probs_test_raw, alpha)
        q_lac_ts, lac_ts_sets = conformal_lac(probs_cal_ts, y_cal, probs_test_ts, alpha)
        q_aps_ts, aps_ts_sets = conformal_aps(probs_cal_ts, y_cal, probs_test_ts, alpha, rng)

        # Shift stress test (truncated 20-word docs, using original cal quantiles!)
        _, lac_ts_shift_sets = conformal_lac(probs_cal_ts, y_cal, probs_shift_ts, alpha)
        _, aps_ts_shift_sets = conformal_aps(probs_cal_ts, y_cal, probs_shift_ts, alpha, rng)
        naive_raw_shift_sets = naive_cumulative_sets(probs_shift_raw, target)

        conformal_results[key] = {
            "target_coverage": target,
            "id_test": {
                "naive_raw_softmax": eval_sets(naive_raw_sets, y_test),
                "naive_temp_scaled": eval_sets(naive_ts_sets, y_test),
                "conformal_lac_raw": {"q_hat": round(q_lac_raw, 4), **eval_sets(lac_raw_sets, y_test)},
                "conformal_lac_ts": {"q_hat": round(q_lac_ts, 4), **eval_sets(lac_ts_sets, y_test)},
                "conformal_aps_ts": {"q_hat": round(q_aps_ts, 4), **eval_sets(aps_ts_sets, y_test)},
            },
            "shifted_20w_test": {
                "naive_raw_softmax": eval_sets(naive_raw_shift_sets, y_test),
                "conformal_lac_ts": eval_sets(lac_ts_shift_sets, y_test),
                "conformal_aps_ts": eval_sets(aps_ts_shift_sets, y_test),
            },
        }

    shift_acc = round(float((probs_shift_raw.argmax(axis=1) == y_test).mean()), 4)

    results = {
        "setup": {
            "dataset": "20 Newsgroups (headers/footers/quotes removed)",
            "n_classes": 20,
            "n_train": len(train_data.data),
            "n_cal": len(X_cal_txt),
            "n_test": len(X_test_txt),
            "model": "TF-IDF (8k, 1-2 ngrams) + MLPClassifier(128, ReLU, 20 epochs)",
            "seed": SEED,
            "cpu_count": os.cpu_count(),
            "platform": platform.platform(),
            "train_sec": train_sec,
            "total_sec": round(time.time() - t0, 2),
        },
        "calibration": {
            "temperature_T": round(T, 4),
            "raw_softmax": {**raw_cal_metrics, "nll": raw_nll},
            "temp_scaled": {**ts_cal_metrics, "nll": ts_nll},
            "raw_conf_ge_90": hi90_stats,
            "raw_conf_ge_95": hi95_stats,
            "shifted_20w_top1_acc": shift_acc,
        },
        "prediction_sets": conformal_results,
    }

    out_path = os.path.join(os.path.dirname(__file__), "results.json")
    with open(out_path, "w") as f:
        json.dump(results, f, indent=2)

    print("\n=== SUMMARY ===")
    print(f"Top-1 Acc (ID): {raw_cal_metrics['accuracy']*100:.2f}% | (Shifted 20w): {shift_acc*100:.2f}%")
    print(f"Raw Softmax: mean_conf={raw_cal_metrics['mean_conf']*100:.2f}%, ECE={raw_cal_metrics['ece']*100:.2f}%, NLL={raw_nll}")
    print(f"Temp Scaled (T={T:.3f}): mean_conf={ts_cal_metrics['mean_conf']*100:.2f}%, ECE={ts_cal_metrics['ece']*100:.2f}%, NLL={ts_nll}")
    print(f"Raw >=90% conf bucket ({hi90_stats['count']}/{len(y_test)} = {hi90_stats['fraction']*100:.1f}%): mean_conf={hi90_stats['mean_conf']*100:.2f}%, ACTUAL acc={hi90_stats['actual_acc']*100:.2f}%")
    print(f"Raw >=95% conf bucket ({hi95_stats['count']}/{len(y_test)} = {hi95_stats['fraction']*100:.1f}%): mean_conf={hi95_stats['mean_conf']*100:.2f}%, ACTUAL acc={hi95_stats['actual_acc']*100:.2f}%")
    for k, v in conformal_results.items():
        print(f"\n--- {k} (ID test) ---")
        for m, stats in v["id_test"].items():
            print(f"  {m:20s}: cov={stats['coverage']*100:5.2f}% | avg_size={stats['avg_set_size']:5.2f} | auto(1)={stats['singleton_rate']*100:5.1f}% (acc {stats['singleton_acc']*100:5.1f}%)")
        print(f"--- {k} (Shifted 20w test) ---")
        for m, stats in v["shifted_20w_test"].items():
            print(f"  {m:20s}: cov={stats['coverage']*100:5.2f}% | avg_size={stats['avg_set_size']:5.2f} | auto(1)={stats['singleton_rate']*100:5.1f}%")


if __name__ == "__main__":
    main()
