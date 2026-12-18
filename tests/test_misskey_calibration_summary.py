import importlib.util
from pathlib import Path
import pytest

spec = importlib.util.spec_from_file_location("summary", Path(__file__).resolve().parents[1] / "scripts/summarize-misskey-calibration.py")
summary = importlib.util.module_from_spec(spec)
spec.loader.exec_module(summary)


def test_threshold_and_taxonomy():
    assert summary.decide([.01, .01, .01, .01, .96], .8) == "ALLOW"
    assert summary.decide([0, 0, 0, .9, .1], .8) == "BLOCK"
    assert summary.decide([0, 0, .5, .5, 0], .5) == "REVIEW"
    assert summary.decide([.9, .1, 0, 0, 0], .8) == "REVIEW"


def test_group_leakage_and_unknown_scores_are_rejected():
    row = dict(kind="frame", group="video", split="calibration", expected="ALLOW", scores=[0, 0, .9, 0, .1])
    with pytest.raises(ValueError, match="both splits"):
        summary.summarize([row, {**row, "split": "holdout"}], [.8])
    with pytest.raises(ValueError, match="scores"):
        summary.summarize([{**row, "scores": [float("nan")] * 5}], [.8])
    report = summary.summarize([row], [.8])
    assert report["calibration/frame"]["thresholds"]["0.8"]["missRate"] is None
