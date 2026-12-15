// The command cases' World reads the Base Verbs from mua-scripts through a
// named root (ADR 0025), with odgn-ecs's public EDL export, as Mua's World
// does. Moved here from the ECS's own tests, since the files are Mua's.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { expect, test } from 'bun:test';

import { readEDL } from '@odgn/ecs/edl';

const REPO = resolve(import.meta.dir, '../../../..');

test('the command cases World reads the Base Verbs from the mua-scripts root', () => {
  const path = join(REPO, 'spec/mua/commands/house.edl');
  const read = readEDL(readFileSync(path, 'utf8'), {
    path,
    roots: { 'mua-scripts': join(REPO, 'packages/mua-scripts') }
  });
  const ids = read.nodes.map(node => node.id);

  expect(ids).toContain('base_verbs');
  expect(ids).toContain('ada');
  expect(ids.indexOf('base_verbs')).toBeLessThan(ids.indexOf('ada'));
});
