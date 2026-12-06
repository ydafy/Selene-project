// source-text: import order is the contract; Sentry must start before the root layout's other imports run, which no mounted test can observe.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// ES modules run their imports in order before the module body, so an error
// thrown while the root layout's imports load (a missing env value, for one)
// is reported only if Sentry starts in the first of them.
const layout = readFileSync(
  join(import.meta.dir, '../../app/_layout.tsx'),
  'utf8',
);
const imports = [...layout.matchAll(/^import\s[^;]*;/gm)].map(
  (match) => match[0],
);

describe('Sentry starts before the root layout loads anything else', () => {
  test('the first import of _layout.tsx is the Sentry init module', () => {
    expect(imports[0]).toBe("import '@/shared/lib/sentry-init';");
  });

  test('_layout.tsx does not start Sentry a second time', () => {
    expect(layout).not.toContain('initSentry(');
  });

  test('the init module starts Sentry', () => {
    const init = readFileSync(join(import.meta.dir, 'sentry-init.ts'), 'utf8');
    expect(init).toContain("import { initSentry } from './sentry';");
    expect(init).toMatch(/^initSentry\(\);$/m);
  });
});
