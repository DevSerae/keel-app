import fs from 'node:fs';
import path from 'node:path';
import { createSdkMcpServer, tool, type AgentDefinition, type McpServerConfig } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { getProject, type ChatRow } from './db';
import { bus } from './bus';
import { getSettings } from './settings';
import { notify } from './notifications';
import { saveMemory, searchMemories, getMemory, link, scopeOf, shortId, CATEGORIES } from './memory';
import { planTasks, updateTask, listTasks, formatTasks, TASK_STATUS } from './chattasks';
import { requestSecret } from './secrets';
import type { Run } from './runs';

// Keel's own tools, served in-process to every run as the "keel" MCP server.

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] });
const fail = (t: string) => ({ content: [{ type: 'text' as const, text: t }], isError: true });

export function buildTools(chat: ChatRow, _run: Run) {
  const on = getSettings().tools;
  const scope = scopeOf(chat);
  const t: ReturnType<typeof tool<any>>[] = [];
  const prompt: string[] = [];

  if (on.memory) {
    prompt.push('Memory: keel memory_* tools hold durable notes (decisions, conventions, gotchas) for this project and globally. Global notes may also come from other apps that share the memory database, so search them before asking. Search before guessing; save what a future session would need. Update an existing note instead of duplicating.');
    t.push(tool('memory_save', 'Save or update a durable memory note (same title in the same scope updates it).', {
      title: z.string(), body: z.string(), category: z.enum(CATEGORIES).optional(), tags: z.array(z.string()).optional(),
      importance: z.number().int().min(1).max(5).optional(), global: z.boolean().optional().describe('true = all projects; default = this project'), id: z.string().optional(),
    }, async (a) => { const m = await saveMemory({ ...a, scope: a.global ? 'global' : scope }); return text(`saved ${shortId(m.id)} "${m.title}"`); }));
    t.push(tool('memory_search', 'Keyword search over memory notes (this project + global).', { query: z.string(), limit: z.number().optional() }, async (a) => {
      const r = await searchMemories(a.query, [scope, 'global'], a.limit ?? 10);
      return text(r.map((m) => `[${shortId(m.id)}] (${m.category}, ${m.scope === 'global' ? 'global' : 'project'}) ${m.title}\n  ${m.body.slice(0, 160).replace(/\n/g, ' ')}`).join('\n') || 'no matches');
    }));
    t.push(tool('memory_get', 'Read a memory note in full.', { id: z.string() }, async (a) => {
      const m = (await getMemory(a.id)) ?? ((await searchMemories('', [scope, 'global'], 5000)).find((x) => x.id.startsWith(a.id) || x.title.toLowerCase() === a.id.toLowerCase()) ?? null);
      return m ? text(`# ${m.title}\n(${m.category}; tags: ${m.tags || '-'}; importance ${m.importance})\n\n${m.body}`) : fail('not found');
    }));
    t.push(tool('memory_link', 'Link two related memory notes.', { a: z.string(), b: z.string() }, async (a) => { await link(a.a, a.b); return text('linked'); }));
  }

  if (on.tasks) {
    prompt.push('Tasks: for multi-step work, call task_plan first and tick steps off with task_update so the job can resume after an interruption. Skip for small requests.');
    t.push(tool('task_plan', 'Save a step-by-step plan as this chat\'s task list (replace=true swaps the list).', { steps: z.array(z.string()).min(1), replace: z.boolean().optional() },
      async (a) => text(formatTasks(planTasks(chat.id, a.steps, !!a.replace)))));
    t.push(tool('task_update', 'Update one task (status and/or a short note).', { id: z.string(), status: z.enum(TASK_STATUS).optional(), title: z.string().optional(), note: z.string().optional() },
      async (a) => (updateTask(chat.id, a.id, a) ? text(formatTasks(listTasks(chat.id))) : fail('no such task'))));
    t.push(tool('task_list', 'Show this chat\'s task list.', {}, async () => text(formatTasks(listTasks(chat.id)))));
  }

  if (on.notify) {
    t.push(tool('notify_user', 'Ping the owner (in-app + browser notification) when long work finishes or needs them.', { title: z.string(), body: z.string().optional() },
      async (a) => { notify({ title: a.title, body: a.body, chatId: chat.id, level: 'info' }); return text('sent'); }));
  }

  if (on.files) {
    t.push(tool('show_file', 'Show an image, PDF, video or any file to the owner inline in the chat.', { path: z.string(), caption: z.string().optional() }, async (a) => {
      const p = path.resolve(chat.cwd, a.path);
      if (!fs.existsSync(p)) return fail('file not found');
      bus.emit({ t: 'show', chatId: chat.id, path: p, caption: a.caption ?? null });
      const { insertMessage } = await import('./runs');
      insertMessage(chat.id, 'event', { kind: 'show', path: p, caption: a.caption ?? null });
      return text('shown');
    }));
  }

  if (on.secrets) {
    t.push(tool('request_secret', 'Ask the owner for a secret (API key, token) through a secure card. The value is written to the project .env (or Keel\'s secret store) and never shown to you.',
      { name: z.string().regex(/^[A-Z_][A-Z0-9_]*$/), reason: z.string(), target: z.enum(['env', 'store']).optional() }, async (a) => {
        const project = getProject(chat.project_id);
        const target = a.target ?? (project ? 'env' : 'store');
        const ok = await requestSecret({ chatId: chat.id, name: a.name, reason: a.reason, target, envPath: target === 'env' ? path.join(chat.cwd, '.env') : undefined });
        return ok ? text(target === 'env' ? `${a.name} saved to .env` : `${a.name} saved to Keel's secret store`) : fail('The owner declined.');
      }));
  }

  if (on.delegate) {
    prompt.push('Delegation: delegate_task starts a sub-chat (its own Claude session, optionally in its own git worktree) for an independent piece of work; check on it with delegate_status. Use it for parallelisable work, not for tiny steps.');
    t.push(tool('delegate_task', 'Start a sub-chat for an independent sub-task. Returns its id; its final report arrives as a message in this chat.', {
      title: z.string(), prompt: z.string(), model: z.string().optional(), worktree: z.boolean().optional().describe('own git worktree + branch (for code changes in parallel)'),
    }, async (a) => {
      const { delegate } = await import('./automation');
      const c = await delegate(chat, a);
      return text(`started sub-chat ${c.id.slice(0, 8)} "${c.title}"${c.worktree ? ` on branch ${c.branch}` : ''}`);
    }));
    t.push(tool('delegate_status', 'Status of this chat\'s sub-chats.', {}, async () => {
      const { subStatus } = await import('./automation');
      return text(subStatus(chat.id));
    }));
  }

  if (on.board && chat.project_id) {
    prompt.push('Board: this project has a task board (board_list / board_update / board_add). When you work on a board task, move it to review when done.');
    t.push(tool('board_list', 'List the project task board.', { status: z.string().optional() }, async (a) => {
      const { listBoard, formatBoard } = await import('./board');
      return text(formatBoard(listBoard(chat.project_id!).filter((x) => !a.status || x.status === a.status)));
    }));
    t.push(tool('board_add', 'Add tasks to the project board.', {
      tasks: z.array(z.object({ title: z.string(), description: z.string().optional(), details: z.string().optional(), priority: z.enum(['high', 'medium', 'low']).optional(), deps: z.array(z.number()).optional() })),
    }, async (a) => {
      const { addBoardTasks } = await import('./board');
      const r = addBoardTasks(chat.project_id!, a.tasks);
      return text(`added ${r.map((x) => `#${x.num}`).join(', ')}`);
    }));
    t.push(tool('board_update', 'Update a board task by number.', {
      num: z.number(), status: z.enum(['backlog', 'ready', 'running', 'review', 'done']).optional(), title: z.string().optional(), details: z.string().optional(),
    }, async (a) => {
      const { updateBoardByNum } = await import('./board');
      return updateBoardByNum(chat.project_id!, a.num, a) ? text('updated') : fail('no such task');
    }));
  }

  if (on.schedule) {
    t.push(tool('schedule_prompt', 'Run a prompt later or on a repeat (every: "30m", "2h", "1d", "daily 09:00", "mon 08:00", or a one-off ISO time).', {
      name: z.string(), prompt: z.string(), every: z.string(), reuse_chat: z.boolean().optional(),
    }, async (a) => {
      const { createSchedule } = await import('./schedules');
      const s = createSchedule({ name: a.name, prompt: a.prompt, every: a.every, project_id: chat.project_id, model: chat.model, reuse_chat: a.reuse_chat ? 1 : 0 });
      return text(`scheduled "${s.name}" next at ${new Date(s.next_at!).toISOString()}`);
    }));
  }

  const agents: Record<string, AgentDefinition> = {
    reviewer: {
      description: 'Reviews a diff or set of changes for bugs, regressions and missed edge cases. Use after making non-trivial changes.',
      prompt: 'You are a strict code reviewer. Read the changed code and its callers. Report only real problems (bugs, broken behaviour, security issues, missing error handling) with file:line and a concrete fix. No style nits.',
      tools: ['Read', 'Grep', 'Glob', 'Bash'],
    },
    tester: {
      description: 'Runs the project\'s tests/linters/type-checks and reports failures with root causes.',
      prompt: 'Find and run the project\'s test, lint and type-check commands. Report each failure with the root cause and the smallest fix.',
      tools: ['Read', 'Grep', 'Glob', 'Bash'],
    },
  };

  return {
    mcpServers: (t.length ? { keel: createSdkMcpServer({ name: 'keel', version: '1.0.0', tools: t }) } : {}) as Record<string, McpServerConfig>,
    agents,
    prompt: prompt.join('\n'),
  };
}
