#!/bin/sh
# Apply the narrowly scoped V10.10 fix to a disposable exact upstream checkout.
set -eu

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
expected_sha=$(cat "$script_dir/upstream.sha")
patch_file="$script_dir/patches/0005-english-noise-cancellation.patch"

if [ "$#" -ne 1 ]; then
  printf '%s\n' 'usage: apply-patches.sh <clean-upstream-checkout>' >&2
  exit 2
fi
source_dir=$(CDPATH= cd -- "$1" && pwd -P)
actual_sha=$(git -C "$source_dir" rev-parse HEAD)
if [ "$actual_sha" != "$expected_sha" ]; then
  printf 'eros_source_revision_mismatch: expected=%s actual=%s\n' "$expected_sha" "$actual_sha" >&2
  exit 1
fi
if [ -n "$(git -C "$source_dir" status --porcelain)" ]; then
  printf '%s\n' 'eros_source_not_clean' >&2
  exit 1
fi
if [ ! -f "$patch_file" ]; then
  printf '%s\n' 'eros_v10_10_patch_missing' >&2
  exit 1
fi
if ! git -C "$source_dir" apply --unidiff-zero --check "$patch_file"; then
  printf '%s\n' 'eros_v10_10_patch_incompatible' >&2
  exit 1
fi
git -C "$source_dir" apply --unidiff-zero "$patch_file"
if command -v sha256sum >/dev/null 2>&1; then
  patch_sha=$(sha256sum "$patch_file" | awk '{print $1}')
else
  patch_sha=$(shasum -a 256 "$patch_file" | awk '{print $1}')
fi
printf 'EROS_PATCH_APPLY=PASS\nEROS_UPSTREAM_SHA=%s\nEROS_PATCH_SET_SHA256=%s\n' "$actual_sha" "$patch_sha"
