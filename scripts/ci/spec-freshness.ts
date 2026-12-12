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
//   bun scripts/ci/spec-freshness.ts --report
//     The weekly routine's sweep (docs/maintenance.md, "E. Workflow", S5):
//     lists each spec whose tracked sources, tests excluded, have commits
//     after its `verified` day, from the local git history. It never calls gh
//     and always exits 0 unless a spec or git cannot be read (2).
// All read the specs from docs/specs/ in the current directory. Exit code 0
// passes, 1 names the specs to update, 2 is a usage, spec, git or API error.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { withoutGitVariables } from '../dev/git-env';
import { isSpecFile, readSpecFrontMatter } from '../guards/spec-front-matter';

const NO_SOURCE = 'no spec source changed: no spec needs an update';
const UPDATED =
  'every spec whose sources changed is updated in this pull request';
const ASK =
  'update each spec above in this pull request to describe the change, or only its verified date when the behavior did not change';
const USAGE = [
  'usage: bun scripts/ci/spec-freshness.ts --pr <number>',
  '       bun scripts/ci/spec-freshness.ts --input <state.json>',
  '       bun scripts/ci/spec-freshness.ts --report',
].join('\n');
const ALL_VERIFIED =
  'no spec has commits to its sources after its verified date';
const REPORT_FILES = 5;

// Tests check behavior, they do not define it: changing one needs no spec
// update even when a `sources` glob covers it.
export function isTestPath(path: string): boolean {
  return (
    /\.test\.(ts|tsx|sql)$/.test(path) ||
    path.startsWith('supabase/tests/') ||
    path.startsWith('e2e/')
  );
}

export type Spec = {
  path: string;
  status: 'current' | 'draft';
  verified: string;
  sources: string[];
};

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
    if (result.frontMatter) specs.push({ path, ...result.frontMatter });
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

// A commit from `git log`, with its committer date as YYYY-MM-DD.
export type Commit = { date: string; files: string[] };

// One line per spec whose tracked sources, tests excluded, changed in commits
// dated after its verified day, then up to REPORT_FILES of those files, the
// most recently changed first. `commits` is newest first, as git log prints.
export function reportStaleSpecs(
  specs: Spec[],
  tracked: string[],
  commits: Commit[],
): string[] {
  const lines: string[] = [];
  for (const spec of specs) {
    const globs = spec.sources.map((source) => new Bun.Glob(source));
    const sources = new Set(
      tracked.filter(
        (path) => !isTestPath(path) && globs.some((glob) => glob.match(path)),
      ),
    );
    let count = 0;
    const files: string[] = [];
    for (const commit of commits) {
      // YYYY-MM-DD strings compare in date order.
      if (commit.date <= spec.verified) continue;
      const changed = commit.files.filter((file) => sources.has(file));
      if (changed.length === 0) continue;
      count += 1;
      for (const file of changed) if (!files.includes(file)) files.push(file);
    }
    if (count === 0) continue;
    lines.push(
      `${spec.path}: ${spec.status}, verified ${spec.verified}, ${count} ${
        count === 1 ? 'commit' : 'commits'
      } to its sources since`,
      ...files.slice(0, REPORT_FILES).map((file) => `  ${file}`),
    );
    if (files.length > REPORT_FILES)
      lines.push(`  and ${files.length - REPORT_FILES} more files`);
  }
  return lines.length > 0 ? lines : [ALL_VERIFIED];
}

const COMMIT_MARK = '\x1e';

// The tracked files and the commits since the earliest verified date, from
// the local git history. The --since bound is a day early: git reads it in
// local time, and reportStaleSpecs compares each committer date exactly.
export function runReport(git: Exec, root: string): LiveResult {
  try {
    const specs = loadSpecs(root);
    if (specs.length === 0)
      return { exitCode: 0, lines: [ALL_VERIFIED], errors: [] };
    const tracked = must(
      git(['-c', 'core.quotePath=false', 'ls-files']),
      'git ls-files',
    )
      .split('\n')
      .filter(Boolean);
    const earliest = specs.map((spec) => spec.verified).sort()[0];
    const since = new Date(`${earliest}T00:00:00Z`);
    since.setUTCDate(since.getUTCDate() - 1);
    const log = must(
      git([
        '-c',
        'core.quotePath=false',
        'log',
        `--since=${since.toISOString().slice(0, 10)}T00:00:00`,
        `--format=${COMMIT_MARK}%cs`,
        // A merge lists what it brought from its other parent, so source
        // commits older than the verified day still count when merged after it.
        '--diff-merges=first-parent',
        '--name-only',
      ]),
      'git log',
    );
    const commits = log
      .split(COMMIT_MARK)
      .filter(Boolean)
      .map((entry) => {
        const [date, ...files] = entry.split('\n').filter(Boolean);
        return { date, files };
      });
    return {
      exitCode: 0,
      lines: reportStaleSpecs(specs, tracked, commits),
      errors: [],
    };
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

const spawn =
  (command: string): Exec =>
  (args) => {
    const run = Bun.spawnSync([command, ...args], {
      // Without the GIT_* variables a hook exports, git reads the repository
      // in the current directory (scripts/dev/git-env.ts).
      env: withoutGitVariables(),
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
const gh = spawn('gh');
const git = spawn('git');

function main(): number {
  let values: { input?: string; pr?: string; report?: boolean };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      options: {
        input: { type: 'string' },
        pr: { type: 'string' },
        report: { type: 'boolean' },
      },
    }));
  } catch {
    console.error(USAGE);
    return 2;
  }
  const { input, pr, report } = values;
  const modes = [input, pr, report].filter((mode) => mode !== undefined);
  if (positionals.length > 0 || modes.length !== 1) {
    console.error(USAGE);
    return 2;
  }
  const root = process.cwd();
  let result: LiveResult;
  if (report) {
    result = runReport(git, root);
  } else if (pr !== undefined) {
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
