#!/usr/bin/env bun
/* eslint-disable no-console */
// Points Hero World at an unpublished odogono/odgn-ecs checkout, and back
// (docs/agents/ecs-candidate.md).
//
//   bun tools/ecs/override.ts enable <odgn-ecs checkout>
//   bun tools/ecs/override.ts status
//   bun tools/ecs/override.ts disable [--force]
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
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '../..');
export const DIR = '.odgn-ecs';
const STATE = join(ROOT, DIR, 'state.json');

/** The npm packages odgn-ecs publishes */
export const PACKAGES = ['@odgn/ecs', '@odgn/ecs-talk', '@odgn/ecs-engine'];
/** The file a package is packed in: `@odgn/ecs` 0.1.0 is odgn-ecs-0.1.0.tgz */
const packedAs = (name: string) => name.replace(/^@/, '').replace('/', '-');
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
  /**
   * An object `enable` made to hold others' changes: undone only if it is
   * empty again, and left quietly if something else was put in it
   */
  container?: true;
  file: string;
  path: string[];
};
type State = {
  changes: Change[];
  checkout: string;
  commit: string;
  /** The lockfiles before `enable`, to put back */
  locks: Record<string, string>;
  /** The lockfiles after `enable`, to tell whether anything changed them since */
  enabledLocks?: Record<string, string>;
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
    // a copy, so later edits to the manifest never edit the record
    set(manifests.get(file)!, path, structuredClone(after));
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
    } else if (!change.container) {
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
  // each override on its own, in an `overrides` made for them if need be
  if (root.overrides === undefined) {
    changes.push({
      after: {},
      before: undefined,
      container: true,
      file: 'package.json',
      path: ['overrides']
    });
  }
  for (const [name, tarball] of tarballs) {
    changes.push({
      after: `file:./${tarball}`,
      before: get(root, ['overrides', name]),
      file: 'package.json',
      path: ['overrides', name]
    });
  }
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

/**
 * Whether Mua names its ECS as the workspace's copies, rather than as
 * odgn-ecs's releases from the registries, once it has switched
 */
const namesCopies = () => {
  const deps = readJson('packages/mua-world/package.json').dependencies as Json;
  // the copies are named odgn-ecs; the releases @odgn/ecs
  return String(deps['@odgn/ecs'] ?? deps['odgn-ecs']).startsWith('workspace:');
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
/** A command's output, failing if it does */
const must = (cmd: string[], cwd = ROOT) => {
  const r = spawnSync(cmd[0]!, cmd.slice(1), { cwd, encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(
      `${cmd.join(' ')} failed in ${relative(ROOT, cwd) || '.'}: ${(r.stderr || String(r.error ?? `exit ${r.status}`)).trim()}`
    );
  }
  return r.stdout;
};
const readLocks = () =>
  Object.fromEntries(LOCKS.map(f => [f, readFileSync(join(ROOT, f), 'utf8')]));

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
  const locks = readLocks();

  rmSync(join(ROOT, DIR), { force: true, recursive: true });
  mkdirSync(join(ROOT, DIR, 'packages'), { recursive: true });
  sh(['bun', 'tools/pack/pack.ts', join(ROOT, DIR, 'packages')], checkout);
  const tgz = readdirSync(join(ROOT, DIR, 'packages')).filter(f =>
    f.endsWith('.tgz')
  );
  const tarballs = new Map(
    PACKAGES.map(name => {
      const file = tgz.find(
        f => f.replace(/-\d+\.\d+\.\d+.*\.tgz$/, '') === packedAs(name)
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
  try {
    const touched = manifestsFor(changes);
    apply(touched, changes);
    for (const [file, value] of touched) {
      writeJson(file, value);
    }
    sh(['bun', 'install']);
    mixDeps();
    state.enabledLocks = readLocks();
    writeFileSync(STATE, `${JSON.stringify(state, null, 2)}\n`);
    report();
  } catch (error) {
    // nothing is left half enabled
    console.error('odgn-ecs: enabling failed; disabling again');
    disable({ force: true });
    throw error;
  }
};

const disable = ({ force = false } = {}) => {
  if (!existsSync(STATE)) {
    throw new Error('no checkout is enabled');
  }
  const state = JSON.parse(readFileSync(STATE, 'utf8')) as State;
  // A lockfile changed since enable, as by `bun add`, would be lost. Stop
  // before changing anything, with the state kept to try again
  const changed = force
    ? []
    : LOCKS.filter(
        f =>
          state.enabledLocks &&
          readFileSync(join(ROOT, f), 'utf8') !== state.enabledLocks[f]
      );
  if (changed.length > 0) {
    throw new Error(
      `${changed.join(' and ')} changed since enable, and disable would lose that. ` +
        'Undo the change and disable, or run `disable --force` to restore the lockfiles from before enable, then make the change again.'
    );
  }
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
  try {
    sh(['bun', 'install', '--frozen-lockfile']);
    mixDeps();
  } catch (error) {
    // Once Mua names odgn-ecs's releases, they can't be installed until
    // they are published; the tracked files are back as they were either way
    if (namesCopies()) {
      throw error;
    }
    console.error(
      "odgn-ecs: disabled, but odgn-ecs's releases couldn't be installed. " +
        'Until they are published, enable a candidate to work on this branch.'
    );
    return;
  }
  console.log(
    namesCopies()
      ? 'odgn-ecs: disabled; the workspace uses its own copies again'
      : "odgn-ecs: disabled; Hero World uses odgn-ecs's releases again"
  );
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
  const text = must(['mix', 'deps'], join(ROOT, dir));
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

/** The four libraries, which each Mix project must take from one place */
const APPS = ['odgn_ecs', 'odgn_edl', 'odgn_ecs_talk', 'odgn_ecs_engine'];

/**
 * Where `mix deps` says each library comes from in a Mix project when
 * released: the store and EDL from Hex, the adapter and engine from
 * odgn-ecs's tag, as the project's `@ecs_git` and `@ecs_version` name it
 */
const releasedFrom = (dir: string, app: string) => {
  const mix = readFileSync(join(ROOT, dir, 'mix.exs'), 'utf8');
  const version = /@ecs_version "([^"]+)"/.exec(mix)?.[1];
  const git = /@ecs_git "([^"]+)"/.exec(mix)?.[1];
  return app === 'odgn_ecs' || app === 'odgn_edl'
    ? 'Hex package'
    : `${git} - v${version}`;
};

/** The enabled tarballs, unpacked, by package */
const unpack = () => {
  const into = mkdtempSync(join(tmpdir(), 'odgn-ecs-tarballs-'));
  const found = new Map<string, string>();
  for (const file of readdirSync(join(ROOT, DIR, 'packages'))) {
    const name = PACKAGES.find(
      n => file.replace(/-\d+\.\d+\.\d+.*\.tgz$/, '') === packedAs(n)
    );
    if (name) {
      mkdirSync(join(into, name), { recursive: true });
      must([
        'tar',
        '-xzf',
        join(ROOT, DIR, 'packages', file),
        '-C',
        join(into, name)
      ]);
      found.set(name, join(into, name, 'package'));
    }
  }
  return found;
};

/** Every file under `dir`, relative to it, less what an install adds */
const filesIn = (dir: string, under = ''): string[] =>
  readdirSync(join(dir, under), { withFileTypes: true }).flatMap(e =>
    e.name === 'node_modules' || (under === '' && e.name === '.bun-tag')
      ? []
      : e.isDirectory()
        ? filesIn(dir, join(under, e.name))
        : [join(under, e.name)]
  );

/** Whether `installed` holds exactly the tarball's files */
const sameFiles = (tarball: string, installed: string) => {
  const want = filesIn(tarball).sort();
  const have = filesIn(installed).sort();
  return (
    JSON.stringify(want) === JSON.stringify(have) &&
    want.every(f =>
      readFileSync(join(tarball, f)).equals(readFileSync(join(installed, f)))
    )
  );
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
  // Mua names its ECS as workspace copies, or as releases from the
  // registries once it has switched to odgn-ecs
  const copies = namesCopies();
  console.log(
    enabled
      ? `odgn-ecs: the checkout ${state!.checkout} at ${state!.commit}`
      : copies
        ? "odgn-ecs: the workspace's own copies"
        : "odgn-ecs: odgn-ecs's releases"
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
  const unpacked = enabled ? unpack() : undefined;
  for (const dir of packageDirs().filter(d => !COPIES.includes(d))) {
    const deps = { ...(readJson(`${dir}/package.json`).dependencies as Json) };
    for (const name of PACKAGES.filter(n => n in deps)) {
      const to = resolvedFrom(name, dir);
      const fromCopy = COPIES.some(c => to === c || to?.startsWith(`${c}/`));
      // enabled, it must be the very tarball: every file the same
      const ok =
        to !== undefined &&
        (enabled
          ? sameFiles(unpacked!.get(name)!, join(ROOT, to))
          : copies
            ? fromCopy
            : to.startsWith('node_modules/') && !to.includes(DIR));
      line(dir, name, to, ok);
    }
  }
  for (const dir of MIX) {
    const paths = mixPaths(dir);
    for (const app of APPS) {
      const to = paths[app];
      const inCheckout =
        to !== undefined &&
        elixir !== undefined &&
        join(ROOT, to).startsWith(`${elixir}/`);
      line(
        dir,
        app,
        to,
        enabled
          ? inCheckout
          : copies
            ? to?.startsWith('packages/odgn_') === true
            : to === releasedFrom(dir, app)
      );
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
      disable({ force: arg === '--force' });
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
