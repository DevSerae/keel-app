import fs from 'node:fs';
import path from 'node:path';
import { db, now, uid, type ProjectRow } from './db';
import { bus } from './bus';
import { isRepo } from './git';
import { run } from './sh';

const COLORS = ['#8b7cff', '#3ecf8e', '#f5a524', '#60a5fa', '#f472b6', '#22d3ee', '#fb923c', '#a3e635'];

export const listProjects = () => db.query('SELECT * FROM projects ORDER BY opened DESC, name').all() as ProjectRow[];

export async function addProject(o: { path: string; name?: string; init?: boolean; clone?: string }) {
  let p = path.resolve(o.path.replace(/^~(?=\/|$)/, process.env.HOME ?? '~'));
  if (o.clone) {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const r = await run(['git', 'clone', o.clone, p], { timeout: 600_000 });
    if (r.code !== 0) throw new Error(r.err.trim());
  }
  fs.mkdirSync(p, { recursive: true });
  if (o.init && !(await isRepo(p))) await run(['git', 'init', '-b', 'main'], { cwd: p });
  const existing = db.query('SELECT * FROM projects WHERE path = ?').get(p) as ProjectRow | null;
  if (existing) return existing;
  const id = uid();
  const n = (db.query('SELECT COUNT(*) n FROM projects').get() as { n: number }).n;
  db.query('INSERT INTO projects (id, name, path, color, created, opened) VALUES (?,?,?,?,?,?)').run(id, o.name || path.basename(p), p, COLORS[n % COLORS.length]!, now(), now());
  bus.emit({ t: 'projects' });
  return db.query('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow;
}

export function updateProject(id: string, p: { name?: string; color?: string; settings?: unknown }) {
  if (p.name) db.query('UPDATE projects SET name = ? WHERE id = ?').run(p.name, id);
  if (p.color) db.query('UPDATE projects SET color = ? WHERE id = ?').run(p.color, id);
  if (p.settings !== undefined) db.query('UPDATE projects SET settings = ? WHERE id = ?').run(JSON.stringify(p.settings), id);
  bus.emit({ t: 'projects' });
}
export function removeProject(id: string) { db.query('DELETE FROM projects WHERE id = ?').run(id); bus.emit({ t: 'projects' }); }
