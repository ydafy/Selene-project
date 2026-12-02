// Creates a GitHub issue from one of the issue forms in .github/ISSUE_TEMPLATE,
// so its body has the headings the labeler reads. It validates the answers
// against the form (required fields, dropdown options, field ids) before it
// calls `gh issue create`, and `--dry-run` prints the issue instead.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..', '..');
const FORMS_DIR = '.github/ISSUE_TEMPLATE';
const REPO = 'ydafy/Selene-project';
const DUPLICATE_LIMIT = 5;

const USAGE = `Usage: bun run issue:new <form> --title <summary> --answers <file.json> [--dry-run]
  <form>     A form name in ${FORMS_DIR}, e.g. finding, idea, agent-mistake.
  --title    The title after the form's prefix, e.g. "Docs drift".
  --answers  A JSON object keyed by field id; each value is the answer text.
  --dry-run  Print the title, labels and body without creating the issue.
`;

export type FormField = {
  type: string;
  id?: string;
  attributes: {
    label?: string;
    options?: string[];
    render?: string;
    value?: string;
  };
  validations?: { required?: boolean };
};

export type IssueForm = {
  name: string;
  title: string;
  labels: string[];
  body: FormField[];
};

export type Issue = { title: string; labels: string[]; body: string };

export type GhRunner = (
  args: string[],
  stdin: string,
) => { exitCode: number; stdout: string; stderr: string };

type Io = { gh: GhRunner; out: (s: string) => void; err: (s: string) => void };

const ANSWER_TYPES = new Set(['textarea', 'input', 'dropdown']);

class InvalidAnswers extends Error {
  constructor(readonly problems: string[]) {
    super(problems.join('\n'));
  }
}

function formNames(): string[] {
  return readdirSync(join(ROOT, FORMS_DIR))
    .filter((file) => file.endsWith('.yml') && file !== 'config.yml')
    .map((file) => file.slice(0, -'.yml'.length))
    .sort();
}

export function loadForm(name: string): IssueForm {
  const names = formNames();
  if (!names.includes(name))
    throw new Error(`Unknown form "${name}". Forms: ${names.join(', ')}`);
  const text = readFileSync(join(ROOT, FORMS_DIR, `${name}.yml`), 'utf8');
  return Bun.YAML.parse(text) as IssueForm;
}

function fence(value: string, language: string): string {
  const longest = Math.max(
    0,
    ...(value.match(/`+/g) ?? []).map((run) => run.length),
  );
  const ticks = '`'.repeat(Math.max(3, longest + 1));
  return `${ticks}${language}\n${value}\n${ticks}`;
}

function optionList(options: string[]): string {
  return options.map((option) => `\n  ${option}`).join('');
}

export function buildIssue(
  form: IssueForm,
  summary: string,
  answers: Record<string, unknown>,
): Issue {
  const problems: string[] = [];
  if (summary.trim() === '') problems.push('The title summary is required.');

  const ids: string[] = [];
  const sections: string[] = [];
  for (const field of form.body) {
    if (field.type === 'markdown') continue;
    const id = field.id ?? '';
    const label = field.attributes.label ?? id;
    const name = `"${id}" (${label})`;
    ids.push(id);
    if (!ANSWER_TYPES.has(field.type)) {
      problems.push(
        `${name} has type "${field.type}", which issue:new does not support.`,
      );
      continue;
    }
    const raw = answers[id];
    if (raw !== undefined && typeof raw !== 'string') {
      problems.push(`${name} must be text.`);
      continue;
    }
    const value = (raw ?? '').replace(/^\n+|\s+$/g, '');
    const options = field.attributes.options ?? [];
    if (value.trim() === '') {
      if (field.validations?.required) {
        problems.push(
          field.type === 'dropdown'
            ? `${name} is required. Use exactly one of:${optionList(options)}`
            : `${name} is required.`,
        );
      }
      sections.push(`### ${label}\n\n_No response_`);
      continue;
    }
    if (field.type === 'dropdown' && !options.includes(value)) {
      problems.push(`${name} must be exactly one of:${optionList(options)}`);
      continue;
    }
    // A free-text "### " line would add a section the labeler reads, e.g. a
    // second "### Priority". A rendered field is fenced, so it is safe.
    if (
      field.attributes.render === undefined &&
      /^ {0,3}###(?:[ \t]|$)/m.test(value)
    ) {
      problems.push(
        `${name} has a line that starts with "### ", which the labeler reads as a section heading. Use "####" or plain text.`,
      );
      continue;
    }
    const rendered =
      field.attributes.render !== undefined
        ? fence(value, field.attributes.render)
        : value;
    sections.push(`### ${label}\n\n${rendered}`);
  }
  for (const id of Object.keys(answers)) {
    if (!ids.includes(id))
      problems.push(`Unknown field "${id}". The form has: ${ids.join(', ')}.`);
  }
  if (problems.length > 0) throw new InvalidAnswers(problems);

  const trimmed = summary.trim();
  const prefix = form.title ?? '';
  const title =
    prefix.trim() !== '' && trimmed.startsWith(prefix.trim())
      ? trimmed
      : `${prefix}${trimmed}`;
  return {
    title,
    labels: form.labels ?? [],
    body: `${sections.join('\n\n')}\n`,
  };
}

type Args = { form: string; title: string; answers: string; dryRun: boolean };

const FLAGS = new Set(['--dry-run', '--title', '--answers']);

function parseArgs(argv: string[]): Args | undefined {
  let form: string | undefined;
  let title: string | undefined;
  let answers: string | undefined;
  let dryRun = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--title' || arg === '--answers') {
      const value = argv[++i];
      // A flag as the value would swallow it: `--title --dry-run` must not
      // create a real issue. A title may still start with a hyphen.
      if (value === undefined || FLAGS.has(value)) return undefined;
      if (arg === '--answers' && value.trim() === '') return undefined;
      if (arg === '--title') title = value;
      else answers = value;
    } else if (arg.startsWith('-') || form !== undefined) return undefined;
    else form = arg;
  }
  if (form === undefined || title === undefined || answers === undefined)
    return undefined;
  return { form, title, answers, dryRun };
}

function readAnswers(file: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(
      `${file} must hold a JSON object keyed by field id: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
    throw new Error(`${file} must hold a JSON object keyed by field id.`);
  return parsed as Record<string, unknown>;
}

// A gh that cannot start (not on PATH) throws in Bun.spawnSync; report it as a
// failed run so callers take their failure path instead of crashing.
function runGh(gh: GhRunner, args: string[], stdin: string) {
  try {
    return gh(args, stdin);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      exitCode: 127,
      stdout: '',
      stderr: `${message}
`,
    };
  }
}

// Lists open and closed issues whose titles have the summary's words. It only
// warns: GitHub search is fuzzy, so it never blocks a new issue.
function possibleDuplicates(gh: GhRunner, summary: string): string {
  const words = summary.trim().replace(/^\[[^\]]*\]\s*/, '');
  const result = runGh(
    gh,
    [
      'issue',
      'list',
      '--repo',
      REPO,
      '--state',
      'all',
      '--search',
      `${words} in:title`,
      '--limit',
      String(DUPLICATE_LIMIT),
      '--json',
      'number,state,title',
    ],
    '',
  );
  let found: { number: number; state: string; title: string }[];
  try {
    if (result.exitCode !== 0) throw new Error(result.stderr);
    found = JSON.parse(result.stdout);
  } catch (error) {
    const reason =
      (error instanceof Error ? error.message : String(error))
        .split('\n')[0]
        .trim() || `gh exit ${result.exitCode}`;
    return `Possible duplicates: could not search (${reason}). Search by hand before creating it.\n`;
  }
  if (found.length === 0) return 'Possible duplicates: none found.\n';
  return (
    'Possible duplicates (open and closed issues with the title words):\n' +
    found
      .map(
        (issue) =>
          `  #${issue.number} (${issue.state.toLowerCase()}) ${issue.title}\n`,
      )
      .join('')
  );
}

export function main(argv: string[], io: Io): number {
  const args = parseArgs(argv);
  if (!args) {
    io.err(USAGE);
    return 2;
  }

  let issue: Issue;
  try {
    const form = loadForm(args.form);
    issue = buildIssue(form, args.title, readAnswers(args.answers));
  } catch (error) {
    if (error instanceof InvalidAnswers) {
      io.err(
        `issue:new: the answers do not fit ${FORMS_DIR}/${args.form}.yml:\n` +
          error.problems.map((problem) => `- ${problem}\n`).join('') +
          'No issue was created.\n',
      );
    } else {
      io.err(
        `issue:new: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    }
    return 1;
  }

  if (args.dryRun) {
    io.out(
      `Title: ${issue.title}\nLabels: ${issue.labels.join(', ')}\n\n${issue.body}`,
    );
    io.out(`\n${possibleDuplicates(io.gh, args.title)}`);
    return 0;
  }

  const ghArgs = [
    'issue',
    'create',
    '--repo',
    REPO,
    '--title',
    issue.title,
    ...issue.labels.flatMap((label) => ['--label', label]),
    '--body-file',
    '-',
  ];
  const result = runGh(io.gh, ghArgs, issue.body);
  if (result.exitCode !== 0) {
    io.err(
      `issue:new: gh issue create failed; check the issue list before retrying.\n${result.stderr}`,
    );
    return 1;
  }
  io.out(result.stdout);
  return 0;
}

if (import.meta.main) {
  const gh: GhRunner = (args, stdin) => {
    const run = Bun.spawnSync(['gh', ...args], {
      stdin: Buffer.from(stdin),
      stdout: 'pipe',
      stderr: 'pipe',
    });
    return {
      exitCode: run.exitCode,
      stdout: run.stdout.toString(),
      stderr: run.stderr.toString(),
    };
  };
  process.exit(
    main(process.argv.slice(2), {
      gh,
      out: (s) => process.stdout.write(s),
      err: (s) => process.stderr.write(s),
    }),
  );
}
