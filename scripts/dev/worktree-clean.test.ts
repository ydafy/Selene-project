import { describe, expect, it } from 'bun:test';

import {
  classifyBranch,
  isCodegraphHello,
  markRunning,
  leftoverAdminDir,
  parseDaemonLock,
  pendingMarkerName,
  parseStackIdentity,
  inRepositoryScope,
  parseArgs,
  parseStackList,
  parseWorktrees,
  planStaleStacks,
  planWorktreeClean,
  samePath,
  type BranchState,
  type CleanInput,
  type ListedStack,
} from './worktree-clean';

const PORCELAIN = [
  'worktree C:/dev/School-portal',
  'HEAD aaa',
  'branch refs/heads/main',
  '',
  'worktree C:/dev/School-portal-worktrees/auth',
  'HEAD bbb',
  'branch refs/heads/fix/auth',
  '',
  'worktree C:/dev/School-portal-worktrees/spike',
  'HEAD ccc',
  'detached',
  '',
].join('\n');

const DETACHED_UNMERGED = 'detached HEAD is not merged into origin/main';

const input = (overrides: Partial<CleanInput> = {}): CleanInput => ({
  target: 'C:/dev/School-portal-worktrees/auth',
  currentRoot: 'C:/dev/School-portal',
  worktrees: parseWorktrees(PORCELAIN),
  changedFiles: [],
  untrackedFiles: [],
  headMerged: true,
  evidenceFiles: 0,
  ...overrides,
});

describe('parseWorktrees', () => {
  it('reads every worktree with its branch, or null when detached', () => {
    expect(parseWorktrees(PORCELAIN)).toMatchObject([
      { path: 'C:/dev/School-portal', branch: 'main' },
      { path: 'C:/dev/School-portal-worktrees/auth', branch: 'fix/auth' },
      { path: 'C:/dev/School-portal-worktrees/spike', branch: null },
    ]);
    const heads = parseWorktrees(PORCELAIN).map((w) => w.head);
    expect(heads).toEqual(['aaa', 'bbb', 'ccc']);
  });
});

describe('samePath', () => {
  it('ignores slash direction, trailing slashes and case', () => {
    expect(
      samePath(
        'C:\\dev\\School-portal-worktrees\\Auth\\',
        'c:/dev/school-portal-worktrees/auth',
      ),
    ).toBe(true);
    expect(samePath('C:/dev/a', 'C:/dev/ab')).toBe(false);
  });
});

describe('parseStackIdentity', () => {
  it('reads the project root and branch the Supabase CLI recorded', () => {
    const json = JSON.stringify({
      identity: {
        projectRoot: 'C:\\dev\\School-portal-worktrees\\auth',
        branchContext: 'refs/heads/fix/auth',
        stackName: 'default',
      },
    });
    expect(parseStackIdentity(json)).toEqual({
      projectRoot: 'C:\\dev\\School-portal-worktrees\\auth',
      branch: 'fix/auth',
    });
  });

  it('returns null for unreadable or unknown state, so nothing unidentified is ever deleted', () => {
    expect(parseStackIdentity('not json')).toBeNull();
    expect(parseStackIdentity(JSON.stringify({ identity: {} }))).toBeNull();
  });
});

describe('inRepositoryScope', () => {
  it('covers the main checkout itself and folders under its -worktrees folder', () => {
    const main = 'C:/dev/School-portal';
    expect(inRepositoryScope('C:\\dev\\School-portal', main)).toBe(true);
    expect(inRepositoryScope('C:/dev/School-portal-worktrees/a', main)).toBe(
      true,
    );
    expect(inRepositoryScope('C:/dev/School-portal/nested', main)).toBe(false);
    expect(
      inRepositoryScope('C:/dev/School-portal-worktrees-old/x', main),
    ).toBe(false);
    expect(inRepositoryScope('C:/dev/another-app', main)).toBe(false);
  });
});

describe('parseArgs', () => {
  it('reads one worktree or the stale-stacks mode, and rejects every other combination', () => {
    const worktree = { mode: 'worktree', target: 'auth' } as const;
    expect(parseArgs(['auth'])).toEqual({ ...worktree, apply: false });
    expect(parseArgs(['auth', '--yes'])).toEqual({ ...worktree, apply: true });
    const stale = { mode: 'stale-stacks', apply: false } as const;
    expect(parseArgs(['--stale-stacks'])).toEqual(stale);
    expect(parseArgs(['--stale-stacks', '--yes'])).toEqual({
      ...stale,
      apply: true,
    });
    // --orphans is gone: the stack pass covers stacks of deleted folders.
    expect(parseArgs(['--orphans'])).toBeNull();
    expect(parseArgs(['--orphans', '--yes'])).toBeNull();
    expect(parseArgs(['--stale-stacks', '--orphans'])).toBeNull();
    expect(parseArgs(['auth', '--stale-stacks'])).toBeNull();
    expect(parseArgs(['auth', '--orphans', '--yes'])).toBeNull();
    expect(parseArgs(['auth', '--force'])).toBeNull();
    expect(parseArgs([])).toBeNull();
    expect(parseArgs(['a', 'b'])).toBeNull();
  });
});

describe('planWorktreeClean', () => {
  it('plans every cleanup step, in order, for a merged and clean worktree', () => {
    const plan = planWorktreeClean(input());
    expect(plan.blockers).toEqual([]);
    expect(plan.steps).toEqual([
      'supabase stop (inside the worktree)',
      'stop the CodeGraph daemon of the worktree, if one runs',
      'git worktree remove C:/dev/School-portal-worktrees/auth',
      'git worktree prune',
      'git branch -D fix/auth',
      'git fetch --prune origin',
      "destroy the stale Supabase stacks of this repository, this worktree's included (listed below)",
    ]);
  });

  it('refuses a path that is not a worktree of this repository', () => {
    const plan = planWorktreeClean(input({ target: 'C:/dev/elsewhere' }));
    expect(plan.blockers).toEqual([
      'C:/dev/elsewhere is not a worktree of this repository',
    ]);
    expect(plan.steps).toEqual([]);
  });

  it('plans to finish a removal that git stopped halfway, with a warning', () => {
    const leftover = 'C:/dev/School-portal-worktrees/gone';
    const plan = planWorktreeClean(
      input({
        target: leftover,
        leftover: true,
        headMerged: false,
        changedFiles: null,
        untrackedFiles: null,
        evidenceFiles: 2,
      }),
    );
    expect(plan.blockers).toEqual([]);
    expect(plan.warnings).toEqual([
      `${leftover} is left over from a removal that stopped halfway: git already dropped its registration, so it can no longer check the folder for uncommitted work`,
      'verification-evidence/ holds 2 files and is deleted with the folder: copy it first if a PR needs it',
    ]);
    expect(plan.steps).toEqual([
      'stop the CodeGraph daemon of the worktree, if one runs',
      `delete the leftover folder ${leftover}`,
      'git worktree prune',
      'git fetch --prune origin',
      "destroy the stale Supabase stacks of this repository, this worktree's included (listed below)",
    ]);
  });

  it('refuses a leftover target that contains a registered worktree', () => {
    const plan = planWorktreeClean(
      input({ target: 'C:/dev/School-portal-worktrees', leftover: true }),
    );
    expect(plan.blockers).toEqual([
      'C:/dev/School-portal-worktrees contains the worktree C:/dev/School-portal-worktrees/auth',
      'C:/dev/School-portal-worktrees contains the worktree C:/dev/School-portal-worktrees/spike',
    ]);
    expect(plan.steps).toEqual([]);
  });

  it('refuses to delete a leftover folder the command runs in', () => {
    const leftover = 'C:/dev/School-portal-worktrees/gone';
    const plan = planWorktreeClean(
      input({ target: leftover, leftover: true, currentRoot: leftover }),
    );
    expect(plan.blockers).toEqual([
      'this command runs inside the target worktree: run it from the main checkout',
    ]);
    expect(plan.steps).toEqual([]);
  });

  it('refuses the main checkout', () => {
    const plan = planWorktreeClean(input({ target: 'C:/dev/School-portal' }));
    expect(plan.blockers).toEqual([
      'C:/dev/School-portal is the main checkout',
    ]);
  });

  it('refuses uncommitted, untracked and unmerged work and names it', () => {
    const plan = planWorktreeClean(
      input({
        changedFiles: ['src/a.ts'],
        untrackedFiles: ['notes.md'],
        headMerged: false,
      }),
    );
    expect(plan.blockers).toEqual([
      'uncommitted changes: src/a.ts',
      'untracked files: notes.md',
      'branch fix/auth is not merged into origin/main',
    ]);
  });

  it('refuses when git could not read the worktree status, instead of assuming it is clean', () => {
    const plan = planWorktreeClean(input({ changedFiles: null }));
    expect(plan.blockers).toEqual([
      'could not read the git status of C:/dev/School-portal-worktrees/auth',
    ]);
    expect(planWorktreeClean(input({ untrackedFiles: null })).blockers).toEqual(
      plan.blockers,
    );
  });

  it('refuses to delete the worktree the command runs in', () => {
    const plan = planWorktreeClean(
      input({ currentRoot: 'C:\\dev\\School-portal-worktrees\\auth' }),
    );
    expect(plan.blockers).toEqual([
      'this command runs inside the target worktree: run it from the main checkout',
    ]);
  });

  it('refuses a detached worktree whose HEAD has commits outside origin/main', () => {
    const spike = 'C:/dev/School-portal-worktrees/spike';
    const plan = planWorktreeClean(input({ target: spike, headMerged: false }));
    expect(plan.blockers).toEqual([DETACHED_UNMERGED]);
  });

  it('skips the branch step for a detached worktree and warns about verification evidence', () => {
    const plan = planWorktreeClean(
      input({
        target: 'C:/dev/School-portal-worktrees/spike',
        headMerged: true,
        evidenceFiles: 3,
      }),
    );
    expect(plan.blockers).toEqual([]);
    expect(plan.steps).not.toContain('git branch -D fix/auth');
    expect(plan.steps.at(-1)).toBe(
      "destroy the stale Supabase stacks of this repository, this worktree's included (listed below)",
    );
    expect(plan.warnings).toEqual([
      'verification-evidence/ holds 3 files and is deleted with the folder: copy it first if a PR needs it',
    ]);
  });
});

describe('parseStackList', () => {
  it('reads the JSON of supabase stack list, and null when it is not that JSON', () => {
    const json = JSON.stringify({
      stacks: [
        {
          id: 'abc',
          project_root: 'C:\\dev\\School-portal',
          name: 'default',
          branch_context: 'refs/heads/fix/auth',
          runtime: 'docker',
          owner: 'reachable',
        },
        { id: 'def', project_root: 'C:\\x', owner: 'unavailable' },
      ],
      message: '',
    });
    expect(parseStackList(json)).toEqual([
      {
        id: 'abc',
        projectRoot: 'C:\\dev\\School-portal',
        branch: 'fix/auth',
        running: true,
      },
      { id: 'def', projectRoot: 'C:\\x', branch: null, running: false },
    ]);
    expect(parseStackList('NAME | PROJECT')).toBeNull();
    expect(parseStackList('{}')).toBeNull();
  });
});

describe('planStaleStacks', () => {
  const MAIN = 'C:/dev/School-portal';
  const AUTH = 'C:\\dev\\School-portal-worktrees\\auth';
  const listed = (
    id: string,
    projectRoot: string,
    branch: string | null,
    running = false,
  ): ListedStack => ({ id, projectRoot, branch, running });
  const branches: Record<string, BranchState> = {
    main: 'merged',
    'fix/auth': 'unmerged',
    'fix/old': 'merged',
    'fix/gone': 'missing',
    'feat/wip': 'unmerged',
  };
  const DELETED = 'C:\\dev\\School-portal-worktrees\\deleted';
  const plan = (stacks: ListedStack[], undecodable: ListedStack[] = []) =>
    planStaleStacks({
      mainRoot: MAIN,
      worktrees: parseWorktrees(PORCELAIN),
      stacks,
      undecodable,
      folderExists: (path) => !samePath(path, DELETED),
      branchState: (branch) => branches[branch] ?? 'missing',
    });
  const ids = (decisions: { stack: ListedStack }[]) =>
    decisions.map((d) => d.stack.id);

  it('keeps the stack of every checked-out branch, the main checkout included', () => {
    const result = plan([
      listed('main-current', 'C:\\dev\\School-portal', 'main'),
      listed('auth-current', AUTH, 'fix/auth'),
    ]);
    expect(result.stale).toEqual([]);
    expect(result.kept.map((d) => d.reason)).toEqual([
      'current branch of C:/dev/School-portal',
      'current branch of C:/dev/School-portal-worktrees/auth',
    ]);
  });

  it('marks stacks of deleted or merged branches as stale, in any of our worktrees', () => {
    const result = plan([
      listed('gone', AUTH, 'fix/gone'),
      listed('merged', MAIN, 'fix/old'),
      // main is current only in the main checkout, not in auth
      listed('auth-main', AUTH, 'main'),
    ]);
    expect(result.kept).toEqual([]);
    expect(result.stale.map((d) => [d.stack.id, d.reason])).toEqual([
      ['gone', 'branch deleted'],
      ['merged', 'merged into origin/main'],
      ['auth-main', 'merged into origin/main'],
    ]);
  });

  it('keeps stacks of unmerged branches and stacks without a branch', () => {
    const result = plan([
      listed('wip', AUTH, 'feat/wip'),
      listed('nobranch', AUTH, null),
    ]);
    expect(result.stale).toEqual([]);
    expect(result.kept.map((d) => d.reason)).toEqual([
      'unmerged branch feat/wip',
      'no branch recorded',
    ]);
  });

  it('skips a running stack even when its branch is stale', () => {
    const result = plan([listed('busy', AUTH, 'fix/gone', true)]);
    expect(result.stale).toEqual([]);
    expect(result.kept.map((d) => d.reason)).toEqual([
      'running: stop it first',
    ]);
  });

  it('keeps a running stack before reporting its unmerged branch', () => {
    const result = plan([listed('busy-wip', AUTH, 'feat/wip', true)]);
    expect(result.kept.map((d) => d.reason)).toEqual([
      'running: stop it first',
    ]);
  });

  it('marks a stack stale when its worktree folder is gone, whatever its branch, unless it runs', () => {
    const result = plan(
      [
        listed('gone-wip', DELETED, 'feat/wip'),
        listed('gone-nobranch', DELETED, null),
        listed('gone-busy', DELETED, 'feat/wip', true),
      ],
      [listed('old-gone-wip', DELETED, 'feat/wip')],
    );
    expect(result.stale.map((d) => [d.stack.id, d.reason])).toEqual([
      ['gone-wip', 'worktree folder deleted'],
      ['gone-nobranch', 'worktree folder deleted'],
    ]);
    expect(result.kept.map((d) => [d.stack.id, d.reason])).toEqual([
      ['gone-busy', 'running: stop it first'],
    ]);
    expect(ids(result.undecodableStale)).toEqual(['old-gone-wip']);
  });

  it('keeps the stack of a listed worktree before any other rule', () => {
    const result = plan([listed('auth-busy', AUTH, 'fix/auth', true)]);
    expect(result.kept.map((d) => d.reason)).toEqual([
      'current branch of C:/dev/School-portal-worktrees/auth',
    ]);
  });

  it('never selects a project nested inside the main checkout', () => {
    const nested = 'C:\\dev\\School-portal\\another-project';
    const result = plan(
      [listed('nested', nested, 'fix/old')],
      [listed('nested-old', nested, 'fix/gone')],
    );
    expect(result).toEqual({
      stale: [],
      kept: [],
      undecodableStale: [],
      undecodableKept: [],
    });
  });

  it('does not protect the stack of a listed worktree whose folder is gone', () => {
    // git still lists a worktree whose folder was deleted until it is pruned.
    const prunable = 'C:/dev/School-portal-worktrees/deleted';
    const result = planStaleStacks({
      mainRoot: MAIN,
      worktrees: [
        ...parseWorktrees(PORCELAIN),
        { path: prunable, head: 'ddd', branch: 'feat/wip' },
      ],
      stacks: [listed('prunable', DELETED, 'feat/wip')],
      undecodable: [],
      folderExists: (path) => !samePath(path, DELETED),
      branchState: (branch) => branches[branch] ?? 'missing',
    });
    expect(result.stale.map((d) => [d.stack.id, d.reason])).toEqual([
      ['prunable', 'worktree folder deleted'],
    ]);
  });

  it('protects a detached worktree only through the branch rules', () => {
    const spike = 'C:/dev/School-portal-worktrees/spike';
    const result = plan([listed('spike-old', spike, 'fix/old')]);
    expect(ids(result.stale)).toEqual(['spike-old']);
  });

  it('never selects stacks of other projects', () => {
    const result = plan(
      [
        listed('other', 'C:\\dev\\another-app', 'fix/gone'),
        listed(
          'lookalike',
          'C:\\dev\\School-portal-worktrees-old\\x',
          'fix/gone',
        ),
      ],
      [listed('other-old', 'C:\\dev\\another-app', 'fix/gone')],
    );
    expect(result).toEqual({
      stale: [],
      kept: [],
      undecodableStale: [],
      undecodableKept: [],
    });
  });

  it('lists undecodable stacks separately with the same rules', () => {
    const result = plan(
      [listed('readable', MAIN, 'fix/gone')],
      [
        listed('old-gone', MAIN, 'fix/gone'),
        listed('old-main', MAIN, 'main'),
        listed('old-busy', MAIN, 'fix/old', true),
      ],
    );
    expect(ids(result.stale)).toEqual(['readable']);
    expect(ids(result.undecodableStale)).toEqual(['old-gone']);
    expect(result.undecodableKept.map((d) => [d.stack.id, d.reason])).toEqual([
      ['old-main', 'current branch of C:/dev/School-portal'],
      ['old-busy', 'running: stop it first'],
    ]);
  });
});

describe('markRunning', () => {
  const listed = (id: string, running = false): ListedStack => ({
    id,
    projectRoot: 'C:/dev/School-portal',
    branch: 'main',
    running,
  });

  it('marks a stack running when the CLI reaches its owner or Docker lists its id', () => {
    const stacks = [listed('owned', true), listed('up'), listed('down')];
    // docker ps prints an empty line for containers without the label
    const marked = markRunning(stacks, '\nup\r\nother\n\n');
    expect(marked.map((s) => [s.id, s.running])).toEqual([
      ['owned', true],
      ['up', true],
      ['down', false],
    ]);
  });

  it('counts every stack as running when Docker does not answer', () => {
    const marked = markRunning([listed('a'), listed('b')], null);
    expect(marked.map((s) => s.running)).toEqual([true, true]);
  });
});

describe('classifyBranch', () => {
  it('uses the local branch first, then origin, and reports missing only when neither exists', () => {
    expect(classifyBranch('merged', 'unmerged')).toBe('merged');
    expect(classifyBranch('unmerged', 'merged')).toBe('unmerged');
    expect(classifyBranch('unmerged', null)).toBe('unmerged');
    expect(classifyBranch(null, 'merged')).toBe('merged');
    expect(classifyBranch(null, 'unmerged')).toBe('unmerged');
    expect(classifyBranch(null, null)).toBe('missing');
  });
});

describe('leftoverAdminDir', () => {
  const common = 'C:/dev/School-portal/.git';

  it('returns the registration folder a worktree .git file points to', () => {
    expect(
      leftoverAdminDir(
        'gitdir: C:/dev/School-portal/.git/worktrees/gone\n',
        common,
      ),
    ).toBe('C:/dev/School-portal/.git/worktrees/gone');
  });

  it('accepts Windows paths and a .. that stays inside .git/worktrees', () => {
    expect(
      leftoverAdminDir(
        'gitdir: c:\\Dev\\school-PORTAL\\.git\\worktrees\\gone\r\n',
        common,
      ),
    ).toBe('c:/Dev/school-PORTAL/.git/worktrees/gone');
    expect(
      leftoverAdminDir(
        'gitdir: C:\\dev\\School-portal\\.git\\worktrees\\tmp\\..\\gone\n',
        common,
      ),
    ).toBe('C:/dev/School-portal/.git/worktrees/gone');
    expect(
      leftoverAdminDir(
        'gitdir: C:/dev/School-portal/.git/worktrees/gone/..\n',
        common,
      ),
    ).toBeNull();
    expect(
      leftoverAdminDir(
        'gitdir: C:/dev/School-portal/.git/worktrees-evil/x\n',
        common,
      ),
    ).toBeNull();
  });

  it('ignores a gitdir nested below a registration folder', () => {
    expect(
      leftoverAdminDir(
        'gitdir: C:/dev/School-portal/.git/worktrees/a/b\n',
        common,
      ),
    ).toBeNull();
  });

  it('ignores a gitdir that escapes .git/worktrees with ..', () => {
    expect(
      leftoverAdminDir(
        'gitdir: C:/dev/School-portal/.git/worktrees/../../../other/.git/worktrees/x\n',
        common,
      ),
    ).toBeNull();
  });

  it('ignores a .git file of another repository or without a gitdir line', () => {
    expect(
      leftoverAdminDir('gitdir: C:/dev/other/.git/worktrees/gone\n', common),
    ).toBeNull();
    expect(leftoverAdminDir('not a git file', common)).toBeNull();
  });
});

describe('parseDaemonLock', () => {
  it('reads the pid and socket of a CodeGraph daemon lock file', () => {
    const lock = JSON.stringify({
      pid: 7652,
      version: '1.6.0',
      socketPath: '\\.\pipe\codegraph-bfb0',
    });
    expect(parseDaemonLock(lock)).toEqual({
      pid: 7652,
      socketPath: '\\.\pipe\codegraph-bfb0',
    });
  });

  it('returns null for an unreadable lock file', () => {
    expect(parseDaemonLock('{')).toBeNull();
    expect(parseDaemonLock('{"pid":"x","socketPath":"p"}')).toBeNull();
  });
});

describe('isCodegraphHello', () => {
  const hello = (pid: number) =>
    JSON.stringify({ codegraph: '1.6.0', pid, socketPath: 'p', protocol: 1 });

  it('accepts only the hello of a CodeGraph daemon with the locked pid', () => {
    expect(isCodegraphHello(hello(7652), 7652)).toBe(true);
    expect(isCodegraphHello(hello(1234), 7652)).toBe(false);
    expect(isCodegraphHello('{"pid":7652}', 7652)).toBe(false);
    expect(isCodegraphHello('garbage', 7652)).toBe(false);
  });
});

describe('pendingMarkerName', () => {
  it('names a folder the same way whatever its slashes or case', () => {
    const name = pendingMarkerName('C:/dev/School-portal-worktrees/gone');
    const B = String.fromCharCode(92);
    const windows = ['c:', 'dev', 'school-portal-worktrees', 'gone', ''].join(
      B,
    );
    expect(pendingMarkerName(windows)).toBe(name);
    expect(name).toMatch(/^[a-z0-9_-]+$/);
    expect(pendingMarkerName('C:/dev/School-portal-worktrees/other')).not.toBe(
      name,
    );
  });
});
