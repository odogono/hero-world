#!/bin/sh
# Stages a candidate odgn-ecs for CI, until odgn-ecs 0.1.0 is published:
# Hero World names its releases, which can't be installed before then
# (docs/agents/ecs-candidate.md). It clones odgn-ecs at ODGN_ECS_REF (main by
# default) into .odgn-ecs-src, inside the workspace so every CI step sees it,
# enables it, deletes the ECS copies in packages/ so nothing falls back on
# them, and reports where every dependency resolves. Running it again is a
# no-op. The cutover (#341) replaces it with plain installs of the releases.
#
#   sh tools/ecs/ci-stage.sh      in a throwaway CI checkout only
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
if [ ! -f .odgn-ecs/state.json ]; then
  [ -d .odgn-ecs-src ] ||
    git clone -q --depth 1 --branch "${ODGN_ECS_REF:-main}" https://github.com/odogono/odgn-ecs.git .odgn-ecs-src
  (cd .odgn-ecs-src && bun install --frozen-lockfile >/dev/null)
  bun tools/ecs/override.ts enable .odgn-ecs-src
fi
rm -rf packages/ecs packages/ecs-talk packages/ecs-engine packages/arcade \
  packages/odgn_ecs packages/odgn_edl packages/odgn_ecs_talk packages/odgn_ecs_engine
bun tools/ecs/override.ts status
