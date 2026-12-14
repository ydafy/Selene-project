// Every living spec in docs/specs/ starts with front matter that says whether it
// is current, when it was last checked against the code, and which files it
// describes (odd/tasks/spec-lifecycle.md, S3). The spec-freshness CI check reads
// `sources` through readSpecFrontMatter. Only a small YAML subset is accepted:
//
// ---
// status: current            (or draft)
// verified: 2026-12-11
// sources:
//   - "supabase/functions/<name>/**"
// ---

export type SpecFrontMatter = {
  status: 'current' | 'draft';
  verified: string;
  sources: string[];
};

const MISSING =
  'missing front matter; start the file with a --- line, the keys status, verified, and sources, and a closing --- line';

const unquote = (value: string) => {
  const match = /^(["'])(.*)\1$/.exec(value);
  return match ? match[2] : value;
};

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

export function readSpecFrontMatter(
  path: string,
  text: string,
): { frontMatter?: SpecFrontMatter; errors: string[] } {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') return { errors: [`${path}: ${MISSING}`] };
  const end = lines.indexOf('---', 1);
  if (end === -1) {
    return { errors: [`${path}: front matter has no closing --- line`] };
  }

  const errors: string[] = [];
  let status: string | undefined;
  let verified: string | undefined;
  let sources: string[] | undefined;
  let inSources = false;
  for (const line of lines.slice(1, end)) {
    if (line.trim() === '') continue;
    const item = /^\s+-\s+(.+?)\s*$/.exec(line);
    if (item && inSources && sources) {
      sources.push(unquote(item[1]));
      continue;
    }
    const pair = /^(status|verified|sources):(.*)$/.exec(line);
    inSources = false;
    if (!pair) {
      errors.push(`${path}: front matter line "${line}" is not understood`);
      continue;
    }
    const value = unquote(pair[2].trim());
    if (pair[1] === 'status') status = value;
    else if (pair[1] === 'verified') verified = value;
    else if (value === '') {
      sources = [];
      inSources = true;
    } else {
      errors.push(`${path}: sources must be a block list of "- glob" lines`);
    }
  }

  if (status !== 'current' && status !== 'draft') {
    errors.push(
      `${path}: status must be current or draft, found ${
        status === undefined ? 'nothing' : `"${status}"`
      }`,
    );
  }
  if (verified === undefined || !isRealDate(verified)) {
    errors.push(
      `${path}: verified must be a real YYYY-MM-DD date, found "${verified ?? ''}"`,
    );
  }
  if (!sources || sources.length === 0) {
    errors.push(`${path}: sources must list at least one glob`);
  }
  if (errors.length > 0) return { errors };
  return {
    frontMatter: {
      status: status as SpecFrontMatter['status'],
      verified: verified as string,
      sources: sources as string[],
    },
    errors,
  };
}

export const isSpecFile = (file: string) =>
  /^docs\/specs\/[^/]+\.md$/.test(file);

export function findSpecFrontMatterProblems(
  repoFiles: string[],
  read: (file: string) => string,
): string[] {
  const problems: string[] = [];
  for (const file of repoFiles.filter(isSpecFile)) {
    const { frontMatter, errors } = readSpecFrontMatter(file, read(file));
    problems.push(...errors);
    for (const source of frontMatter?.sources ?? []) {
      const glob = new Bun.Glob(source);
      if (!repoFiles.some((repoFile) => glob.match(repoFile))) {
        problems.push(
          `${file}: sources glob "${source}" matches no tracked file`,
        );
      }
    }
  }
  return problems;
}
