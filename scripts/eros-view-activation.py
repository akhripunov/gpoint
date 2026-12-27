#!/usr/bin/env python3
"""Initialize the native view cursor before the first enabled config is installed."""
import hashlib
import re
import stat
import subprocess
import sys
import tomllib
from pathlib import Path

CURRENT = Path("/opt/gpoint/env/eros-production-model-config.toml")
ENGINE_CONFIG = "/etc/eros-engine/model_config.toml"
ENGINE_ENV = "/opt/gpoint/env/eros-engine.env"
CURSOR_SUCCESS = re.compile(r"cursor set to now for [0-9]+ users")


class CursorCommandError(RuntimeError):
    """Only fixed categories and the process exit code may enter release logs."""


def verify_cursor_result(result):
    if result.returncode != 0:
        raise CursorCommandError(f"native_skip_history_failed exit_code={result.returncode}")
    # Eros v3.4's tracing subscriber emits config-load INFO to stdout before
    # the CLI's final println. The terminal success line is the contract.
    lines = result.stdout.rstrip().splitlines()
    markers = [line for line in lines if CURSOR_SUCCESS.fullmatch(line)]
    if not lines or len(markers) != 1 or lines[-1] != markers[0]:
        raise CursorCommandError("native_skip_history_failed invalid_success_marker")


def has_views(config):
    return "view_extraction" in config.get("tasks", {})


def needs_initialization(previous, candidate):
    return has_views(candidate) and not has_views(previous)


def protected_config(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o077:
        raise ValueError("unprotected_config")
    return path.read_bytes()


def initialize(stage, expected, image, run=subprocess.run):
    if not re.fullmatch(r"/opt/gpoint/env/\.eros-model-config-[0-9]+-[0-9]+", str(stage)):
        raise ValueError("invalid_stage")
    if not re.fullmatch(r"[0-9a-f]{64}", expected):
        raise ValueError("invalid_config_digest")
    if not re.fullmatch(r"ghcr\.io/akhripunov/gpoint-eros@sha256:[0-9a-f]{64}", image):
        raise ValueError("invalid_image_digest")
    content = protected_config(stage)
    if hashlib.sha256(content).hexdigest() != expected:
        raise ValueError("config_digest_mismatch")
    candidate = tomllib.loads(content.decode())
    if not has_views(candidate):
        return "DISABLED"
    previous = tomllib.loads(protected_config(CURRENT).decode())
    if not needs_initialization(previous, candidate):
        return "UNCHANGED"
    # This stock command only advances view cursors. It makes no model calls.
    result = run([
        "docker", "run", "--rm", "--network", "gpoint_eros_data",
        "--env-file", ENGINE_ENV, "--read-only", "--tmpfs", "/tmp",
        "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--volume", f"{stage}:{ENGINE_CONFIG}:ro", image,
        "backfill-views", "--skip-history",
    ], capture_output=True, text=True, timeout=600, check=False)
    verify_cursor_result(result)
    return "INITIALIZED"


if __name__ == "__main__":
    try:
        if len(sys.argv) != 4:
            raise ValueError("invalid_arguments")
        print("EROS_VIEW_CURSOR=" + initialize(Path(sys.argv[1]), sys.argv[2], sys.argv[3]))
    except CursorCommandError as error:
        # Defined above from a numeric exit code or a fixed category only.
        print("EROS_VIEW_CURSOR=FAIL reason=" + str(error), file=sys.stderr)
        sys.exit(1)
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        # Never print config contents, environment, subprocess output or DSNs.
        print("EROS_VIEW_CURSOR=FAIL reason=" + type(error).__name__, file=sys.stderr)
        sys.exit(1)
