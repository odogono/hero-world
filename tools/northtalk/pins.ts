#!/usr/bin/env bun
// Checks that Hero World and the ECS libraries it uses name one NorthTalk
// pairing (ADR 0021): every package.json that depends on `@northtalk/ts`
// names one exact release, and every mix.exs pins `north_talk` to the commit
// that release was published from (its registry `gitHead`).
//
// It checks Mua's direct dependencies (mua-world, mua_world, mua_server) and
// the odgn-ecs adapter and engine in both languages: the installed releases,
// or, while tools/ecs/override.ts has a candidate odgn-ecs checkout enabled,
// the candidate's. Each of those must pin NorthTalk; a missing pin, a
// mismatch, or nothing to check fails. Run it after `bun run setup`, which
// installs the releases.
//
//   bun tools/northtalk/pins.ts
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '../..');

/** Elixir source less its `#` comments, keeping a `#` inside a string */
export const withoutComments = (source: string) =>
  source.replace(/"(?:\\.|[^"\\])*"|#[^\n]*/g, m =>
    m.startsWith('#') ? '' : m
  );

/**
 * The ref a mix.exs's active `north_talk` dependency pins, or undefined if
 * it has none: a commented-out one doesn't count
 */
export const mixRef = (source: string): string | undefined =>
  /\{:north_talk,[^}]*?ref:\s*"([0-9a-f]+)"/s.exec(
    withoutComments(source)
  )?.[1];

/** The exact `@northtalk/ts` version a package.json depends on */
export const tsVersion = (json: string): string | undefined => {
  const v = (JSON.parse(json) as { dependencies?: Record<string, string> })
    .dependencies?.['@northtalk/ts'];
  return v && /^\d+\.\d+\.\d+$/.test(v) ? v : undefined;
};

/** A manifest that must pin NorthTalk, and what it pins */
export type Pin = { file: string; pin: string | undefined };

/** The problems with these pins, if any */
export const pinErrors = (
  ts: Pin[],
  mix: Pin[],
  gitHead: (version: string) => string | undefined
): string[] => {
  const errors: string[] = [];
  if (ts.length === 0 || mix.length === 0) {
    errors.push('found no package.json or no mix.exs to check');
  }
  for (const { file, pin } of ts) {
    if (!pin) {
      errors.push(`${file} must depend on an exact @northtalk/ts version`);
    }
  }
  for (const { file, pin } of mix) {
    if (!pin) {
      errors.push(`${file} must pin north_talk to a ref`);
    }
  }
  const versions = [...new Set(ts.map(p => p.pin).filter(Boolean))] as string[];
  if (versions.length > 1) {
    errors.push(
      `the package.json files name different @northtalk/ts releases: ${ts
        .map(p => `${p.file} ${p.pin}`)
        .join(', ')}`
    );
  }
  const [version] = versions;
  const head = version ? gitHead(version) : undefined;
  if (version && !head) {
    errors.push(`@northtalk/ts ${version} has no gitHead in the registry`);
  }
  for (const { file, pin } of mix) {
    if (pin && head && pin !== head) {
      errors.push(
        `${file} pins odgn-talk ${pin}, but @northtalk/ts ${version} is ${head}`
      );
    }
  }
  return errors;
};

/** Mua's own, which always pin NorthTalk */
const MUA_TS = ['packages/mua-world/package.json'];
const MUA_MIX = ['packages/mua_world/mix.exs', 'packages/mua_server/mix.exs'];
/** The released odgn-ecs adapter and engine, as installed */
const RELEASED_TS = [
  'packages/mua-world/node_modules/@odgn/ecs-talk/package.json',
  'packages/mua-world/node_modules/@odgn/ecs-engine/package.json'
];
/** Git dependencies, so each is the whole odgn-ecs checkout at the tag */
const RELEASED_MIX = ['mua_world', 'mua_server'].flatMap(app =>
  ['odgn_ecs_talk', 'odgn_ecs_engine'].map(
    lib => `packages/${app}/deps/${lib}/impl/elixir/${lib}/mix.exs`
  )
);
/** A candidate odgn-ecs checkout's, while one is enabled */
const CANDIDATE_TS = [
  'impl/ts/ecs-talk/package.json',
  'impl/ts/ecs-engine/package.json'
];
const CANDIDATE_MIX = [
  'impl/elixir/odgn_ecs_talk/mix.exs',
  'impl/elixir/odgn_ecs_engine/mix.exs'
];

/** The manifests to check: Mua's, and the releases' or a candidate's */
export const manifests = (root: string) => {
  const state = join(root, '.odgn-ecs/state.json');
  const checkout = existsSync(state)
    ? (JSON.parse(readFileSync(state, 'utf8')) as { checkout: string }).checkout
    : undefined;
  const at = (base: string, label: string) => (file: string) => ({
    label: `${label}${file}`,
    path: join(base, file)
  });
  const ts = [
    ...MUA_TS.map(at(root, '')),
    ...(checkout
      ? CANDIDATE_TS.map(at(checkout, 'candidate:'))
      : RELEASED_TS.map(at(root, '')))
  ];
  const mix = [
    ...MUA_MIX.map(at(root, '')),
    ...(checkout
      ? CANDIDATE_MIX.map(at(checkout, 'candidate:'))
      : RELEASED_MIX.map(at(root, '')))
  ];
  return { checkout, mix, ts };
};

const fetchGitHead = async (version: string) => {
  const response = await fetch(
    `https://registry.npmjs.org/@northtalk/ts/${version}`
  );
  if (!response.ok) {
    throw new Error(`registry: @northtalk/ts ${version}: ${response.status}`);
  }
  return ((await response.json()) as { gitHead?: string }).gitHead;
};

const read = (path: string) =>
  existsSync(path) ? readFileSync(path, 'utf8') : undefined;

if (import.meta.main) {
  const found = manifests(ROOT);
  const ts = found.ts.map(({ label, path }) => {
    const text = read(path);
    return { file: label, pin: text ? tsVersion(text) : undefined };
  });
  const mix = found.mix.map(({ label, path }) => {
    const text = read(path);
    return { file: label, pin: text ? mixRef(text) : undefined };
  });
  const versions = [...new Set(ts.map(p => p.pin).filter(Boolean))] as string[];
  const heads = new Map(
    await Promise.all(
      versions.map(async v => [v, await fetchGitHead(v)] as const)
    )
  );
  const errors = pinErrors(ts, mix, v => heads.get(v));
  for (const error of errors) {
    console.error(`northtalk pins: ${error}`);
  }
  if (errors.length === 0) {
    console.log(
      `northtalk pins: @northtalk/ts ${versions[0]} in ${ts.length} package.json files and ${mix.length} mix.exs files at ${heads.get(versions[0]!)}` +
        (found.checkout ? `, with the candidate ${found.checkout}` : '')
    );
  }
  process.exit(errors.length === 0 ? 0 : 1);
}
