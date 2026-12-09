// source-text: which functions call Stripe to send money to sellers is only visible in their source
import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

// The emergency payout pause (#777, odd/tasks/payout-emergency-pause.md S8) only
// works if every code path that creates a Stripe transfer or payout reads it.
// A new caller, or a rewrite that drops the pause read, fails here.
const FUNCTIONS_DIR = join(import.meta.dir, '..', '..');

const GATED_FILES = [
  'release-connect-payout/handler.ts',
  'resume-pending-payouts/handler.ts',
];

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === '__tests__' || entry.name === 'node_modules'
        ? []
        : sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')
      ? [path]
      : [];
  });

// Comments are stripped so a name that appears only in a comment does not count.
const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const SOURCES = sourceFiles(FUNCTIONS_DIR).map((file) => ({
  file: relative(FUNCTIONS_DIR, file).split(sep).join('/'),
  source: stripComments(readFileSync(file, 'utf8')),
}));

const MONEY_OUT = /\b(?:transfers|payouts)\s*\??\.\s*create\s*\(/;
const PAUSE_READ =
  /import\s*\{[^}]*\breadPayoutsPause\b[^}]*\}\s*from\s*'\.\.\/_shared\/payouts\/pause\.ts'/;

describe('every Stripe transfer or payout create reads the payout pause', () => {
  it('scans every function source', () => {
    expect(SOURCES.length).toBeGreaterThan(40);
  });

  it('only the gated functions create Stripe transfers or payouts', () => {
    expect(
      SOURCES.filter(({ source }) => MONEY_OUT.test(source))
        .map(({ file }) => file)
        .sort(),
    ).toEqual(GATED_FILES);
  });

  it('each gated function reads the pause through the shared reader', () => {
    for (const file of GATED_FILES) {
      const entry = SOURCES.find((source) => source.file === file);
      expect(entry?.source).toMatch(PAUSE_READ);
      expect(entry?.source).toMatch(/\breadPayoutsPause\s*\(/);
    }
  });
});
