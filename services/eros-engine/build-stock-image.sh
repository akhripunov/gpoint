#!/bin/sh
# Build a locally tagged Eros image with the temporary V10.10 patch.
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
expected_sha=$(cat "$script_dir/upstream.sha")
if ! printf '%s\n' "$expected_sha" | grep -Eq '^[0-9a-f]{40}$'; then
  printf '%s\n' 'invalid_eros_upstream_revision' >&2
  exit 2
fi
if [ "$#" -ne 2 ]; then
  printf '%s\n' 'usage: build-stock-image.sh <clean-upstream-checkout> <local-image-tag>' >&2
  exit 2
fi
source_dir=$(CDPATH= cd -- "$1" && pwd -P)
image_tag=$2
case "$image_tag" in
  *[!A-Za-z0-9._:/-]*|'') printf '%s\n' 'invalid_local_image_tag' >&2; exit 2 ;;
esac
command -v docker >/dev/null || { printf '%s\n' 'docker_required' >&2; exit 2; }
actual_sha=$(git -C "$source_dir" rev-parse HEAD)
if [ "$actual_sha" != "$expected_sha" ]; then
  printf 'eros_source_revision_mismatch: expected=%s actual=%s\n' "$expected_sha" "$actual_sha" >&2
  exit 1
fi
if [ -n "$(git -C "$source_dir" status --porcelain)" ]; then
  printf '%s\n' 'eros_source_not_clean' >&2
  exit 1
fi
patch_output=$("$script_dir/apply-patches.sh" "$source_dir")
printf '%s\n' "$patch_output"
patch_sha=$(printf '%s\n' "$patch_output" | sed -n 's/^EROS_PATCH_SET_SHA256=//p')
if ! printf '%s\n' "$patch_sha" | grep -Eq '^[0-9a-f]{64}$'; then
  printf '%s\n' 'eros_patch_identity_missing' >&2
  exit 1
fi
docker build \
  --label 'org.opencontainers.image.source=https://github.com/etherfunlab/eros-engine' \
  --label "org.opencontainers.image.revision=$actual_sha" \
  --label "com.gpoint.eros.upstream-revision=$actual_sha" \
  --label "com.gpoint.eros.patch-set.sha256=sha256:$patch_sha" \
  --tag "$image_tag" \
  --file "$source_dir/docker/Dockerfile" \
  "$source_dir"
image_id=$(docker image inspect "$image_tag" --format '{{.Id}}')
printf 'PATCHED_EROS_BUILD=PASS\nEROS_SOURCE_SHA=%s\nEROS_PATCH_SET_SHA256=sha256:%s\nEROS_IMAGE_ID=%s\n' "$actual_sha" "$patch_sha" "$image_id"
