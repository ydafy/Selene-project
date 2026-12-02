import { afterEach, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  buildIssue,
  type GhRunner,
  type IssueForm,
  loadForm,
  main,
} from './issue-new';

const FORM: IssueForm = {
  name: 'Sample',
  title: '[Sample] ',
  labels: ['sample'],
  body: [
    { type: 'markdown', attributes: { value: 'Guidance, not an answer.' } },
    {
      type: 'textarea',
      id: 'what',
      attributes: { label: 'What happens' },
      validations: { required: true },
    },
    {
      type: 'dropdown',
      id: 'priority',
      attributes: { label: 'Priority', options: ['High (one)', 'Low (two)'] },
      validations: { required: true },
    },
    {
      type: 'textarea',
      id: 'evidence',
      attributes: { label: 'Evidence', render: 'text' },
    },
    { type: 'input', id: 'found', attributes: { label: 'Found while' } },
  ],
};

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function answersFile(answers: unknown): string {
  const root = mkdtempSync(join(tmpdir(), 'issue-new-'));
  roots.push(root);
  const file = join(root, 'answers.json');
  writeFileSync(file, JSON.stringify(answers));
  return file;
}

function problemsOf(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    return (error as { problems?: string[] }).problems ?? [String(error)];
  }
  throw new Error('expected the answers to be refused');
}

type Call = { args: string[]; stdin: string };

function fakeGh(
  result = { exitCode: 0, stdout: 'https://x/issues/1\n', stderr: '' },
) {
  const calls: Call[] = [];
  const gh: GhRunner = (args, stdin) => {
    calls.push({ args, stdin });
    return result;
  };
  return { gh, calls };
}

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: { out: (s: string) => out.push(s), err: (s: string) => err.push(s) },
    out: () => out.join(''),
    err: () => err.join(''),
  };
}

describe('buildIssue', () => {
  it('renders each answer field in form order, with the title prefix and labels', () => {
    const issue = buildIssue(FORM, 'Something breaks', {
      what: 'It breaks.\nTwice.',
      priority: 'High (one)',
      evidence: 'log line',
    });
    expect(issue.title).toBe('[Sample] Something breaks');
    expect(issue.labels).toEqual(['sample']);
    expect(issue.body).toBe(
      [
        '### What happens',
        '',
        'It breaks.\nTwice.',
        '',
        '### Priority',
        '',
        'High (one)',
        '',
        '### Evidence',
        '',
        '```text',
        'log line',
        '```',
        '',
        '### Found while',
        '',
        '_No response_',
        '',
      ].join('\n'),
    );
  });

  it('keeps a summary that already has the prefix', () => {
    const issue = buildIssue(FORM, '[Sample] Already', {
      what: 'x',
      priority: 'Low (two)',
    });
    expect(issue.title).toBe('[Sample] Already');
  });

  it('fences a rendered answer with a fence longer than any it contains', () => {
    const issue = buildIssue(FORM, 's', {
      what: 'x',
      priority: 'Low (two)',
      evidence: '```\ninner\n```',
    });
    expect(issue.body).toContain('````text\n```\ninner\n```\n````');
  });

  it('refuses a missing or blank required answer', () => {
    expect(problemsOf(() => buildIssue(FORM, 's', { what: '  \n' }))).toEqual([
      '"what" (What happens) is required.',
      '"priority" (Priority) is required. Use exactly one of:\n  High (one)\n  Low (two)',
    ]);
  });

  it('refuses a dropdown answer that is not exactly one option', () => {
    expect(
      problemsOf(() => buildIssue(FORM, 's', { what: 'x', priority: 'High' })),
    ).toEqual([
      '"priority" (Priority) must be exactly one of:\n  High (one)\n  Low (two)',
    ]);
  });

  it('refuses a free-text line that would add a section heading', () => {
    expect(
      problemsOf(() =>
        buildIssue(FORM, 's', {
          what: 'It breaks.\n### Priority\n\nHigh (one)',
          priority: 'Low (two)',
        }),
      ),
    ).toEqual([
      '"what" (What happens) has a line that starts with "### ", which the labeler reads as a section heading. Use "####" or plain text.',
    ]);
  });

  it('keeps "###" inside a line and inside a rendered block', () => {
    const issue = buildIssue(FORM, 's', {
      what: 'The parser reads ### Priority headings.',
      priority: 'Low (two)',
      evidence: '### Priority\nHigh (one)',
    });
    expect(issue.body).toContain('The parser reads ### Priority headings.');
    expect(issue.body).toContain('```text\n### Priority\nHigh (one)\n```');
    expect(issue.body).toContain('### Priority\n\nLow (two)\n');
  });

  it('refuses unknown field ids and non-text answers', () => {
    expect(
      problemsOf(() =>
        buildIssue(FORM, 's', {
          what: 'x',
          priority: 'Low (two)',
          suggestion: 'y',
          found: 3,
        }),
      ),
    ).toEqual([
      '"found" (Found while) must be text.',
      'Unknown field "suggestion". The form has: what, priority, evidence, found.',
    ]);
  });

  it('refuses a blank summary', () => {
    expect(
      problemsOf(() =>
        buildIssue(FORM, ' ', { what: 'x', priority: 'Low (two)' }),
      ),
    ).toEqual(['The title summary is required.']);
  });
});

describe('loadForm', () => {
  it('reads a form from .github/ISSUE_TEMPLATE', () => {
    const form = loadForm('finding');
    expect(form.title).toBe('[Finding] ');
    expect(form.labels).toEqual(['finding']);
  });

  it('names the forms that exist when the name is unknown', () => {
    expect(() => loadForm('bug')).toThrow(
      /Unknown form "bug"\. Forms: .*finding.*idea/,
    );
  });
});

describe('the repository forms', () => {
  const headings = (body: string) =>
    body.split('\n').filter((line) => line.startsWith('### '));

  it('asks a Finding for an optional "Done when" after "Why it matters"', () => {
    const issue = buildIssue(loadForm('finding'), 'Docs drift', {
      what: 'x',
      where: 'y',
      impact: 'z',
      'done-when': 'The guard test passes.',
      priority: 'Low (cleanup, tooling, docs)',
      area: 'Docs',
    });
    expect(headings(issue.body)).toEqual([
      '### What happens',
      '### Where',
      '### Why it matters',
      '### Done when',
      '### Priority',
      '### Area',
      '### Evidence',
      '### Found while',
    ]);
    expect(issue.body).toContain('### Done when\n\nThe guard test passes.\n');
  });

  it('renders an agent mistake with its prefix, label, and headings', () => {
    const issue = buildIssue(loadForm('agent-mistake'), 'Freehand bodies', {
      did: 'Wrote the body by hand.',
      expected: 'The form headings.',
      evidence: '#796',
    });
    expect(issue.title).toBe('[Agent mistake] Freehand bodies');
    expect(issue.labels).toEqual(['agent-mistake']);
    expect(headings(issue.body)).toEqual([
      '### What the agent did',
      '### What the maintainer expected',
      '### Evidence',
      '### Why no check caught it',
      '### Proposed fix',
    ]);
  });

  it('requires what the agent did, what was expected, and the evidence', () => {
    expect(
      problemsOf(() => buildIssue(loadForm('agent-mistake'), 's', {})),
    ).toEqual([
      '"did" (What the agent did) is required.',
      '"expected" (What the maintainer expected) is required.',
      '"evidence" (Evidence) is required.',
    ]);
  });
});

describe('main', () => {
  const finding = {
    what: 'It breaks.',
    where: 'file.ts:1',
    impact: 'Users see nothing.',
    priority: 'Low (cleanup, tooling, docs)',
    area: 'Docs',
  };

  it('creates the issue with gh and prints its URL', () => {
    const { gh, calls } = fakeGh();
    const c = capture();
    const code = main(
      ['finding', '--title', 'Docs drift', '--answers', answersFile(finding)],
      { gh, ...c.io },
    );
    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual([
      'issue',
      'create',
      '--repo',
      'ydafy/Selene-project',
      '--title',
      '[Finding] Docs drift',
      '--label',
      'finding',
      '--body-file',
      '-',
    ]);
    expect(calls[0].stdin).toBe(
      buildIssue(loadForm('finding'), 'Docs drift', finding).body,
    );
    expect(c.out()).toBe('https://x/issues/1\n');
    expect(c.err()).toBe('');
  });

  const dryRun = (gh: GhRunner) => {
    const c = capture();
    const code = main(
      [
        'finding',
        '--title',
        'Docs drift',
        '--answers',
        answersFile(finding),
        '--dry-run',
      ],
      { gh, ...c.io },
    );
    const issue = buildIssue(loadForm('finding'), 'Docs drift', finding);
    return {
      code,
      out: c.out(),
      err: c.err(),
      preview: `Title: ${issue.title}\nLabels: finding\n\n${issue.body}`,
    };
  };

  it('prints the issue and possible duplicates on --dry-run, without creating it', () => {
    const { gh, calls } = fakeGh({
      exitCode: 0,
      stdout: JSON.stringify([
        {
          number: 796,
          state: 'OPEN',
          title: '[Finding] Docs drift in findings',
        },
        { number: 12, state: 'CLOSED', title: '[Idea] Docs drift check' },
      ]),
      stderr: '',
    });
    const result = dryRun(gh);
    expect(result.code).toBe(0);
    expect(calls).toEqual([
      {
        args: [
          'issue',
          'list',
          '--repo',
          'ydafy/Selene-project',
          '--state',
          'all',
          '--search',
          'Docs drift in:title',
          '--limit',
          '5',
          '--json',
          'number,state,title',
        ],
        stdin: '',
      },
    ]);
    expect(result.out).toBe(
      `${result.preview}\nPossible duplicates (open and closed issues with the title words):\n` +
        '  #796 (open) [Finding] Docs drift in findings\n' +
        '  #12 (closed) [Idea] Docs drift check\n',
    );
    expect(result.err).toBe('');
  });

  it('says so when no issue has the title words', () => {
    const { gh } = fakeGh({ exitCode: 0, stdout: '[]\n', stderr: '' });
    const result = dryRun(gh);
    expect(result.code).toBe(0);
    expect(result.out).toBe(
      `${result.preview}\nPossible duplicates: none found.\n`,
    );
  });

  it('still prints the preview when the duplicate search fails', () => {
    const { gh } = fakeGh({
      exitCode: 1,
      stdout: '',
      stderr: 'HTTP 502\nmore\n',
    });
    const result = dryRun(gh);
    expect(result.code).toBe(0);
    expect(result.out).toBe(
      `${result.preview}\nPossible duplicates: could not search (HTTP 502). Search by hand before creating it.\n`,
    );
  });

  it('still prints the preview when gh cannot start', () => {
    const result = dryRun(() => {
      throw new Error('Executable not found in $PATH: "gh"');
    });
    expect(result.code).toBe(0);
    expect(result.out).toBe(
      `${result.preview}\nPossible duplicates: could not search (Executable not found in $PATH: "gh"). Search by hand before creating it.\n`,
    );
  });

  it('reports that gh cannot start when creating the issue, and exits 1', () => {
    const c = capture();
    const code = main(
      ['finding', '--title', 'Docs drift', '--answers', answersFile(finding)],
      {
        gh: () => {
          throw new Error('Executable not found in $PATH: "gh"');
        },
        ...c.io,
      },
    );
    expect(code).toBe(1);
    expect(c.out()).toBe('');
    expect(c.err()).toBe(
      'issue:new: gh issue create failed; check the issue list before retrying.\nExecutable not found in $PATH: "gh"\n',
    );
  });

  it('refuses invalid answers before calling gh', () => {
    const { gh, calls } = fakeGh();
    const c = capture();
    const code = main(
      [
        'finding',
        '--title',
        'Docs drift',
        '--answers',
        answersFile({ ...finding, priority: 'Low' }),
      ],
      { gh, ...c.io },
    );
    expect(code).toBe(1);
    expect(calls).toHaveLength(0);
    expect(c.out()).toBe('');
    expect(c.err()).toBe(
      'issue:new: the answers do not fit .github/ISSUE_TEMPLATE/finding.yml:\n' +
        '- "priority" (Priority) must be exactly one of:\n' +
        '  Critical (money, data loss, or production broken)\n' +
        '  High (wrong behavior users will hit)\n' +
        '  Medium (edge case or degraded experience)\n' +
        '  Low (cleanup, tooling, docs)\n' +
        'No issue was created.\n',
    );
  });

  it('refuses an answers file that is not a JSON object', () => {
    const { gh, calls } = fakeGh();
    const c = capture();
    const code = main(
      ['finding', '--title', 't', '--answers', answersFile(['x'])],
      {
        gh,
        ...c.io,
      },
    );
    expect(code).toBe(1);
    expect(calls).toHaveLength(0);
    expect(c.err()).toContain('must hold a JSON object keyed by field id');
  });

  it('reports a gh failure and exits 1', () => {
    const { gh } = fakeGh({ exitCode: 1, stdout: '', stderr: 'HTTP 502\n' });
    const c = capture();
    const code = main(
      ['finding', '--title', 'Docs drift', '--answers', answersFile(finding)],
      { gh, ...c.io },
    );
    expect(code).toBe(1);
    expect(c.err()).toBe(
      'issue:new: gh issue create failed; check the issue list before retrying.\nHTTP 502\n',
    );
  });

  it('prints the usage and exits 2 without a form, a title, or answers', () => {
    for (const argv of [
      [],
      ['finding', '--answers', 'a.json'],
      ['finding', '--title', 't'],
    ]) {
      const { gh, calls } = fakeGh();
      const c = capture();
      expect(main(argv, { gh, ...c.io })).toBe(2);
      expect(calls).toHaveLength(0);
      expect(c.err()).toStartWith('Usage: bun run issue:new <form>');
    }
  });

  it('refuses a flag or an empty path as the value of --title or --answers', () => {
    const file = answersFile(finding);
    for (const argv of [
      ['finding', '--title', '--dry-run', '--answers', file],
      ['finding', '--answers', '--title', 't'],
      ['finding', '--title', 't', '--answers', ''],
    ]) {
      const { gh, calls } = fakeGh();
      const c = capture();
      expect(main(argv, { gh, ...c.io })).toBe(2);
      expect(calls).toHaveLength(0);
      expect(c.out()).toBe('');
      expect(c.err()).toStartWith('Usage: bun run issue:new <form>');
    }
  });

  it('accepts a title that starts with a hyphen', () => {
    const { gh, calls } = fakeGh();
    const c = capture();
    const code = main(
      ['finding', '--title', '-1 retry bug', '--answers', answersFile(finding)],
      { gh, ...c.io },
    );
    expect(code).toBe(0);
    expect(calls[0].args).toContain('[Finding] -1 retry bug');
  });
});
