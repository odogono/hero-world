# Hero World — Agent Guidelines

Game libraries and the games built on them: Elixir (Mix) packages, and a Bun workspace for the TypeScript ones. Package `AGENTS.md` files override this one inside their trees.

## Repo layout

- `packages/mua_world`: the mua text adventure's World, in Elixir: gameplay, NorthTalk Scripts and the EDL content. See `packages/mua_world/AGENTS.md`.
- `packages/mua_server`: the Phoenix server a browser plays through. See `packages/mua_server/AGENTS.md`.
- `packages/mua_client`: the Preact browser client, and the `bun run load` load test.
- **The ECS libraries** (`@odgn/ecs`, `@odgn/ecs-talk`, `@odgn/ecs-engine` on npm; `odgn_ecs`, `odgn_edl`, `odgn_ecs_talk`, `odgn_ecs_engine` in Mix) come from [odogono/odgn-ecs](https://github.com/odogono/odgn-ecs), pinned at 0.1.0. Until that is published, work here with a candidate enabled ([docs/agents/ecs-candidate.md](docs/agents/ecs-candidate.md)). The old copies under `packages/` are no longer used, and go in the cutover (#341).
- `packages/mua-local`: a Local World: the main World in a Web Worker with sqlite-wasm in OPFS, for offline play (ADR 0023).
- `packages/helpers` (`odgn-helpers`): logging, strings, `trycatch`.
- `tools/`: commit, changelog and typecheck scripts.
- `GLOSSARY.md` and `docs/adr/`: domain terms and decisions (`docs/agents/domain.md`).

## Sources outside this repo

- **NorthTalk** (the Script language behind `odgn_ecs_talk`): the spec is `~/work/odgn/odgn-talk/spec/` (embedding: `09-embedding.md`) and the TypeScript host guide is `~/work/odgn/odgn-talk/docs/embedding-typescript.md`. For the Elixir Host, start from `impl/elixir/NAVIGATION.md`; the `north_talk` dep in each `mix.exs` pins its commit, and `deps/north_talk/` holds that copy. Not checked out? Read the same paths from `odogono/odgn-talk` on GitHub with `gh api`.
- **Ogalala** (the 1990s Java MUD that `mua` borrows from): `~/work/odgn/ogalala`. Start from `packages/mua_world/docs/ogalala-patterns.md`; its own `docs/` are wrong in places.

## Workflow

- Install: `bun install` at the root, which also turns on the git hooks in `.githooks/`. The hooks install it themselves in a fresh worktree.
- Elixir packages: `mix deps.get`, `mix test`, `mix format` from the package directory.
- Everything CI runs: `bun run check` (`docs/agents/checks.md`).
- Commit subjects and changelog fragments: `docs/agents/commits.md`.
- Package scripts (`test`, `lint`, `format`) live in each `package.json`; run them from the package directory.
- Issues: GitHub Issues on `odogono/hero-world` (`docs/agents/issue-tracker.md`, labels in `docs/agents/triage-labels.md`).

## Conventions

- In TypeScript, use Bun throughout: `bun`, `bunx`, `bun:test`, `bun:sqlite`, `Bun.file`, `Bun.serve`.
- Files: `kebab-case.ts` for modules, `PascalCase.tsx` for React components.
- For a lightweight Result, use `trycatch` from `odgn-helpers/try-catch`, which returns `[data, error]`.
- Tests sit in `src/**/__test__/*.test.ts(x)` and use `bun:test`.
- ECS changes and flush: odgn-ecs's [`impl/ts/ecs/docs/api.md`](https://github.com/odogono/odgn-ecs/blob/main/impl/ts/ecs/docs/api.md).
- Keep a change to one package when you can.

