import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("comparison", Path(__file__).resolve().parents[1] / "scripts/compare-misskey-distributions.py")
comparison = importlib.util.module_from_spec(spec)
spec.loader.exec_module(comparison)


def test_distribution_comparison_is_conservative_on_invalid_or_ambiguous_scores():
    decide = comparison.distribution_decision
    assert decide([0, 0, .1, .01, .89], .9, .05, .8) == "ALLOW"
    assert decide([0, .4, .1, .45, .05], .9, .05, .8) == "BLOCK"
    assert decide([0, .2, .4, .2, .2], .9, .05, .8) == "REVIEW"
    assert decide([0, 0, 0, 0, .1], .9, .05, .8) == "REVIEW"
    assert decide([float("nan"), 0, 0, 0, 1], .9, .05, .8) == "REVIEW"


def test_comparison_rejects_group_leakage():
    row = dict(kind="frame", group="video", split="calibration", expected="ALLOW", scores=[0, 0, .9, 0, .1])
    import pytest
    with pytest.raises(ValueError, match="both splits"):
        comparison.compare([row, {**row, "split": "holdout"}])
