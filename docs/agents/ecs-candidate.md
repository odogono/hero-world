# Testing an unpublished odgn-ecs

The ECS libraries are moving to [odogono/odgn-ecs](https://github.com/odogono/odgn-ecs) ([the plan](https://github.com/odogono/odgn-ecs/blob/main/docs/plans/ecs-extraction.md)). Until Hero World depends on its releases, `packages/` keeps its own copies, and Hero World can be pointed at any odgn-ecs checkout instead, worktrees included:

```sh
bun tools/ecs/override.ts enable ~/work/odgn/odgn-ecs   # or any checkout's path
bun tools/ecs/override.ts status                        # where each dependency resolves
bun tools/ecs/override.ts disable                       # back to the copies
```

The checkout needs its dependencies installed (`bun install`, or `bun run setup` there).

## What `enable` does

- **TypeScript:**
  - It packs the checkout's three npm packages, `odgn-ecs`, `odgn-ecs-talk` and `odgn-ecs-engine`, into `.odgn-ecs/packages`, as npm would publish them.
  - It takes the copies (`packages/ecs`, `ecs-talk`, `ecs-engine` and `arcade`) out of the workspace.
  - It makes each workspace dependency on those packages, and the root's `overrides`, name the tarballs by relative paths. Then it runs `bun install`.
- **Mix:**
  - It links `.odgn-ecs/elixir` to the checkout's `impl/elixir`.
  - While that link is there, `mua_world` and `mua_server` take all four libraries (`odgn_ecs`, `odgn_edl`, `odgn_ecs_talk` and `odgn_ecs_engine`) from it by path, with `override: true`. That overrides the libraries' own declarations of each other, which name their releases.
  - No tracked file changes for Mix, and `mix.lock` doesn't either.
- **Records:** every manifest value it changes, and the lockfiles as they were, go in `.odgn-ecs/state.json`.

`.odgn-ecs` is ignored, and nothing `enable` writes into a tracked file names a path outside the repository. While a checkout is enabled, the `pre-commit` and `pre-push` hooks refuse to run, so its manifests can't be committed.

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
