import { db, getChat, now, uid } from './db';
import { bus } from './bus';
import { createChat } from './chats';
import { runs, sendToChat, insertMessage } from './runs';
import { notify } from './notifications';

// Workflows: ordered prompt steps run in one chat. A step with approve=true pauses the run until the owner approves.

export type Step = { name: string; prompt: string; approve?: boolean; model?: string };
export type Workflow = { id: string; name: string; project_id: string | null; steps: string; created: number; updated: number };
export type WorkflowRun = { id: string; workflow_id: string; chat_id: string | null; step: number; status: string; input: string | null; at: number; updated: number };

export const listWorkflows = () => db.query('SELECT * FROM workflows ORDER BY updated DESC').all() as Workflow[];
export const listWorkflowRuns = (wid?: string) => (wid ? db.query('SELECT * FROM workflow_runs WHERE workflow_id = ? ORDER BY at DESC LIMIT 50').all(wid) : db.query('SELECT * FROM workflow_runs ORDER BY at DESC LIMIT 50').all()) as WorkflowRun[];
export function saveWorkflow(w: { id?: string; name: string; project_id?: string | null; steps: Step[] }) {
  if (w.id) db.query('UPDATE workflows SET name = ?, project_id = ?, steps = ?, updated = ? WHERE id = ?').run(w.name, w.project_id ?? null, JSON.stringify(w.steps), now(), w.id);
  else { w.id = uid(); db.query('INSERT INTO workflows (id, name, project_id, steps, created, updated) VALUES (?,?,?,?,?,?)').run(w.id, w.name, w.project_id ?? null, JSON.stringify(w.steps), now(), now()); }
  bus.emit({ t: 'workflows' });
  return w.id;
}
export function deleteWorkflow(id: string) { db.query('DELETE FROM workflows WHERE id = ?').run(id); bus.emit({ t: 'workflows' }); }

const fill = (tpl: string, input: string | null) => tpl.replaceAll('{{input}}', input ?? '');

export async function startWorkflow(id: string, input?: string) {
  const w = db.query('SELECT * FROM workflows WHERE id = ?').get(id) as Workflow | null;
  if (!w) throw new Error('workflow not found');
  const steps = JSON.parse(w.steps) as Step[];
  const chat = await createChat({ projectId: w.project_id, title: `⚙ ${w.name}`, kind: 'auto', model: steps[0]?.model });
  const runId = uid();
  db.query('INSERT INTO workflow_runs (id, workflow_id, chat_id, step, status, input, at, updated) VALUES (?,?,?,?,?,?,?,?)').run(runId, id, chat.id, 0, 'running', input ?? null, now(), now());
  insertMessage(chat.id, 'event', { kind: 'workflow', text: `Workflow "${w.name}" · step 1/${steps.length}: ${steps[0]?.name}` });
  sendToChat(chat.id, fill(steps[0]!.prompt, input ?? null));
  bus.emit({ t: 'workflows' });
  return { runId, chatId: chat.id };
}

function advance(r: WorkflowRun) {
  const w = db.query('SELECT * FROM workflows WHERE id = ?').get(r.workflow_id) as Workflow | null;
  if (!w || !r.chat_id) return;
  const steps = JSON.parse(w.steps) as Step[];
  const next = r.step + 1;
  if (next >= steps.length) {
    db.query("UPDATE workflow_runs SET status = 'done', updated = ? WHERE id = ?").run(now(), r.id);
    insertMessage(r.chat_id, 'event', { kind: 'workflow', text: `Workflow "${w.name}" finished.` });
    notify({ title: `Workflow done: ${w.name}`, chatId: r.chat_id, level: 'ok' });
  } else if (steps[next]!.approve && r.status !== 'approved') {
    db.query("UPDATE workflow_runs SET status = 'awaiting', updated = ? WHERE id = ?").run(now(), r.id);
    insertMessage(r.chat_id, 'event', { kind: 'workflow_gate', runId: r.id, text: `Approve to run step ${next + 1}/${steps.length}: ${steps[next]!.name}` });
    notify({ title: `Workflow needs approval: ${w.name}`, body: steps[next]!.name, chatId: r.chat_id, level: 'warn' });
  } else {
    db.query("UPDATE workflow_runs SET step = ?, status = 'running', updated = ? WHERE id = ?").run(next, now(), r.id);
    insertMessage(r.chat_id, 'event', { kind: 'workflow', text: `Step ${next + 1}/${steps.length}: ${steps[next]!.name}` });
    if (steps[next]!.model) { db.query('UPDATE chats SET model = ? WHERE id = ?').run(steps[next]!.model!, r.chat_id); void runs.get(r.chat_id)?.setModel(steps[next]!.model!); }
    sendToChat(r.chat_id, fill(steps[next]!.prompt, r.input));
  }
  bus.emit({ t: 'workflows' });
}

export function approveStep(runId: string, ok: boolean) {
  const r = db.query('SELECT * FROM workflow_runs WHERE id = ?').get(runId) as WorkflowRun | null;
  if (!r || r.status !== 'awaiting') return false;
  if (!ok) { db.query("UPDATE workflow_runs SET status = 'stopped', updated = ? WHERE id = ?").run(now(), runId); bus.emit({ t: 'workflows' }); return true; }
  advance({ ...r, status: 'approved' });
  return true;
}

runs.onTurn((run, _text, error) => {
  const r = db.query("SELECT * FROM workflow_runs WHERE chat_id = ? AND status = 'running'").get(run.chat.id) as WorkflowRun | null;
  if (!r || run.queue.length) return;
  if (error) { db.query("UPDATE workflow_runs SET status = 'failed', updated = ? WHERE id = ?").run(now(), r.id); bus.emit({ t: 'workflows' }); return; }
  advance(r);
});
void getChat;
