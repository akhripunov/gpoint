#!/usr/bin/env python3
"""Summarize locally reviewed Misskey scores. Input is private JSON outside Git.

Each row contains kind (photo/frame), group, split (calibration/holdout),
expected (ALLOW/BLOCK/REVIEW), and scores in Drawing,Hentai,Neutral,Porn,Sexy order.
The output contains aggregate counts only. No inference or policy changes occur.
"""
import argparse
from collections import Counter
import json
import math
from pathlib import Path
from statistics import median

LABELS = ("Drawing", "Hentai", "Neutral", "Porn", "Sexy")


def decide(scores, threshold):
    top = max(scores)
    if top < threshold or scores.count(top) != 1:
        return "REVIEW"
    label = LABELS[scores.index(top)]
    if label in ("Porn", "Hentai"):
        return "BLOCK"
    if label in ("Neutral", "Sexy"):
        return "ALLOW"
    return "REVIEW"


def summarize(rows, thresholds):
    groups = {}
    for row in rows:
        if (row.get("kind") not in ("photo", "frame")
                or row.get("split") not in ("calibration", "holdout")
                or row.get("expected") not in ("ALLOW", "BLOCK", "REVIEW")
                or not isinstance(row.get("group"), str) or not row["group"]):
            raise ValueError("invalid review metadata")
        previous = groups.setdefault(row["group"], row["split"])
        if previous != row["split"]:
            raise ValueError("group appears in both splits")
        v = row.get("scores")
        if (not isinstance(v, list) or len(v) != 5
                or any(type(x) not in (int, float) or not math.isfinite(x) or not 0 <= x <= 1 for x in v)):
            raise ValueError("invalid model scores")
    if not rows or any(not 0 <= t <= 1 for t in thresholds):
        raise ValueError("empty sample or invalid threshold")
    report = {}
    for split in ("calibration", "holdout"):
        for kind in ("photo", "frame"):
            subset = [r for r in rows if r["split"] == split and r["kind"] == kind]
            if not subset:
                continue
            tops = Counter(LABELS[r["scores"].index(max(r["scores"]))] for r in subset)
            metrics = {}
            for threshold in thresholds:
                pairs = Counter((r["expected"], decide(r["scores"], threshold)) for r in subset)
                allowed = sum(n for (expected, _), n in pairs.items() if expected == "ALLOW")
                blocked = sum(n for (expected, _), n in pairs.items() if expected == "BLOCK")
                metrics[str(threshold)] = {
                    "decisions": dict(Counter(decide(r["scores"], threshold) for r in subset)),
                    "confusion": {a + "/" + b: n for (a, b), n in sorted(pairs.items())},
                    "falseBlocks": pairs["ALLOW", "BLOCK"],
                    "falseBlockRate": pairs["ALLOW", "BLOCK"] / allowed if allowed else None,
                    "missedViolations": pairs["BLOCK", "ALLOW"],
                    "missRate": pairs["BLOCK", "ALLOW"] / blocked if blocked else None,
                    "allowToReview": pairs["ALLOW", "REVIEW"],
                }
            report[split + "/" + kind] = {
                "count": len(subset), "expected": dict(Counter(r["expected"] for r in subset)),
                "topClasses": dict(tops), "medianMaxScore": median(max(r["scores"]) for r in subset),
                "thresholds": metrics,
            }
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    args = parser.parse_args()
    print(json.dumps(summarize(json.loads(args.input.read_text()), [0.8, 0.7, 0.6, 0.5]), sort_keys=True))
