// source-text: the front matter of each docs/specs/*.md is the contract this guard checks
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { listRepoFiles } from './agent-instructions';
import {
  findSpecFrontMatterProblems,
  readSpecFrontMatter,
} from './spec-front-matter';

const root = join(import.meta.dir, '..', '..');
const PATH = 'docs/specs/probe.md';
const REPO = [
  'supabase/functions/probe/index.ts',
  'supabase/schemas/public/functions/fn_probe.sql',
  'apps/admin-web/src/features/probe/page.tsx',
];

const spec = (frontMatter: string[], body = '# Probe\n') =>
  ['---', ...frontMatter, '---', '', body].join('\n');

const VALID = [
  'status: current',
  'verified: 2026-12-11',
  'sources:',
  '  - "supabase/functions/probe/**"',
  "  - 'supabase/schemas/public/functions/fn_probe.sql'",
  '  - apps/admin-web/src/features/probe/*.tsx',
];

describe('spec front matter (probes)', () => {
  it('reads status, verified, and sources with or without quotes', () => {
    expect(readSpecFrontMatter(PATH, spec(VALID))).toEqual({
      frontMatter: {
        status: 'current',
        verified: '2026-12-11',
        sources: [
          'supabase/functions/probe/**',
          'supabase/schemas/public/functions/fn_probe.sql',
          'apps/admin-web/src/features/probe/*.tsx',
        ],
      },
      errors: [],
    });
  });

  it('accepts a valid spec whose sources all match tracked files', () => {
    expect(
      findSpecFrontMatterProblems([PATH, ...REPO], () => spec(VALID)),
    ).toEqual([]);
  });

  it('accepts status draft', () => {
    const text = spec(['status: draft', ...VALID.slice(1)]);
    expect(readSpecFrontMatter(PATH, text).errors).toEqual([]);
  });

  it('fails when the front matter is missing', () => {
    expect(readSpecFrontMatter(PATH, '# Probe\n').errors).toEqual([
      `${PATH}: missing front matter; start the file with a --- line, the keys status, verified, and sources, and a closing --- line`,
    ]);
  });

  it('fails when the front matter is not at the very top', () => {
    expect(readSpecFrontMatter(PATH, `\n${spec(VALID)}`).errors).toEqual([
      `${PATH}: missing front matter; start the file with a --- line, the keys status, verified, and sources, and a closing --- line`,
    ]);
  });

  it('fails when the front matter is not closed', () => {
    expect(
      readSpecFrontMatter(PATH, ['---', ...VALID, '', '# Probe'].join('\n'))
        .errors,
    ).toEqual([`${PATH}: front matter has no closing --- line`]);
  });

  it('fails when status is missing or not current or draft', () => {
    expect(readSpecFrontMatter(PATH, spec(VALID.slice(1))).errors).toEqual([
      `${PATH}: status must be current or draft, found nothing`,
    ]);
    expect(
      readSpecFrontMatter(PATH, spec(['status: stale', ...VALID.slice(1)]))
        .errors,
    ).toEqual([`${PATH}: status must be current or draft, found "stale"`]);
  });

  it('fails when verified is not a real YYYY-MM-DD date', () => {
    for (const value of ['2026-02-30', '2026-12-1', '11/12/2026', '']) {
      const text = spec([VALID[0], `verified: ${value}`, ...VALID.slice(2)]);
      expect(readSpecFrontMatter(PATH, text).errors).toEqual([
        `${PATH}: verified must be a real YYYY-MM-DD date, found "${value}"`,
      ]);
    }
  });

  it('fails when sources is missing or empty', () => {
    expect(readSpecFrontMatter(PATH, spec(VALID.slice(0, 2))).errors).toEqual([
      `${PATH}: sources must list at least one glob`,
    ]);
    expect(
      readSpecFrontMatter(PATH, spec([...VALID.slice(0, 2), 'sources:']))
        .errors,
    ).toEqual([`${PATH}: sources must list at least one glob`]);
  });

  it('fails on a line it cannot read', () => {
    expect(
      readSpecFrontMatter(PATH, spec([...VALID, 'owner: probe'])).errors,
    ).toEqual([`${PATH}: front matter line "owner: probe" is not understood`]);
  });

  it('fails when a sources glob matches no tracked file', () => {
    const text = spec([...VALID, '  - "supabase/functions/gone/**"']);
    expect(findSpecFrontMatterProblems([PATH, ...REPO], () => text)).toEqual([
      `${PATH}: sources glob "supabase/functions/gone/**" matches no tracked file`,
    ]);
  });

  it('checks only Markdown directly under docs/specs/', () => {
    const read = (file: string) =>
      file === PATH ? spec(VALID) : '# no front matter\n';
    expect(
      findSpecFrontMatterProblems(
        [PATH, 'docs/specs/old/probe.md', 'docs/probe.md', ...REPO],
        read,
      ),
    ).toEqual([]);
  });

  it('names each spec that fails', () => {
    const files = ['docs/specs/a.md', 'docs/specs/b.md'];
    expect(findSpecFrontMatterProblems(files, () => '# none\n')).toEqual(
      files.map(
        (file) =>
          `${file}: missing front matter; start the file with a --- line, the keys status, verified, and sources, and a closing --- line`,
      ),
    );
  });
});

describe('spec front matter (repository)', () => {
  it('gives every docs/specs/*.md valid front matter whose sources match tracked files', () => {
    const repoFiles = listRepoFiles(root);
    expect(
      findSpecFrontMatterProblems(repoFiles, (file) =>
        readFileSync(join(root, file), 'utf8'),
      ),
    ).toEqual([]);
  });
});
