import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from 'bun:test';

import {
  manifests,
  mixVersion,
  pinErrors,
  releaseCommit,
  tsVersion
} from './pins';

const HEAD = '5bae9a9938925d7609476726b4cc8b5acd33277e';
const heads = (v: string) => (v === '0.20.0' ? HEAD : undefined);
const commits = (v: string) => (v === '0.7.0' ? HEAD : undefined);

test('reads the exact Hex release a mix.exs names', () => {
  expect(mixVersion('{:north_talk, "== 0.7.0"},')).toBe('0.7.0');
  expect(mixVersion('{:north_talk, "~> 0.7.0"},')).toBeUndefined();
  expect(
    mixVersion(
      `{:north_talk,\n github: "odogono/odgn-talk",\n ref: "${HEAD}"},`
    )
  ).toBeUndefined();
  expect(mixVersion('{:jason, "~> 1.4"}')).toBeUndefined();
});

test('reads the active pin, never a commented-out one', () => {
  const active = '{:north_talk, "== 0.7.0"}';
  expect(mixVersion(`# {:north_talk, "== 0.6.0"}\n${active}`)).toBe('0.7.0');
  expect(mixVersion(`${active} # was "== 0.6.0"`)).toBe('0.7.0');
  expect(mixVersion('    # {:north_talk, "== 0.7.0"},')).toBeUndefined();
  // a # in a string is no comment
  expect(mixVersion(`x = "#{y}"\n${active}`)).toBe('0.7.0');
});

test('reads only an exact @northtalk/ts version', () => {
  expect(tsVersion('{"dependencies":{"@northtalk/ts":"0.7.0"}}')).toBe('0.7.0');
  expect(
    tsVersion('{"dependencies":{"@northtalk/ts":"^0.7.0"}}')
  ).toBeUndefined();
});

test('peels an annotated tag to its commit', () => {
  const tag = 'refs/tags/elixir-v0.7.0';
  expect(releaseCommit(tag, `abc\t${tag}\n${HEAD}\t${tag}^{}\n`)).toBe(HEAD);
  expect(releaseCommit(tag, `${HEAD}\t${tag}\n`)).toBe(HEAD);
  expect(releaseCommit(tag, '')).toBeUndefined();
});

test('accepts every manifest on one pairing', () => {
  expect(
    pinErrors(
      [{ file: 'a/package.json', pin: '0.20.0' }],
      [{ file: 'a/mix.exs', pin: '0.7.0' }],
      heads,
      commits
    )
  ).toEqual([]);
});

test('rejects a missing pin, a mismatch, and nothing to check', () => {
  expect(
    pinErrors(
      [
        { file: 'a/package.json', pin: '0.20.0' },
        { file: 'candidate:b/package.json', pin: undefined }
      ],
      [
        { file: 'a/mix.exs', pin: '0.7.0' },
        { file: 'c/mix.exs', pin: undefined }
      ],
      heads,
      commits
    )
  ).toEqual([
    'candidate:b/package.json must depend on an exact @northtalk/ts version',
    'c/mix.exs must depend on an exact north_talk Hex version'
  ]);
  expect(
    pinErrors(
      [{ file: 'a/package.json', pin: '0.20.0' }],
      [
        { file: 'a/mix.exs', pin: '0.7.0' },
        { file: 'candidate:b/mix.exs', pin: '0.6.0' }
      ],
      heads,
      v => (v === '0.6.0' ? 'abc123' : commits(v))
    )[0]
  ).toContain('different north_talk releases');
  expect(
    pinErrors(
      [{ file: 'a/package.json', pin: '0.20.0' }],
      [{ file: 'a/mix.exs', pin: '0.6.0' }],
      heads,
      v => (v === '0.6.0' ? 'abc123' : undefined)
    )
  ).toEqual([
    `north_talk 0.6.0 is abc123, but @northtalk/ts 0.20.0 is ${HEAD}`
  ]);
  expect(
    pinErrors(
      [{ file: 'a/package.json', pin: '0.20.0' }],
      [{ file: 'a/mix.exs', pin: '0.9.0' }],
      heads,
      commits
    )
  ).toEqual(['north_talk 0.9.0 has no elixir-v0.9.0 tag']);
  expect(
    pinErrors(
      [
        { file: 'a/package.json', pin: '0.20.0' },
        { file: 'b/package.json', pin: '0.21.0' }
      ],
      [{ file: 'a/mix.exs', pin: '0.7.0' }],
      heads,
      commits
    )[0]
  ).toContain('different @northtalk/ts releases');
  expect(pinErrors([], [], heads, commits)).toEqual([
    'found no package.json or no mix.exs to check'
  ]);
});

test("checks Mua's manifests, and the releases' or a candidate's", () => {
  const root = mkdtempSync(join(tmpdir(), 'pins-'));
  try {
    const released = manifests(root);
    expect(released.checkout).toBeUndefined();
    expect(released.ts.map(m => m.label)).toEqual([
      'packages/mua-world/package.json',
      'packages/mua-world/node_modules/@odgn/ecs-talk/package.json'
    ]);
    expect(released.mix.map(m => m.label)).toEqual([
      'packages/mua_world/mix.exs',
      'packages/mua_server/mix.exs',
      'packages/mua_world/deps/odgn_ecs_talk/impl/elixir/odgn_ecs_talk/mix.exs',
      'packages/mua_server/deps/odgn_ecs_talk/impl/elixir/odgn_ecs_talk/mix.exs'
    ]);

    mkdirSync(join(root, '.odgn-ecs'));
    writeFileSync(
      join(root, '.odgn-ecs/state.json'),
      JSON.stringify({ checkout: '/elsewhere/odgn-ecs' })
    );
    const candidate = manifests(root);
    expect(candidate.checkout).toBe('/elsewhere/odgn-ecs');
    expect(candidate.ts.map(m => m.label)).toEqual([
      'packages/mua-world/package.json',
      'candidate:impl/ts/ecs-talk/package.json'
    ]);
    expect(candidate.mix.map(m => m.label)).toEqual([
      'packages/mua_world/mix.exs',
      'packages/mua_server/mix.exs',
      'candidate:impl/elixir/odgn_ecs_talk/mix.exs'
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
