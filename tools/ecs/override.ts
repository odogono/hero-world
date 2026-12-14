#!/usr/bin/env bun
/* eslint-disable no-console */
// Points Hero World at an unpublished odogono/odgn-ecs checkout, and back
// (docs/agents/ecs-candidate.md).
//
//   bun tools/ecs/override.ts enable <odgn-ecs checkout>
//   bun tools/ecs/override.ts status
//   bun tools/ecs/override.ts disable
//
// `enable` packs the checkout's three npm packages into .odgn-ecs/packages
// and installs those tarballs in place of the workspace's copies, which it
// takes out of the workspace. It links .odgn-ecs/elixir to the checkout's
// Mix projects, which mua_world and mua_server then use for all four
// libraries. Every change it makes to a manifest is recorded in
// .odgn-ecs/state.json, with the lockfiles as they were, and `disable`
// undoes exactly those changes: edits made meanwhile are kept. Nothing it
// writes names a path outside the repository, and .odgn-ecs is ignored.
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '../..');
export const DIR = '.odgn-ecs';
const STATE = join(ROOT, DIR, 'state.json');

/** The npm packages odgn-ecs publishes */
export const PACKAGES = ['odgn-ecs', 'odgn-ecs-talk', 'odgn-ecs-engine'];
/** The workspace's own copies, which the checkout replaces */
export const COPIES = [
  'packages/ecs',
  'packages/ecs-talk',
  'packages/ecs-engine',
  'packages/arcade'
];
/** The Mix projects that use the four libraries */
const MIX = ['packages/mua_world', 'packages/mua_server'];
const LOCKS = ['bun.lock', ...MIX.map(m => `${m}/mix.lock`)];

type Json = Record<string, unknown>;
/** One value a manifest held before `enable`, and what `enable` set */
export type Change = {
  after: unknown;
  before: unknown;
  file: string;
  path: string[];
};
type State = {
  changes: Change[];
  checkout: string;
  commit: string;
  locks: Record<string, string>;
};

// -- Manifest changes, as data ---------------------------------------------------

const get = (o: unknown, path: string[]): unknown =>
  path.reduce<unknown>(
    (v, k) => (v && typeof v === 'object' ? (v as Json)[k] : undefined),
    o
  );

const set = (o: Json, path: string[], value: unknown) => {
  let at = o;
  for (const k of path.slice(0, -1)) {
    at[k] ??= {};
    at = at[k] as Json;
  }
  const last = path.at(-1)!;
  if (value === undefined) {
    delete at[last];
  } else {
    at[last] = value;
  }
};

/** Applies `changes` to the manifests, by file */
export const apply = (manifests: Map<string, Json>, changes: Change[]) => {
  for (const { after, file, path } of changes) {
    set(manifests.get(file)!, path, after);
  }
};

/**
 * Undoes `changes`, newest first, where the manifest still holds what
 * `enable` set. A value changed since is left, and reported.
 */
export const revert = (manifests: Map<string, Json>, changes: Change[]) => {
  const kept: Change[] = [];
  for (const change of [...changes].reverse()) {
    const manifest = manifests.get(change.file)!;
    if (
      JSON.stringify(get(manifest, change.path)) ===
      JSON.stringify(change.after)
    ) {
      set(manifest, change.path, change.before);
    } else {
      kept.push(change);
    }
  }
  return kept;
};

/**
 * What `enable` changes: the root's workspaces leave out the copies, every
 * workspace dependency on a published package names its tarball instead,
 * and the root overrides each one, for the packages' own dependencies on
 * each other. `tarballs` maps each package to its tarball, relative to the
 * root.
 */
export const plan = (
  manifests: Map<string, Json>,
  packageDirs: string[],
  tarballs: Map<string, string>
): Change[] => {
  const changes: Change[] = [];
  const root = manifests.get('package.json')!;
  changes.push({
    after: packageDirs.filter(d => !COPIES.includes(d)).sort(),
    before: root.workspaces,
    file: 'package.json',
    path: ['workspaces']
  });
  const overrides = root.overrides as Json | undefined;
  changes.push({
    after: {
      ...overrides,
      ...Object.fromEntries(
        [...tarballs].map(([name, tarball]) => [name, `file:./${tarball}`])
      )
    },
    before: overrides,
    file: 'package.json',
    path: ['overrides']
  });
  for (const dir of packageDirs.filter(d => !COPIES.includes(d))) {
    const file = `${dir}/package.json`;
    const manifest = manifests.get(file);
    for (const field of ['dependencies', 'devDependencies']) {
      const deps = (manifest?.[field] ?? {}) as Record<string, string>;
      for (const [name, spec] of Object.entries(deps)) {
        const tarball = tarballs.get(name);
        if (tarball && spec.startsWith('workspace:')) {
          changes.push({
            after: `file:${relative(dir, tarball)}`,
            before: spec,
            file,
            path: [field, name]
          });
        }
      }
    }
  }
  return changes;
};

// -- Doing it ------------------------------------------------------------------------

const sh = (cmd: string[], cwd = ROOT) => {
  const r = spawnSync(cmd[0]!, cmd.slice(1), { cwd, stdio: 'inherit' });
  if (r.status !== 0) {
    throw new Error(`${cmd.join(' ')} failed in ${cwd}`);
  }
};
const out = (cmd: string[], cwd = ROOT) =>
  spawnSync(cmd[0]!, cmd.slice(1), { cwd, encoding: 'utf8' }).stdout.trim();

const readJson = (file: string) =>
  JSON.parse(readFileSync(join(ROOT, file), 'utf8')) as Json;
const writeJson = (file: string, value: Json) =>
  writeFileSync(join(ROOT, file), `${JSON.stringify(value, null, 2)}\n`);

const packageDirs = () =>
  readdirSync(join(ROOT, 'packages'))
    .map(d => `packages/${d}`)
    .filter(d => existsSync(join(ROOT, d, 'package.json')));

const manifestsFor = (changes: Change[]) =>
  new Map(
    [...new Set(['package.json', ...changes.map(c => c.file)])].map(f => [
      f,
      readJson(f)
    ])
  );

const mixDeps = () => {
  for (const dir of MIX) {
    sh(
      ['sh', '-c', 'mix deps.get >/dev/null 2>&1 || mix deps.get'],
      join(ROOT, dir)
    );
  }
};

const enable = (checkoutArg: string | undefined) => {
  if (existsSync(STATE)) {
    throw new Error(`a checkout is enabled already; run disable first`);
  }
  if (!checkoutArg) {
    throw new Error('usage: override.ts enable <odgn-ecs checkout>');
  }
  const checkout = realpathSync(resolve(checkoutArg));
  for (const need of ['tools/pack/pack.ts', 'impl/elixir/odgn_ecs/mix.exs']) {
    if (!existsSync(join(checkout, need))) {
      throw new Error(`${checkout} isn't an odgn-ecs checkout: no ${need}`);
    }
  }
  const commit = out(['git', 'rev-parse', 'HEAD'], checkout);
  const dirty = out(['git', 'status', '--porcelain'], checkout) !== '';
  console.log(
    `odgn-ecs: enabling ${checkout} at ${commit}${dirty ? ' (with uncommitted changes)' : ''}`
  );

  // the lockfiles as they are, to restore exactly
  const locks = Object.fromEntries(
    LOCKS.map(f => [f, readFileSync(join(ROOT, f), 'utf8')])
  );

  rmSync(join(ROOT, DIR), { force: true, recursive: true });
  mkdirSync(join(ROOT, DIR, 'packages'), { recursive: true });
  sh(['bun', 'tools/pack/pack.ts', join(ROOT, DIR, 'packages')], checkout);
  const tgz = readdirSync(join(ROOT, DIR, 'packages')).filter(f =>
    f.endsWith('.tgz')
  );
  const tarballs = new Map(
    PACKAGES.map(name => {
      const file = tgz.find(
        f => f.replace(/-\d+\.\d+\.\d+.*\.tgz$/, '') === name
      );
      if (!file) {
        throw new Error(`the checkout packed no ${name}`);
      }
      return [name, `${DIR}/packages/${file}`];
    })
  );
  symlinkSync(join(checkout, 'impl/elixir'), join(ROOT, DIR, 'elixir'));

  const manifests = new Map(
    ['package.json', ...packageDirs().map(d => `${d}/package.json`)].map(f => [
      f,
      readJson(f)
    ])
  );
  const changes = plan(manifests, packageDirs(), tarballs);
  const state: State = { changes, checkout, commit, locks };
  writeFileSync(STATE, `${JSON.stringify(state, null, 2)}\n`);
  const touched = manifestsFor(changes);
  apply(touched, changes);
  for (const [file, value] of touched) {
    writeJson(file, value);
  }
  sh(['bun', 'install']);
  mixDeps();
  report();
};

const disable = () => {
  if (!existsSync(STATE)) {
    throw new Error('no checkout is enabled');
  }
  const state = JSON.parse(readFileSync(STATE, 'utf8')) as State;
  const manifests = manifestsFor(state.changes);
  const kept = revert(manifests, state.changes);
  for (const [file, value] of manifests) {
    writeJson(file, value);
  }
  for (const c of kept) {
    console.error(
      `odgn-ecs: ${c.file} ${c.path.join('.')} was changed since enable; left as it is`
    );
  }
  for (const [file, text] of Object.entries(state.locks)) {
    writeFileSync(join(ROOT, file), text);
  }
  rmSync(join(ROOT, DIR), { force: true, recursive: true });
  sh(['bun', 'install', '--frozen-lockfile']);
  mixDeps();
  console.log('odgn-ecs: disabled; the workspace uses its own copies again');
  if (kept.length > 0) {
    process.exitCode = 1;
  }
};

// -- Where each dependency resolves ----------------------------------------------------

/** Where `name` resolves from `dir`, relative to the repository */
const resolvedFrom = (name: string, dir: string) => {
  try {
    return relative(
      ROOT,
      realpathSync(
        join(Bun.resolveSync(`${name}/package.json`, join(ROOT, dir)), '..')
      )
    );
  } catch {
    return undefined;
  }
};

/**
 * Where each odgn_ library comes from for a Mix project, as `mix deps`
 * reports it: a path, relative to the repository, or what else it names,
 * such as "Hex package"
 */
const mixPaths = (dir: string): Record<string, string> => {
  const text = out(['mix', 'deps'], join(ROOT, dir));
  const found: Record<string, string> = {};
  for (const [, app, source] of text.matchAll(
    /^\* (odgn_\w+) (?:[^\s(]\S* )?\(([^)]+)\)/gm
  )) {
    const path = resolve(ROOT, dir, source!);
    found[app!] = existsSync(path)
      ? relative(ROOT, realpathSync(path))
      : source!;
  }
  return found;
};

/**
 * Prints where every ECS dependency resolves, and fails if any resolves to
 * a copy the checkout should replace, or to nothing
 */
const report = () => {
  const enabled = existsSync(STATE);
  const state = enabled
    ? (JSON.parse(readFileSync(STATE, 'utf8')) as State)
    : undefined;
  const elixir = enabled ? realpathSync(join(ROOT, DIR, 'elixir')) : undefined;
  console.log(
    enabled
      ? `odgn-ecs: the checkout ${state!.checkout} at ${state!.commit}`
      : "odgn-ecs: the workspace's own copies"
  );
  let wrong = 0;
  const line = (
    where: string,
    what: string,
    to: string | undefined,
    ok: boolean
  ) => {
    console.log(
      `  ${ok ? 'ok  ' : 'FAIL'} ${where}: ${what} → ${to ?? 'nothing'}`
    );
    wrong += ok ? 0 : 1;
  };
  for (const dir of packageDirs().filter(d => !COPIES.includes(d))) {
    const deps = { ...(readJson(`${dir}/package.json`).dependencies as Json) };
    for (const name of PACKAGES.filter(n => n in deps)) {
      const to = resolvedFrom(name, dir);
      const fromCopy = COPIES.some(c => to === c || to?.startsWith(`${c}/`));
      line(dir, name, to, to !== undefined && (enabled ? !fromCopy : fromCopy));
    }
  }
  for (const dir of MIX) {
    for (const [app, to] of Object.entries(mixPaths(dir))) {
      const inCheckout =
        elixir !== undefined && join(ROOT, to).startsWith(elixir);
      line(dir, app, to, enabled ? inCheckout : to.startsWith('packages/'));
    }
  }
  if (wrong > 0) {
    throw new Error(`${wrong} dependencies resolve to the wrong place`);
  }
};

if (import.meta.main) {
  const [command, arg] = process.argv.slice(2);
  try {
    if (command === 'enable') {
      enable(arg);
    } else if (command === 'disable') {
      disable();
    } else if (command === 'status') {
      report();
    } else {
      console.error(
        'usage: override.ts enable <odgn-ecs checkout> | status | disable'
      );
      process.exit(2);
    }
  } catch (error) {
    console.error(
      `odgn-ecs: ${error instanceof Error ? error.message : String(error)}`
    );
    process.exit(1);
  }
}
