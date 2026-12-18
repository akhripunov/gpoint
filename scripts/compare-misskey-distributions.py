#!/usr/bin/env python3
"""Offline exploratory comparison only. Never changes production thresholds.

Input follows summarize-misskey-calibration.py. Scores are ordered
Drawing,Hentai,Neutral,Porn,Sexy. Labels and group splits must precede scoring.
"""
import argparse
from collections import Counter
import importlib.util
import json
import math
from pathlib import Path

spec = importlib.util.spec_from_file_location("baseline", Path(__file__).with_name("summarize-misskey-calibration.py"))
baseline = importlib.util.module_from_spec(spec)
spec.loader.exec_module(baseline)


def distribution_decision(scores, allow_min, forbidden_max, block_min):
    if (len(scores) != 5 or any(not math.isfinite(x) or not 0 <= x <= 1 for x in scores)
            or abs(sum(scores) - 1) > 0.001):
        return "REVIEW"
    drawing, hentai, neutral, porn, sexy = scores
    forbidden = hentai + porn
    allowed = neutral + sexy
    if forbidden >= block_min and forbidden > allowed and forbidden > drawing:
        return "BLOCK"
    if allowed >= allow_min and forbidden <= forbidden_max and allowed > drawing:
        return "ALLOW"
    return "REVIEW"


def compare(rows):
    # Validate labels, scores and group isolation with the existing evaluator.
    baseline.summarize(rows, [0.8])
    rules = {
        "baseline_0.8": lambda v: baseline.decide(v, .8),
        "allow90_forbidden05_block80": lambda v: distribution_decision(v, .90, .05, .80),
        "allow95_forbidden02_block80": lambda v: distribution_decision(v, .95, .02, .80),
        "allow85_forbidden10_block80": lambda v: distribution_decision(v, .85, .10, .80),
    }
    out = {}
    for split in ("calibration", "holdout"):
        for kind in ("photo", "frame"):
            subset = [r for r in rows if r["split"] == split and r["kind"] == kind]
            if not subset:
                continue
            out[split + "/" + kind] = {}
            for name, rule in rules.items():
                pairs = Counter((r["expected"], rule(r["scores"])) for r in subset)
                out[split + "/" + kind][name] = {
                    "decisions": dict(Counter(rule(r["scores"]) for r in subset)),
                    "confusion": {a + "/" + b: n for (a, b), n in sorted(pairs.items())},
                    "falseBlocks": pairs["ALLOW", "BLOCK"],
                    "unsafeAllows": pairs["BLOCK", "ALLOW"],
                    "unconfirmedAllows": pairs["REVIEW", "ALLOW"],
                }
    return out


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    args = parser.parse_args()
    print(json.dumps(compare(json.loads(args.input.read_text())), sort_keys=True))
