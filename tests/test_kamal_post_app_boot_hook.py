"""Regression coverage for the Kamal post-app-boot network attachment hook.

`ssh` joins the remote command and its arguments with single spaces and no
quoting, so an empty argument disappears. Eros roles deliberately attach no
networks, which used to shift every later positional parameter and abort the
hook with `$6: unbound variable` after the container had already booted.
"""
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CANDIDATE = "a" * 40
APP_SOURCE = "b" * 40
VERSION = f"{APP_SOURCE}-42495781430-1"
HOST = "95.133.236.59"


def _run_hook(tmp_path, service, roles=""):
    app_source = APP_SOURCE if service == "gpoint-eros-pilot" else CANDIDATE
    version = f"{app_source}-42495781430-1"
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    args_file = tmp_path / "ssh-args"
    stdin_file = tmp_path / "ssh-stdin"
    fake = bin_dir / "ssh"
    fake.write_text(
        "#!/bin/sh\n"
        f"printf '%s\\n' \"$@\" >> '{args_file}'\n"
        f"cat >> '{stdin_file}'\n"
        "exit 0\n"
    )
    fake.chmod(0o755)
    key = tmp_path / "key"
    key.write_text("k")
    key.chmod(0o600)
    known = tmp_path / "known"
    known.write_text("h")
    env = {
        **os.environ,
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "GPOINT_KAMAL_SERVICE": service,
        "KAMAL_VERSION": version,
        "GPOINT_COMMIT_SHA": CANDIDATE,
        "GPOINT_APP_SOURCE_SHA": app_source,
        "GPOINT_KAMAL_OPERATION": "retained" if service == "gpoint-eros-pilot" else "candidate",
        "GPOINT_KAMAL_EXPECTED_SOURCE_SHA": app_source,
        "GPOINT_KAMAL_EXPECTED_VERSION": version,
        "KAMAL_HOSTS": HOST,
        "KAMAL_ROLES": roles,
        "GPOINT_SSH_KEY": str(key),
        "GPOINT_KNOWN_HOSTS_FILE": str(known),
        "GPOINT_KAMAL_TARGET_HOST": HOST,
    }
    result = subprocess.run(
        ["sh", str(ROOT / ".kamal/hooks/post-app-boot")],
        env=env, capture_output=True, text=True, input="",
    )
    args = args_file.read_text().splitlines() if args_file.exists() else []
    stdin = stdin_file.read_text() if stdin_file.exists() else ""
    return result, args, stdin


def test_eros_role_keeps_positional_arguments_when_no_network_is_attached(tmp_path):
    result, args, stdin = _run_hook(tmp_path, "gpoint-eros-pilot")
    assert result.returncode == 0, result.stderr
    assert args[-8:] == ["gpoint-eros-pilot", "engine", VERSION, "-", CANDIDATE, APP_SOURCE, "retained", APP_SOURCE]
    assert 'if [ "$networks" = "-" ]; then networks=""; fi' in stdin


def test_core_role_does_not_reconnect_retired_ollama_network(tmp_path):
    result, args, stdin = _run_hook(tmp_path, "gpoint-core", roles="api")
    assert result.returncode == 0, result.stderr
    assert args[-8:] == [
        "gpoint-core", "api", f"{CANDIDATE}-42495781430-1",
        "kamal:gpoint-core-api,gpoint_app:api,shared_internal:", CANDIDATE, CANDIDATE, "candidate", CANDIDATE,
    ]
    assert 'if [ "$networks" = "-" ]; then networks=""; fi' in stdin

def test_core_workers_share_private_detector_network():
    hook = (ROOT / ".kamal/hooks/post-app-boot").read_text()
    assert "gpoint-core:worker|gpoint-core:bot) networks='kamal:,gpoint_app:,shared_internal:'" in hook
