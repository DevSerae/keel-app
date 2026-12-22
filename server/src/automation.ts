import { db, getChat, now, uid, type ChatRow } from './db';
import { bus } from './bus';
import { createChat, lastReply, emitChat } from './chats';
import { runs, sendToChat, insertMessage } from './runs';
import { notify } from './notifications';

// Delegation (sub-chats that report back) and Compare (one prompt → several models side by side).

export async function delegate(parent: ChatRow, a: { title: string; prompt: string; model?: string; worktree?: boolean }) {
  const c = await createChat({
    projectId: parent.project_id, title: a.title, model: a.model ?? parent.model, effort: parent.effort, mode: parent.mode === 'plan' ? 'default' : parent.mode,
    parentId: parent.id, kind: 'sub', worktree: !!a.worktree, cwd: a.worktree ? undefined : parent.cwd,
  });
  insertMessage(parent.id, 'event', { kind: 'delegated', chatId: c.id, title: c.title });
  sendToChat(c.id, `${a.prompt}\n\nWhen you are done, end with a short report of what you did, what changed (files/branch) and anything the parent chat must know.`);
  return c;
}

export function subStatus(parentId: string) {
  const subs = db.query('SELECT * FROM chats WHERE parent_id = ? ORDER BY created').all(parentId) as ChatRow[];
  if (!subs.length) return 'no sub-chats';
  return subs.map((s) => {
    const r = runs.get(s.id);
    const st = r?.status ?? 'idle';
    return `${s.id.slice(0, 8)} "${s.title}" — ${st}${s.branch ? ` (branch ${s.branch})` : ''}${st === 'idle' ? `\n  last report: ${lastReply(s.id).slice(0, 400).replace(/\n/g, ' ')}` : ''}`;
  }).join('\n');
}

/** Compare: same prompt to 2–6 models, each its own chat (and worktree if asked), grouped by compare_id. */
export async function compare(o: { projectId?: string | null; prompt: string; models: string[]; worktree?: boolean; title?: string }) {
  const compareId = uid();
  const chats: ChatRow[] = [];
  for (const m of o.models.slice(0, 6)) {
    const c = await createChat({ projectId: o.projectId, title: `${o.title ?? o.prompt.slice(0, 40)} · ${m.replace(/^claude-/, '')}`, model: m, kind: 'compare', compareId, worktree: o.worktree });
    chats.push(c);
    sendToChat(c.id, o.prompt);
  }
  return { compareId, chats };
}

// sub-chat finished a turn → report into the parent (as a queued message, so the parent continues with it)
runs.onTurn((run, text, error) => {
  const chat = getChat(run.chat.id);
  if (!chat?.parent_id || chat.kind !== 'sub') return;
  const parent = getChat(chat.parent_id);
  if (!parent) return;
  if (run.queue.length) return; // more work queued in the sub-chat; report at the end
  insertMessage(parent.id, 'event', { kind: 'sub_report', chatId: chat.id, title: chat.title, error, text: text.slice(0, 4000) });
  const parentRun = runs.get(parent.id);
  const msg = `<sub-chat-report id="${chat.id.slice(0, 8)}" title="${chat.title}"${chat.branch ? ` branch="${chat.branch}"` : ''}>\n${text.slice(0, 12000)}\n</sub-chat-report>`;
  if (parentRun?.busy) parentRun.send({ id: uid(), text: msg, at: now() });
  else if (parentRun || parent.session_id) sendToChat(parent.id, msg);
  notify({ title: `Sub-chat done: ${chat.title}`, chatId: parent.id, level: error ? 'warn' : 'ok', silentIfVisible: true });
  emitChat(parent.id);
});
void bus;
