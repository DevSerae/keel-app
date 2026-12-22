import { db, getProject, now, uid } from './db';
import { bus } from './bus';
import { oneShot } from './llm';
import { getSettings } from './settings';

// Spec → task board. A PRD is broken into dependency-aware tasks (Task Master style); tasks move
// Backlog → Ready → Running → Review → Done. "Run" starts an agent in its own worktree.

export type BoardTask = {
  id: string; project_id: string; spec_id: string | null; num: number; title: string; description: string; details: string; test_strategy: string;
  status: string; priority: string; deps: string; chat_id: string | null; sort: number; created: number; updated: number;
};
export const BOARD_STATUS = ['backlog', 'ready', 'running', 'review', 'done'] as const;

export const listBoard = (projectId: string) => db.query('SELECT * FROM board_tasks WHERE project_id = ? ORDER BY sort, num').all(projectId) as BoardTask[];
export const getBoardTask = (id: string) => db.query('SELECT * FROM board_tasks WHERE id = ?').get(id) as BoardTask | null;

export function formatBoard(ts: BoardTask[]) {
  return ts.map((t) => `#${t.num} [${t.status}] (${t.priority}) ${t.title}${JSON.parse(t.deps).length ? ` deps: ${JSON.parse(t.deps).map((d: number) => '#' + d).join(',')}` : ''}${t.description ? `\n   ${t.description.slice(0, 200)}` : ''}`).join('\n') || '(board is empty)';
}

export function addBoardTasks(projectId: string, tasks: { title: string; description?: string; details?: string; testStrategy?: string; priority?: string; deps?: number[] }[], specId?: string, numbering?: Map<number, number>) {
  let num = (db.query('SELECT COALESCE(MAX(num), 0) n FROM board_tasks WHERE project_id = ?').get(projectId) as { n: number }).n;
  const out: BoardTask[] = [];
  const ins = db.query(`INSERT INTO board_tasks (id, project_id, spec_id, num, title, description, details, test_strategy, status, priority, deps, sort, created, updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  db.transaction(() => {
    tasks.forEach((t, i) => {
      const id = uid(); num++;
      numbering?.set(i + 1, num);
      const deps = (t.deps ?? []).map((d) => numbering?.get(d) ?? d);
      ins.run(id, projectId, specId ?? null, num, t.title, t.description ?? '', t.details ?? '', t.testStrategy ?? '', deps.length ? 'backlog' : 'ready', t.priority ?? 'medium', JSON.stringify(deps), num, now(), now());
      out.push(getBoardTask(id)!);
    });
  })();
  refreshReady(projectId);
  bus.emit({ t: 'board', projectId });
  return out;
}

export function updateBoard(id: string, p: Partial<Pick<BoardTask, 'title' | 'description' | 'details' | 'test_strategy' | 'status' | 'priority' | 'chat_id' | 'sort'>> & { deps?: number[] }) {
  const t = getBoardTask(id);
  if (!t) return null;
  const next = { ...t, ...p, deps: p.deps ? JSON.stringify(p.deps) : t.deps, updated: now() };
  db.query('UPDATE board_tasks SET title=?, description=?, details=?, test_strategy=?, status=?, priority=?, deps=?, chat_id=?, sort=?, updated=? WHERE id=?')
    .run(next.title, next.description, next.details, next.test_strategy, next.status, next.priority, next.deps, next.chat_id, next.sort, next.updated, id);
  if (p.status) refreshReady(t.project_id);
  bus.emit({ t: 'board', projectId: t.project_id });
  return getBoardTask(id);
}
export function updateBoardByNum(projectId: string, num: number, p: { status?: string; title?: string; details?: string }) {
  const t = db.query('SELECT * FROM board_tasks WHERE project_id = ? AND num = ?').get(projectId, num) as BoardTask | null;
  return t ? updateBoard(t.id, p) : null;
}
export function deleteBoardTask(id: string) { const t = getBoardTask(id); db.query('DELETE FROM board_tasks WHERE id = ?').run(id); if (t) bus.emit({ t: 'board', projectId: t.project_id }); }

/** Backlog tasks whose deps are all done become Ready. */
function refreshReady(projectId: string) {
  const all = listBoard(projectId);
  const done = new Set(all.filter((t) => t.status === 'done').map((t) => t.num));
  for (const t of all) {
    if (t.status !== 'backlog') continue;
    const deps: number[] = JSON.parse(t.deps);
    if (deps.every((d) => done.has(d))) db.query("UPDATE board_tasks SET status = 'ready', updated = ? WHERE id = ?").run(now(), t.id);
  }
}

// ---- specs ----
export const listSpecs = (projectId: string) => db.query('SELECT * FROM specs WHERE project_id = ? ORDER BY updated DESC').all(projectId) as { id: string; title: string; body: string; created: number; updated: number }[];
export function saveSpec(projectId: string, s: { id?: string; title: string; body: string }) {
  if (s.id) { db.query('UPDATE specs SET title = ?, body = ?, updated = ? WHERE id = ?').run(s.title, s.body, now(), s.id); return s.id; }
  const id = uid();
  db.query('INSERT INTO specs (id, project_id, title, body, created, updated) VALUES (?,?,?,?,?,?)').run(id, projectId, s.title, s.body, now(), now());
  return id;
}

/** Ask Claude (reading the repo) to break a spec into 5–30 dependency-ordered tasks. */
export async function breakdown(projectId: string, specId: string, o: { maxTasks?: number; research?: boolean } = {}) {
  const spec = db.query('SELECT * FROM specs WHERE id = ?').get(specId) as { title: string; body: string } | null;
  const project = getProject(projectId);
  if (!spec || !project) throw new Error('spec not found');
  const existing = formatBoard(listBoard(projectId));
  const prompt = `Break this product spec into implementation tasks for a coding agent working in the repository at the current directory.
Look at the repo structure first (read-only) so tasks fit the existing code.
Return ONLY a JSON array (no prose, no code fence) of at most ${o.maxTasks ?? 20} objects:
{"title": string, "description": one sentence, "details": implementation notes (files, approach), "testStrategy": how to verify, "priority": "high"|"medium"|"low", "deps": [1-based indexes of earlier tasks in THIS array]}
Order so that dependencies come first. Each task should be one focused agent session (roughly one PR).

Existing board (do not duplicate):
${existing}

<spec title="${spec.title}">
${spec.body}
</spec>`;
  const out = await oneShot(prompt, { model: getSettings().reviewModel, cwd: project.path, tools: ['Read', 'Grep', 'Glob'], timeoutMs: 600_000, system: 'You are a senior engineer planning work. Output only valid JSON.' });
  const json = out.slice(out.indexOf('['), out.lastIndexOf(']') + 1);
  const tasks = JSON.parse(json) as { title: string; description?: string; details?: string; testStrategy?: string; priority?: string; deps?: number[] }[];
  return addBoardTasks(projectId, tasks, specId, new Map());
}

/** Start a board task: own chat + worktree, prompt built from the task. */
export async function runBoardTask(id: string, o: { model?: string; worktree?: boolean } = {}) {
  const t = getBoardTask(id);
  if (!t) throw new Error('task not found');
  const { createChat } = await import('./chats');
  const { sendToChat } = await import('./runs');
  const chat = await createChat({ projectId: t.project_id, title: `#${t.num} ${t.title}`, model: o.model, kind: 'task', taskId: t.id, worktree: o.worktree ?? true });
  updateBoard(id, { status: 'running', chat_id: chat.id });
  sendToChat(chat.id, `Implement board task #${t.num}: ${t.title}

${t.description}

Details:
${t.details || '(none)'}

Test strategy:
${t.test_strategy || '(use your judgement)'}

Work on this branch only. Run the relevant tests. When finished, commit your work on this branch with a clear message, then call board_update(num=${t.num}, status="review") and summarise what changed.`);
  return chat;
}
