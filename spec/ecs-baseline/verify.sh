#!/bin/sh
# Checks the baseline two ways, reading files with tools/dump.ts only:
#
#   1. each committed World in worlds/ still dumps to its committed JSON;
#   2. regenerating everything from this checkout (generate.sh) gives the
#      same logical state, logs and Arcade fingerprint as worlds/.
#
#   sh spec/ecs-baseline/verify.sh            both
#   sh spec/ecs-baseline/verify.sh --files    only 1, which needs only Bun
set -eu

here=$(cd "$(dirname "$0")" && pwd)
worlds="$here/worlds"
dump="$here/tools/dump.ts"
failed=0

for db in "$worlds"/*.db; do
  name=$(basename "$db" .db)
  mask=""
  [ "$name" = mua-local-save ] && mask="--mask ecs_engine_meta.value"
  # shellcheck disable=SC2086
  bun "$dump" $mask --check "$db" "$worlds/$name.json" || failed=1
done

if [ "${1:-}" != --files ]; then
  fresh=$(mktemp -d "${TMPDIR:-/tmp}/ecs-baseline-XXXXXX")
  sh "$here/generate.sh" "$fresh" >/dev/null
  for file in "$worlds"/*.json; do
    name=$(basename "$file")
    if cmp -s "$file" "$fresh/$name"; then
      echo "regenerated $name matches"
    else
      echo "regenerated $name differs:" >&2
      diff "$file" "$fresh/$name" | head -20 >&2 || true
      failed=1
    fi
  done
  rm -rf "$fresh"
fi

[ "$failed" = 0 ] && echo "the baseline holds" || exit 1
