import { db, getChat, getProject, now, uid } from './db';
import { bus } from './bus';
import { git, gitMust, currentBranch } from './git';
import { runGates } from './actions';
import { insertMessage, sendToChat } from './runs';
import { notify } from './notifications';

// Parallel agents finish on their own branches. The merge queue lands them one at a time per project:
// rebase onto base → gates → fast-forward base. Conflicts and failing gates go back to the chat.

export type MergeItem = { id: string; chat_id: string; project_id: string; branch: string; base: string; status: string; log: string; at: number; updated: number };

export const listQueue = (projectId?: string) => (projectId
  ? db.query('SELECT * FROM merge_queue WHERE project_id = ? ORDER BY at DESC LIMIT 100').all(projectId)
  : db.query('SELECT * FROM merge_queue ORDER BY at DESC LIMIT 100').all()) as MergeItem[];

export function enqueue(chatId: string) {
  const c = getChat(chatId);
  if (!c?.worktree || !c.branch || !c.project_id) throw new Error('Only chats in a worktree can be merged.');
  const exists = db.query("SELECT id FROM merge_queue WHERE chat_id = ? AND status IN ('queued','running')").get(chatId);
  if (exists) throw new Error('Already queued.');
  const id = uid();
  db.query('INSERT INTO merge_queue (id, chat_id, project_id, branch, base, status, at, updated) VALUES (?,?,?,?,?,?,?,?)').run(id, chatId, c.project_id, c.branch, c.base_branch ?? 'main', 'queued', now(), now());
  bus.emit({ t: 'merge' });
  void pump(c.project_id);
  return id;
}

const running = new Set<string>();
function set(id: string, status: string, log: string) {
  db.query('UPDATE merge_queue SET status = ?, log = log || ?, updated = ? WHERE id = ?').run(status, log + '\n', now(), id);
  bus.emit({ t: 'merge' });
}

async function pump(projectId: string) {
  if (running.has(projectId)) return;
  running.add(projectId);
  try {
    while (true) {
      const item = db.query("SELECT * FROM merge_queue WHERE project_id = ? AND status = 'queued' ORDER BY at LIMIT 1").get(projectId) as MergeItem | null;
      if (!item) break;
      await land(item).catch((e) => set(item.id, 'failed', String(e?.message ?? e)));
    }
  } finally { running.delete(projectId); }
}

async function land(item: MergeItem) {
  const chat = getChat(item.chat_id), project = getProject(item.project_id);
  if (!chat || !project) return set(item.id, 'failed', 'chat or project gone');
  set(item.id, 'running', `▶ landing ${item.branch} onto ${item.base}`);
  const wt = chat.cwd;
  const dirty = (await git(wt, ['status', '--porcelain'])).out.trim();
  if (dirty) {
    await gitMust(wt, ['add', '-A']);
    await gitMust(wt, ['commit', '-m', `WIP: ${chat.title}`]);
    set(item.id, 'running', 'committed uncommitted changes as WIP');
  }
  const rb = await git(wt, ['rebase', item.base]);
  if (rb.code !== 0) {
    const files = (await git(wt, ['diff', '--name-only', '--diff-filter=U'])).out.trim();
    await git(wt, ['rebase', '--abort']);
    set(item.id, 'conflict', `✗ rebase conflict in:\n${files}`);
    insertMessage(chat.id, 'event', { kind: 'merge', state: 'conflict', text: `Merge queue: rebase onto ${item.base} conflicts in ${files.split('\n').join(', ')}` });
    notify({ title: 'Merge conflict', body: `${chat.title}: ${files.split('\n').length} file(s)`, chatId: chat.id, level: 'warn' });
    return;
  }
  set(item.id, 'running', '✓ rebased');
  const gates = await runGates(project.path, wt);
  for (const g of gates) set(item.id, 'running', `${g.ok ? '✓' : '✗'} gate ${g.name} (${(g.ms / 1000).toFixed(1)}s)${g.ok ? '' : '\n' + g.out.slice(-3000)}`);
  if (gates.some((g) => !g.ok)) {
    db.query("UPDATE merge_queue SET status = 'failed' WHERE id = ?").run(item.id);
    insertMessage(chat.id, 'event', { kind: 'merge', state: 'failed', text: `Merge queue: gates failed (${gates.filter((g) => !g.ok).map((g) => g.name).join(', ')})` });
    bus.emit({ t: 'merge' });
    return;
  }
  const sha = (await gitMust(wt, ['rev-parse', 'HEAD'])).trim();
  const repoBranch = await currentBranch(project.path);
  if (repoBranch === item.base) {
    const r = await git(project.path, ['merge', '--ff-only', item.branch]);
    if (r.code !== 0) return set(item.id, 'failed', `✗ fast-forward failed: ${r.err.trim()}`);
  } else {
    const anc = await git(project.path, ['merge-base', '--is-ancestor', item.base, sha]);
    if (anc.code !== 0) return set(item.id, 'failed', '✗ base moved; re-queue');
    await gitMust(project.path, ['update-ref', `refs/heads/${item.base}`, sha]);
  }
  set(item.id, 'merged', `✓ ${item.base} → ${sha.slice(0, 8)}`);
  insertMessage(chat.id, 'event', { kind: 'merge', state: 'merged', text: `Merged into ${item.base} at ${sha.slice(0, 8)}` });
  if (chat.task_id) { const { updateBoard } = await import('./board'); updateBoard(chat.task_id, { status: 'done' }); }
  notify({ title: 'Merged', body: `${chat.title} → ${item.base}`, chatId: chat.id, level: 'ok' });
}

/** Ask the chat's agent to resolve a conflict itself (rebase in its worktree). */
export function sendConflictToAgent(itemId: string) {
  const item = db.query('SELECT * FROM merge_queue WHERE id = ?').get(itemId) as MergeItem | null;
  if (!item) return;
  sendToChat(item.chat_id, `The merge queue could not rebase your branch ${item.branch} onto ${item.base}:\n${item.log.slice(-2000)}\nRebase onto ${item.base}, resolve the conflicts carefully (keep both sides' intent), run the tests, and commit.`);
}
