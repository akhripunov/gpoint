#!/usr/bin/env bash
# Called only by the protected Native First Deploy job. No independent release path.
set -euo pipefail
: "${GPOINT_PRODUCTION_HOST:?}" "${GPOINT_SSH_KEY:?}" "${GPOINT_KNOWN_HOSTS_FILE:?}"
: "${GPOINT_COMMIT_SHA:?}"
[[ "$GPOINT_COMMIT_SHA" =~ ^[0-9a-f]{40}$ ]]
mode="${1:?expected apply or rollback}"
config="${2:?expected Kamal config}"
case "$config" in config/deploy.yml|config/deploy.eros-api.yml) ;; *) exit 2 ;; esac
ssh_remote() {
  # GPOINT_SSH_KEY and GPOINT_KNOWN_HOSTS_FILE are paths inside the
  # pinned Kamal container. On the runner use the already verified SSH config.
  ssh -T -o BatchMode=yes -o StrictHostKeyChecking=yes "root@$GPOINT_PRODUCTION_HOST" "$@"
}
verify() {
  ssh_remote python3 - < scripts/verify-misskey-accessory.py
}
case "$mode" in
  apply)
    # Provision a separate root-only secret before Core reads its env file.
    ssh_remote python3 - < scripts/prepare-misskey-secret.py
    # Pull by immutable digest, then verify platform and revision before mutation.
    image="$(python3 -c 'import json; print(json.load(open("infra/production/sensitive-detector/image.json"))["image"])')"
    [[ "$image" =~ ^ghcr\.io/misskey-dev/sensitive-detector@sha256:[0-9a-f]{64}$ ]]
    # A GitHub package token scoped to GPoint may be rejected for the public
    # upstream package. Pull this pinned public image with an empty Docker
    # credential store; do not alter the host's registry credentials.
    ssh_remote bash -s -- "$image" <<'REMOTE_PULL'
set -euo pipefail
config="$(mktemp -d /run/gpoint-misskey-docker.XXXXXX)"
trap 'rm -rf -- "$config"' EXIT
docker --config "$config" pull --platform linux/amd64 "$1" >/dev/null
REMOTE_PULL
    ssh_remote docker image inspect "$image" | python3 -c '
import json,sys
im=json.load(sys.stdin)[0]
assert (im["Os"],im["Architecture"]) == ("linux","amd64")
assert im["Config"]["Labels"]["org.opencontainers.image.revision"] == "f91d4bc978bea30aee7c1be1c2b6932c5818c7ec"
'
    state="$(ssh_remote python3 - --allow-absent < scripts/verify-misskey-accessory.py)" || {
      echo 'Existing detector differs or is unhealthy; reconcile before mutation' >&2; exit 1;
    }
    kamal() { bash scripts/run-pinned-kamal.sh apply . "$@" --config-file "$config"; }
    export GPOINT_KAMAL_SERVICE=gpoint-core KAMAL_ROLES=api
    case "$state" in
      MISSKEY=ABSENT) kamal accessory boot sensitive-detector ;;
      MISSKEY=PASS) echo "Pinned detector already healthy; retaining accessory" ;;
      *) echo 'Unexpected detector state' >&2; exit 1 ;;
    esac
    ;;
  rollback-remove)
    # Only for a verified target predating the accessory. Preserve secret and data.
    export GPOINT_KAMAL_SERVICE=gpoint-core KAMAL_ROLES=api
    verify
    bash scripts/run-pinned-kamal.sh apply . accessory stop sensitive-detector --config-file "$config"
    bash scripts/run-pinned-kamal.sh apply . accessory remove_container sensitive-detector --config-file "$config"
    ;;
  verify) ;;
  *) exit 2 ;;
esac
if [[ "$mode" != rollback-remove ]]; then
  for attempt in {1..30}; do
    if verify >/dev/null 2>&1; then verify; exit 0; fi
    sleep 3
  done
  echo 'Detector failed health/identity verification; reconcile before retry' >&2
  exit 1
fi
