import { expect, test } from 'bun:test';

import {
  apply,
  lockedAs,
  mixEntries,
  mixReleaseProblem,
  npmReleaseProblem,
  plan,
  revert
} from './override';

type Json = Record<string, unknown>;

const TARBALLS = new Map([
  ['@odgn/ecs', '.odgn-ecs/packages/odgn-ecs-0.3.0.tgz'],
  ['@odgn/ecs-sqlite', '.odgn-ecs/packages/odgn-ecs-sqlite-0.3.0.tgz'],
  ['@odgn/ecs-talk', '.odgn-ecs/packages/odgn-ecs-talk-0.3.0.tgz']
]);

const manifests = () =>
  new Map<string, Json>([
    [
      'package.json',
      {
        name: 'hero-world',
        workspaces: ['packages/mua-local', 'packages/mua-world']
      }
    ]
  ]);

const text = (m: Map<string, Json>) => JSON.stringify([...m]);

test('enable overrides each release with its tarball, by a relative path', () => {
  const m = manifests();
  apply(m, plan(m, TARBALLS));

  expect(m.get('package.json')!.overrides).toEqual({
    '@odgn/ecs': 'file:./.odgn-ecs/packages/odgn-ecs-0.3.0.tgz',
    '@odgn/ecs-sqlite': 'file:./.odgn-ecs/packages/odgn-ecs-sqlite-0.3.0.tgz',
    '@odgn/ecs-talk': 'file:./.odgn-ecs/packages/odgn-ecs-talk-0.3.0.tgz'
  });
  expect(m.get('package.json')!.workspaces).toEqual([
    'packages/mua-local',
    'packages/mua-world'
  ]);
  expect(text(m)).not.toContain('/Users/');
});

test('enable then disable, twice, gives the manifests back as they were', () => {
  const m = manifests();
  const original = text(m);
  for (let i = 0; i < 2; i++) {
    const changes = plan(m, TARBALLS);
    apply(m, changes);
    expect(text(m)).not.toBe(original);
    expect(revert(m, changes)).toEqual([]);
    expect(text(m)).toBe(original);
  }
});

test('disable keeps edits made while enabled, and reports a value it would undo', () => {
  const m = manifests();
  const changes = plan(m, TARBALLS);
  apply(m, changes);
  const root = m.get('package.json')!;
  // an unrelated edit, and one to a value enable set
  root.private = true;
  (root.overrides as Json)['@odgn/ecs-talk'] = '0.2.0';

  const kept = revert(m, changes);

  expect(kept.map(c => c.path.join('.'))).toEqual(['overrides.@odgn/ecs-talk']);
  expect(root).toEqual({
    name: 'hero-world',
    overrides: { '@odgn/ecs-talk': '0.2.0' },
    private: true,
    workspaces: ['packages/mua-local', 'packages/mua-world']
  });
});

test('disable takes out only its own overrides, keeping one added meanwhile', () => {
  for (const before of [undefined, { left: '1.0.0' }]) {
    const m = manifests();
    if (before) {
      m.get('package.json')!.overrides = { ...before };
    }
    // as state.json holds them
    const changes = JSON.parse(JSON.stringify(plan(m, TARBALLS))) as ReturnType<
      typeof plan
    >;
    apply(m, changes);
    (m.get('package.json')!.overrides as Json)['added'] = '2.0.0';

    expect(revert(m, changes)).toEqual([]);
    expect(m.get('package.json')!.overrides).toEqual({
      ...before,
      added: '2.0.0'
    });
  }
});

test("disable removes the overrides it made, once they're empty", () => {
  const m = manifests();
  const changes = plan(m, TARBALLS);
  apply(m, changes);
  revert(m, changes);
  expect('overrides' in m.get('package.json')!).toBe(false);
});

const LOCK = `{
  "workspaces": {
    "packages/mua-world": {
      "dependencies": {
        "@odgn/ecs": "0.3.0",
      },
    },
  },
  "packages": {
    "@odgn/ecs": ["@odgn/ecs@0.3.0", "", {}, "sha512-x"],

    "@odgn/ecs-talk": ["@odgn/ecs-talk@file:.odgn-ecs/packages/odgn-ecs-talk-0.3.0.tgz", {}],
  }
}`;

test('reads what bun.lock resolves a package to', () => {
  expect(lockedAs(LOCK, '@odgn/ecs')).toBe('@odgn/ecs@0.3.0');
  expect(lockedAs(LOCK, '@odgn/ecs-talk')).toBe(
    '@odgn/ecs-talk@file:.odgn-ecs/packages/odgn-ecs-talk-0.3.0.tgz'
  );
  expect(lockedAs(LOCK, '@odgn/ecs-sqlite')).toBeUndefined();
});

test('a released npm package must be locked from npm and installed at its version', () => {
  const release = { name: '@odgn/ecs', version: '0.3.0' };
  expect(
    npmReleaseProblem('@odgn/ecs', '0.3.0', '@odgn/ecs@0.3.0', release)
  ).toBeUndefined();
  // another version installed, though the lock and the path say 0.3.0
  expect(
    npmReleaseProblem('@odgn/ecs', '0.3.0', '@odgn/ecs@0.3.0', {
      name: '@odgn/ecs',
      version: '0.4.0-local'
    })
  ).toBe('installed is @odgn/ecs@0.4.0-local, not 0.3.0');
  expect(
    npmReleaseProblem('@odgn/ecs', '0.3.0', '@odgn/ecs@0.3.0', {
      name: 'odgn-ecs',
      version: '0.3.0'
    })
  ).toBe('installed is odgn-ecs@0.3.0, not 0.3.0');
  // a local source left in the lock
  expect(
    npmReleaseProblem(
      '@odgn/ecs-talk',
      '0.3.0',
      lockedAs(LOCK, '@odgn/ecs-talk'),
      { name: '@odgn/ecs-talk', version: '0.3.0' }
    )
  ).toContain('bun.lock has @odgn/ecs-talk@file:');
  expect(
    npmReleaseProblem('@odgn/ecs-sqlite', '0.3.0', undefined, undefined)
  ).toBe('not in bun.lock');
});

const MIX_DEPS = `* odgn_ecs 0.3.0 (Hex package) (mix)
  locked at 0.3.0 (odgn_ecs) 444100ba
  ok
* odgn_ecs_talk 0.3.0 (https://github.com/odogono/odgn-ecs.git - v0.3.0) (mix)
  locked at 6f1e985 (tag: v0.3.0)
  ok
* odgn_ecs_sqlite 0.4.0-dev (../../odgn-ecs/impl/elixir/odgn_ecs_sqlite) (mix)
  ok
`;
const GIT = 'https://github.com/odogono/odgn-ecs.git';

test('a released Mix library must come from Hex or the tag, at its version and locked there', () => {
  const found = mixEntries(MIX_DEPS);
  expect(found.odgn_ecs).toEqual({
    locked: '0.3.0 (odgn_ecs) 444100ba',
    source: 'Hex package',
    version: '0.3.0'
  });
  expect(
    mixReleaseProblem('odgn_ecs', found.odgn_ecs, GIT, '0.3.0')
  ).toBeUndefined();
  expect(
    mixReleaseProblem('odgn_ecs_talk', found.odgn_ecs_talk, GIT, '0.3.0')
  ).toBeUndefined();
  expect(
    mixReleaseProblem('odgn_ecs_sqlite', found.odgn_ecs_sqlite, GIT, '0.3.0')
  ).toBe('from ../../odgn-ecs/impl/elixir/odgn_ecs_sqlite, not Hex package');
  expect(
    mixReleaseProblem(
      'odgn_ecs',
      { ...found.odgn_ecs!, version: '0.4.0' },
      GIT,
      '0.3.0'
    )
  ).toBe('version 0.4.0, not 0.3.0');
  // not compiled yet, so no version: the lock decides
  expect(
    mixReleaseProblem(
      'odgn_ecs',
      { ...found.odgn_ecs!, version: undefined },
      GIT,
      '0.3.0'
    )
  ).toBeUndefined();
  expect(
    mixReleaseProblem(
      'odgn_ecs_talk',
      {
        locked: '1234abc (tag: v0.4.0)',
        source: `${GIT} - v0.3.0`
      },
      GIT,
      '0.3.0'
    )
  ).toBe('locked at 1234abc (tag: v0.4.0)');
  expect(
    mixReleaseProblem(
      'odgn_ecs',
      { ...found.odgn_ecs!, locked: undefined },
      GIT,
      '0.3.0'
    )
  ).toBe('locked at nothing');
  expect(mixReleaseProblem('odgn_ecs_sqlite', undefined, GIT, '0.3.0')).toBe(
    'not in mix deps'
  );
});
