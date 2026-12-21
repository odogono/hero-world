# Checks

In a new worktree, run `bun run setup` first: `bun install`, then `mix deps.get` in every Mix package ([`tools/elixir/deps.sh`](../../tools/elixir/deps.sh)). Without it, `mix test` stops on "Unchecked dependencies" and the first push fails in the `pre-push` hook.

`bun run check` runs everything CI's `check` job runs: lint, format, a typecheck and the tests of `helpers`, `mua-world`, `mua-local`, `mua_client` and `tools/`. Then `check:elixir` ([`tools/elixir/check.sh`](../../tools/elixir/check.sh)) runs, in every Mix package, what CI's Elixir jobs run: `deps.get`, `format --check-formatted`, `compile --warnings-as-errors` and `test`. It skips when `mix` isn't installed, or when `CHECK_ELIXIR_SKIP` is set, as in CI's `check` job, which leaves the Mix packages to their own jobs. The `pre-push` hook runs it after the commit checks in [commits.md](commits.md). `bun run check` takes minutes and the hook reruns it, so run it once and keep its exit status: `set -o pipefail; bun run check 2>&1 | tail -20`. `bun install` turns the hooks in [`.githooks/`](../../.githooks/) on, and they run `bun install` themselves in a worktree that has no `node_modules`.

## Typecheck

`bun run typecheck` ([`tools/typecheck/check.ts`](../../tools/typecheck/check.ts)) runs `tsc` on each project with its own `tsconfig.json`, and fails on any error. To see one project's errors: `cd packages/<name> && bunx tsc --noEmit -p tsconfig.json`.

## NorthTalk pins

`bun run check:northtalk` ([`tools/northtalk/pins.ts`](../../tools/northtalk/pins.ts)) checks one NorthTalk pairing (ADR 0021). Every `@northtalk/ts` dependency names one exact release, and every `north_talk` dependency names one exact Hex release (`== x.y.z`) whose `elixir-v<version>` tag in odogono/odgn-talk is the commit that `@northtalk/ts` release was published from. It checks Mua's own manifests (`mua-world`, `mua_world`, `mua_server`) and the installed odgn-ecs NorthTalk adapter in both languages, so run it after `bun run setup`. While a candidate odgn-ecs is enabled ([ecs-candidate.md](ecs-candidate.md)), it checks the candidate's instead. A missing pin, a mismatch, or nothing to check fails. It asks the npm registry and GitHub, so CI runs it after `check`, not the `pre-push` hook. To move NorthTalk, pick a `@northtalk/ts` release and the `north_talk` Hex release tagged at its `gitHead` (`npm view @northtalk/ts@<version> gitHead`). odgn-ecs's adapter pins it too, so that needs an odgn-ecs release on the same pairing first.

## Woodpecker CI

A PR runs on two CI systems: GitHub Actions and Woodpecker ([`tools/ci/README.md`](../../tools/ci/README.md)). `gh pr checks` lists Woodpecker's results as `ci/woodpecker/pr/<workflow>`. Its logs are not in `gh run view`; read them from the Woodpecker API at https://taito.tail9c3af.ts.net (repo id 4): `/api/repos/4/pipelines/<n>` lists the steps, and `/api/repos/4/logs/<n>/<step-id>` returns lines whose `data` is base64. A PR is green only when both systems pass.
