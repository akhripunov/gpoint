#!/usr/bin/env python3
"""Reclaim only registry-backed, unused GPoint image cache, never containers."""
import json
import os
import re
import subprocess
import sys

REPOS = {"ghcr.io/akhripunov/gpoint-runtime", "ghcr.io/akhripunov/gpoint-miniapp",
         "ghcr.io/akhripunov/gpoint-eros"}
DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
MIN_BYTES = 5 * 1024**3
MIN_INODES = 50000


def docker(*args):
    result = subprocess.run(["docker", *args], capture_output=True, text=True, timeout=120)
    if result.returncode:
        raise RuntimeError("docker_operation_failed")
    return result.stdout.strip()


def image_refs(image, protected):
    image_id = image.get("Id", "")
    if not DIGEST.fullmatch(image_id) or image_id in protected:
        return None
    digests = image.get("RepoDigests") or []
    tags = image.get("RepoTags") or []
    if not digests or any(ref.split("@", 1)[0] not in REPOS or
                          not DIGEST.fullmatch(ref.split("@", 1)[-1]) for ref in digests):
        return None
    if any(ref.rsplit(":", 1)[0] not in REPOS for ref in tags):
        return None
    if set(digests) & protected:
        return None
    labels = (image.get("Config") or {}).get("Labels") or {}
    if not re.fullmatch(r"[0-9a-f]{40}", labels.get("org.opencontainers.image.revision", "")):
        return None
    if any(ref.startswith("ghcr.io/akhripunov/gpoint-eros@") for ref in digests):
        if labels.get("org.opencontainers.image.source") != "https://github.com/etherfunlab/eros-engine":
            return None
    elif labels.get("org.opencontainers.image.source") != "https://github.com/akhripunov/gpoint":
        return None
    return tags, digests


def used_images():
    ids = docker("ps", "-aq", "--no-trunc").splitlines()
    return {docker("container", "inspect", "--format", "{{.Image}}", cid) for cid in ids}


def capacity():
    paths = {"/var/lib/containerd", docker("info", "--format", "{{.DockerRootDir}}")}
    stats = [os.statvfs(path) for path in paths if os.path.isdir(path)]
    if not stats:
        raise RuntimeError("storage_path_missing")
    return min(s.f_bavail * s.f_frsize for s in stats), min(s.f_favail for s in stats)


def enough(facts):
    return facts[0] >= MIN_BYTES and facts[1] >= MIN_INODES


def diagnose():
    # Output aggregate sizes only. No file names, application data or env.
    for label, path in (("root", "/"), ("containerd", "/var/lib/containerd"),
                        ("docker", docker("info", "--format", "{{.DockerRootDir}}")),
                        ("gpoint_backups", "/opt/gpoint/backups"), ("logs", "/var/log")):
        if not os.path.isdir(path):
            continue
        stat = os.statvfs(path)
        print(f"GPOINT_DISK {label} total={stat.f_blocks * stat.f_frsize} "
              f"available={stat.f_bavail * stat.f_frsize} inodes={stat.f_favail}", flush=True)
        if label == "root":
            continue
        try:
            result = subprocess.run(["du", "-sx", "--block-size=1", path],
                                    capture_output=True, text=True, timeout=30)
            size = result.stdout.split(maxsplit=1)[0] if result.stdout else ""
            if result.returncode == 0 and size.isdecimal():
                print(f"GPOINT_DISK_USAGE {label} bytes={size}", flush=True)
        except subprocess.TimeoutExpired:
            print(f"GPOINT_DISK_USAGE {label} timeout", flush=True)
    print("GPOINT_DOCKER_USAGE\n" + docker("system", "df"), flush=True)


def recover(protected):
    before = capacity()
    print(f"GPOINT_IMAGE_CACHE_BEFORE bytes={before[0]} inodes={before[1]}", flush=True)
    if enough(before):
        print("GPOINT_IMAGE_CACHE=READY removed=0", flush=True)
        return
    candidates = []
    occupied = protected | used_images()
    for iid in set(docker("image", "ls", "-q", "--no-trunc").splitlines()):
        image = json.loads(docker("image", "inspect", iid))[0]
        if image_refs(image, occupied):
            candidates.append(image)
    print(f"GPOINT_IMAGE_CACHE_CANDIDATES count={len(candidates)}", flush=True)
    removed = 0
    for image in sorted(candidates, key=lambda x: x.get("Created", "")):
        iid = image["Id"]
        # Re-read identity/ref set and all containers, including stopped rollback targets.
        fresh = json.loads(docker("image", "inspect", iid))[0]
        refs = image_refs(fresh, protected | used_images())
        if not refs:
            continue
        tags, digests = refs
        # Do not delete the only copy of any artifact. Verify every immutable
        # registry digest through the authorized release login before removal.
        try:
            for ref in digests:
                docker("manifest", "inspect", ref)
        except RuntimeError:
            continue
        if iid in used_images():
            continue
        # No --force, no parent pruning, no container/volume/cache-wide operations.
        # Remove aliases first; Docker itself refuses referenced image removal.
        for ref in [*tags, *digests]:
            try:
                current = json.loads(docker("image", "inspect", ref))[0]
            except RuntimeError:
                continue  # Removing the last tag may remove its digest alias as well.
            if current["Id"] != iid or iid in used_images():
                raise RuntimeError("image_identity_or_container_changed")
            docker("image", "rm", "--no-prune", ref)
        removed += 1
        after = capacity()
        print(f"GPOINT_IMAGE_CACHE_PROGRESS removed={removed} bytes={after[0]} inodes={after[1]}", flush=True)
        if enough(after):
            print(f"GPOINT_IMAGE_CACHE=READY removed={removed}", flush=True)
            return
    raise RuntimeError("insufficient_space_after_scoped_cache_recovery")


if __name__ == "__main__":
    try:
        protected = set(sys.argv[1:])
        if len(protected) != 3 or {ref.split("@", 1)[0] for ref in protected} != REPOS or any(
                not DIGEST.fullmatch(ref.split("@", 1)[-1]) for ref in protected):
            raise ValueError("invalid_candidate_protection")
        diagnose()
        recover(protected)
    except (RuntimeError, ValueError, OSError, subprocess.SubprocessError) as error:
        reason = str(error) if isinstance(error, RuntimeError) and str(error) in {
            "docker_operation_failed", "storage_path_missing", "image_identity_or_container_changed",
            "insufficient_space_after_scoped_cache_recovery"} else type(error).__name__
        print(f"GPOINT_IMAGE_CACHE=FAIL reason={reason}", file=sys.stderr)
        sys.exit(1)
