import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { config } from './config';
import { run } from './sh';

// File checkpoints: snapshots of a chat's working folder in a shadow git repo under ~/.keel/checkpoints
// (never inside the project, never touching its own .git). They power per-turn change sets and rewind.

const ROOT = path.join(config.dataDir, 'checkpoints');
const EXCLUDE = ['.git/', 'node_modules/', 'dist/', 'build/', '.venv/', 'venv/', '__pycache__/', '.next/', 'target/', '.cache/', '.turbo/',
  '*.zip', '*.tar', '*.tgz', '*.gz', '*.7z', '*.iso', '*.img', '*.jar', '*.mp4', '*.mov', '*.mp3', '*.bin', '*.so', '*.o', '*.pyc', '*.db', '*.db-*', '*.sqlite*', '*.log'];
const MAX_FILES = 20_000;

const repoOf = (cwd: string) => path.join(ROOT, createHash('sha1').update(path.resolve(cwd)).digest('hex').slice(0, 16));
const locks = new Map<string, Promise<unknown>>();
function serial<T>(key: string, f: () => Promise<T>): Promise<T> {
  const next = (locks.get(key) ?? Promise.resolve()).catch(() => {}).then(f);
  locks.set(key, next);
  return next;
}
const git = (cwd: string, args: string[], o: { env?: Record<string, string>; input?: string } = {}) =>
  run(['git', `--git-dir=${repoOf(cwd)}`, `--work-tree=${cwd}`, '-c', 'core.autocrlf=false', '-c', 'core.quotepath=off', ...args], { cwd, ...o, timeout: 60_000 });

async function ensure(cwd: string) {
  const repo = repoOf(cwd);
  if (!fs.existsSync(path.join(repo, 'HEAD'))) {
    fs.mkdirSync(repo, { recursive: true });
    await run(['git', 'init', '--bare', '-q', repo]);
    fs.mkdirSync(path.join(repo, 'info'), { recursive: true });
  }
  // respect the project's own .gitignore plus our defaults
  let ignore = EXCLUDE.join('\n');
  try { ignore += '\n' + fs.readFileSync(path.join(cwd, '.gitignore'), 'utf8'); } catch { /* none */ }
  fs.writeFileSync(path.join(repo, 'info', 'exclude'), ignore);
}

/** Snapshot the folder; returns a commit sha or null (folder missing / too big). */
export function snapshot(cwd: string, label = 'turn'): Promise<string | null> {
  return serial(cwd, async () => {
    if (!fs.existsSync(cwd)) return null;
    await ensure(cwd);
    const add = await git(cwd, ['add', '-A', '--ignore-errors', '.']);
    if (add.code !== 0 && !/warning/i.test(add.err)) return null;
    const count = await git(cwd, ['ls-files', '--cached']);
    if (count.out.split('\n').length > MAX_FILES) return null;
    const tree = (await git(cwd, ['write-tree'])).out.trim();
    if (!tree) return null;
    const env = { GIT_AUTHOR_NAME: 'keel', GIT_AUTHOR_EMAIL: 'keel@local', GIT_COMMITTER_NAME: 'keel', GIT_COMMITTER_EMAIL: 'keel@local' };
    return (await git(cwd, ['commit-tree', tree, '-m', label], { env })).out.trim() || null;
  });
}

export async function diffBetween(cwd: string, a: string, b: string, file?: string) {
  const r = await git(cwd, ['diff', '--no-color', '-M', a, b, ...(file ? ['--', file] : [])]);
  return r.out;
}

export async function statBetween(cwd: string, a: string, b: string) {
  const r = await git(cwd, ['diff', '--numstat', '-M', a, b]);
  let added = 0, removed = 0, files = 0;
  for (const l of r.out.trim().split('\n').filter(Boolean)) {
    const [x, y] = l.split('\t');
    files++; added += Number(x) || 0; removed += Number(y) || 0;
  }
  return { files, added, removed };
}

/** Restore the folder to snapshot `sha`: files added since are removed, everything else checked out. */
export function restore(cwd: string, sha: string) {
  return serial(cwd, async () => {
    await ensure(cwd);
    await git(cwd, ['add', '-A', '--ignore-errors', '.']);
    const cur = (await git(cwd, ['write-tree'])).out.trim();
    const added = await git(cwd, ['diff', '--name-only', '--diff-filter=A', sha, cur]);
    for (const f of added.out.split('\n').filter(Boolean)) {
      try { fs.rmSync(path.join(cwd, f)); } catch { /* gone */ }
    }
    const co = await git(cwd, ['checkout', sha, '--', '.']);
    if (co.code !== 0) throw new Error(co.err.trim());
    return added.out.split('\n').filter(Boolean).length;
  });
}
