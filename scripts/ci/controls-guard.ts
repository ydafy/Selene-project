// The `controls-guard` required check (.github/workflows/controls-guard.yml).
// Agents merge their own pull requests, except one that changes a control (CI,
// the ruleset, a Git hook, a required check, a security rule in agent
// instructions): the maintainer approves it (docs/adr/0009). A pull request
// that changes a control path passes only with the `maintainer-approved`
// label, which only the maintainer adds. Any other pull request passes at once.
//
// Agents use the maintainer's own GitHub token, so GitHub cannot tell who
// added the label: this stops a mistaken agent, not a deliberate one.
//
// Usage:
//   bun scripts/ci/controls-guard.ts --pr <number>
//     Reads the pull request's changed paths and labels through gh (GH_REPO,
//     GH_TOKEN) and decides. It only reads: it never adds or creates a label.
//   bun scripts/ci/controls-guard.ts --input <state.json>
//     Decides from a saved GuardState.
// Exit code 0 passes, 1 waits for the maintainer's label, 2 is a usage or API
// error.

import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

// Changing any of these paths changes a control. Globs as Bun.Glob reads them.
// package.json (which holds the lint-staged config) and skills are not here.
export const CONTROL_PATHS = [
  // Workflows, CODEOWNERS, actions and every other GitHub setting in the repo.
  '.github/**',
  // Git hooks.
  '.husky/**',
  // CI scripts, this guard included, and the repository guards.
  'scripts/ci/**',
  'scripts/guards/**',
  // What the pre-push hook runs: the CodeRabbit CLI record and the tests.
  'scripts/dev/review-local.ts',
  'scripts/dev/pre-push-tests.ts',
  // CodeRabbit's review rules, which the coderabbit-gate check relies on.
  '.coderabbit.yaml',
  // Lint, type check and format rules.
  '**/eslint.config*.{js,mjs,cjs,ts,mts,cts}',
  '**/tsconfig*.json',
  '**/.prettierrc*',
  '**/.prettierignore',
  // Unused-code check.
  'knip.jsonc',
  // Bun settings, such as the minimum age of a package version.
  'bunfig.toml',
  // Agent instructions and the security rules in them (not the ones vendor
  // skills ship, see NOT_CONTROL_PATHS).
  '**/AGENTS.md',
  // Agent definitions (the pr-reviewer subagent) and the harness settings
  // that choose their model and effort.
  '.pi/**',
];

// Skills, vendor or ours, are not controls, even their AGENTS.md files.
export const NOT_CONTROL_PATHS = ['.agents/skills/**'];

const LABEL = 'maintainer-approved';
const NO_CONTROL = 'no control path changed: no maintainer approval needed';
const APPROVED = `changes a control path and has the ${LABEL} label`;
const USAGE = [
  'usage: bun scripts/ci/controls-guard.ts --pr <number>',
  '       bun scripts/ci/controls-guard.ts --input <state.json>',
].join('\n');

const globs = CONTROL_PATHS.map((pattern) => new Bun.Glob(pattern));
const excluded = NOT_CONTROL_PATHS.map((pattern) => new Bun.Glob(pattern));

export function isControlPath(path: string): boolean {
  if (excluded.some((glob) => glob.match(path))) return false;
  return globs.some((glob) => glob.match(path));
}

export type GuardState = {
  pr: number;
  // Paths the pull request changes, old and new names of a move.
  files: string[];
  labels: string[];
};

export type GuardResult = { exitCode: 0 | 1; lines: string[] };

export function decideGuard(state: GuardState): GuardResult {
  const controls = [...new Set(state.files.filter(isControlPath))];
  if (controls.length === 0) return { exitCode: 0, lines: [NO_CONTROL] };
  if (state.labels.includes(LABEL)) return { exitCode: 0, lines: [APPROVED] };
  return {
    exitCode: 1,
    lines: [
      ...controls.map((path) => `control path: ${path}`),
      `waiting for the maintainer's approval: the maintainer reviews this pull request and runs \`gh pr edit ${state.pr} --add-label ${LABEL}\``,
    ],
  };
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

// The pull request's changed paths and labels, from the API: the workflow
// never checks out the pull request's code.
export function readPullRequest(
  gh: Exec,
  repo: string,
  pr: number,
): GuardState {
  const pull = JSON.parse(
    must(gh(['api', `repos/${repo}/pulls/${pr}`]), 'reading the pull request'),
  ) as { changed_files: number; labels: { name: string }[] };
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
  // The API lists at most 3000 files; a path it leaves out could be a control.
  if (entries.length < pull.changed_files)
    throw new Error(
      `the API listed ${entries.length} of the ${pull.changed_files} files the pull request changes; a maintainer checks it by hand`,
    );
  const files = entries.flatMap(([name, previous]) =>
    previous ? [name, previous] : [name],
  );
  return { pr, files, labels: pull.labels.map((label) => label.name) };
}

export type LiveResult = {
  exitCode: 0 | 1 | 2;
  lines: string[];
  errors: string[];
};

export function runLive(
  gh: Exec,
  opts: { repo: string; pr: number },
): LiveResult {
  try {
    const result = decideGuard(readPullRequest(gh, opts.repo, opts.pr));
    return { ...result, errors: [] };
  } catch (error) {
    return {
      exitCode: 2,
      lines: [],
      errors: [error instanceof Error ? error.message : String(error)],
    };
  }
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
  let result: LiveResult;
  if (pr !== undefined) {
    const repo = process.env.GH_REPO;
    const number = Number(pr);
    if (!repo || !Number.isInteger(number)) {
      console.error(`GH_REPO and a numeric --pr are required\n${USAGE}`);
      return 2;
    }
    result = runLive(gh, { repo, pr: number });
  } else {
    try {
      result = {
        ...decideGuard(JSON.parse(readFileSync(String(input), 'utf8'))),
        errors: [],
      };
    } catch (error) {
      result = {
        exitCode: 2,
        lines: [],
        errors: [error instanceof Error ? error.message : String(error)],
      };
    }
  }
  for (const line of result.lines) console.log(line);
  for (const error of result.errors) console.error(error);
  return result.exitCode;
}

if (import.meta.main) process.exit(main());
