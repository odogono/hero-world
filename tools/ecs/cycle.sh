#!/bin/sh
# Enables a candidate odgn-ecs checkout and disables it again, twice, and
# fails unless each disable leaves every tracked file as it was
# (docs/agents/ecs-candidate.md). CI runs it in a disposable checkout.
#
#   sh tools/ecs/cycle.sh <odgn-ecs checkout>
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
checkout=${1:?usage: cycle.sh <odgn-ecs checkout>}

snapshot() { git status --porcelain=v1 --untracked-files=no; git ls-files -m -z | xargs -0 shasum 2>/dev/null; git diff HEAD | shasum; }
before=$(snapshot)
for i in 1 2; do
  echo "== cycle $i: enable"
  bun tools/ecs/override.ts enable "$checkout"
  bun tools/ecs/override.ts status
  echo "== cycle $i: disable"
  bun tools/ecs/override.ts disable
  # the copies resolve again; once Mua names odgn-ecs's releases, they do
  # only after they are published
  if grep -q '"odgn-ecs": "workspace:' packages/mua-world/package.json; then
    bun tools/ecs/override.ts status
  fi
  [ "$(snapshot)" = "$before" ] || { echo "FAIL cycle $i: disable didn't restore the tracked files" >&2; git status --short >&2; exit 1; }
  [ ! -e .odgn-ecs ] || { echo "FAIL cycle $i: .odgn-ecs is still there" >&2; exit 1; }
done
echo "== enabled and disabled twice; every tracked file is as it was"
