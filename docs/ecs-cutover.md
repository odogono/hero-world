# Switching to odgn-ecs: the candidate's evidence

The record of Hero World tested against odgn-ecs's 0.1.0 candidate before it was published ([#340](https://github.com/odogono/hero-world/issues/340), phase 5 of [the plan](https://github.com/odogono/odgn-ecs/blob/main/docs/plans/ecs-extraction.md)). The cutover ([#341](https://github.com/odogono/hero-world/issues/341)) adds the released results.

## What was tested

| | Commit |
| --- | --- |
| odgn-ecs, the candidate | [`9887359`](https://github.com/odogono/odgn-ecs/commit/98873599242b03315812f73c1c32981f1aff08da), which names the npm packages `@odgn/ecs`, `@odgn/ecs-talk` and `@odgn/ecs-engine` ([odgn-ecs#17](https://github.com/odogono/odgn-ecs/pull/17)), on `d365f8d` (`main`, 2026-12-14) |
| Hero World, the switch | the `h3/switch` branch at its last commit, as tested below |
| Hero World before the switch | `d64edc4` (`main`), which made the pre-extraction image |
| NorthTalk | `@northtalk/ts` 0.7.0 and `north_talk` `5bae9a9938925d7609476726b4cc8b5acd33277e`, in Hero World and the candidate alike |

## Evidence

The checks below first ran against `d365f8d`, with the unscoped names. Against `9887359`, with the `@odgn` names, everything was run again except the `woodpecker-cli exec` runs: `bun run check` with Mix, both browser suites, the image, the server takeover, restart and restore, and the two cycles. The results were the same. CI runs the pipelines again once odgn-ecs#17 is on `main`, which `ci-stage.sh` clones by default.

All of this was run with the old ECS copies out of the workspace, and in CI with them deleted.

- **Every Woodpecker pipeline:** run with `woodpecker-cli exec` on a fresh clone, each staging the candidate with `tools/ecs/ci-stage.sh`. All 12 ECS dependencies resolved to the candidate, and nothing to the copies.
  | Pipeline | Result |
  | --- | --- |
  | `check` | lint, format and types; Bun tests: tools 24, odgn-helpers 200, mua-world 146, mua-local 79, mua-client 99; NorthTalk pins agree |
  | `elixir` | mua_world 377 and mua_server 83, with warnings as errors |
  | `e2e` | mua_client's 15 Chromium journeys against the real server, and mua-local's 5: the offline Worker, the preview, and save/load |
- **`bun run check` locally,** with the candidate enabled: everything above, with Mix.
- **The Mua command and protocol cases:** these run within mua-world's and mua_world's tests, above.
- **The release image:** built from a context `tools/ecs/docker-context.sh` staged, holding the candidate. The manifests in it name no path outside the context.
- **The server:** these ran on disposable Docker volumes, with a throwaway environment:
  - **Taking over a pre-extraction World:** the pre-extraction image (`d64edc4`) made a World and took a backup. The candidate image then started on that World. It logged `World resumed … at World time 4593 ms` and answered `/health`.
  - **Restart:** restarted, the candidate image answered `/health` again.
  - **Restoring a backup:** the candidate image restored the pre-extraction backup into a fresh volume (`MuaServer.Release.restore`), and started on it.
- **A pre-extraction Local World save:** `spec/ecs-baseline/worlds/mua-local-save.db` loads on the candidate in mua-local. Its Character plays on from where it was saved: a new test in `saves.test.ts`.
- **Switching back:** `tools/ecs/cycle.sh` enabled and disabled the candidate twice. Each time, every tracked file was left exactly as it was: no path and no lockfile change.

## What to test again if the candidate changes

All of it, as above, on the new candidate's commit:

1. **The pipelines:** `check`, `elixir` and `e2e`, with `ODGN_ECS_REF` set to the new candidate, and `candidate.yaml`.
2. **The image:** from a new staged context.
3. **The server:** the takeover of a pre-extraction World, the restart, and the backup restore.

A change confined to odgn-ecs's docs or its own tooling needs only the pipelines.

## What the cutover changes

Once 0.1.0 is published:

- **Staging goes:** `tools/ecs/ci-stage.sh`, `tools/ecs/docker-context.sh`, and the Dockerfile's `.odgn-ecs` steps.
- **Lockfiles:** `bun.lock` and both `mix.lock` files are regenerated against the releases.
- **The old copies go:** `packages/ecs`, `ecs-talk`, `ecs-engine`, `arcade`, `odgn_ecs`, `odgn_edl`, `odgn_ecs_talk` and `odgn_ecs_engine`.
- **Pins:** `tools/northtalk/pins.ts` drops them.
- **The image** builds from the repository again.
