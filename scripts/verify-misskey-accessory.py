#!/usr/bin/env python3
"""Read-only runtime verification for the private Kamal Misskey accessory."""
import argparse
import json
import subprocess

IMAGE = "ghcr.io/misskey-dev/sensitive-detector@sha256:e88d6aaa4f2dcd027d4a0f133dfc26f96f45398f6db7d93364ff1924e8275425"
REVISION = "f91d4bc978bea30aee7c1be1c2b6932c5818c7ec"
NAME = "gpoint-core-sensitive-detector"


def inspect(*args):
    return json.loads(subprocess.check_output(["docker", *args], text=True))[0]


def validate(container, image):
    state = container.get("State", {})
    config = container.get("Config", {})
    host = container.get("HostConfig", {})
    networks = container.get("NetworkSettings", {}).get("Networks") or {}
    labels = config.get("Labels") or {}
    image_labels = image.get("Config", {}).get("Labels") or {}
    if labels.get("service") != NAME or not state.get("Running") or state.get("Health", {}).get("Status") != "healthy":
        raise ValueError("detector identity, running state or health differs")
    if set(networks) != {"kamal"} or host.get("PortBindings") or host.get("PublishAllPorts"):
        raise ValueError("detector must use only the private Kamal network without published ports")
    if config.get("Image") != IMAGE or IMAGE not in (image.get("RepoDigests") or []):
        raise ValueError("detector image does not match the pinned digest")
    if (image.get("Os"), image.get("Architecture")) != ("linux", "amd64") or image_labels.get("org.opencontainers.image.revision") != REVISION:
        raise ValueError("detector platform or source revision differs")
    user = config.get("User") or image.get("Config", {}).get("User") or ""
    if user in {"", "root", "0", "root:root", "0:0"} or host.get("Privileged"):
        raise ValueError("detector must run without root or privileged access")
    if not any(x in ("no-new-privileges", "no-new-privileges:true") for x in (host.get("SecurityOpt") or [])):
        raise ValueError("detector privilege escalation is not disabled")
    if not 0 < (host.get("PidsLimit") or 0) <= 128:
        raise ValueError("detector process limit differs")
    if host.get("RestartPolicy", {}).get("Name") not in {"always", "unless-stopped"}:
        raise ValueError("detector restart policy is missing")
    if not host.get("ReadonlyRootfs") or "ALL" not in (host.get("CapDrop") or []):
        raise ValueError("detector filesystem or capabilities are not restricted")
    if not 0 < (host.get("Memory") or 0) <= 2 * 1024**3 or not 0 < (host.get("NanoCpus") or 0) <= 10**9:
        raise ValueError("detector resource limits differ")
    mounts = container.get("Mounts") or []
    if not any(m.get("Destination") == "/config/config.mjs" and not m.get("RW") for m in mounts):
        raise ValueError("detector config is not mounted read-only")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--allow-absent", action="store_true")
    args = parser.parse_args()
    names = subprocess.check_output(["docker", "ps", "-a", "--format", "{{.Names}}"], text=True).splitlines()
    if NAME not in names and args.allow_absent:
        print("MISSKEY=ABSENT")
        return
    container = inspect("inspect", NAME)
    validate(container, inspect("image", "inspect", IMAGE))
    print("MISSKEY=PASS")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, subprocess.CalledProcessError, json.JSONDecodeError) as error:
        raise SystemExit("MISSKEY=FAIL " + str(error)) from None
