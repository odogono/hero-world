# Switching to odgn-ecs

The record of Hero World's switch to odgn-ecs ([the plan](https://github.com/odogono/odgn-ecs/blob/main/docs/plans/ecs-extraction.md)): first tested against the unpublished 0.1.0 candidate ([#340](https://github.com/odogono/hero-world/issues/340)), then cut over to the published releases ([#341](https://github.com/odogono/hero-world/issues/341)). Library changes now go to [odogono/odgn-ecs](https://github.com/odogono/odgn-ecs).

## The releases

| | |
| --- | --- |
| odgn-ecs 0.1.0 | the tag `v0.1.0` at [`66bee85`](https://github.com/odogono/odgn-ecs/commit/66bee85829d445072f10b540579de55d6b0062fe), published 2026-12-15 |
| npm | `@odgn/ecs`, `@odgn/ecs-talk` and `@odgn/ecs-engine` 0.1.0, with provenance |
| Hex | `odgn_ecs` and `odgn_edl` 0.1.0 |
| Git | `odgn_ecs_talk` and `odgn_ecs_engine`, from the tag, which both `mix.lock` files pin to `66bee85` |
| NorthTalk | `@northtalk/ts` 0.7.0 and `north_talk` `5bae9a9938925d7609476726b4cc8b5acd33277e`, in Hero World and the releases alike (`bun run check:northtalk` reads the installed releases) |
| Storage | format 1, which the pre-extraction libraries wrote and read |

## Rollback

The last revision before the switch is `d64edc4` (`main`). The image tested below was built from it on 2026-12-14 and kept, tagged `mua:pre-extraction`:

```text
sha256:d05dd241de59910ab4d38731489d7479e68719cdb85621eb83f6e5e545a36758
```

The released image it was tested against, from `020e37d`, is `sha256:2dd0f3b2d03cf16a349a7984f81e295b87fcf2cbebabe5591c66dda53cb58959`. A rebuild from `d64edc4` can differ, as its base images are named by mutable tags, so check an image's ID first (`docker image inspect --format '{{.Id}}' <image>`). On the server, the deploy keeps the image it replaced as `mua:prev`, which is the one that last ran the live World.

If the cutover regresses, revert its PR, or redeploy the previous image. That image opens a copy of a World the released image has run, so try that before restoring a backup, and copy the current World's files first.

## The cutover's evidence

Checked on the `h3/switch` branch at `020e37d`, after the cutover's two commits, with Mua installing the releases only. CI ran again on each later commit.

- **A clean checkout:** CI's GitHub Actions and Woodpecker pipelines, from fresh clones, with new cache keys: lint, format, types, the Bun tests, both Mix packages with warnings as errors, both browser suites, the NorthTalk pins, and the release image.
- **Locally:** `bun run check` with Mix (tools 152, odgn-helpers 200, mua-world 146, mua-local 79, mua-client 99; mua_server 83, mua_world 377). `override.ts status` resolves all 12 ECS dependencies to npm, Hex and the tag.
- **A pre-extraction Local World save:** `packages/mua-local/src/__test__/fixtures/pre-extraction-save.db` loads, and its Character plays on (`saves.test.ts`).
- **The release image,** built with `docker build --no-cache` from a fresh clone of the branch, on disposable volumes with a throwaway environment:
  - **Taking over:** the pre-extraction image made a World and backed it up; the released image resumed it (World time 1574 ms, then 6466 ms) and answered `/health`.
  - **Restart:** healthy again (11189 ms).
  - **Rollback:** the pre-extraction image opened a copy of that World (12827 ms) and survived a restart. The original volume's databases were byte-identical afterwards.
  - **Restoring a backup:** the released image restored the pre-extraction backup into a fresh volume, and started on it.

## The candidate's evidence

### What was tested

| | Commit |
| --- | --- |
| odgn-ecs, the candidate | [`9887359`](https://github.com/odogono/odgn-ecs/commit/98873599242b03315812f73c1c32981f1aff08da), which names the npm packages `@odgn/ecs`, `@odgn/ecs-talk` and `@odgn/ecs-engine` ([odgn-ecs#17](https://github.com/odogono/odgn-ecs/pull/17)), on `d365f8d` (`main`, 2026-12-14) |
| Hero World, the switch | against `d365f8d`: `7b50785` (`f93c8c8` adds only docs). Against `9887359`: `b0e182b` (`b2ebaad` before it changes only the `pre-push` hook). CI last ran the candidate on `f015531`, whose code is `b0e182b`'s, against odgn-ecs `7015933`: #17 as merged, which differs from `9887359` only in `tools/pack` |
| Hero World before the switch | `d64edc4` (`main`), which made the pre-extraction image |
| NorthTalk | `@northtalk/ts` 0.7.0 and `north_talk` `5bae9a9938925d7609476726b4cc8b5acd33277e`, in Hero World and the candidate alike |

### Evidence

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

### What to test again if the candidate changes

This applied until 0.1.0 was published. For a later unpublished odgn-ecs, use [ecs-candidate.md](agents/ecs-candidate.md) on the current `main`; these Hero World commits stay as the record of what was tested, as later ones have the releases.

On the new candidate's commit:

1. **The pipelines:** `check`, `elixir` and `e2e`, with `ODGN_ECS_REF` set to it, and `candidate.yaml`.
2. **The image:** from a new staged context.
3. **The server:** the takeover of a pre-extraction World, the restart, and the backup restore.

A change confined to odgn-ecs's docs or its own tooling needs only the pipelines.
