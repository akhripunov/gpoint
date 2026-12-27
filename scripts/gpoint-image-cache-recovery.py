#!/usr/bin/env python3
"""One-shot recovery of verified retired GPoint app containers and image cache."""
import base64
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
TARGET_BYTES = 12 * 1024**3
ROLE_REPOS = {
    "gpoint-core-api": "ghcr.io/akhripunov/gpoint-runtime",
    "gpoint-core-worker": "ghcr.io/akhripunov/gpoint-runtime",
    "gpoint-core-bot": "ghcr.io/akhripunov/gpoint-runtime",
    "gpoint-miniapp-web": "ghcr.io/akhripunov/gpoint-miniapp",
    "gpoint-eros-pilot-engine": "ghcr.io/akhripunov/gpoint-eros",
}
ROLE_PATTERN = re.compile(
    "(" + "|".join(map(re.escape, ROLE_REPOS)) + r")-([0-9a-f]{40})-[0-9]+-[0-9]+"
)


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
    return set(docker("container", "inspect", "--format", "{{.Image}}", *ids).splitlines()) if ids else set()


def all_containers():
    ids = docker("ps", "-aq", "--no-trunc").splitlines()
    return json.loads(docker("container", "inspect", *ids)) if ids else []


def identity(row):
    match = ROLE_PATTERN.fullmatch(row.get("Name", "").lstrip("/"))
    if not match:
        return None
    role, revision = match.groups()
    service, label_role = role.rsplit("-", 1)
    labels = (row.get("Config") or {}).get("Labels") or {}
    if labels.get("service") != service or labels.get("role") != label_role:
        return None
    if not re.fullmatch(r"[0-9a-f]{64}", row.get("Id", "")):
        return None
    if not DIGEST.fullmatch(row.get("Image", "")):
        return None
    return role, revision


def stopped(row):
    state = row.get("State") or {}
    return (state.get("Status") == "exited" and state.get("Running") is False
            and state.get("Restarting") is False and state.get("Dead") is False
            and bool(state.get("FinishedAt")) and not state["FinishedAt"].startswith("0001-"))


def verify_live(rows, baseline):
    # Exact canonical names, image IDs and labels from the earlier live gate.
    if set(baseline) != set(ROLE_REPOS):
        raise RuntimeError("unexpected_live_topology")
    live = {}
    for row in rows:
        name = row.get("Name", "").lstrip("/")
        match = ROLE_PATTERN.fullmatch(name)
        if not match or not (row.get("State") or {}).get("Running"):
            continue
        role = match.group(1)
        known = baseline[role]
        if (role in live or identity(row) != (role, known.get("source_sha"))
                or name != known.get("name") or row["Image"] != known.get("image_id")):
            raise RuntimeError("unexpected_live_topology")
        live[role] = row["Id"]
    if set(live) != set(baseline):
        raise RuntimeError("unexpected_live_topology")
    return live


def retirement_plan(rows, baseline, protected_revisions):
    verify_live(rows, baseline)
    revisions = protected_revisions | {r["source_sha"] for r in baseline.values()}
    eligible = {}
    for role in ROLE_REPOS:
        group = [r for r in rows if stopped(r) and identity(r) and identity(r)[0] == role]
        # Keep two newest stopped containers independently of their image identity
        # or success metadata, as well as every recent successful revision.
        ordered = sorted(group, key=lambda r: (r.get("Created", ""), r["Id"]), reverse=True)
        rollback_revisions = set(list(dict.fromkeys(identity(r)[1] for r in ordered))[:2])
        for row in ordered[2:]:
            if not row.get("Created") or identity(row)[1] in revisions | rollback_revisions:
                continue
            eligible[row["Id"]] = row
    by_image = {}
    for row in rows:
        by_image.setdefault(row.get("Image"), []).append(row)
    # Never retire containers from an image also referenced by any protected,
    # unknown or unrelated container. That would not recover image capacity.
    return [group for group in by_image.values()
            if group and all(row.get("Id") in eligible for row in group)]


def proves_retired_image(image, group, protected):
    refs = image_refs(image, protected)
    if not refs:
        return False
    labels = (image.get("Config") or {}).get("Labels") or {}
    for row in group:
        ident = identity(row)
        if not ident or row["Image"] != image["Id"]:
            return False
        role, revision = ident
        field = "com.gpoint.source.revision" if role == "gpoint-eros-pilot-engine" else "org.opencontainers.image.revision"
        if labels.get(field) != revision or any(
                ref.split("@", 1)[0] != ROLE_REPOS[role] for ref in refs[1]):
            return False
    return True


def registry_available(refs):
    try:
        for ref in refs:
            docker("manifest", "inspect", ref)
    except RuntimeError:
        return False
    return True


def remove_unused_image(image, protected):
    iid = image["Id"]
    fresh = json.loads(docker("image", "inspect", iid))[0]
    refs = image_refs(fresh, protected | used_images())
    if not refs:
        return False
    tags, digests = refs
    if not registry_available(digests) or iid in used_images():
        return False
    for ref in [*tags, *digests]:
        try:
            current = json.loads(docker("image", "inspect", ref))[0]
        except RuntimeError:
            continue
        if current["Id"] != iid or iid in used_images():
            raise RuntimeError("image_identity_or_container_changed")
        docker("image", "rm", "--no-prune", ref)
    return True


def retire_containers(protected, baseline, revisions):
    rows = all_containers()
    live = verify_live(rows, baseline)
    groups = retirement_plan(rows, baseline, revisions)
    print(f"GPOINT_RETIRED_CONTAINER_PLAN total={len(rows)} groups={len(groups)} "
          f"candidates={sum(map(len, groups))}", flush=True)
    removed = images = 0
    for group in sorted(groups, key=lambda g: min(r.get("Created", "") for r in g)):
        facts = capacity()
        if facts[0] >= TARGET_BYTES and facts[1] >= MIN_INODES:
            break
        iid = group[0]["Image"]
        image = json.loads(docker("image", "inspect", iid))[0]
        if not proves_retired_image(image, group, protected):
            continue
        if not registry_available(image["RepoDigests"]):
            continue
        # Re-evaluate the entire protection set just before any deletion.
        current = all_containers()
        if verify_live(current, baseline) != live:
            raise RuntimeError("unexpected_live_topology")
        allowed = {r["Id"] for g in retirement_plan(current, baseline, revisions) for r in g}
        if any(row["Id"] not in allowed for row in group):
            continue
        for row in group:
            fresh = json.loads(docker("container", "inspect", row["Id"]))[0]
            if (not stopped(fresh) or identity(fresh) != identity(row)
                    or fresh["Id"] != row["Id"] or fresh["Image"] != iid
                    or fresh.get("Created") != row.get("Created")):
                raise RuntimeError("retired_container_identity_changed")
            # No force, no -v: Docker refuses a running container and retains volumes.
            docker("container", "rm", row["Id"])
            removed += 1
        if remove_unused_image(image, protected):
            images += 1
        after = capacity()
        print(f"GPOINT_RETIRED_CONTAINER_PROGRESS removed={removed} images={images} "
              f"bytes={after[0]} inodes={after[1]}", flush=True)
    if verify_live(all_containers(), baseline) != live:
        raise RuntimeError("unexpected_live_topology")
    print(f"GPOINT_RETIRED_CONTAINER_RESULT removed={removed} images={images}", flush=True)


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
        if not remove_unused_image(image, protected):
            continue
        removed += 1
        after = capacity()
        print(f"GPOINT_IMAGE_CACHE_PROGRESS removed={removed} bytes={after[0]} inodes={after[1]}", flush=True)
        if enough(after):
            print(f"GPOINT_IMAGE_CACHE=READY removed={removed}", flush=True)
            return
    raise RuntimeError("insufficient_space_after_scoped_cache_recovery")


if __name__ == "__main__":
    try:
        if len(sys.argv) != 7 or sys.argv[4] != "--retired-containers":
            raise ValueError("invalid_recovery_arguments")
        protected = set(sys.argv[1:4])
        if len(protected) != 3 or {ref.split("@", 1)[0] for ref in protected} != REPOS or any(
                not DIGEST.fullmatch(ref.split("@", 1)[-1]) for ref in protected):
            raise ValueError("invalid_candidate_protection")
        diagnose()
        baseline = json.loads(base64.b64decode(sys.argv[5], validate=True))["roles"]
        revisions = set(sys.argv[6].split(","))
        if len(revisions) < 25 or any(not re.fullmatch(r"[0-9a-f]{40}", x) for x in revisions):
            raise ValueError("invalid_rollback_protection")
        retire_containers(protected, baseline, revisions)
        recover(protected)
    except (RuntimeError, ValueError, OSError, subprocess.SubprocessError) as error:
        reason = str(error) if isinstance(error, RuntimeError) and str(error) in {
            "docker_operation_failed", "storage_path_missing", "image_identity_or_container_changed",
            "insufficient_space_after_scoped_cache_recovery", "unexpected_live_topology",
            "retired_container_identity_changed"} else type(error).__name__
        print(f"GPOINT_IMAGE_CACHE=FAIL reason={reason}", file=sys.stderr)
        sys.exit(1)

