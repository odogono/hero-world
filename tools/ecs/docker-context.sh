#!/bin/sh
# Makes a disposable Docker build context for an image of Hero World on the
# enabled odgn-ecs candidate (docs/agents/ecs-candidate.md). The context is
# the committed tree, with:
#
#   - the manifests and bun.lock as `override.ts enable` left them, naming
#     the candidate's tarballs by relative paths;
#   - .odgn-ecs/packages, those tarballs;
#   - .odgn-ecs/elixir, a copy of the candidate's Mix projects, without
#     their deps or builds.
#
# Nothing in it points outside it, and the repository itself is untouched.
#
#   sh tools/ecs/docker-context.sh <empty or new directory>
#   docker build -t mua <that directory>
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
out=${1:?usage: docker-context.sh <directory>}
cd "$root"
[ -f .odgn-ecs/state.json ] || { echo 'docker-context: enable a candidate first (tools/ecs/override.ts enable)' >&2; exit 1; }
mkdir -p "$out"
[ -z "$(ls -A "$out")" ] || { echo "docker-context: $out isn't empty" >&2; exit 1; }

git archive HEAD | tar -x -C "$out"
# the enabled manifests and lockfiles, over the committed ones
for f in package.json bun.lock packages/*/package.json packages/mua_world/mix.lock packages/mua_server/mix.lock; do
  cp "$f" "$out/$f"
done
mkdir -p "$out/.odgn-ecs/elixir"
cp .odgn-ecs/packages/*.tgz "$out/.odgn-ecs/packages/" 2>/dev/null || {
  mkdir -p "$out/.odgn-ecs/packages" && cp .odgn-ecs/packages/*.tgz "$out/.odgn-ecs/packages/"
}
for app in odgn_ecs odgn_edl odgn_ecs_talk odgn_ecs_engine; do
  (cd .odgn-ecs/elixir/$app && git ls-files -z --cached --others --exclude-standard . |
    xargs -0 tar -cf - ) | (mkdir -p "$out/.odgn-ecs/elixir/$app" && tar -x -C "$out/.odgn-ecs/elixir/$app")
done
echo "docker-context: $out holds Hero World on the candidate $(sed -n 's/.*"commit": "\(.*\)".*/\1/p' .odgn-ecs/state.json)"
