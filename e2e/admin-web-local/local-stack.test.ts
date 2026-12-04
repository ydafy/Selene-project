import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';

import { findProjectDir } from './local-stack';

// The project folder both `supabase status` and the owner SQL get as --workdir
// (#511): the nearest folder, from the launch folder up, with a supabase config.
describe('findProjectDir', () => {
  const root = join('C:', 'dev', 'repo');
  const config = (dir: string, name = 'config.toml') =>
    join(dir, 'supabase', name);

  it('returns the launch folder when it holds the config', () => {
    const files = new Set([config(root)]);
    expect(findProjectDir(root, (p) => files.has(p))).toBe(root);
  });

  it('searches upward from a subfolder, and accepts config.json and config.jsonc', () => {
    for (const name of ['config.toml', 'config.json', 'config.jsonc']) {
      const files = new Set([config(root, name)]);
      expect(findProjectDir(join(root, 'e2e', 'x'), (p) => files.has(p))).toBe(
        root,
      );
    }
  });

  it('refuses when no folder up to the drive root holds a config', () => {
    expect(() => findProjectDir(join(root, 'e2e'), () => false)).toThrow(
      'LOCAL_STACK_PROJECT_NOT_FOUND',
    );
  });
});
