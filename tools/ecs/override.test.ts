import { expect, test } from 'bun:test';

import { apply, plan, revert } from './override';

type Json = Record<string, unknown>;

const TARBALLS = new Map([
  ['@odgn/ecs', '.odgn-ecs/packages/odgn-ecs-0.1.0.tgz'],
  ['@odgn/ecs-talk', '.odgn-ecs/packages/odgn-ecs-talk-0.1.0.tgz'],
  ['@odgn/ecs-engine', '.odgn-ecs/packages/odgn-ecs-engine-0.1.0.tgz']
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
    '@odgn/ecs': 'file:./.odgn-ecs/packages/odgn-ecs-0.1.0.tgz',
    '@odgn/ecs-engine': 'file:./.odgn-ecs/packages/odgn-ecs-engine-0.1.0.tgz',
    '@odgn/ecs-talk': 'file:./.odgn-ecs/packages/odgn-ecs-talk-0.1.0.tgz'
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
