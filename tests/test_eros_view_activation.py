import ast
import hashlib
import importlib.util
import json
import re
import subprocess
import tomllib
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("view_activation", ROOT / "scripts/eros-view-activation.py")
ACTIVATION = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(ACTIVATION)
STAGE = Path("/opt/gpoint/env/.eros-model-config-123-1")
IMAGE = "ghcr.io/akhripunov/gpoint-eros@sha256:" + "a" * 64
ENABLED = b'[tasks.view_extraction]\nbatch_lines = 60\n'
DISABLED = b'[tasks.chat_companion]\nmodel = "test"\n'


class ViewActivationTests(unittest.TestCase):
    def test_disposable_worker_requires_source_and_native_profile_context(self):
        # Load just the deterministic fixture function, without starting its worker loop.
        source = (ROOT / "services/eros-engine/local-test-worker.py").read_text()
        function = next(node for node in ast.parse(source).body
                        if isinstance(node, ast.FunctionDef) and node.name == "deterministic_inference")
        namespace = {"json": json, "re": re}
        exec(compile(ast.Module(body=[function], type_ignores=[]), "local-test-worker.py", "exec"), namespace)
        infer = namespace["deterministic_inference"]

        def call(system, user, history=()):
            messages = [{"role": "system", "content": system}, *history, {"role": "user", "content": user}]
            return infer({"purpose": "eros_chat_completion", "request": {"messages": messages}})

        ops = json.loads(call("SYNTH_VIEW_EXTRACTION_RESULT", "[1] SYNTH_VIEW_SOURCE I prefer concise replies"))
        self.assertEqual(ops["ops"][0]["lines"], [1])
        self.assertEqual(json.loads(call("SYNTH_VIEW_EXTRACTION_RESULT", "unrelated")), {"ops": []})
        profile = "[user_profile]\n他的观念（用来理解他；不要复述，也不要为了迎合而附和）：\n- Prefers concise replies\n"
        self.assertEqual(call(profile, "SYNTH_VIEW_PROBE"), "SYNTH_VIEW_CONTEXT_CONFIRMED")
        self.assertEqual(call("[user_profile]\nempty", "SYNTH_VIEW_PROBE"), "SYNTH_VIEW_CONTEXT_MISSING")
        self.assertEqual(call(profile, "SYNTH_VIEW_PROBE", [{"role": "user", "content": "SYNTH_VIEW_SOURCE"}]),
                         "SYNTH_VIEW_CONTEXT_MISSING")

    def invoke(self, previous, candidate, run, digest=None):
        digest = digest or hashlib.sha256(candidate).hexdigest()
        with patch.object(ACTIVATION, "protected_config",
                          side_effect=lambda path: candidate if path == STAGE else previous):
            return ACTIVATION.initialize(STAGE, digest, IMAGE, run)

    def test_first_activation_uses_only_native_skip_history(self):
        run = Mock(return_value=subprocess.CompletedProcess([], 0, "cursor set to now for 12 users\n"))
        self.assertEqual(self.invoke(DISABLED, ENABLED, run), "INITIALIZED")
        command = run.call_args.args[0]
        self.assertEqual(command[-3:], [IMAGE, "backfill-views", "--skip-history"])
        self.assertIn("gpoint_eros_data", command)
        self.assertNotIn("--user", command)

    def test_disabled_and_already_enabled_do_not_move_cursors(self):
        run = Mock()
        self.assertEqual(self.invoke(ENABLED, DISABLED, run), "DISABLED")
        self.assertEqual(self.invoke(ENABLED, ENABLED, run), "UNCHANGED")
        run.assert_not_called()

    def test_native_config_logging_precedes_success_marker(self):
        # Eros v3.4 initializes tracing to stdout and logs the config load.
        output = ('2026-12-27T09:32:20Z INFO eros_engine_llm::model_config: '
                  'model_config: loaded path=/etc/eros-engine/model_config.toml\n'
                  'cursor set to now for 12 users\n')
        run = Mock(return_value=subprocess.CompletedProcess([], 0, output, ''))
        self.assertEqual(self.invoke(DISABLED, ENABLED, run), 'INITIALIZED')

    def test_native_result_must_have_one_terminal_success_marker_and_zero_exit(self):
        cases = [(1, 'cursor set to now for 12 users\n'),
                 (0, 'model_config: loaded\n'),
                 (0, 'cursor set to now for 12 users\nerror after cursor\n'),
                 (0, 'cursor set to now for 12 users\ncursor set to now for 12 users\n')]
        for code, output in cases:
            with self.subTest(code=code, output=output):
                run = Mock(return_value=subprocess.CompletedProcess([], code, output, ''))
                with self.assertRaisesRegex(RuntimeError, 'native_skip_history_failed'):
                    self.invoke(DISABLED, ENABLED, run)

    def test_invalid_identity_and_failed_command_stop(self):
        run = Mock()
        with self.assertRaisesRegex(ValueError, "config_digest_mismatch"):
            self.invoke(DISABLED, ENABLED, run, "0" * 64)
        with self.assertRaisesRegex(ValueError, "invalid_image_digest"):
            ACTIVATION.initialize(STAGE, "0" * 64, "mutable:latest", run)
        run.assert_not_called()
        run.return_value = subprocess.CompletedProcess([], 1, "")
        with self.assertRaisesRegex(RuntimeError, "native_skip_history_failed"):
            self.invoke(DISABLED, ENABLED, run)

    def test_production_config_and_release_order(self):
        config = tomllib.loads((ROOT / "services/eros-engine/eros-production-model-config.toml").read_text())
        task = config["tasks"]["view_extraction"]
        self.assertEqual(task["model"], "deepseek/deepseek-v4-flash-0731")
        self.assertEqual(task["fallback"], [])
        self.assertEqual(task["batch_lines"], 60)
        self.assertEqual(task["idle_min_lines"], 20)
        self.assertIn("explicitly states", task["filter_prompt"])
        self.assertIn("Do not record or infer sensitive", task["filter_prompt"])
        fixture = tomllib.loads((ROOT / "services/eros-engine/test-model-config.toml").read_text())
        fixture_task = fixture["tasks"]["view_extraction"]
        self.assertEqual(fixture_task["model"], "gpoint-codex@gpoint")
        for key in ("batch_lines", "statement_max_chars", "scenes_per_persona", "mid_from", "high_from",
                    "high_strong_share", "stated_floor", "max_views", "context_chars", "idle_secs",
                    "idle_min_lines", "prompt_chars"):
            self.assertEqual(fixture_task[key], task[key], key)
        workflow = (ROOT / ".github/workflows/gpoint-release.yml").read_text()
        apply = workflow.index("EROS_DATABASE_LIFECYCLE=PASS")
        initialize = workflow.index("< scripts/eros-view-activation.py")
        install = workflow.index("REMOTE_MODEL_CONFIG'", initialize)
        self.assertLess(apply, initialize)
        self.assertLess(initialize, install)


if __name__ == "__main__":
    unittest.main()
