// source-text: which functions call Stripe to send money to sellers is only visible in their source
import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import ts from 'typescript';

// The emergency payout pause (#777, odd/tasks/payout-emergency-pause.md S8) only
// works if every code path that creates a Stripe transfer or payout reads it.
// A new caller, or a rewrite that drops the pause read, fails here. The
// behavior tests of both functions pin that the read comes before the create.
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

const printer = ts.createPrinter({ removeComments: true });

/**
 * The source without comments. The TypeScript parser tells a comment from a
 * string, a template or a regular expression, so `'/*'` inside a string cannot
 * hide the code after it.
 */
function codeTokens(source: string): string {
  return printer.printFile(
    ts.createSourceFile('source.ts', source, ts.ScriptTarget.Latest),
  );
}

const TARGET = String.raw`(?:transfers|payouts)`;
const QUOTE = String.raw`['"\x60]`;
const MONEY_OUT = [
  // stripe.payouts.create(...), stripe.transfers?.create, an alias of the method
  new RegExp(String.raw`\b${TARGET}\s*\??\.\s*create\b`),
  // stripe.payouts['create'] and stripe['payouts']
  new RegExp(
    String.raw`\b${TARGET}\s*\??\.?\s*\[\s*${QUOTE}create${QUOTE}\s*\]`,
  ),
  new RegExp(String.raw`\[\s*${QUOTE}${TARGET}${QUOTE}\s*\]`),
  // const { create } = stripe.payouts
  new RegExp(String.raw`\{[^}]*\bcreate\b[^}]*\}\s*=\s*[\w.?\s]*\b${TARGET}\b`),
  // a raw request to the Stripe REST endpoints
  new RegExp(String.raw`/v1/${TARGET}\b`),
];

const createsStripeMoney = (source: string): boolean => {
  const code = codeTokens(source);
  return MONEY_OUT.some((pattern) => pattern.test(code));
};

const SOURCES = sourceFiles(FUNCTIONS_DIR).map((file) => ({
  file: relative(FUNCTIONS_DIR, file).split(sep).join('/'),
  code: codeTokens(readFileSync(file, 'utf8')),
  source: readFileSync(file, 'utf8'),
}));

const PAUSE_IMPORT =
  /import\s*\{[^}]*\breadPayoutsPause\b[^}]*\}\s*from\s*'\.\.\/_shared\/payouts\/pause\.ts'/;

describe('the money-out detector', () => {
  it.each([
    ['a dotted create', 'await stripe.payouts.create({ amount })'],
    ['an optional create', 'await stripe.transfers?.create(params)'],
    ['an aliased create', 'const send = stripe.payouts.create; await send(p)'],
    ['a bracket create', "await stripe.payouts['create'](p)"],
    ['a bracket resource', 'await stripe["transfers"].create(p)'],
    ['a destructured create', 'const { create } = stripe.transfers;'],
    ['a raw REST call', "await fetch('https://api.stripe.com/v1/payouts', o)"],
    [
      'code after a string holding a comment opener',
      "const s = '/*'; await stripe.payouts.create(p); const e = '*/';",
    ],
  ])('detects %s', (_case, source) => {
    expect(createsStripeMoney(source)).toBe(true);
  });

  it.each([
    ['a comment', '// never call payouts.create twice\nconst x = 1;'],
    ['a block comment', '/* stripe.transfers.create(p) */ const y = 2;'],
    ['a list', 'await stripe.payouts.list({ limit: 1 })'],
    ['a retrieve', 'await stripe.payouts.retrieve(id)'],
  ])('ignores %s', (_case, source) => {
    expect(createsStripeMoney(source)).toBe(false);
  });
});

describe('every Stripe transfer or payout create reads the payout pause', () => {
  it('scans every function source', () => {
    expect(SOURCES.length).toBeGreaterThan(40);
  });

  it('only the gated functions create Stripe transfers or payouts', () => {
    expect(
      SOURCES.filter(({ code }) => MONEY_OUT.some((p) => p.test(code)))
        .map(({ file }) => file)
        .sort(),
    ).toEqual(GATED_FILES);
  });

  it('each gated function reads the pause through the shared reader', () => {
    for (const file of GATED_FILES) {
      const entry = SOURCES.find((source) => source.file === file);
      expect(entry?.source).toMatch(PAUSE_IMPORT);
      expect(entry?.code).toMatch(/\breadPayoutsPause\s*\(/);
    }
  });
});
