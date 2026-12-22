import fs from 'node:fs';
import path from 'node:path';
import { db, getChat, getProject, now, uid, type ChatRow, type ProjectRow } from './db';
import { bus } from './bus';
import { getSettings, isPermissionMode } from './settings';
import { createWorktree, isRepo, removeWorktree } from './git';
import { runs } from './runs';
import { resolveModel } from './models';
import { deleteAttachments } from './attachments';

export type NewChat = {
  projectId?: string | null; title?: string; model?: string | null; effort?: string | null; mode?: string | null;
  parentId?: string | null; kind?: string; worktree?: boolean; base?: string; groupId?: string | null; compareId?: string | null; taskId?: string | null;
  goal?: string | null; cwd?: string; prompt?: string;
};

export async function createChat(o: NewChat): Promise<ChatRow> {
  const s = getSettings();
  const id = uid();
  const project = getProject(o.projectId ?? null);
  let cwd = o.cwd ?? project?.path ?? path.join(s.projectsRoot.replace(/^~(?=\/|$)/, process.env.HOME ?? '~'), 'scratch');
  let branch: string | null = null, base: string | null = null, wt = 0;
  if ((o.worktree ?? (project && s.worktreeByDefault)) && project && (await isRepo(project.path))) {
    const w = await createWorktree(project.path, id, o.title ?? o.prompt?.slice(0, 40) ?? 'chat', o.base);
    cwd = w.dir; branch = w.branch; base = w.base; wt = 1;
    await runSetup(project, cwd);
  }
  fs.mkdirSync(cwd, { recursive: true });
  const t = now();
  db.query(`INSERT INTO chats (id, project_id, parent_id, group_id, kind, title, cwd, branch, base_branch, worktree, model, effort, mode, compare_id, task_id, goal, created, updated)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, project?.id ?? null, o.parentId ?? null, o.groupId ?? null, o.kind ?? 'chat', o.title ?? 'New chat', cwd,
    branch, base, wt, resolveModel(o.model ?? s.defaultModel), o.effort ?? s.defaultEffort, isPermissionMode(o.mode) ? o.mode : s.defaultMode, o.compareId ?? null, o.taskId ?? null, o.goal ?? null, t, t);
  if (project) db.query('UPDATE projects SET opened = ? WHERE id = ?').run(t, project.id);
  const c = getChat(id)!;
  bus.emit({ t: 'chat', chat: c });
  return c;
}

async function runSetup(project: ProjectRow, cwd: string) {
  const { loadActions } = await import('./actions');
  const a = loadActions(project.path);
  if (a.setup) {
    const { shell } = await import('./sh');
    const r = await shell(a.setup, { cwd, timeout: 600_000 });
    if (r.code !== 0) console.error(`[setup] ${project.name}: ${r.err.slice(0, 300)}`);
  }
}

export const CHAT_FIELDS = ['title', 'model', 'effort', 'mode', 'pinned', 'snoozed_until', 'settled', 'archived', 'group_id', 'budget_usd', 'goal', 'goal_runs', 'unread', 'last_error'] as const;

export function emitChat(id: string) { const c = getChat(id); if (c) bus.emit({ t: 'chat', chat: c }); }

export async function deleteChat(id: string, opts: { removeWorktree?: boolean } = {}) {
  const c = getChat(id);
  if (!c) return;
  runs.get(id)?.close();
  deleteAttachments(id);
  for (const sub of db.query('SELECT id FROM chats WHERE parent_id = ?').all(id) as { id: string }[]) await deleteChat(sub.id, opts);
  if (c.worktree && opts.removeWorktree !== false) {
    const p = getProject(c.project_id);
    if (p) {
      const { loadActions } = await import('./actions');
      const a = loadActions(p.path);
      if (a.cleanup) { const { shell } = await import('./sh'); await shell(a.cleanup, { cwd: c.cwd, timeout: 120_000 }); }
      await removeWorktree(p.path, c.cwd, c.branch, false).catch(() => {});
    }
  }
  db.query('DELETE FROM chats WHERE id = ?').run(id);
  bus.emit({ t: 'chat_deleted', chatId: id });
}

export function messagesOf(chatId: string, before?: number, limit = 400) {
  const rows = (before
    ? db.query('SELECT * FROM messages WHERE chat_id = ? AND id < ? ORDER BY id DESC LIMIT ?').all(chatId, before, limit)
    : db.query('SELECT * FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT ?').all(chatId, limit)) as { id: number; chat_id: string; uuid: string | null; type: string; data: string; at: number }[];
  return rows.reverse().map((r) => ({ ...r, data: JSON.parse(r.data) }));
}

export function listChats(o: { archived?: boolean } = {}) {
  return db.query(`SELECT * FROM chats WHERE archived = ? ORDER BY pinned DESC, updated DESC LIMIT 1000`).all(o.archived ? 1 : 0) as ChatRow[];
}

/** Text of the last assistant turn (for sub-chat reports, compare, workflows). */
export function lastReply(chatId: string) {
  const r = db.query(`SELECT data FROM messages WHERE chat_id = ? AND type = 'result' ORDER BY id DESC LIMIT 1`).get(chatId) as { data: string } | null;
  return r ? String(JSON.parse(r.data).result ?? '') : '';
}

export async function autoTitle(chat: ChatRow, prompt: string) {
  if (chat.title !== 'New chat') return;
  const quick = prompt.replace(/\s+/g, ' ').trim().slice(0, 60);
  db.query('UPDATE chats SET title = ? WHERE id = ?').run(quick || 'New chat', chat.id);
  emitChat(chat.id);
  const { makeTitle } = await import('./llm');
  const t = await makeTitle(prompt);
  if (t) { db.query('UPDATE chats SET title = ? WHERE id = ?').run(t, chat.id); emitChat(chat.id); }
}
