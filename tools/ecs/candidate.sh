#!/bin/sh
# Tests Hero World against a candidate odgn-ecs (docs/agents/ecs-candidate.md):
#
#   1. enables and disables it twice (cycle.sh), each time leaving every
#      tracked file as it was;
#   2. enables it, and with --disposable deletes the ECS copies in packages/,
#      so nothing can fall back on them;
#   3. reports where each dependency resolves, and checks the NorthTalk pins;
#   4. runs Mua's checks on it: types and Bun tests of mua-world, mua-local and
#      mua_client, and mua_world and mua_server with warnings as errors.
#
#   sh tools/ecs/candidate.sh <odgn-ecs checkout>
#   sh tools/ecs/candidate.sh --ref main --disposable    clones odgn-ecs (CI)
#
# Without --disposable it disables the candidate again at the end. With it,
# the checkout is spent: run it only in a throwaway clone.
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"

checkout="" ref="" disposable=""
while [ $# -gt 0 ]; do
  case "$1" in
    --ref) ref=$2; shift 2 ;;
    --disposable) disposable=1; shift ;;
    *) checkout=$1; shift ;;
  esac
done
if [ -n "$ref" ]; then
  checkout=$(mktemp -d "${TMPDIR:-/tmp}/odgn-ecs-XXXXXX")
  git clone -q --depth 1 --branch "$ref" https://github.com/odogono/odgn-ecs.git "$checkout"
fi
[ -n "$checkout" ] || { echo 'usage: candidate.sh <odgn-ecs checkout> | --ref <ref> [--disposable]' >&2; exit 2; }
[ -d "$checkout/node_modules" ] || (cd "$checkout" && bun install --frozen-lockfile >/dev/null)

say() { printf '\n== %s\n' "$*"; }

# It owns the override from here: one enabled already is someone else's
[ ! -f .odgn-ecs/state.json ] ||
  { echo 'candidate: an odgn-ecs checkout is enabled already; disable it first' >&2; exit 1; }
# However it ends, a local run leaves nothing enabled
[ -n "$disposable" ] ||
  trap '[ ! -f .odgn-ecs/state.json ] || bun tools/ecs/override.ts disable --force' EXIT

say "enabling and disabling the candidate twice"
sh tools/ecs/cycle.sh "$checkout"

say "enabling the candidate"
bun tools/ecs/override.ts enable "$checkout"
if [ -n "$disposable" ]; then
  say "deleting the ECS copies, so nothing falls back on them"
  rm -rf packages/ecs packages/ecs-talk packages/ecs-engine packages/arcade \
    packages/odgn_ecs packages/odgn_edl packages/odgn_ecs_talk packages/odgn_ecs_engine
fi
bun tools/ecs/override.ts status
bun run check:northtalk

for p in mua-world mua-local mua_client; do
  say "$p: types and tests"
  (cd "packages/$p" && bunx tsc --noEmit -p tsconfig.json && bun run test)
done
for p in mua_world mua_server; do
  say "$p: compile and tests"
  (cd "packages/$p" && mix compile --warnings-as-errors && mix test)
done
say "Hero World passes on the candidate"
