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
// and installs those tarballs in place of the releases, with the root's
// `overrides`. It links .odgn-ecs/elixir to the checkout's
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
 * What `enable` changes: the root overrides each published package with its
 * tarball, which every dependency on it then installs, Mua's and the
 * packages' own on each other. `tarballs` maps each package to its tarball,
 * relative to the root.
 */
export const plan = (
  manifests: Map<string, Json>,
  tarballs: Map<string, string>
): Change[] => {
  const changes: Change[] = [];
  const root = manifests.get('package.json')!;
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

  const changes = plan(
    new Map([['package.json', readJson('package.json')]]),
    tarballs
  );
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
  sh(['bun', 'install', '--frozen-lockfile']);
  mixDeps();
  console.log("odgn-ecs: disabled; Hero World uses odgn-ecs's releases again");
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

/** One odgn_ library in `mix deps`: its version, source and lock */
export type MixDep = { locked?: string; source: string; version?: string };

/**
 * The odgn_ libraries in `mix deps` output: `* odgn_ecs 0.1.0 (Hex package)
 * (mix)`, then `locked at 0.1.0 (odgn_ecs) 444100ba` or `locked at 66bee85
 * (tag: v0.1.0)`
 */
export const mixEntries = (text: string): Record<string, MixDep> => {
  const found: Record<string, MixDep> = {};
  for (const [, app, version, source, rest] of text.matchAll(
    /^\* (odgn_\w+) (?:([^\s(]\S*) )?\(([^)]+)\)[^\n]*\n((?: {2}[^\n]*\n?)*)/gm
  )) {
    found[app!] = {
      locked: /^ {2}locked at (.+)$/m.exec(rest ?? '')?.[1]?.trim(),
      source: source!,
      version
    };
  }
  return found;
};

/**
 * Where each odgn_ library comes from for a Mix project, as `mix deps`
 * reports it: a path, relative to the repository, or what else it names,
 * such as "Hex package"
 */
const mixDepsOf = (dir: string): Record<string, MixDep> => {
  const found = mixEntries(must(['mix', 'deps'], join(ROOT, dir)));
  for (const dep of Object.values(found)) {
    const path = resolve(ROOT, dir, dep.source);
    if (existsSync(path)) {
      dep.source = relative(ROOT, realpathSync(path));
    }
  }
  return found;
};

/** The four libraries, which each Mix project must take from one place */
const APPS = ['odgn_ecs', 'odgn_edl', 'odgn_ecs_talk', 'odgn_ecs_engine'];

/**
 * What is wrong with a released library in a Mix project, if anything: the
 * store and EDL must come from Hex, the adapter and engine from odgn-ecs's
 * tag, locked at `version`, and at that version once compiled. `git` and
 * `version` are the project's `@ecs_git` and `@ecs_version`.
 */
export const mixReleaseProblem = (
  app: string,
  dep: MixDep | undefined,
  git: string,
  version: string
): string | undefined => {
  if (!dep) {
    return 'not in mix deps';
  }
  const hex = app === 'odgn_ecs' || app === 'odgn_edl';
  const source = hex ? 'Hex package' : `${git} - v${version}`;
  if (dep.source !== source) {
    return `from ${dep.source}, not ${source}`;
  }
  // `mix deps` gives the version only once the library is compiled; the
  // lock pins it either way
  if (dep.version !== undefined && dep.version !== version) {
    return `version ${dep.version}, not ${version}`;
  }
  const locked = hex
    ? dep.locked?.startsWith(`${version} (${app})`)
    : dep.locked?.endsWith(`(tag: v${version})`);
  return locked ? undefined : `locked at ${dep.locked ?? 'nothing'}`;
};

/** A Mix project's `@ecs_git` and `@ecs_version` */
const ecsRelease = (dir: string) => {
  const mix = readFileSync(join(ROOT, dir, 'mix.exs'), 'utf8');
  return {
    git: /@ecs_git "([^"]+)"/.exec(mix)?.[1] ?? '',
    version: /@ecs_version "([^"]+)"/.exec(mix)?.[1] ?? ''
  };
};

/** What bun.lock resolves `name` to: `@odgn/ecs@0.1.0`, or a local source */
export const lockedAs = (lock: string, name: string): string | undefined => {
  // a `packages` entry: `    "@odgn/ecs": ["@odgn/ecs@0.1.0", "", …]`
  const key = `    ${JSON.stringify(name)}: [`;
  const line = lock.split('\n').find(l => l.startsWith(key));
  const first = line && /^"(?:[^"\\]|\\.)*"/.exec(line.slice(key.length));
  return first ? (JSON.parse(first[0]) as string) : undefined;
};

/**
 * What is wrong with a released npm package, if anything: bun.lock must
 * take it from npm at the version Mua names, and what is installed must be
 * that package and version
 */
export const npmReleaseProblem = (
  name: string,
  wanted: string,
  locked: string | undefined,
  installed: { name?: unknown; version?: unknown } | undefined
): string | undefined => {
  if (locked !== `${name}@${wanted}`) {
    return locked
      ? `bun.lock has ${locked}, not ${name}@${wanted} from npm`
      : 'not in bun.lock';
  }
  if (installed?.name !== name || installed.version !== wanted) {
    return `installed is ${String(installed?.name)}@${String(installed?.version)}, not ${wanted}`;
  }
  return undefined;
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
 * the wrong place, or to nothing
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
      : "odgn-ecs: odgn-ecs's releases"
  );
  let wrong = 0;
  /** `problem` is true when it's wrong without a reason to give */
  const line = (
    where: string,
    what: string,
    to: string | undefined,
    problem: string | boolean | undefined
  ) => {
    const why = typeof problem === 'string' ? ` (${problem})` : '';
    console.log(
      `  ${problem ? 'FAIL' : 'ok  '} ${where}: ${what} → ${to ?? 'nothing'}${why}`
    );
    wrong += problem ? 1 : 0;
  };
  const lock = readFileSync(join(ROOT, 'bun.lock'), 'utf8');
  const unpacked = enabled ? unpack() : undefined;
  for (const dir of packageDirs()) {
    const deps = { ...(readJson(`${dir}/package.json`).dependencies as Json) };
    for (const name of PACKAGES.filter(n => n in deps)) {
      const to = resolvedFrom(name, dir);
      // enabled, it must be the very tarball: every file the same; else the
      // release bun.lock takes from npm, at the version Mua names
      const problem =
        to === undefined ||
        (enabled
          ? !sameFiles(unpacked!.get(name)!, join(ROOT, to))
          : !to.startsWith('node_modules/') ||
            to.includes(DIR) ||
            npmReleaseProblem(
              name,
              String(deps[name]),
              lockedAs(lock, name),
              readJson(`${to}/package.json`)
            ));
      line(dir, name, to, problem);
    }
  }
  for (const dir of MIX) {
    const found = mixDepsOf(dir);
    const { git, version } = ecsRelease(dir);
    for (const app of APPS) {
      const to = found[app]?.source;
      const inCheckout =
        to !== undefined &&
        elixir !== undefined &&
        join(ROOT, to).startsWith(`${elixir}/`);
      line(
        dir,
        app,
        to,
        enabled ? !inCheckout : mixReleaseProblem(app, found[app], git, version)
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
