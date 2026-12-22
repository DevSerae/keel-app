import fs from 'node:fs';
import {
  query, type Query, type SDKMessage, type SDKUserMessage, type PermissionMode,
  type PermissionResult, type PermissionUpdate, type CanUseTool,
} from '@anthropic-ai/claude-agent-sdk';
import { db, getChat, getProject, kvGet, kvSet, now, uid, type ChatRow, type ProjectRow } from './db';
import { bus } from './bus';
import { getSettings, isPermissionMode } from './settings';
import { snapshot, statBetween } from './checkpoints';
import { buildTools } from './tools';
import { notify } from './notifications';
import { recordUsage, spentToday } from './usage';
import { memoryHint } from './memory';
import { applyRateLimitEvent, getPlanUsage, refreshPlanUsage } from './planusage';
import { storeAttachments } from './attachments';

// One Run = one Claude Code process (Agent SDK query with streaming input) for one chat.

export type RunStatus = 'idle' | 'running' | 'waiting' | 'limited';
export type PendingRequest = {
  id: string; kind: 'permission' | 'question' | 'plan'; toolName: string; input: Record<string, unknown>;
  title?: string; description?: string; suggestions?: PermissionUpdate[]; at: number;
};
export type Decision =
  | { behavior: 'deny'; message?: string }
  | { behavior: 'allow'; always?: boolean; mode?: PermissionMode; answers?: Record<string, string>; input?: Record<string, unknown> };
export type Attachment = { name: string; mediaType: string; data: string };
export type Outgoing = { id: string; text: string; images?: Attachment[]; at: number };

export const claudeEnv = (extra: Record<string, string> = {}) =>
  ({ ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'keel', ...extra }) as Record<string, string>;

const LIMIT_RE = /usage limit|rate limit|limit reached|hit your (\S+ )?limit|out of extra usage/i;

class Inbox implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = [];
  private wake: (() => void) | null = null;
  private done = false;
  push(m: SDKUserMessage) { this.items.push(m); this.wake?.(); }
  close() { this.done = true; this.wake?.(); }
  async *[Symbol.asyncIterator]() {
    while (true) {
      while (this.items.length) yield this.items.shift()!;
      if (this.done) return;
      await new Promise<void>((r) => (this.wake = r));
      this.wake = null;
    }
  }
}

function insertMessage(chatId: string, type: string, data: unknown, uuid?: string | null) {
  const at = now();
  const r = db.query('INSERT INTO messages (chat_id, uuid, type, data, at) VALUES (?, ?, ?, ?, ?)').run(chatId, uuid ?? null, type, JSON.stringify(data), at);
  const row = { id: Number(r.lastInsertRowid), chat_id: chatId, uuid: uuid ?? null, type, data, at };
  bus.emit({ t: 'msg', chatId, m: row });
  return row;
}
export { insertMessage };

function systemAppend(chat: ChatRow, project: ProjectRow | null, toolPrompt: string) {
  const s = getSettings();
  const parts = [
    `You are running inside Keel, a web workbench for building code projects. The user reads your replies as GitHub-flavored markdown in a browser.`,
    `For a chart, diagram or small interactive demo you may reply with a \`\`\`visual fenced block holding a self-contained HTML document (inline CSS/JS, no network): it renders in a sandboxed frame.`,
    project ? `Project: ${project.name} (${project.path}).` : '',
    chat.worktree ? `You are working in a git worktree on branch ${chat.branch} (base ${chat.base_branch}). Commit to this branch only; the owner reviews and merges.` : '',
    chat.goal ? `GOAL: ${chat.goal}\nKeep working until the goal is fully met. When it is, end your reply with the line GOAL MET. If you cannot continue without the owner, end with BLOCKED: <reason>.` : '',
    toolPrompt,
    s.appendSystemPrompt,
  ];
  return parts.filter(Boolean).join('\n\n');
}

/** A sub-agent (or other background task) the chat's session launched, tracked from the SDK's task_* messages. */
export type AgentTask = {
  id: string; toolUseId: string | null; description: string; kind: string; agentType: string | null;
  background: boolean; status: 'running' | 'completed' | 'failed' | 'stopped'; started: number; ended: number | null;
  toolUses: number; tokens: number; lastTool: string | null; summary: string | null; error: string | null;
  /** what it is doing right now (Claude Code's progress line) */
  now: string | null;
};
const TASK_KEEP_MS = 10 * 60_000;

export class Run {
  status: RunStatus = 'idle';
  activity: string | null = null;
  since = now();
  pending = new Map<string, PendingRequest & { resolve: (r: PermissionResult) => void }>();
  queue: Outgoing[] = [];
  /** messages of the turn in flight (partial stream), replayed to tabs that open mid-turn */
  partial: unknown[] = [];
  private inbox = new Inbox();
  private q: Query;
  private idleTimer: Timer | null = null;
  private closed = false;
  private turnStart = 0;
  private turnUser: { uuid: string; before: string | null; prompt: string } | null = null;
  private firstTurn: boolean;
  limitResetAt: number | null = null;
  /** Set by Stop: the error result Claude Code sends for an interrupted turn is shown as "Stopped", not as a failure. */
  private stopping = false;
  /** Agents launched by this session; finished ones stay listed for a while so the panel can show how they ended. */
  tasks = new Map<string, AgentTask>();
  /** tool calls made inside sub-agents: their own background shells belong to that agent, not to the chat */
  private subTools = new Set<string>();

  constructor(private mgr: RunManager, public chat: ChatRow) {
    fs.mkdirSync(chat.cwd, { recursive: true });
    const project = getProject(chat.project_id);
    const s = getSettings();
    const fork = kvGet<{ at?: string; fresh?: boolean }>(`fork:${chat.id}`);
    if (fork) kvSet(`fork:${chat.id}`, undefined);
    this.firstTurn = !chat.session_id;
    const t = buildTools(chat, this);
    const budget = chat.budget_usd ?? (s.budgets.chatUsd || undefined);
    this.q = query({
      prompt: this.inbox,
      options: {
        cwd: chat.cwd,
        ...(fork?.fresh ? { sessionId: crypto.randomUUID() }
          : fork?.at && chat.session_id ? { resume: chat.session_id, resumeSessionAt: fork.at, forkSession: true }
          : chat.session_id ? { resume: chat.session_id } : { sessionId: chat.id }),
        model: chat.model ?? s.defaultModel,
        effort: (chat.effort ?? s.defaultEffort) as any,
        permissionMode: chat.mode as PermissionMode,
        allowDangerouslySkipPermissions: true,
        includePartialMessages: true,
        enableFileCheckpointing: true,
        thinking: { type: 'adaptive', display: 'summarized' },
        systemPrompt: { type: 'preset', preset: 'claude_code', append: systemAppend(chat, project, t.prompt) },
        settingSources: ['user', 'project', 'local'],
        settings: s.compaction.auto ? { autoCompactEnabled: true } as any : { autoCompactEnabled: false } as any,
        env: claudeEnv(),
        mcpServers: t.mcpServers,
        agents: t.agents,
        ...(budget ? { maxBudgetUsd: budget } : {}),
        canUseTool: ((toolName, input, opts) => this.ask(toolName, input, opts)) as CanUseTool,
        hooks: s.memoryHints ? { UserPromptSubmit: [{ hooks: [async (input: any) => {
          let hint = '';
          try { hint = await memoryHint(chat, String(input.prompt ?? ''), this.firstTurn); } catch { /* never block a prompt */ }
          this.firstTurn = false;
          return hint ? { hookSpecificOutput: { hookEventName: 'UserPromptSubmit' as const, additionalContext: hint } } : {};
        }] }] } : undefined,
        stderr: (d: string) => process.stderr.write(`[run ${chat.id.slice(0, 8)}] ${d}`),
      },
    });
    void this.pump();
  }

  get busy() { return this.status === 'running' || this.status === 'waiting'; }
  /** Agents still working (background ones keep going after the turn ends). */
  get liveTasks() { let n = 0; for (const t of this.tasks.values()) if (t.status === 'running') n++; return n; }
  /** Busy, or has agents working: never close or restart such a session. */
  get active() { return this.busy || this.liveTasks > 0; }

  private async pump() {
    try {
      for await (const m of this.q) this.onMessage(m);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!this.closed) {
        db.query('UPDATE chats SET last_error = ? WHERE id = ?').run(msg.slice(0, 2000), this.chat.id);
        bus.emit({ t: 'error', chatId: this.chat.id, error: msg });
      }
    } finally {
      this.closed = true;
      for (const p of this.pending.values()) p.resolve({ behavior: 'deny', message: 'Session closed.' });
      this.pending.clear();
      this.endTasks('stopped');
      this.mgr.drop(this);
      if (this.status !== 'limited') this.setStatus('idle');
    }
  }

  private onMessage(m: SDKMessage) {
    const chatId = this.chat.id;
    switch (m.type) {
      case 'stream_event': {
        const ev = (m as any).event;
        // forward only what the UI draws; parent_tool_use_id marks sub-agent streams
        if (!(m as any).parent_tool_use_id) this.wakeUp();
        if (ev?.type === 'content_block_delta' || ev?.type === 'content_block_start' || ev?.type === 'message_start') {
          // sub-agent streams are not replayed (the UI draws only the main stream); background agents would grow this all run
          if (!(m as any).parent_tool_use_id) this.partial.push({ ev, parent: null });
          bus.emit({ t: 'stream', chatId, ev, parent: (m as any).parent_tool_use_id ?? null });
        }
        return;
      }
      case 'assistant': {
        if (!m.parent_tool_use_id) { this.partial = []; this.wakeUp(); }
        else for (const b of m.message.content as any[]) if (b.type === 'tool_use') this.subTools.add(b.id);
        insertMessage(chatId, 'assistant', { message: m.message, parent: m.parent_tool_use_id ?? null }, m.uuid);
        const tool = (m.message.content as any[]).find((b) => b.type === 'tool_use');
        if (tool && !m.parent_tool_use_id) this.setActivity(activityFor(tool));
        return;
      }
      case 'user': {
        // tool results (and sub-agent prompts) echoed back by the SDK
        const content = (m as any).message?.content;
        if (Array.isArray(content) && content.some((b: any) => b.type === 'tool_result')) {
          insertMessage(chatId, 'user', { message: m.message, parent: m.parent_tool_use_id ?? null, result: compactToolResult((m as any).tool_use_result) }, (m as any).uuid);
        }
        return;
      }
      case 'system': {
        const sm = m as any;
        if (sm.subtype === 'init') {
          if (sm.session_id && sm.session_id !== this.chat.session_id) {
            db.query('UPDATE chats SET session_id = ? WHERE id = ?').run(sm.session_id, chatId);
            this.chat.session_id = sm.session_id;
          }
          this.syncMode(sm.permissionMode);
          kvSet('claude:init', { model: sm.model, tools: sm.tools, mcp: sm.mcp_servers, commands: sm.slash_commands, agents: sm.agents, skills: sm.skills, version: sm.claude_code_version, at: now() });
        } else if (sm.subtype === 'compact_boundary') {
          insertMessage(chatId, 'event', { kind: 'compact', meta: sm.compact_metadata });
        } else if (sm.subtype === 'task_started' || sm.subtype === 'task_progress' || sm.subtype === 'task_updated' || sm.subtype === 'task_notification') {
          this.onTask(sm);
        } else if (sm.subtype === 'status') {
          if (sm.status) this.setActivity(String(sm.status));
          this.syncMode(sm.permissionMode);
        }
        return;
      }
      case 'rate_limit_event': {
        const info = (m as any).rate_limit_info ?? {};
        kvSet(`limit:${info.rateLimitType ?? 'five_hour'}`, { ...info, at: now() });
        if (info.status === 'rejected' && info.resetsAt) this.limitResetAt = info.resetsAt * (info.resetsAt < 1e12 ? 1000 : 1);
        else if (info.status && info.status !== 'rejected') this.limitResetAt = null;
        bus.emit({ t: 'limits' });
        applyRateLimitEvent(info);
        return;
      }
      case 'result': {
        void this.onResult(m as any);
        return;
      }
    }
  }

  private async onResult(m: any) {
    const chatId = this.chat.id;
    this.partial = [];
    const failed = m.is_error || m.subtype !== 'success';
    const stopped = this.stopping && failed;
    this.stopping = false;
    const errText: string = stopped ? '' : m.subtype === 'success' ? (m.is_error ? m.result : '') : (m.errors ?? []).join('\n');
    insertMessage(chatId, 'result', {
      subtype: m.subtype, is_error: stopped ? false : m.is_error, stopped: stopped || undefined, result: stopped ? '' : m.subtype === 'success' ? m.result : errText, duration_ms: m.duration_ms,
      num_turns: m.num_turns, cost: m.total_cost_usd, usage: m.usage, modelUsage: m.modelUsage, stop_reason: m.stop_reason,
    }, m.uuid);
    recordUsage(this.chat, m, now() - this.turnStart);

    // after-turn checkpoint → per-turn change set
    const tu = this.turnUser;
    this.turnUser = null;
    if (tu?.before) {
      void snapshot(this.chat.cwd, 'after').then(async (after) => {
        if (!after) return;
        const st = await statBetween(this.chat.cwd, tu.before!, after);
        db.query('INSERT INTO checkpoints (chat_id, user_uuid, prompt, before_sha, after_sha, files, added, removed, at) VALUES (?,?,?,?,?,?,?,?,?)')
          .run(chatId, tu.uuid, tu.prompt.slice(0, 300), tu.before, after, st.files, st.added, st.removed, now());
        if (st.files) bus.emit({ t: 'changes', chatId });
      });
    }

    const limited = !stopped && failed && (LIMIT_RE.test(errText) || (this.limitResetAt && this.limitResetAt > now()));
    if (limited) {
      const reset = this.limitResetAt ?? now() + 3600_000;
      db.query('UPDATE chats SET last_error = ?, updated = ? WHERE id = ?').run(`Usage limit reached. Resets ${new Date(reset).toISOString()}`, now(), chatId);
      // never switch accounts: the chat waits for the reset
      this.setStatus('limited');
      notify({ title: 'Usage limit reached', body: `${this.chat.title}: waiting for the reset.`, chatId, level: 'warn' });
      return;
    }
    db.query('UPDATE chats SET updated = ?, last_error = ?, unread = 1 WHERE id = ?').run(now(), failed && !stopped ? errText.slice(0, 2000) : null, chatId);
    { const c = getChat(chatId); if (c) bus.emit({ t: 'chat', chat: c }); }

    // /goal loop: keep going until GOAL MET / BLOCKED / run cap
    const chat = getChat(chatId);
    if (chat) this.chat = chat;
    const text: string = m.subtype === 'success' ? m.result ?? '' : '';
    if (chat?.goal && !m.is_error) {
      const met = /\bGOAL MET\b/.test(text), blocked = /\bBLOCKED\b:?/.test(text);
      const cap = getSettings().goalMaxRuns;
      if (met || blocked || chat.goal_runs + 1 >= cap) {
        db.query('UPDATE chats SET goal = NULL, goal_runs = 0 WHERE id = ?').run(chatId);
        insertMessage(chatId, 'event', { kind: 'goal', state: met ? 'met' : blocked ? 'blocked' : 'cap', runs: chat.goal_runs + 1 });
        notify({ title: met ? 'Goal met' : blocked ? 'Goal blocked' : 'Goal run cap reached', body: chat.title, chatId, level: met ? 'ok' : 'warn' });
      } else if (!this.queue.length) {
        db.query('UPDATE chats SET goal_runs = goal_runs + 1 WHERE id = ?').run(chatId);
        this.queue.push({ id: uid(), text: `Continue toward the goal: ${chat.goal}\nCheck what is left, do the next step, and verify it. End with GOAL MET when everything is done, or BLOCKED: <reason>.`, at: now() });
      }
    }
    this.mgr.afterTurn(this, text, failed && !stopped);
    if (this.queue.length) {
      const next = this.queue.shift()!;
      this.emitQueue();
      void this.deliver(next);
    } else {
      this.setStatus('idle');
      this.armIdle();
    }
  }

  /** Enter: queue behind the running turn (or start now when idle). */
  send(o: Outgoing) {
    if (this.busy) { this.queue.push(o); this.emitQueue(); return 'queued' as const; }
    void this.deliver(o);
    return 'sent' as const;
  }

  /** Ctrl+Enter: push into the running turn right away. */
  steer(o: Outgoing) {
    if (!this.busy) return this.send(o);
    const uuid = crypto.randomUUID();
    insertMessage(this.chat.id, 'prompt', { text: o.text, images: storeAttachments(this.chat.id, o.images), steer: true }, uuid);
    this.inbox.push(this.userMessage(o, uuid, 'next'));
    return 'steered' as const;
  }

  unqueue(id: string) { this.queue = this.queue.filter((q) => q.id !== id); this.emitQueue(); }
  editQueued(id: string, text: string) { const q = this.queue.find((x) => x.id === id); if (q) q.text = text; this.emitQueue(); }

  private userMessage(o: Outgoing, uuid: string, priority?: 'now' | 'next' | 'later'): SDKUserMessage {
    const content: any[] = [];
    for (const img of o.images ?? []) {
      if (img.mediaType.startsWith('image/')) content.push({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } });
      else if (img.mediaType === 'application/pdf') content.push({ type: 'document', source: { type: 'base64', media_type: img.mediaType, data: img.data } });
    }
    content.push({ type: 'text', text: o.text });
    return { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, uuid: uuid as any, ...(priority ? { priority } : {}) } as SDKUserMessage;
  }

  private async deliver(o: Outgoing) {
    const s = getSettings();
    if (s.budgets.dailyUsd && spentToday() >= s.budgets.dailyUsd) {
      insertMessage(this.chat.id, 'event', { kind: 'budget', text: `Daily budget of $${s.budgets.dailyUsd} reached. Raise it in Settings → Budgets to continue.` });
      this.queue.unshift(o); this.emitQueue();
      this.setStatus('idle');
      return;
    }
    this.clearIdle();
    this.setStatus('running', 'Thinking');
    this.turnStart = now();
    const uuid = crypto.randomUUID();
    insertMessage(this.chat.id, 'prompt', { text: o.text, images: storeAttachments(this.chat.id, o.images) }, uuid);
    const before = await snapshot(this.chat.cwd, 'before').catch(() => null);
    this.turnUser = { uuid, before, prompt: o.text };
    this.inbox.push(this.userMessage(o, uuid));
  }

  /** Output from the main session while idle means Claude carried on by itself (a background agent reported back). */
  private wakeUp() {
    if (this.status !== 'idle') return;
    this.clearIdle();
    this.turnStart = now();
    this.setStatus('running', 'Thinking');
  }

  private onTask(sm: any) {
    const id = String(sm.task_id ?? '');
    if (!id) return;
    let t = this.tasks.get(id);
    if (sm.subtype === 'task_started') {
      // ambient/skip_transcript tasks are internal bookkeeping, not work the user asked for
      if (sm.ambient || sm.skip_transcript) return;
      if (sm.parent_task_id || (sm.tool_use_id && this.subTools.has(sm.tool_use_id))) return;
      t = {
        id, toolUseId: sm.tool_use_id ?? null, description: String(sm.description ?? 'Agent'), kind: String(sm.task_type ?? 'local_agent'),
        agentType: sm.subagent_type ?? null, background: !!sm.is_backgrounded, status: 'running', started: now(), ended: null,
        toolUses: 0, tokens: 0, lastTool: null, summary: null, error: null, now: null,
      };
      this.tasks.set(id, t);
    } else if (!t) {
      return;
    } else if (sm.subtype === 'task_progress') {
      if (sm.description) t.now = String(sm.description);
      if (sm.usage) { t.toolUses = sm.usage.tool_uses ?? t.toolUses; t.tokens = sm.usage.total_tokens ?? t.tokens; }
      if (sm.last_tool_name) t.lastTool = String(sm.last_tool_name);
      if (sm.summary) t.summary = String(sm.summary);
    } else if (sm.subtype === 'task_updated') {
      const p = sm.patch ?? {};
      if (typeof p.is_backgrounded === 'boolean') t.background = p.is_backgrounded;
      if (p.error) t.error = String(p.error);
      if (p.status === 'completed' || p.status === 'failed' || p.status === 'killed') this.finishTask(t, p.status === 'killed' ? 'stopped' : p.status, null, null, false);
    } else if (sm.subtype === 'task_notification') {
      if (sm.usage) { t.toolUses = sm.usage.tool_uses ?? t.toolUses; t.tokens = sm.usage.total_tokens ?? t.tokens; }
      this.finishTask(t, sm.status === 'completed' ? 'completed' : sm.status === 'failed' ? 'failed' : 'stopped', sm.summary ?? null, sm.usage?.duration_ms ?? null);
    }
    this.emitTasks();
  }

  /**
   * Mark a task finished. The chat gets one "agent finished" row; Claude Code sends the status change before the
   * notification that carries the agent's report, so a bare status change waits briefly for that report.
   */
  private finishTask(t: AgentTask, status: AgentTask['status'], summary: string | null, durationMs: number | null, final = true) {
    if (t.status === 'running') { t.status = status; t.ended = now(); }
    if (summary) t.summary = summary;
    if (this.recorded.has(t.id)) return;
    if (!final) { setTimeout(() => { this.recordTask(t, durationMs); this.emitTasks(); }, 3000); }
    else this.recordTask(t, durationMs);
    if (!this.liveTasks) { this.subTools.clear(); if (!this.busy) this.armIdle(); }
  }
  private recorded = new Set<string>();
  private recordTask(t: AgentTask, durationMs: number | null) {
    if (this.recorded.has(t.id)) return;
    this.recorded.add(t.id);
    const status = t.status, summary = t.summary;
    insertMessage(this.chat.id, 'event', {
      kind: 'agent', status, description: t.description, taskKind: t.kind, agentType: t.agentType, toolUseId: t.toolUseId, background: t.background,
      summary: (summary ?? t.error ?? '').slice(0, 4000) || undefined, duration_ms: durationMs ?? (t.ended ?? now()) - t.started, tool_uses: t.toolUses,
    });
  }

  private endTasks(status: AgentTask['status']) {
    let changed = false;
    for (const t of this.tasks.values()) if (t.status === 'running') { this.finishTask(t, status, null, null); changed = true; }
    if (changed) this.emitTasks();
  }

  private taskList() {
    const cut = now() - TASK_KEEP_MS;
    for (const [id, t] of this.tasks) if (t.ended && t.ended < cut) { this.tasks.delete(id); this.recorded.delete(id); }
    return [...this.tasks.values()];
  }
  private emitTasks() { bus.emit({ t: 'agents', chatId: this.chat.id, agents: this.taskList() }); }

  /** Stop one agent; Claude Code reports it back as stopped. */
  async stopTask(id: string) {
    const t = this.tasks.get(id);
    if (!t || t.status !== 'running') return false;
    try { await (this.q as any).stopTask(id); } catch { this.finishTask(t, 'stopped', null, null); this.emitTasks(); }
    return true;
  }
  async stopAllTasks() { for (const t of [...this.tasks.values()]) if (t.status === 'running') await this.stopTask(t.id); }

  async interrupt() {
    this.queue = [];
    this.emitQueue();
    if (this.busy) this.stopping = true;
    try { await this.q.interrupt(); } catch { /* not running */ }
  }
  async setMode(mode: PermissionMode) { await this.q.setPermissionMode(mode); }

  /** The plan limit is no longer in effect (it can clear before the reset time): leave the limited state, and resume now if asked to. */
  liftLimit() {
    if (this.status !== 'limited') return;
    this.limitResetAt = null;
    db.query('UPDATE chats SET last_error = NULL WHERE id = ?').run(this.chat.id);
    insertMessage(this.chat.id, 'event', { kind: 'limit_lifted' });
    this.setStatus('idle');
    const resumeKey = `resume:${this.chat.id}`;
    if (kvGet(resumeKey) !== undefined) kvSet(resumeKey, now()); // the schedule loop resumes it within 20 s
    notify({ title: 'Usage limit lifted', body: `${this.chat.title}: you can continue.`, chatId: this.chat.id, level: 'ok' });
  }

  /** Claude Code can change the mode itself (leaving plan mode, falling back from Auto). Keep the chat in step. */
  private syncMode(mode: unknown) {
    if (!isPermissionMode(mode) || mode === this.chat.mode) return;
    db.query('UPDATE chats SET mode = ? WHERE id = ?').run(mode, this.chat.id);
    this.chat.mode = mode;
    const c = getChat(this.chat.id); if (c) bus.emit({ t: 'chat', chat: c });
  }
  async setModel(model: string) { await this.q.setModel(model); }
  async setEffort(effort: string) { try { await (this.q as any).applyFlagSettings({ effortLevel: effort }); } catch { /* older CLI */ } }
  async models() { return this.q.supportedModels(); }
  async commands() { return this.q.supportedCommands(); }
  async contextUsage() { return (this.q as any).getContextUsage({ detail: 'summary' }); }
  async usageInfo() { return (this.q as any).getUsage?.({ skipBehaviors: true }); }
  async rewindFiles(uuid: string, dryRun = false) { return this.q.rewindFiles(uuid, { dryRun }); }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.clearIdle();
    this.inbox.close();
    try { this.q.close(); } catch { /* gone */ }
  }

  resolve(id: string, d: Decision) {
    const p = this.pending.get(id);
    if (!p) return false;
    this.pending.delete(id);
    bus.emit({ t: 'pending_done', chatId: this.chat.id, id });
    if (d.behavior === 'deny') {
      p.resolve({ behavior: 'deny', message: d.message || 'The user declined this. Ask what they want instead.' });
    } else if (p.kind === 'question') {
      p.resolve({ behavior: 'allow', updatedInput: { ...p.input, answers: d.answers ?? {} } });
    } else {
      const updates: PermissionUpdate[] = [];
      if (d.always && p.suggestions?.length) updates.push(...p.suggestions);
      if (d.mode && isPermissionMode(d.mode)) updates.push({ type: 'setMode', mode: d.mode, destination: 'session' });
      if (d.mode && isPermissionMode(d.mode)) this.syncMode(d.mode);
      p.resolve({ behavior: 'allow', updatedInput: d.input ?? p.input, ...(updates.length ? { updatedPermissions: updates } : {}) });
    }
    if (!this.pending.size) this.setStatus('running', 'Working');
    return true;
  }

  private ask(toolName: string, input: Record<string, unknown>, opts: { suggestions?: PermissionUpdate[]; title?: string; description?: string; signal: AbortSignal }) {
    // Keel's own tools (memory, tasks, notify…) never need approval; secrets go through their own card.
    if (toolName.startsWith('mcp__keel__')) return Promise.resolve<PermissionResult>({ behavior: 'allow', updatedInput: input });
    return new Promise<PermissionResult>((resolve) => {
      const kind = toolName === 'AskUserQuestion' ? 'question' : toolName === 'ExitPlanMode' ? 'plan' : 'permission';
      const req: PendingRequest = { id: uid(), kind, toolName, input, title: opts.title, description: opts.description, suggestions: opts.suggestions, at: now() };
      this.pending.set(req.id, { ...req, resolve });
      opts.signal?.addEventListener('abort', () => {
        if (this.pending.delete(req.id)) bus.emit({ t: 'pending_done', chatId: this.chat.id, id: req.id });
      });
      this.setStatus('waiting', kind === 'plan' ? 'Plan ready' : kind === 'question' ? 'Question' : `Allow ${toolName}?`);
      bus.emit({ t: 'pending', chatId: this.chat.id, req });
      notify({ title: kind === 'plan' ? 'Plan ready for review' : kind === 'question' ? 'Claude has a question' : 'Approval needed', body: this.chat.title, chatId: this.chat.id, level: 'warn', silentIfVisible: true });
    });
  }

  private setStatus(s: RunStatus, activity: string | null = null) {
    if (s !== this.status) this.since = now();
    this.status = s;
    this.activity = activity;
    bus.emit({ t: 'status', chatId: this.chat.id, status: s, activity, since: this.since, resetAt: this.limitResetAt });
  }
  setActivity(a: string) { this.activity = a; bus.emit({ t: 'status', chatId: this.chat.id, status: this.status, activity: a, since: this.since }); }
  private emitQueue() { bus.emit({ t: 'queue', chatId: this.chat.id, queue: this.queue }); }
  private armIdle() {
    this.clearIdle();
    const min = getSettings().idleCloseMin;
    if (min > 0) this.idleTimer = setTimeout(() => { if (!this.active) this.close(); }, min * 60_000);
  }
  private clearIdle() { if (this.idleTimer) clearTimeout(this.idleTimer); this.idleTimer = null; }

  view() {
    return { status: this.status, activity: this.activity, since: this.since, queue: this.queue, pending: [...this.pending.values()].map(({ resolve, ...r }) => r), partial: this.partial, resetAt: this.limitResetAt, agents: this.taskList() };
  }
}

function compactToolResult(r: unknown) {
  if (!r || typeof r !== 'object') return undefined;
  const s = JSON.stringify(r);
  return s.length > 20_000 ? undefined : r;
}

function activityFor(tool: any): string {
  const i = tool.input ?? {};
  const short = (p: string) => String(p ?? '').split('/').slice(-2).join('/');
  switch (tool.name) {
    case 'Read': return `Reading ${short(i.file_path)}`;
    case 'Edit': case 'MultiEdit': return `Editing ${short(i.file_path)}`;
    case 'Write': return `Writing ${short(i.file_path)}`;
    case 'Bash': return `Running ${String(i.description ?? i.command ?? '').slice(0, 60)}`;
    case 'Grep': case 'Glob': return `Searching ${String(i.pattern ?? '').slice(0, 40)}`;
    case 'Task': case 'Agent': return `Agent: ${String(i.description ?? '').slice(0, 50)}`;
    case 'WebSearch': return `Searching the web`;
    case 'WebFetch': return `Fetching ${String(i.url ?? '').slice(0, 50)}`;
    case 'TodoWrite': return 'Updating todos';
    default: return tool.name.replace(/^mcp__keel__/, '').replace(/_/g, ' ');
  }
}

type TurnListener = (run: Run, text: string, error: boolean) => void;

export class RunManager {
  runs = new Map<string, Run>();
  private listeners: TurnListener[] = [];

  constructor() {
    // Limits can lift before the advertised reset. While a chat waits on one, re-check plan usage about once a minute.
    setInterval(() => { void this.checkLimits().catch(() => {}); }, 30_000).unref?.();
  }
  private async checkLimits() {
    const waiting = [...this.runs.values()].filter((r) => r.status === 'limited');
    if (!waiting.length) return;
    let u = getPlanUsage();
    if (!u || Date.now() - u.at > 55_000) u = await refreshPlanUsage();
    if (!u?.available || u.error || !u.windows.length) return;
    if (u.windows.some((w) => w.limited || (w.pct ?? 0) >= 100)) return;
    for (const r of waiting) r.liftLimit();
  }

  get(chatId: string) { return this.runs.get(chatId); }
  ensure(chatId: string) {
    let r = this.runs.get(chatId);
    if (r) return r;
    const chat = getChat(chatId);
    if (!chat) throw new Error('chat not found');
    r = new Run(this, chat);
    this.runs.set(chatId, r);
    return r;
  }
  drop(r: Run) { if (this.runs.get(r.chat.id) === r) this.runs.delete(r.chat.id); }
  /** Close the process so the next message starts a fresh one (settings/model/cwd changed). */
  restart(chatId: string) { const r = this.runs.get(chatId); if (r && !r.active) { r.close(); this.runs.delete(chatId); } }
  onTurn(f: TurnListener) { this.listeners.push(f); }
  afterTurn(r: Run, text: string, error: boolean) { for (const f of this.listeners) { try { f(r, text, error); } catch (e) { console.error(e); } } }
  states() {
    const out: Record<string, ReturnType<Run['view']>> = {};
    for (const [id, r] of this.runs) out[id] = r.view();
    return out;
  }
  busyCount() { let n = 0; for (const r of this.runs.values()) if (r.active) n++; return n; }
}

export const runs = new RunManager();

/** Start a chat turn, creating the process if needed. */
export function sendToChat(chatId: string, text: string, o: { images?: Attachment[]; steer?: boolean } = {}) {
  const r = runs.ensure(chatId);
  const out: Outgoing = { id: uid(), text, images: o.images, at: now() };
  return o.steer ? r.steer(out) : r.send(out);
}
