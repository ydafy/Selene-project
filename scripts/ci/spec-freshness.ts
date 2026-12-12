// The `spec-freshness` required check (.github/workflows/spec-freshness.yml).
// Every living spec in docs/specs/ names the files it describes in the
// `sources` globs of its front matter (scripts/guards/spec-front-matter.ts). A
// pull request that changes one of those files, other than a test, also
// changes the spec: to describe the new behavior, or only to move its
// `verified` date when the behavior did not change
// (odd/tasks/spec-lifecycle.md, S4).
//
// Usage:
//   bun scripts/ci/spec-freshness.ts --pr <number>
//     Reads the pull request's changed paths through gh (GH_REPO, GH_TOKEN) and
//     decides. It only reads.
//   bun scripts/ci/spec-freshness.ts --input <state.json>
//     Decides from a saved FreshnessState.
// Both read the specs from docs/specs/ in the current directory. Exit code 0
// passes, 1 names the specs to update, 2 is a usage, spec or API error.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { isSpecFile, readSpecFrontMatter } from '../guards/spec-front-matter';

const NO_SOURCE = 'no spec source changed: no spec needs an update';
const UPDATED =
  'every spec whose sources changed is updated in this pull request';
const ASK =
  'update each spec above in this pull request to describe the change, or only its verified date when the behavior did not change';
const USAGE = [
  'usage: bun scripts/ci/spec-freshness.ts --pr <number>',
  '       bun scripts/ci/spec-freshness.ts --input <state.json>',
].join('\n');

// Tests check behavior, they do not define it: changing one needs no spec
// update even when a `sources` glob covers it.
export function isTestPath(path: string): boolean {
  return (
    /\.test\.(ts|tsx|sql)$/.test(path) ||
    path.startsWith('supabase/tests/') ||
    path.startsWith('e2e/')
  );
}

export type Spec = { path: string; sources: string[] };

// Every docs/specs/*.md under root, sorted by path. Throws, naming each spec,
// when a front matter cannot be read.
export function loadSpecs(root: string): Spec[] {
  const paths = readdirSync(join(root, 'docs', 'specs'))
    .map((name) => `docs/specs/${name}`)
    .filter(isSpecFile)
    .sort();
  const specs: Spec[] = [];
  const errors: string[] = [];
  for (const path of paths) {
    const result = readSpecFrontMatter(
      path,
      readFileSync(join(root, path), 'utf8'),
    );
    errors.push(...result.errors);
    if (result.frontMatter)
      specs.push({ path, sources: result.frontMatter.sources });
  }
  if (errors.length > 0) throw new Error(errors.join('\n'));
  return specs;
}

export type FreshnessState = {
  pr: number;
  // Paths the pull request changes, old and new names of a move.
  files: string[];
};

export type FreshnessResult = { exitCode: 0 | 1; lines: string[] };

export function decideFreshness(
  files: string[],
  specs: Spec[],
): FreshnessResult {
  const changed = [...new Set(files)];
  const sourcePaths = changed.filter((path) => !isTestPath(path));
  let anySource = false;
  const lines: string[] = [];
  for (const spec of specs) {
    const globs = spec.sources.map((source) => new Bun.Glob(source));
    const sources = sourcePaths.filter((path) =>
      globs.some((glob) => glob.match(path)),
    );
    if (sources.length === 0) continue;
    anySource = true;
    if (!changed.includes(spec.path))
      lines.push(`${spec.path}: changed sources ${sources.join(', ')}`);
  }
  if (lines.length > 0) return { exitCode: 1, lines: [...lines, ASK] };
  return { exitCode: 0, lines: [anySource ? UPDATED : NO_SOURCE] };
}

export type Exec = (args: string[]) => {
  exitCode: number;
  stdout: string;
  stderr: string;
};

function must(result: ReturnType<Exec>, what: string): string {
  if (result.exitCode !== 0)
    throw new Error(`${what} failed: ${result.stderr.trim()}`);
  return result.stdout;
}

// The pull request's changed paths, from the API: the workflow never checks
// out the pull request's code, and needs no git history.
export function readChangedFiles(gh: Exec, repo: string, pr: number): string[] {
  const pull = JSON.parse(
    must(gh(['api', `repos/${repo}/pulls/${pr}`]), 'reading the pull request'),
  ) as { changed_files: number };
  // One JSON array per file, so a path with a newline stays one path.
  const entries = must(
    gh([
      'api',
      '--paginate',
      `repos/${repo}/pulls/${pr}/files`,
      '--jq',
      '.[] | [.filename, .previous_filename] | tojson',
    ]),
    'reading the changed files',
  )
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as [string, string | null]);
  // The API lists at most 3000 files; a path it leaves out could be a source.
  if (entries.length < pull.changed_files)
    throw new Error(
      `the API listed ${entries.length} of the ${pull.changed_files} files the pull request changes; a maintainer checks it by hand`,
    );
  return entries.flatMap(([name, previous]) =>
    previous ? [name, previous] : [name],
  );
}

export type LiveResult = {
  exitCode: 0 | 1 | 2;
  lines: string[];
  errors: string[];
};

const failed = (error: unknown): LiveResult => ({
  exitCode: 2,
  lines: [],
  errors: [error instanceof Error ? error.message : String(error)],
});

export function runLive(
  gh: Exec,
  opts: { repo: string; pr: number; root: string },
): LiveResult {
  try {
    const specs = loadSpecs(opts.root);
    const files = readChangedFiles(gh, opts.repo, opts.pr);
    return { ...decideFreshness(files, specs), errors: [] };
  } catch (error) {
    return failed(error);
  }
}

function readState(file: string): string[] {
  const state = JSON.parse(readFileSync(file, 'utf8')) as Partial<
    Record<keyof FreshnessState, unknown>
  >;
  const files = state.files;
  if (!Array.isArray(files) || !files.every((path) => typeof path === 'string'))
    throw new Error('the state must list files as strings');
  return files;
}

const gh: Exec = (args) => {
  const run = Bun.spawnSync(['gh', ...args], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exitCode: run.exitCode,
    stdout: run.stdout.toString(),
    stderr: run.stderr.toString(),
  };
};

function main(): number {
  let values: { input?: string; pr?: string };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      options: { input: { type: 'string' }, pr: { type: 'string' } },
    }));
  } catch {
    console.error(USAGE);
    return 2;
  }
  const { input, pr } = values;
  if (positionals.length > 0 || (input === undefined) === (pr === undefined)) {
    console.error(USAGE);
    return 2;
  }
  const root = process.cwd();
  let result: LiveResult;
  if (pr !== undefined) {
    const repo = process.env.GH_REPO;
    const number = Number(pr);
    if (!repo || !Number.isInteger(number)) {
      console.error(`GH_REPO and a numeric --pr are required\n${USAGE}`);
      return 2;
    }
    result = runLive(gh, { repo, pr: number, root });
  } else {
    try {
      const specs = loadSpecs(root);
      result = {
        ...decideFreshness(readState(String(input)), specs),
        errors: [],
      };
    } catch (error) {
      result = failed(error);
    }
  }
  for (const line of result.lines) console.log(line);
  for (const error of result.errors) console.error(error);
  return result.exitCode;
}

if (import.meta.main) process.exit(main());
