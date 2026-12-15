import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from 'bun:test';

import { manifests, mixRef, pinErrors, tsVersion } from './pins';

const HEAD = '5bae9a9938925d7609476726b4cc8b5acd33277e';
const heads = (v: string) => (v === '0.7.0' ? HEAD : undefined);

test('reads the ref a mix.exs pins', () => {
  const source = `{:north_talk,\n github: "odogono/odgn-talk",\n sparse: "impl/elixir",\n ref: "${HEAD}"},`;
  expect(mixRef(source)).toBe(HEAD);
  expect(mixRef('{:jason, "~> 1.4"}')).toBeUndefined();
});

test('reads the active pin, never a commented-out one', () => {
  const active = `{:north_talk, github: "odogono/odgn-talk", ref: "${HEAD}"}`;
  expect(mixRef(`# {:north_talk, ref: "abcdef"}\n${active}`)).toBe(HEAD);
  expect(mixRef(`${active} # was ref: "abcdef"`)).toBe(HEAD);
  expect(
    mixRef('    # {:north_talk, github: "odogono/odgn-talk", ref: "abcdef"},')
  ).toBeUndefined();
  // a # in a string is no comment
  expect(mixRef(`x = "#{y}"\n${active}`)).toBe(HEAD);
});

test('reads only an exact @northtalk/ts version', () => {
  expect(tsVersion('{"dependencies":{"@northtalk/ts":"0.7.0"}}')).toBe('0.7.0');
  expect(
    tsVersion('{"dependencies":{"@northtalk/ts":"^0.7.0"}}')
  ).toBeUndefined();
});

test('accepts every manifest on one pairing', () => {
  expect(
    pinErrors(
      [{ file: 'a/package.json', pin: '0.7.0' }],
      [{ file: 'a/mix.exs', pin: HEAD }],
      heads
    )
  ).toEqual([]);
});

test('rejects a missing pin, a mismatch, and nothing to check', () => {
  expect(
    pinErrors(
      [
        { file: 'a/package.json', pin: '0.7.0' },
        { file: 'candidate:b/package.json', pin: undefined }
      ],
      [
        { file: 'a/mix.exs', pin: HEAD },
        { file: 'candidate:b/mix.exs', pin: 'abc123' },
        { file: 'c/mix.exs', pin: undefined }
      ],
      heads
    )
  ).toEqual([
    'candidate:b/package.json must depend on an exact @northtalk/ts version',
    'c/mix.exs must pin north_talk to a ref',
    `candidate:b/mix.exs pins odgn-talk abc123, but @northtalk/ts 0.7.0 is ${HEAD}`
  ]);
  expect(
    pinErrors(
      [
        { file: 'a/package.json', pin: '0.7.0' },
        { file: 'b/package.json', pin: '0.8.0' }
      ],
      [{ file: 'a/mix.exs', pin: HEAD }],
      heads
    )[0]
  ).toContain('different @northtalk/ts releases');
  expect(pinErrors([], [], heads)).toEqual([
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
      'packages/mua-world/node_modules/@odgn/ecs-talk/package.json',
      'packages/mua-world/node_modules/@odgn/ecs-engine/package.json'
    ]);
    expect(released.mix.map(m => m.label)).toEqual([
      'packages/mua_world/mix.exs',
      'packages/mua_server/mix.exs',
      'packages/mua_world/deps/odgn_ecs_talk/impl/elixir/odgn_ecs_talk/mix.exs',
      'packages/mua_world/deps/odgn_ecs_engine/impl/elixir/odgn_ecs_engine/mix.exs',
      'packages/mua_server/deps/odgn_ecs_talk/impl/elixir/odgn_ecs_talk/mix.exs',
      'packages/mua_server/deps/odgn_ecs_engine/impl/elixir/odgn_ecs_engine/mix.exs'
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
      'candidate:impl/ts/ecs-talk/package.json',
      'candidate:impl/ts/ecs-engine/package.json'
    ]);
    expect(candidate.mix.map(m => m.label)).toEqual([
      'packages/mua_world/mix.exs',
      'packages/mua_server/mix.exs',
      'candidate:impl/elixir/odgn_ecs_talk/mix.exs',
      'candidate:impl/elixir/odgn_ecs_engine/mix.exs'
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
