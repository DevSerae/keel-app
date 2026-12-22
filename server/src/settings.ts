import { kvGet, kvSet } from './db';
import { config } from './config';

export type Settings = {
  defaultModel: string;
  defaultEffort: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  defaultMode: PermissionModeName;
  /** Model for titles, commit messages, spec breakdown. */
  utilityModel: string;
  reviewModel: string;
  projectsRoot: string;
  worktreeByDefault: boolean;
  /** Minutes before an idle Claude process is closed (it resumes on the next message). */
  idleCloseMin: number;
  compaction: { auto: boolean; thresholdPct: number; idleCompactMin: number };
  budgets: { dailyUsd: number; chatUsd: number; warnPct: number };
  goalMaxRuns: number;
  bigPasteKb: number;
  tools: { memory: boolean; tasks: boolean; notify: boolean; secrets: boolean; delegate: boolean; board: boolean; schedule: boolean; files: boolean };
  memoryHints: boolean;
  appendSystemPrompt: string;
  customCss: string;
  keybindings: Record<string, string>;
  sound: boolean;
  /** Shown in the sidebar. avatar = small data URL ('' = initials on `color`). */
  profile: { name: string; avatar: string; color: string; text: string; shape: 'circle' | 'rounded' | 'square' };
};

export const DEFAULTS: Settings = {
  /** Aliases track the newest model of the family (resolved per chat when it starts). */
  defaultModel: 'opus',
  defaultEffort: 'high',
  defaultMode: 'default',
  utilityModel: 'haiku',
  reviewModel: 'opus',
  projectsRoot: config.defaultProjectsRoot,
  worktreeByDefault: false,
  idleCloseMin: 30,
  compaction: { auto: true, thresholdPct: 85, idleCompactMin: 0 },
  budgets: { dailyUsd: 0, chatUsd: 0, warnPct: 80 },
  goalMaxRuns: 12,
  bigPasteKb: 32,
  tools: { memory: true, tasks: true, notify: true, secrets: true, delegate: true, board: true, schedule: true, files: true },
  memoryHints: true,
  appendSystemPrompt: '',
  customCss: '',
  keybindings: {
    palette: 'mod+k', newChat: 'mod+shift+o', toggleSidebar: 'mod+b', toggleInspector: 'mod+i',
    terminal: 'ctrl+`', focusComposer: '/', review: 'mod+shift+r', board: 'mod+shift+b',
  },
  sound: true,
  profile: { name: 'Owner', avatar: '', color: 'violet', text: '', shape: 'circle' },
};

const merge = (a: any, b: any): any => {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return b ?? a;
  const out: any = { ...a };
  for (const k of Object.keys(b)) out[k] = a && typeof a[k] === 'object' && !Array.isArray(a[k]) ? merge(a[k], b[k]) : b[k];
  return out;
};

/** Claude Code's permission modes, in its own order (Shift+Tab cycle, then Don't Ask).
 *  'default' is what Claude Code calls Manual. */
export const PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions', 'dontAsk'] as const;
export type PermissionModeName = (typeof PERMISSION_MODES)[number];
export const isPermissionMode = (v: unknown): v is PermissionModeName => typeof v === 'string' && (PERMISSION_MODES as readonly string[]).includes(v);

let cache: Settings | null = null;
export function getSettings(): Settings {
  return (cache ??= merge(DEFAULTS, kvGet<Partial<Settings>>('settings') ?? {}));
}
export function saveSettings(p: Partial<Settings>) {
  if (p.defaultMode !== undefined && !isPermissionMode(p.defaultMode)) throw new Error('Unknown permission mode');
  const pr = p.profile;
  if (pr?.avatar && (pr.avatar.length > 400_000 || !/^data:image\/(png|jpeg|webp|gif);base64,/.test(pr.avatar))) throw new Error('Avatar must be an image under ~300 KB');
  if (pr?.text && [...pr.text].length > 3) throw new Error('Avatar text: up to 3 characters');
  if (pr?.shape && !['circle', 'rounded', 'square'].includes(pr.shape)) throw new Error('Unknown avatar shape');
  if (pr?.color && !/^([a-z]{2,12}|#[0-9a-fA-F]{6},#[0-9a-fA-F]{6})$/.test(pr.color)) throw new Error('Bad avatar colour');
  if (pr?.name && pr.name.length > 40) throw new Error('Name: up to 40 characters');
  const next = merge(getSettings(), p) as Settings;
  kvSet('settings', next);
  cache = next;
  return next;
}
