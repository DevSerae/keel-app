import fs from 'node:fs';
import path from 'node:path';
import { run } from './sh';

// File browser + editor backend. Single owner, so any path the server user can read is fair game;
// paths are always resolved (no "..") and hidden heavy folders are skipped in listings.

const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'target', '.venv', '__pycache__', '.cache', '.turbo']);
export const resolve = (base: string, p = '') => path.resolve(base, p.replace(/^~(?=\/|$)/, process.env.HOME ?? '~'));

export function list(dir: string, showHidden = false) {
  const ents = fs.readdirSync(dir, { withFileTypes: true });
  return ents
    .filter((e) => showHidden || !e.name.startsWith('.') || ['.keel', '.claude', '.github', '.env', '.gitignore', '.mcp.json'].includes(e.name))
    .map((e) => {
      const full = path.join(dir, e.name);
      let size = 0, mtime = 0;
      try { const st = fs.statSync(full); size = st.size; mtime = st.mtimeMs; } catch { /* broken link */ }
      return { name: e.name, path: full, dir: e.isDirectory(), size, mtime, heavy: SKIP.has(e.name) };
    })
    .sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
}

export function readText(p: string) {
  const st = fs.statSync(p);
  if (st.size > 3 * 1024 * 1024) throw new Error('File too large to edit here (3 MB max).');
  const buf = fs.readFileSync(p);
  if (buf.subarray(0, 8000).includes(0)) throw new Error('Binary file.');
  return { content: buf.toString('utf8'), mtime: st.mtimeMs, size: st.size };
}

export function writeText(p: string, content: string, expectMtime?: number) {
  if (expectMtime && fs.existsSync(p) && Math.abs(fs.statSync(p).mtimeMs - expectMtime) > 1) throw new Error('File changed on disk since you opened it. Reload first.');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return fs.statSync(p).mtimeMs;
}

/** Fuzzy file finder for ⌘K / @-mentions: git ls-files (fast, respects .gitignore), else a bounded walk. */
export async function findFiles(root: string, q: string, limit = 50) {
  let files: string[] = [];
  const r = await run(['git', 'ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, timeout: 10_000 });
  if (r.code === 0) files = r.out.split('\n').filter(Boolean);
  else {
    const walk = (d: string, depth: number) => {
      if (depth > 6 || files.length > 20_000) return;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (SKIP.has(e.name) || e.name.startsWith('.')) continue;
        const f = path.join(d, e.name);
        if (e.isDirectory()) walk(f, depth + 1); else files.push(path.relative(root, f));
      }
    };
    try { walk(root, 0); } catch { /* unreadable */ }
  }
  if (!q) return files.slice(0, limit);
  const ql = q.toLowerCase();
  const score = (f: string) => {
    const fl = f.toLowerCase(), base = fl.split('/').pop()!;
    if (base === ql) return 100;
    if (base.startsWith(ql)) return 80;
    if (base.includes(ql)) return 60;
    if (fl.includes(ql)) return 40;
    let i = 0; for (const ch of fl) if (ch === ql[i]) i++;
    return i === ql.length ? 10 : 0;
  };
  return files.map((f) => [f, score(f)] as const).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).slice(0, limit).map(([f]) => f);
}

export async function grep(root: string, q: string, limit = 200) {
  const rg = await run(['rg', '--line-number', '--no-heading', '--color=never', '--max-count=20', '-S', q], { cwd: root, timeout: 20_000 });
  const out = rg.code !== 127 && !rg.err.includes('No such file') ? rg.out : (await run(['git', 'grep', '-n', '-I', '-i', q], { cwd: root, timeout: 20_000 })).out;
  return out.split('\n').filter(Boolean).slice(0, limit).map((l) => { const m = l.match(/^(.*?):(\d+):(.*)$/); return m ? { file: m[1]!, line: Number(m[2]), text: m[3]!.slice(0, 300) } : null; }).filter(Boolean);
}

export const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon', avif: 'image/avif',
  pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
  html: 'text/plain', json: 'application/json', txt: 'text/plain', md: 'text/plain', csv: 'text/plain',
};
export const mimeOf = (p: string) => MIME[path.extname(p).slice(1).toLowerCase()] ?? 'application/octet-stream';
