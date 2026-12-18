import copy
import importlib.util
import json
from pathlib import Path
import subprocess

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("misskey", ROOT / "scripts/verify-misskey-accessory.py")
misskey = importlib.util.module_from_spec(spec)
spec.loader.exec_module(misskey)


def valid():
    return ({"Config": {"Image": misskey.IMAGE, "User": "node", "Labels": {"service": misskey.NAME}},
             "State": {"Running": True, "Health": {"Status": "healthy"}},
             "HostConfig": {"RestartPolicy": {"Name": "unless-stopped"}, "ReadonlyRootfs": True,
                            "CapDrop": ["ALL"], "Memory": 2 * 1024**3, "NanoCpus": 10**9,
                            "PidsLimit": 128, "SecurityOpt": ["no-new-privileges:true"]},
             "NetworkSettings": {"Networks": {"kamal": {}}},
             "Mounts": [{"Destination": "/config/config.mjs", "RW": False}]},
            {"Os": "linux", "Architecture": "amd64", "RepoDigests": [misskey.IMAGE],
             "Config": {"Labels": {"org.opencontainers.image.revision": misskey.REVISION}}})


def test_private_accessory_identity_and_limits():
    misskey.validate(*valid())


@pytest.mark.parametrize("section,key,value", [
    ("State", "Running", False), ("State", "Health", {"Status": "unhealthy"}),
    ("HostConfig", "PortBindings", {"3009/tcp": [{"HostPort": "3009"}]}),
    ("HostConfig", "PublishAllPorts", True), ("HostConfig", "Memory", 0),
    ("HostConfig", "NanoCpus", 0), ("HostConfig", "CapDrop", []),
    ("HostConfig", "ReadonlyRootfs", False), ("HostConfig", "RestartPolicy", {"Name": "no"}),
    ("NetworkSettings", "Networks", {"kamal": {}, "public": {}}),
    ("Config", "Image", "ghcr.io/misskey-dev/sensitive-detector:latest"),
    ("Config", "Labels", {"service": "other"}),
    ("Config", "User", "root"), ("HostConfig", "Privileged", True),
    ("HostConfig", "PidsLimit", 0), ("HostConfig", "SecurityOpt", []),
])
def test_detector_rejects_unsafe_runtime(section, key, value):
    container, image = valid()
    container[section][key] = value
    with pytest.raises(ValueError):
        misskey.validate(container, image)


def test_kamal_configs_share_pinned_private_detector():
    pin = json.loads((ROOT / "infra/production/sensitive-detector/image.json").read_text())
    assert pin["image"] == misskey.IMAGE and pin["sourceRevision"] == misskey.REVISION
    for name in ("config/deploy.yml", "config/deploy.eros-api.yml"):
        config = yaml.safe_load((ROOT / name).read_text())
        detector = config["accessories"]["sensitive-detector"]
        assert detector["image"] == misskey.IMAGE
        assert detector["network"] == "kamal" and "port" not in detector and "proxy" not in detector
        assert detector["options"]["restart"] == "unless-stopped"
        assert detector["options"]["read-only"] and detector["options"]["cap-drop"] == "ALL"
        assert detector["files"] == ["infra/production/sensitive-detector/config.mjs:/config/config.mjs:ro"]
        assert "/opt/gpoint/env/sensitive-detector.env" in config["servers"]["api"]["options"]["env-file"]


def test_release_is_scoped_to_native_core_and_rollback_preserves_secret():
    workflow = (ROOT / ".github/workflows/gpoint-release.yml").read_text()
    script = (ROOT / "scripts/misskey-release.sh").read_text()
    assert 'bash scripts/misskey-release.sh apply "$core_api_config"' in workflow
    assert 'bash scripts/misskey-release.sh rollback-remove config/deploy.yml' in workflow
    assert "accessory remove_container sensitive-detector" in script
    assert "accessory remove sensitive-detector" not in script
    subprocess.run(["bash", "-n", str(ROOT / "scripts/misskey-release.sh")], check=True)


def test_rollback_requires_receipt_and_matching_target_before_mutation():
    workflow = (ROOT / ".github/workflows/gpoint-release.yml").read_text()
    rollback = workflow.split("- name: Roll back consumers and then APIs with stock Kamal", 1)[1]
    assert rollback.index('case "$TARGET_MISSKEY_PRESENT"') < rollback.index('app stop --roles worker')
    assert rollback.index('bash scripts/misskey-release.sh verify') < rollback.index('app stop --roles worker')
    assert rollback.index('verify_role gpoint-core-api') < rollback.index('rollback-remove config/deploy.yml')
    assert 'misskey_present' in (ROOT / 'scripts/verify_native_rollback_evidence.py').read_text()
