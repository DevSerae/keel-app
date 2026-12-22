import fs from 'node:fs';
import path from 'node:path';
import { config } from './config';
import { run, must } from './sh';

export const git = (cwd: string, args: string[], o: { input?: string; timeout?: number; env?: Record<string, string> } = {}) =>
  run(['git', '-c', 'core.quotepath=off', ...args], { cwd, timeout: o.timeout ?? 120_000, input: o.input, env: o.env });
export const gitMust = (cwd: string, args: string[], o: { input?: string; timeout?: number } = {}) => must(['git', '-c', 'core.quotepath=off', ...args], { cwd, timeout: o.timeout ?? 120_000, input: o.input });

export async function isRepo(cwd: string) { return (await git(cwd, ['rev-parse', '--is-inside-work-tree'])).out.trim() === 'true'; }
export async function currentBranch(cwd: string) { return (await git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])).out.trim() || null; }
export async function defaultBranch(cwd: string) {
  const r = await git(cwd, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  if (r.code === 0) return r.out.trim().replace(/^origin\//, '');
  for (const b of ['main', 'master']) if ((await git(cwd, ['rev-parse', '--verify', '--quiet', b])).code === 0) return b;
  return (await currentBranch(cwd)) ?? 'main';
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'chat';

/** New worktree + branch for a chat, off `base` (default: the repo's current branch). */
export async function createWorktree(repo: string, chatId: string, title: string, base?: string) {
  const b = base ?? (await currentBranch(repo)) ?? 'main';
  const branch = `keel/${slug(title)}-${chatId.slice(0, 6)}`;
  const dir = path.join(config.dataDir, 'worktrees', path.basename(repo) + '-' + Bun.hash(repo).toString(36).slice(0, 6), chatId.slice(0, 8));
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  await gitMust(repo, ['worktree', 'add', '-b', branch, dir, b]);
  return { dir, branch, base: b };
}

export async function removeWorktree(repo: string, dir: string, branch?: string | null, deleteBranch = false) {
  await git(repo, ['worktree', 'remove', '--force', dir]);
  await git(repo, ['worktree', 'prune']);
  if (deleteBranch && branch) await git(repo, ['branch', '-D', branch]);
}

export type FileStatus = { path: string; index: string; work: string; orig?: string };
export async function status(cwd: string) {
  const r = await git(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  const parts = r.out.split('\0');
  const files: FileStatus[] = [];
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i]!;
    if (e.length < 4) continue;
    const f: FileStatus = { index: e[0]!, work: e[1]!, path: e.slice(3) };
    if (e[0] === 'R' || e[0] === 'C') f.orig = parts[++i];
    files.push(f);
  }
  const branch = await currentBranch(cwd);
  const ab = await git(cwd, ['rev-list', '--left-right', '--count', '@{upstream}...HEAD']);
  const [behind, ahead] = ab.code === 0 ? ab.out.trim().split(/\s+/).map(Number) : [0, 0];
  return { branch, ahead: ahead ?? 0, behind: behind ?? 0, upstream: ab.code === 0, files };
}

/** Unified diff of the working tree (staged=false: unstaged incl. untracked files; staged=true: index vs HEAD). */
export async function diff(cwd: string, staged: boolean, file?: string) {
  const args = ['diff', '--no-color', '--no-ext-diff', '-M', ...(staged ? ['--cached'] : []), ...(file ? ['--', file] : [])];
  let out = (await git(cwd, args)).out;
  if (!staged) {
    // untracked files show as new-file diffs
    const u = (await git(cwd, ['ls-files', '--others', '--exclude-standard', ...(file ? ['--', file] : [])])).out.split('\n').filter(Boolean);
    for (const f of u.slice(0, 200)) {
      const r = await git(cwd, ['diff', '--no-color', '--no-index', '--', '/dev/null', f]);
      out += r.out;
    }
  }
  return out;
}

// ---- hunks ----
export type Hunk = { id: string; header: string; lines: string[]; oldStart: number; newStart: number };
export type FileDiff = { header: string[]; oldPath: string; newPath: string; hunks: Hunk[]; binary: boolean; isNew: boolean; isDeleted: boolean };

export function parseDiff(text: string): FileDiff[] {
  const files: FileDiff[] = [];
  let cur: FileDiff | null = null, h: Hunk | null = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const m = line.match(/^diff --git a\/(.*) b\/(.*)$/);
      cur = { header: [line], oldPath: m?.[1] ?? '', newPath: m?.[2] ?? '', hunks: [], binary: false, isNew: false, isDeleted: false };
      files.push(cur); h = null; continue;
    }
    if (!cur) continue;
    if (line.startsWith('@@')) {
      const m = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      h = { id: '', header: line, lines: [], oldStart: Number(m?.[1] ?? 0), newStart: Number(m?.[2] ?? 0) };
      cur.hunks.push(h); continue;
    }
    if (h) { if (line !== '' || h.lines.length) h.lines.push(line); continue; }
    cur.header.push(line);
    if (line.startsWith('Binary files')) cur.binary = true;
    if (line.startsWith('new file mode') || line === '--- /dev/null') cur.isNew = true;
    if (line.startsWith('deleted file mode') || line === '+++ /dev/null') cur.isDeleted = true;
    if (line.startsWith('+++ b/')) cur.newPath = line.slice(6);
    if (line.startsWith('--- a/')) cur.oldPath = line.slice(6);
  }
  for (const f of files) for (const [i, hk] of f.hunks.entries()) {
    while (hk.lines.length && hk.lines[hk.lines.length - 1] === '') hk.lines.pop();
    hk.id = `${f.newPath}#${i}:${Bun.hash(hk.header + hk.lines.join('\n')).toString(36)}`;
  }
  return files;
}

const patchFor = (f: FileDiff, hunks: Hunk[]) => [...f.header, ...hunks.flatMap((h) => [h.header, ...h.lines])].join('\n') + '\n';

/** Accept = stage just this hunk. Reject = revert just this hunk in the working tree. Unstage = move it back out of the index. */
export async function applyHunk(cwd: string, hunkId: string, action: 'accept' | 'reject' | 'unstage') {
  const staged = action === 'unstage';
  const files = parseDiff(await diff(cwd, staged));
  for (const f of files) {
    const h = f.hunks.find((x) => x.id === hunkId);
    if (!h) continue;
    // untracked new file: accept = add the whole file, reject = delete it
    if (f.isNew && !staged && (await git(cwd, ['ls-files', '--error-unmatch', f.newPath])).code !== 0) {
      if (action === 'accept') await gitMust(cwd, ['add', '--', f.newPath]);
      else fs.rmSync(path.join(cwd, f.newPath), { force: true });
      return true;
    }
    const patch = patchFor(f, [h]);
    const args = action === 'accept' ? ['apply', '--cached', '--recount', '-'] : action === 'unstage' ? ['apply', '--cached', '-R', '--recount', '-'] : ['apply', '-R', '--recount', '-'];
    await gitMust(cwd, args, { input: patch });
    return true;
  }
  throw new Error('That hunk changed since the diff was loaded. Refresh and try again.');
}

export async function stageFile(cwd: string, file: string, on: boolean) {
  if (on) await gitMust(cwd, ['add', '-A', '--', file]);
  else await gitMust(cwd, ['restore', '--staged', '--', file]);
}
export async function discardFile(cwd: string, file: string) {
  const tracked = (await git(cwd, ['ls-files', '--error-unmatch', file])).code === 0;
  if (tracked) await gitMust(cwd, ['checkout', '--', file]);
  else fs.rmSync(path.join(cwd, file), { force: true, recursive: true });
}

export async function commit(cwd: string, message: string, all: boolean) {
  if (all) await gitMust(cwd, ['add', '-A']);
  return gitMust(cwd, ['commit', '-m', message]);
}
export async function push(cwd: string) {
  const branch = await currentBranch(cwd);
  const up = (await git(cwd, ['rev-parse', '--abbrev-ref', '@{upstream}'])).code === 0;
  return gitMust(cwd, up ? ['push'] : ['push', '-u', 'origin', branch!], { timeout: 180_000 });
}
export async function log(cwd: string, n = 30) {
  const r = await git(cwd, ['log', `-${n}`, '--pretty=format:%H%x1f%h%x1f%an%x1f%at%x1f%s%x1f%D']);
  return r.out.split('\n').filter(Boolean).map((l) => { const [sha, short, author, at, subject, refs] = l.split('\x1f'); return { sha, short, author, at: Number(at) * 1000, subject, refs }; });
}
export async function branches(cwd: string) {
  const r = await git(cwd, ['branch', '--format=%(refname:short)%x1f%(HEAD)%x1f%(committerdate:unix)']);
  return r.out.split('\n').filter(Boolean).map((l) => { const [name, head, at] = l.split('\x1f'); return { name, current: head === '*', at: Number(at) * 1000 }; });
}

export async function openPr(cwd: string, title: string, body: string, base?: string) {
  await push(cwd).catch(() => {});
  const args = ['gh', 'pr', 'create', '--title', title, '--body', body, ...(base ? ['--base', base] : [])];
  return must(args, { cwd, timeout: 120_000 });
}
