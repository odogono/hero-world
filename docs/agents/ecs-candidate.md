# Testing an unpublished odgn-ecs

Hero World takes its ECS libraries from [odogono/odgn-ecs](https://github.com/odogono/odgn-ecs) ([the plan](https://github.com/odogono/odgn-ecs/blob/main/docs/plans/ecs-extraction.md)). Mua names its 0.1.0 releases: `0.1.0` on npm, `~> 0.1.0` from Hex for the store and EDL, and the `v0.1.0` tag for the adapter and engine. Until those are published, they can't be installed, so work here with a candidate odgn-ecs checkout enabled in their place. Any checkout works, worktrees included:

```sh
bun tools/ecs/override.ts enable ~/work/odgn/odgn-ecs   # or any checkout's path
bun tools/ecs/override.ts status                        # where each dependency resolves
bun tools/ecs/override.ts disable                       # back to the releases
```

Hero World's old copies under `packages/` are out of the workspace and the checks, and go in the cutover (#341). `override.ts` and `status` handle both states: Mua naming the copies (`workspace:*`), as on `main` before the switch, or the releases.

The checkout needs its dependencies installed (`bun install`, or `bun run setup` there).

## What `enable` does

- **TypeScript:**
  - It packs the checkout's three npm packages, `@odgn/ecs`, `@odgn/ecs-talk` and `@odgn/ecs-engine`, into `.odgn-ecs/packages`, as npm would publish them.
  - It takes the copies (`packages/ecs`, `ecs-talk`, `ecs-engine` and `arcade`) out of the workspace.
  - It makes each workspace dependency on those packages, and the root's `overrides`, name the tarballs by relative paths. Then it runs `bun install`.
- **Mix:**
  - It links `.odgn-ecs/elixir` to the checkout's `impl/elixir`.
  - While that link is there, `mua_world` and `mua_server` take all four libraries (`odgn_ecs`, `odgn_edl`, `odgn_ecs_talk` and `odgn_ecs_engine`) from it by path, with `override: true`. That overrides the libraries' own declarations of each other, which name their releases.
  - No tracked file changes for Mix, and `mix.lock` doesn't either.
- **Records:** every manifest value it changes, and the lockfiles as they were, go in `.odgn-ecs/state.json`.

`.odgn-ecs` is ignored, and nothing `enable` writes into a tracked file names a path outside the repository. While a checkout is enabled, the `pre-commit` hook refuses to commit, so its manifests can't be committed. `pre-push` runs `bun run check` against whatever is installed, which before the release must be a candidate.

## What `disable` does

It undoes exactly the recorded changes, where the manifest still holds what `enable` set. It puts the lockfiles back as they were, deletes `.odgn-ecs`, and installs again. Edits you made meanwhile are kept. A value you changed after `enable` is left as it is, and reported.

## Checking a candidate

`status` prints where each ECS dependency resolves, for each Mua package and Mix project. It fails if one resolves to the wrong place: a copy in `packages/` while a checkout is enabled, or the checkout while none is. `bun run check:northtalk` also checks the enabled checkout's adapter and engine pins against Mua's.

```sh
sh tools/ecs/cycle.sh <checkout>       # enable and disable twice; every tracked file as it was
sh tools/ecs/candidate.sh <checkout>   # the cycle, then Mua's checks on the candidate
```

`candidate.sh` runs the cycle, then enables the candidate. It reports where each dependency resolves, checks the NorthTalk pins, and runs Mua's checks:

- the types and Bun tests of `mua-world`, `mua-local` and `mua_client`;
- `mua_world` and `mua_server` with warnings as errors.

It disables the candidate when it ends. With `--ref <ref> --disposable`, as CI runs it ([`.woodpecker/candidate.yaml`](../../.woodpecker/candidate.yaml)), it clones odgn-ecs at that ref, and deletes the ECS copies from `packages/` before the checks, so nothing can fall back on them. Run that only in a throwaway clone.

## CI and the image, until the release

[`tools/ecs/ci-stage.sh`](../../tools/ecs/ci-stage.sh) is what every pipeline runs first, in GitHub Actions and Woodpecker:
- it clones odgn-ecs at `ODGN_ECS_REF` (`main` by default) into `.odgn-ecs-src`;
- it enables that checkout;
- it deletes the old copies, so nothing falls back on them;
- it reports where everything resolves.

**The image** builds from a disposable context, which [`tools/ecs/docker-context.sh`](../../tools/ecs/docker-context.sh) makes with a candidate enabled. The context is the committed tree, with:
- the enabled manifests;
- the candidate's tarballs in `.odgn-ecs/packages`;
- a copy of its Mix projects in `.odgn-ecs/elixir`.

```sh
sh tools/ecs/docker-context.sh /tmp/mua-context && docker build -t mua /tmp/mua-context
```

Once 0.1.0 is published, the cutover drops the staging, regenerates the lockfiles against the releases, and builds the image from the repository again.
