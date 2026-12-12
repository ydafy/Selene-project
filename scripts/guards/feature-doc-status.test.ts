// source-text: the feature documents in odd/tasks/ are the text this guard checks
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { listRepoFiles } from './agent-instructions';

const root = join(import.meta.dir, '..', '..');

const FEATURE_DOC = /^odd\/tasks\/[^/]+\.md$/;
const STATUSES = new Set(['Status: active', 'Status: closed']);
// A list item with an unchecked box is a pending step.
const UNCHECKED = /^\s*[-*] \[ \]/m;

// The first non-empty line after the `# ` title must be the status line
// (odd/tasks/spec-lifecycle.md S1). Returns the problem, or undefined.
function statusProblem(text: string): string | undefined {
  const lines = text.split(/\r?\n/);
  const title = lines.findIndex((line) => line.trim() !== '');
  if (title === -1 || !lines[title].startsWith('# ')) {
    return 'does not start with a "# " title';
  }
  const next = lines.slice(title + 1).find((line) => line.trim() !== '');
  if (next === undefined || !STATUSES.has(next)) {
    return `needs "Status: active" or "Status: closed" after the title, found ${JSON.stringify(next ?? '')}`;
  }
  if (next === 'Status: closed' && UNCHECKED.test(text)) {
    return 'is closed but has an unchecked "- [ ]" step: keep it active, or check or drop the step';
  }
  return undefined;
}

function findStatusProblems(files: { path: string; text: string }[]) {
  return files.flatMap(({ path, text }) => {
    const problem = statusProblem(text);
    return problem === undefined ? [] : [`${path}: ${problem}`];
  });
}

describe('feature document status (probes)', () => {
  it('accepts active and closed after the title', () => {
    expect(
      findStatusProblems([
        { path: 'a.md', text: '# A\n\nStatus: active\n\nBody.\n' },
        { path: 'b.md', text: '# B\r\n\r\nStatus: closed\r\n' },
      ]),
    ).toEqual([]);
  });

  it('reports a closed document with an unchecked step, not an active one', () => {
    expect(
      findStatusProblems([
        { path: 'a.md', text: '# A\n\nStatus: closed\n\n- [ ] T1 deploy\n' },
        { path: 'b.md', text: '# B\n\nStatus: active\n\n- [ ] T1 deploy\n' },
        { path: 'c.md', text: '# C\n\nStatus: closed\n\n- [x] T1 deploy\n' },
      ]),
    ).toEqual([
      'a.md: is closed but has an unchecked "- [ ]" step: keep it active, or check or drop the step',
    ]);
  });

  it('reports a missing line, another value, and a missing title', () => {
    expect(
      findStatusProblems([
        { path: 'a.md', text: '# A\n\nBody.\n' },
        { path: 'b.md', text: '# B\n\nStatus: done\n' },
        { path: 'c.md', text: '# C\n\nstatus: active\n' },
        { path: 'd.md', text: 'Status: active\n' },
        { path: 'e.md', text: '# E\n' },
      ]),
    ).toEqual([
      'a.md: needs "Status: active" or "Status: closed" after the title, found "Body."',
      'b.md: needs "Status: active" or "Status: closed" after the title, found "Status: done"',
      'c.md: needs "Status: active" or "Status: closed" after the title, found "status: active"',
      'd.md: does not start with a "# " title',
      'e.md: needs "Status: active" or "Status: closed" after the title, found ""',
    ]);
  });
});

describe('feature document status (repository)', () => {
  it('gives every odd/tasks document a status line', () => {
    const files = listRepoFiles(root)
      .filter((path) => FEATURE_DOC.test(path))
      .map((path) => ({
        path,
        text: readFileSync(join(root, path), 'utf8'),
      }));
    expect(files.length).toBeGreaterThan(0);
    expect(findStatusProblems(files)).toEqual([]);
  });
});
