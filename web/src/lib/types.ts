export type Chat = {
  id: string; project_id: string | null; parent_id: string | null; group_id: string | null; kind: string; title: string; cwd: string;
  branch: string | null; base_branch: string | null; worktree: number; session_id: string | null; model: string | null; effort: string | null; mode: string;
  pinned: number; snoozed_until: number | null; settled: number; archived: number; compare_id: string | null; task_id: string | null;
  goal: string | null; goal_runs: number; cost_usd: number; budget_usd: number | null; last_error: string | null; unread: number; created: number; updated: number;
};
export type Project = { id: string; name: string; path: string; color: string | null; created: number; opened: number; settings: string | null };
export type Group = { id: string; name: string; color: string | null; sort: number };
export type Msg = { id: number; chat_id: string; uuid: string | null; type: 'prompt' | 'assistant' | 'user' | 'result' | 'event'; data: any; at: number };
export type Pending = { id: string; kind: 'permission' | 'question' | 'plan'; toolName: string; input: any; title?: string; description?: string; suggestions?: any[]; at: number };
export type Queued = { id: string; text: string; images?: unknown[]; at: number };
export type RunStatus = 'idle' | 'running' | 'waiting' | 'limited';
export type AgentTask = {
  id: string; toolUseId: string | null; description: string; kind: string; agentType: string | null;
  background: boolean; status: 'running' | 'completed' | 'failed' | 'stopped'; started: number; ended: number | null;
  toolUses: number; tokens: number; lastTool: string | null; summary: string | null; error: string | null; now: string | null;
};
export type RunView = { status: RunStatus; activity: string; since: number; queue: Queued[]; pending: Pending[]; partial?: { ev: any; parent: string | null }[]; resetAt: number | null; agents?: AgentTask[] };
export type Task = { id: string; chat_id: string; title: string; status: string; notes: string; sort: number; updated: number };
export type Notification = { id: string; title: string; body: string | null; chat_id: string | null; level: string; read: number; at: number };
export type SecretReq = { id: string; chatId: string; name: string; reason: string; target: 'env' | 'store'; envPath?: string; at: number };
/** From the Claude Code CLI. `alias` = opus/sonnet/haiku/fable, which always mean the newest model of that family (`resolved`). */
export type Model = { value: string; displayName: string; description?: string; alias?: boolean; resolved?: string; legacy?: boolean; supportsEffort?: boolean; supportedEffortLevels?: string[] };
export type UsageWindow = { key: string; label: string; pct: number | null; resetsAt: number | null; limited?: boolean };
export type PlanUsage = { plan: string | null; available: boolean; windows: UsageWindow[]; extra: { enabled: boolean; used: number | null; limit: number | null; currency: string | null } | null; at: number; error?: string };
export type UpdateStatus = { enabled: boolean; repo: string; current: string; latest: string | null; available: boolean; notes: string | null; url: string | null; publishedAt: string | null; checkedAt: number | null; error: string | null; state: string; log: string[]; canApply: { ok: boolean; reason?: string } };
export type Settings = {
  defaultModel: string; defaultEffort: string; defaultMode: string; utilityModel: string; reviewModel: string; projectsRoot: string;
  worktreeByDefault: boolean; idleCloseMin: number; goalMaxRuns: number; bigPasteKb: number;
  compaction: { auto: boolean; thresholdPct: number; idleCompactMin: number };
  budgets: { dailyUsd: number; chatUsd: number; warnPct: number };
  tools: Record<string, boolean>; memoryHints: boolean; appendSystemPrompt: string; customCss: string; sound: boolean;
  keybindings: Record<string, string>;
  /** color: preset name or "#rrggbb,#rrggbb"; text: custom initials/emoji ('' = from name); shape: circle | rounded | square. */
  profile: { name: string; avatar: string; color: string; text: string; shape: string };
};
export type FileDiff = { header: string[]; oldPath: string; newPath: string; hunks: Hunk[]; binary: boolean; isNew: boolean; isDeleted: boolean };
export type Hunk = { id: string; header: string; lines: string[]; oldStart: number; newStart: number };
export type BoardTask = { id: string; project_id: string; num: number; title: string; description: string | null; details: string | null; test_strategy: string | null; status: string; priority: string; deps: string; chat_id: string | null; spec_id: string | null; sort: number; created: number; updated: number };
