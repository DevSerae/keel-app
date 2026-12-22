import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { config } from './config';
import { db, getChat, getProject, kvGet, kvSet, now, patch, uid } from './db';
import { bus } from './bus';
import { checkPassword, makeSession, COOKIE } from './auth';
import { getSettings, isPermissionMode, saveSettings } from './settings';
import { runs, sendToChat, insertMessage, type Attachment } from './runs';
import { createChat, deleteChat, emitChat, listChats, messagesOf, autoTitle, CHAT_FIELDS } from './chats';
import { listProjects, addProject, updateProject, removeProject } from './projects';
import { diffBetween, restore, snapshot } from './checkpoints';
import * as G from './git';
import * as F from './files';
import { openTerminal, listTerminals, closeTerminal } from './terminals';
import { loadActions, saveActions, startDev, stopDev, listDevs, runGates, detectActions } from './actions';
import { screenshot, pick } from './preview';
import { listMemories, saveMemory, deleteMemory, links, link, unlink, getMemory, searchMemories, memoryStore, memoryStorageStatus, testMemoryStorage, setMemoryStorage } from './memory';
import { listTasks } from './chattasks';
import { listNotifications, markRead } from './notifications';
import { listSecrets, setSecret, deleteSecret, answerSecret, pendingSecrets } from './secrets';
import * as B from './board';
import { compare } from './automation';
import { listSchedules, createSchedule, updateSchedule, deleteSchedule, fireSchedule, nextRun, type Schedule } from './schedules';
import { listWorkflows, saveWorkflow, deleteWorkflow, startWorkflow, approveStep, listWorkflowRuns } from './workflows';
import { listWebhooks, createWebhook, updateWebhook, deleteWebhook } from './webhooks';
import { listQueue, enqueue, sendConflictToAgent } from './mergequeue';
import { listComments, addComment, deleteComment, sendComments, commitMessage, reviewDiff } from './review';
import { usageReport, spentToday } from './usage';
import { cfgFiles, isAllowed, newCfgPath, TEMPLATES } from './claudecfg';
import { doctor } from './doctor';
import * as CL from './claudelogin';
import { getModels, refreshModels, resolveModel } from './models';
import { getPlanUsage, refreshPlanUsage } from './planusage';
import { attachmentResponse } from './attachments';
import { applyUpdate, checkForUpdate, getUpdateStatus } from './updater';

export const api = new Hono();

// Live data: never let the browser, NPM or Cloudflare keep an old answer.
api.use('*', async (c, next) => { await next(); if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store'); });

api.onError((e, c) => c.json({ error: e instanceof Error ? e.message : String(e) }, 400));

const body = async <T = any>(c: { req: { json: () => Promise<unknown> } }) => ((await c.req.json().catch(() => ({}))) as T);
const chatOr404 = (id: string) => { const ch = getChat(id); if (!ch) throw new Error('chat not found'); return ch; };


// ---------- auth ----------
api.post('/login', async (c) => {
  const { password } = await body<{ password: string }>(c);
  if (!checkPassword(password ?? '')) { await Bun.sleep(600); return c.json({ error: 'Wrong password' }, 401); }
  const s = makeSession();
  c.header('Set-Cookie', `${COOKIE}=${s.value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${s.maxAge}`);
  return c.json({ ok: true });
});
api.post('/logout', (c) => { c.header('Set-Cookie', `${COOKIE}=; Path=/; Max-Age=0`); return c.json({ ok: true }); });

// ---------- Claude CLI sign-in ----------
api.get('/claude-login', async (c) => c.json(await CL.status()));
api.post('/claude-login/start', async (c) => c.json(await CL.start()));
api.post('/claude-login/code', async (c) => { const { code } = await body<{ code: string }>(c); if (!code?.trim()) throw new Error('code required'); return c.json(await CL.finish(code)); });
api.post('/claude-login/cancel', (c) => { CL.cancel(); return c.json({ ok: true }); });

// ---------- boot ----------
api.get('/boot', (c) => c.json({
  version: config.version,
  settings: getSettings(),
  projects: listProjects(),
  chats: listChats(),
  groups: db.query('SELECT * FROM groups ORDER BY sort, name').all(),
  runs: runs.states(),
  secrets: pendingSecrets(),
  unread: (db.query('SELECT COUNT(*) n FROM notifications WHERE read = 0').get() as { n: number }).n,
  models: getModels(),
  planUsage: getPlanUsage(),
  update: getUpdateStatus(),
  init: kvGet('claude:init') ?? null,
  today: spentToday(),
  home: process.env.HOME,
}));

// ---------- settings ----------
api.get('/settings', (c) => c.json(getSettings()));
api.put('/settings', async (c) => { const s = saveSettings(await body(c)); bus.emit({ t: 'settings', settings: s }); return c.json(s); });

// ---------- projects ----------
api.get('/projects', (c) => c.json(listProjects()));
api.post('/projects', async (c) => c.json(await addProject(await body(c))));
api.patch('/projects/:id', async (c) => { updateProject(c.req.param('id'), await body(c)); return c.json({ ok: true }); });
api.delete('/projects/:id', (c) => { removeProject(c.req.param('id')); return c.json({ ok: true }); });
api.get('/projects/:id/actions', (c) => { const p = getProject(c.req.param('id')); if (!p) throw new Error('no project'); return c.json({ actions: loadActions(p.path), detected: detectActions(p.path), file: fs.existsSync(path.join(p.path, '.keel/actions.json')) }); });
api.put('/projects/:id/actions', async (c) => { const p = getProject(c.req.param('id')); if (!p) throw new Error('no project'); saveActions(p.path, await body(c)); return c.json({ ok: true }); });

// ---------- groups ----------
api.post('/groups', async (c) => { const b = await body(c); const id = uid(); db.query('INSERT INTO groups (id, name, color, sort) VALUES (?,?,?,?)').run(id, b.name, b.color ?? null, b.sort ?? 0); bus.emit({ t: 'groups' }); return c.json({ id }); });
api.patch('/groups/:id', async (c) => { patch('groups', c.req.param('id'), await body(c), ['name', 'color', 'sort']); bus.emit({ t: 'groups' }); return c.json({ ok: true }); });
api.delete('/groups/:id', (c) => { db.query('DELETE FROM groups WHERE id = ?').run(c.req.param('id')); bus.emit({ t: 'groups' }); return c.json({ ok: true }); });
api.get('/groups', (c) => c.json(db.query('SELECT * FROM groups ORDER BY sort, name').all()));

// ---------- chats ----------
api.get('/chats', (c) => c.json(listChats({ archived: c.req.query('archived') === '1' })));
api.post('/chats', async (c) => {
  const b = await body(c);
  const chat = await createChat(b);
  if (b.prompt) { void autoTitle(chat, b.prompt); sendToChat(chat.id, b.prompt, { images: b.images }); }
  return c.json(chat);
});
api.get('/chats/:id', (c) => {
  const chat = chatOr404(c.req.param('id'));
  if (chat.unread) { db.query('UPDATE chats SET unread = 0 WHERE id = ?').run(chat.id); chat.unread = 0; }
  return c.json({
    chat, messages: messagesOf(chat.id), run: runs.get(chat.id)?.view() ?? null, tasks: listTasks(chat.id),
    subs: db.query('SELECT * FROM chats WHERE parent_id = ? ORDER BY created').all(chat.id),
    compare: chat.compare_id ? db.query('SELECT * FROM chats WHERE compare_id = ? ORDER BY created').all(chat.compare_id) : [],
  });
});
api.get('/chats/:id/messages', (c) => c.json(messagesOf(c.req.param('id'), Number(c.req.query('before')) || undefined)));
api.patch('/chats/:id', async (c) => {
  const id = c.req.param('id');
  const b = await body(c);
  chatOr404(id);
  if (typeof b.model === 'string') b.model = resolveModel(b.model);
  if (b.mode !== undefined && !isPermissionMode(b.mode)) return c.json({ error: 'Unknown permission mode' }, 400);
  const r = runs.get(id);
  if (r && b.mode) {
    try { await r.setMode(b.mode); }
    catch (e) { return c.json({ error: `Claude Code didn't switch mode: ${(e as Error).message}` }, 409); }
  }
  patch('chats', id, { ...b, updated: undefined }, CHAT_FIELDS);
  if (r) {
    if (b.model) await r.setModel(b.model).catch(() => {});
    if (b.effort) await r.setEffort(b.effort).catch(() => {});
    if ('budget_usd' in b || 'goal' in b) runs.restart(id);
    r.chat = getChat(id)!;
  }
  emitChat(id);
  return c.json(getChat(id));
});
api.post('/chats/:id/clear', (c) => {
  const id = c.req.param('id');
  chatOr404(id);
  const r = runs.get(id);
  if (r) { r.close(); runs.drop(r); }
  db.query('UPDATE chats SET session_id = NULL WHERE id = ?').run(id);
  kvSet(`fork:${id}`, undefined);
  insertMessage(id, 'event', { kind: 'note', text: 'Session cleared — the next message starts fresh.' });
  emitChat(id);
  return c.json({ ok: true });
});
api.delete('/chats/:id', async (c) => { await deleteChat(c.req.param('id'), { removeWorktree: c.req.query('keepWorktree') !== '1' }); return c.json({ ok: true }); });

api.post('/chats/:id/send', async (c) => {
  const id = c.req.param('id');
  const chat = chatOr404(id);
  const b = await body<{ text: string; images?: Attachment[]; steer?: boolean }>(c);
  let text = b.text ?? '';
  // big paste → file in the chat folder, referenced by path
  const kb = getSettings().bigPasteKb;
  if (text.length > kb * 1024) {
    const dir = path.join(chat.cwd, '.keel', 'pastes');
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `paste-${Date.now()}.txt`);
    fs.writeFileSync(f, text);
    text = `(The owner pasted ${Math.round(text.length / 1024)} KB of text; it is saved at ${path.relative(chat.cwd, f)}. Read it as needed.)\n\n${text.slice(0, 2000)}…`;
  }
  // /goal <text> starts a goal loop
  const g = text.match(/^\/goal\s+([\s\S]+)/);
  if (g) {
    db.query('UPDATE chats SET goal = ?, goal_runs = 0 WHERE id = ?').run(g[1]!.trim(), id);
    runs.restart(id);
    emitChat(id);
    text = `New goal: ${g[1]!.trim()}\nPlan the work (task_plan), then start. End with GOAL MET when everything is done and verified, or BLOCKED: <reason>.`;
  }
  void autoTitle(chat, b.text);
  db.query('UPDATE chats SET updated = ?, snoozed_until = NULL, settled = 0 WHERE id = ?').run(now(), id);
  const r = sendToChat(id, text, { images: b.images, steer: b.steer });
  return c.json({ ok: true, result: r });
});
api.post('/chats/:id/interrupt', async (c) => { await runs.get(c.req.param('id'))?.interrupt(); return c.json({ ok: true }); });
api.post('/chats/:id/agents/:taskId/stop', async (c) => c.json({ ok: !!(await runs.get(c.req.param('id'))?.stopTask(c.req.param('taskId'))) }));
api.post('/chats/:id/agents/stop', async (c) => { await runs.get(c.req.param('id'))?.stopAllTasks(); return c.json({ ok: true }); });
api.post('/chats/:id/stop', (c) => { const id = c.req.param('id'); runs.get(id)?.close(); return c.json({ ok: true }); });
api.post('/chats/:id/resolve', async (c) => {
  const b = await body(c);
  const ok = runs.get(c.req.param('id'))?.resolve(b.id, b.decision);
  return c.json({ ok: !!ok });
});
api.delete('/chats/:id/queue/:qid', (c) => { runs.get(c.req.param('id'))?.unqueue(c.req.param('qid')); return c.json({ ok: true }); });
api.patch('/chats/:id/queue/:qid', async (c) => { runs.get(c.req.param('id'))?.editQueued(c.req.param('qid'), (await body(c)).text); return c.json({ ok: true }); });

/** Edit an earlier prompt: drop it and everything after, fork the session just before it, optionally restore files, resend. */
api.post('/chats/:id/rewind', async (c) => {
  const id = c.req.param('id');
  const chat = chatOr404(id);
  const b = await body<{ messageId: number; text: string; restoreFiles?: boolean }>(c);
  const msg = db.query('SELECT * FROM messages WHERE id = ? AND chat_id = ?').get(b.messageId, id) as { id: number; uuid: string; at: number } | null;
  if (!msg) throw new Error('message not found');
  const r = runs.get(id);
  if (r?.busy) await r.interrupt();
  r?.close(); runs.runs.delete(id);
  let restored = 0;
  if (b.restoreFiles !== false) {
    const cp = db.query('SELECT * FROM checkpoints WHERE chat_id = ? AND user_uuid = ?').get(id, msg.uuid) as { before_sha: string } | null;
    const first = cp ?? (db.query('SELECT * FROM checkpoints WHERE chat_id = ? AND id >= (SELECT COALESCE(MIN(id),0) FROM checkpoints WHERE chat_id = ? AND at >= (SELECT at FROM messages WHERE id = ?)) ORDER BY id LIMIT 1').get(id, id, msg.id) as { before_sha: string } | null);
    if (first?.before_sha) restored = await restore(chat.cwd, first.before_sha);
  }
  const prev = db.query(`SELECT uuid FROM messages WHERE chat_id = ? AND id < ? AND uuid IS NOT NULL AND type IN ('assistant','user','prompt') ORDER BY id DESC LIMIT 1`).get(id, msg.id) as { uuid: string } | null;
  kvSet(`fork:${id}`, prev ? { at: prev.uuid } : { fresh: true });
  db.query('DELETE FROM messages WHERE chat_id = ? AND id >= ?').run(id, msg.id);
  db.query('DELETE FROM checkpoints WHERE chat_id = ? AND at >= ?').run(id, msg.at);
  bus.emit({ t: 'rewound', chatId: id, from: msg.id });
  sendToChat(id, b.text);
  return c.json({ ok: true, restored });
});
api.get('/chats/:id/context', async (c) => {
  const r = runs.get(c.req.param('id'));
  if (!r) return c.json(kvGet(`context:${c.req.param('id')}`) ?? null);
  const u = await r.contextUsage().catch(() => null);
  if (u) kvSet(`context:${c.req.param('id')}`, u);
  return c.json(u);
});
api.post('/chats/:id/compact', (c) => { sendToChat(c.req.param('id'), '/compact'); return c.json({ ok: true }); });
api.post('/chats/:id/resume-at-reset', async (c) => {
  const id = c.req.param('id');
  const at = runs.get(id)?.limitResetAt ?? (await body(c)).at ?? now() + 3600_000;
  kvSet(`resume:${id}`, at);
  return c.json({ ok: true, at });
});
api.post('/chats/:id/goal', async (c) => {
  const id = c.req.param('id'); const { goal } = await body(c);
  db.query('UPDATE chats SET goal = ?, goal_runs = 0 WHERE id = ?').run(goal || null, id);
  runs.restart(id); emitChat(id);
  if (goal) sendToChat(id, `New goal: ${goal}\nPlan the work, then start. End with GOAL MET when done and verified, or BLOCKED: <reason>.`);
  return c.json({ ok: true });
});
api.get('/chats/:id/tasks', (c) => c.json(listTasks(c.req.param('id'))));
api.get('/chats/:id/commands', async (c) => {
  const r = runs.get(c.req.param('id'));
  const cmds = r ? await r.commands().catch(() => null) : null;
  if (cmds) kvSet('commands', cmds);
  return c.json(cmds ?? kvGet('commands') ?? []);
});

// checkpoints / per-turn changes
api.get('/chats/:id/checkpoints', (c) => c.json(db.query('SELECT id, user_uuid, prompt, files, added, removed, at FROM checkpoints WHERE chat_id = ? ORDER BY id DESC').all(c.req.param('id'))));
api.get('/chats/:id/checkpoints/:cid/diff', async (c) => {
  const chat = chatOr404(c.req.param('id'));
  const cp = db.query('SELECT * FROM checkpoints WHERE id = ? AND chat_id = ?').get(Number(c.req.param('cid')), chat.id) as { before_sha: string; after_sha: string } | null;
  if (!cp) throw new Error('checkpoint not found');
  return c.json({ files: G.parseDiff(await diffBetween(chat.cwd, cp.before_sha, cp.after_sha)) });
});
api.post('/chats/:id/checkpoints/:cid/restore', async (c) => {
  const chat = chatOr404(c.req.param('id'));
  const cp = db.query('SELECT * FROM checkpoints WHERE id = ? AND chat_id = ?').get(Number(c.req.param('cid')), chat.id) as { before_sha: string } | null;
  if (!cp) throw new Error('checkpoint not found');
  await snapshot(chat.cwd, 'pre-restore');
  return c.json({ ok: true, removed: await restore(chat.cwd, cp.before_sha) });
});

// review comments + review agent + merge queue
api.get('/chats/:id/comments', (c) => c.json(listComments(c.req.param('id'))));
api.post('/chats/:id/comments', async (c) => c.json({ id: addComment(c.req.param('id'), await body(c)) }));
api.delete('/comments/:id', (c) => { deleteComment(c.req.param('id')); return c.json({ ok: true }); });
api.post('/chats/:id/comments/send', (c) => c.json({ sent: sendComments(c.req.param('id')) }));
api.post('/chats/:id/review', async (c) => { const chat = chatOr404(c.req.param('id')); return c.json({ found: await reviewDiff(chat.id, chat.cwd) }); });
api.post('/chats/:id/merge', (c) => c.json({ id: enqueue(c.req.param('id')) }));
api.get('/merge', (c) => c.json(listQueue(c.req.query('projectId'))));
api.post('/merge/:id/agent', (c) => { sendConflictToAgent(c.req.param('id')); return c.json({ ok: true }); });
api.delete('/merge/:id', (c) => { db.query("UPDATE merge_queue SET status = 'cancelled' WHERE id = ? AND status = 'queued'").run(c.req.param('id')); bus.emit({ t: 'merge' }); return c.json({ ok: true }); });

// ---------- git ----------
const cwdOf = (c: { req: { query: (k: string) => string | undefined } }, b?: any) => {
  const chatId = b?.chatId ?? c.req.query('chatId'), projectId = b?.projectId ?? c.req.query('projectId');
  if (chatId) return chatOr404(chatId).cwd;
  if (projectId) { const p = getProject(projectId); if (p) return p.path; }
  const cwd = b?.cwd ?? c.req.query('cwd');
  if (!cwd) throw new Error('cwd required');
  return cwd as string;
};
api.get('/git/status', async (c) => { const cwd = cwdOf(c); if (!(await G.isRepo(cwd))) return c.json({ repo: false }); return c.json({ repo: true, ...(await G.status(cwd)) }); });
api.get('/git/diff', async (c) => {
  const cwd = cwdOf(c);
  const [unstaged, staged] = await Promise.all([G.diff(cwd, false, c.req.query('file')), G.diff(cwd, true, c.req.query('file'))]);
  return c.json({ unstaged: G.parseDiff(unstaged), staged: G.parseDiff(staged) });
});
api.post('/git/hunk', async (c) => { const b = await body(c); await G.applyHunk(cwdOf(c, b), b.hunkId, b.action); bus.emit({ t: 'git', cwd: cwdOf(c, b) }); return c.json({ ok: true }); });
api.post('/git/stage', async (c) => { const b = await body(c); await G.stageFile(cwdOf(c, b), b.file, b.on); return c.json({ ok: true }); });
api.post('/git/discard', async (c) => { const b = await body(c); await G.discardFile(cwdOf(c, b), b.file); return c.json({ ok: true }); });
api.post('/git/commit-message', async (c) => c.json({ message: await commitMessage(cwdOf(c, await body(c))) }));
api.post('/git/commit', async (c) => {
  const b = await body(c);
  const cwd = cwdOf(c, b);
  if (b.gates && b.projectId) {
    const p = getProject(b.projectId);
    const res = p ? await runGates(p.path, cwd) : [];
    if (res.some((g) => !g.ok)) return c.json({ ok: false, gates: res }, 400);
  }
  const out = await G.commit(cwd, b.message, !!b.all);
  bus.emit({ t: 'git', cwd });
  return c.json({ ok: true, out });
});
api.post('/git/push', async (c) => c.json({ ok: true, out: await G.push(cwdOf(c, await body(c))) }));
api.post('/git/pr', async (c) => { const b = await body(c); return c.json({ ok: true, url: (await G.openPr(cwdOf(c, b), b.title, b.body ?? '', b.base)).trim() }); });
api.get('/git/log', async (c) => c.json(await G.log(cwdOf(c), Number(c.req.query('n')) || 40)));
api.get('/git/branches', async (c) => c.json(await G.branches(cwdOf(c))));
api.post('/gates', async (c) => { const b = await body(c); const p = getProject(b.projectId); if (!p) throw new Error('no project'); return c.json(await runGates(p.path, cwdOf(c, b), b.only)); });

// ---------- attachments (images sent with prompts) ----------
api.get('/attachments/:chatId/:id', (c) => attachmentResponse(c.req.param('chatId'), c.req.param('id')) ?? c.json({ error: 'not found' }, 404));

// ---------- files ----------
api.get('/fs/list', (c) => c.json(F.list(F.resolve(process.env.HOME ?? '/', c.req.query('path')), c.req.query('hidden') === '1')));
api.get('/fs/read', (c) => c.json(F.readText(F.resolve('/', c.req.query('path')))));
api.put('/fs/write', async (c) => { const b = await body(c); return c.json({ mtime: F.writeText(F.resolve('/', b.path), b.content, b.mtime) }); });
api.get('/fs/raw', (c) => {
  const p = F.resolve('/', c.req.query('path'));
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) return c.json({ error: 'not found' }, 404);
  return new Response(Bun.file(p), { headers: { 'Content-Type': F.mimeOf(p), 'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'", 'X-Content-Type-Options': 'nosniff' } });
});
api.get('/fs/find', async (c) => c.json(await F.findFiles(F.resolve('/', c.req.query('root')), c.req.query('q') ?? '')));
api.get('/fs/grep', async (c) => c.json(await F.grep(F.resolve('/', c.req.query('root')), c.req.query('q') ?? '')));
api.post('/fs/mkdir', async (c) => { const b = await body(c); fs.mkdirSync(F.resolve('/', b.path), { recursive: true }); return c.json({ ok: true }); });
api.post('/fs/rename', async (c) => { const b = await body(c); fs.renameSync(F.resolve('/', b.from), F.resolve('/', b.to)); return c.json({ ok: true }); });
api.post('/fs/delete', async (c) => { const b = await body(c); fs.rmSync(F.resolve('/', b.path), { recursive: true, force: true }); return c.json({ ok: true }); });

// ---------- terminals / dev servers / preview ----------
api.get('/terminals', (c) => c.json(listTerminals()));
api.post('/terminals', async (c) => { const b = await body(c); return c.json(openTerminal(b.chatId ? chatOr404(b.chatId).cwd : F.resolve(process.env.HOME ?? '/', b.cwd), b)); });
api.delete('/terminals/:id', (c) => { closeTerminal(c.req.param('id')); return c.json({ ok: true }); });
api.post('/actions/run', async (c) => { const b = await body(c); return c.json(openTerminal(cwdOf(c, b), { command: b.command, chatId: b.chatId })); });
api.get('/dev', (c) => c.json(listDevs()));
api.post('/dev', async (c) => {
  const b = await body(c);
  const cwd = cwdOf(c, b);
  const p = getProject(b.projectId ?? (b.chatId ? chatOr404(b.chatId).project_id : null));
  const cmd = b.command ?? (p ? loadActions(p.path).dev : undefined);
  if (!cmd) throw new Error('No dev command. Add "dev" to .keel/actions.json.');
  return c.json(startDev(cwd, cmd, b.chatId ?? null));
});
api.delete('/dev/:id', (c) => { stopDev(c.req.param('id')); return c.json({ ok: true }); });
api.post('/preview/screenshot', async (c) => {
  const b = await body(c);
  const r = await screenshot(b.url, b);
  return new Response(r.png, { headers: { 'Content-Type': 'image/png', 'X-Title': encodeURIComponent(r.title) } });
});
api.post('/preview/pick', async (c) => { const b = await body(c); return c.json(await pick(b.url, b.x, b.y, b)); });

// ---------- memory ----------
api.get('/memories', async (c) => { const q = c.req.query('q'); const scope = c.req.query('scope'); return c.json(q ? await searchMemories(q, scope ? [scope, 'global'] : [...new Set((await listMemories()).map((m) => m.scope))], 100) : await listMemories(scope)); });
// memory storage (Settings → General). The password is write-only: undefined keeps it, null clears it.
api.get('/memory/storage', (c) => c.json(memoryStorageStatus()));
api.post('/memory/storage/test', async (c) => { const b = await body(c); return c.json(await testMemoryStorage(b.config ?? {}, typeof b.password === 'string' && b.password ? b.password : undefined)); });
api.put('/memory/storage', async (c) => { const b = await body(c); return c.json(await setMemoryStorage(b.config ?? {}, b.password)); });
api.get('/memories/graph', async (c) => c.json({ nodes: await listMemories(), links: await links(), store: memoryStore() }));
api.get('/memories/:id', async (c) => c.json(await getMemory(c.req.param('id'))));
api.post('/memories', async (c) => c.json(await saveMemory(await body(c))));
api.delete('/memories/:id', async (c) => { await deleteMemory(c.req.param('id')); return c.json({ ok: true }); });
api.post('/memories/link', async (c) => { const b = await body(c); await (b.remove ? unlink : link)(b.a, b.b); return c.json({ ok: true }); });

// ---------- notifications / secrets ----------
api.get('/notifications', (c) => c.json(listNotifications()));
api.post('/notifications/read', async (c) => { markRead((await body(c)).id); bus.emit({ t: 'notify_read' }); return c.json({ ok: true }); });
api.get('/secrets', (c) => c.json(listSecrets()));
api.put('/secrets/:name', async (c) => { const b = await body(c); setSecret(c.req.param('name'), b.value, b.note); return c.json({ ok: true }); });
api.delete('/secrets/:name', (c) => { deleteSecret(c.req.param('name')); return c.json({ ok: true }); });
api.post('/secret-requests/:id', async (c) => c.json({ ok: answerSecret(c.req.param('id'), (await body(c)).value ?? null) }));

// ---------- board / specs ----------
api.get('/projects/:id/board', (c) => c.json({ tasks: B.listBoard(c.req.param('id')), specs: B.listSpecs(c.req.param('id')) }));
api.post('/projects/:id/board', async (c) => c.json(B.addBoardTasks(c.req.param('id'), (await body(c)).tasks)));
api.patch('/board/:id', async (c) => c.json(B.updateBoard(c.req.param('id'), await body(c))));
api.delete('/board/:id', (c) => { B.deleteBoardTask(c.req.param('id')); return c.json({ ok: true }); });
api.post('/board/:id/run', async (c) => c.json(await B.runBoardTask(c.req.param('id'), await body(c))));
api.post('/projects/:id/specs', async (c) => c.json({ id: B.saveSpec(c.req.param('id'), await body(c)) }));
api.delete('/specs/:id', (c) => { db.query('DELETE FROM specs WHERE id = ?').run(c.req.param('id')); return c.json({ ok: true }); });
api.post('/specs/:id/breakdown', async (c) => {
  const spec = db.query('SELECT project_id FROM specs WHERE id = ?').get(c.req.param('id')) as { project_id: string } | null;
  if (!spec) throw new Error('spec not found');
  const b = await body(c);
  return c.json(await B.breakdown(spec.project_id, c.req.param('id'), b));
});

// ---------- compare ----------
api.post('/compare', async (c) => c.json(await compare(await body(c))));

// ---------- automation ----------
api.get('/schedules', (c) => c.json(listSchedules()));
api.post('/schedules', async (c) => c.json(createSchedule(await body(c))));
api.patch('/schedules/:id', async (c) => { updateSchedule(c.req.param('id'), await body(c)); return c.json({ ok: true }); });
api.delete('/schedules/:id', (c) => { deleteSchedule(c.req.param('id')); return c.json({ ok: true }); });
api.post('/schedules/:id/run', async (c) => { const s = db.query('SELECT * FROM schedules WHERE id = ?').get(c.req.param('id')) as Schedule | null; if (!s) throw new Error('not found'); return c.json({ chatId: await fireSchedule({ ...s, every: s.every }) }); });
api.get('/schedules/preview', (c) => { const n = nextRun(c.req.query('every') ?? ''); return c.json({ next: n }); });
api.get('/workflows', (c) => c.json({ workflows: listWorkflows(), runs: listWorkflowRuns() }));
api.post('/workflows', async (c) => c.json({ id: saveWorkflow(await body(c)) }));
api.delete('/workflows/:id', (c) => { deleteWorkflow(c.req.param('id')); return c.json({ ok: true }); });
api.post('/workflows/:id/start', async (c) => c.json(await startWorkflow(c.req.param('id'), (await body(c)).input)));
api.post('/workflow-runs/:id/approve', async (c) => c.json({ ok: approveStep(c.req.param('id'), (await body(c)).ok !== false) }));
api.get('/webhooks', (c) => c.json(listWebhooks()));
api.post('/webhooks', async (c) => c.json(createWebhook(await body(c))));
api.patch('/webhooks/:id', async (c) => { updateWebhook(c.req.param('id'), await body(c)); return c.json({ ok: true }); });
api.delete('/webhooks/:id', (c) => { deleteWebhook(c.req.param('id')); return c.json({ ok: true }); });

// ---------- ops ----------
api.get('/usage', (c) => c.json(usageReport(Number(c.req.query('days')) || 30)));
api.get('/limits', (c) => c.json(Object.fromEntries((db.query("SELECT k, v FROM kv WHERE k LIKE 'limit:%'").all() as { k: string; v: string }[]).map((r) => [r.k.slice(6), JSON.parse(r.v)]))));
api.get('/models', async (c) => c.json(c.req.query('refresh') ? await refreshModels() : getModels()));
api.get('/plan-usage', async (c) => c.json(c.req.query('refresh') ? await refreshPlanUsage() : getPlanUsage()));
// ---------- updates ----------
api.get('/update', (c) => c.json(getUpdateStatus()));
api.post('/update/check', async (c) => c.json(await checkForUpdate()));
api.post('/update/apply', async (c) => c.json(await applyUpdate([...runs.runs.values()].filter((r) => r.active).length)));
api.get('/doctor', async (c) => c.json(await doctor()));
api.get('/claude/files', (c) => c.json(cfgFiles(getProject(c.req.query('projectId'))?.path)));
api.get('/claude/file', (c) => {
  const p = c.req.query('path') ?? '';
  const proj = getProject(c.req.query('projectId'))?.path;
  if (!isAllowed(p, proj)) throw new Error('not a Claude config file');
  return c.json({ content: fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '' });
});
api.put('/claude/file', async (c) => {
  const b = await body(c);
  const proj = getProject(b.projectId)?.path;
  if (!isAllowed(b.path, proj)) throw new Error('not a Claude config file');
  if (b.path.endsWith('.json')) JSON.parse(b.content || '{}');
  fs.mkdirSync(path.dirname(b.path), { recursive: true });
  fs.writeFileSync(b.path, b.content);
  for (const id of runs.runs.keys()) runs.restart(id);
  return c.json({ ok: true });
});
api.post('/claude/new', async (c) => {
  const b = await body(c);
  const proj = getProject(b.projectId)?.path;
  const p = newCfgPath(b.kind, b.scope, b.name, proj);
  if (fs.existsSync(p)) throw new Error('already exists');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, TEMPLATES[b.kind as keyof typeof TEMPLATES](b.name));
  return c.json({ path: p });
});
api.get('/claude/init', (c) => c.json(kvGet('claude:init') ?? null));
