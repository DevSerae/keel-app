import type { ModelInfo } from '@anthropic-ai/claude-agent-sdk';
import { withCli } from './cliprobe';
import { kvGet, kvSet } from './db';
import { bus } from './bus';

// The model list comes from the Claude Code CLI itself (`supportedModels()`), so it changes as soon as
// the CLI knows a new model. No API call or API key is involved: the CLI answers from its own catalog.

export type Model = {
  value: string;
  displayName: string;
  description?: string;
  /** Alias (opus/sonnet/haiku/fable): the CLI resolves it to the newest model of that family. */
  alias?: boolean;
  /** Concrete model id an alias currently points at. */
  resolved?: string;
  /** Older model the CLI lists under "more models". */
  legacy?: boolean;
  supportsEffort?: boolean;
  supportedEffortLevels?: string[];
};

/** Used only until the first successful refresh (e.g. a fresh install with the CLI unreachable). */
export const FALLBACK_MODELS: Model[] = [
  { value: 'opus', displayName: 'Latest Opus', alias: true },
  { value: 'sonnet', displayName: 'Latest Sonnet', alias: true },
  { value: 'haiku', displayName: 'Latest Haiku', alias: true },
  { value: 'claude-opus-5-6', displayName: 'Opus 5.6', description: 'For complex work and everyday tasks' },
  { value: 'claude-sonnet-5-6', displayName: 'Sonnet 5.6', description: 'Most efficient for simpler tasks' },
  { value: 'claude-haiku-5-5', displayName: 'Haiku 5.5', description: 'Fastest for quick answers' },
  { value: 'claude-fable-5-2', displayName: 'Fable 5.2', description: 'For your toughest challenges' },
  { value: 'claude-opus-5-5', displayName: 'Opus 5.5', legacy: true },
  { value: 'claude-sonnet-5-5', displayName: 'Sonnet 5.5', legacy: true },
];

const ALIASES = ['opus', 'sonnet', 'haiku', 'fable'];
const REFRESH_MS = 6 * 3600_000;

/** Turn the CLI's list into: aliases first, then current concrete models, then older ones. */
export function normalize(list: ModelInfo[]): Model[] {
  const caps = (m: ModelInfo) => ({ supportsEffort: m.supportsEffort, supportedEffortLevels: m.supportedEffortLevels });
  const aliases: Model[] = [];
  const current = new Map<string, Model>();
  const legacy = new Map<string, Model>();
  for (const m of list) {
    const id = m.resolvedModel ?? m.value;
    if (ALIASES.includes(m.value)) {
      const family = m.value[0]!.toUpperCase() + m.value.slice(1);
      aliases.push({ value: m.value, displayName: `Latest ${family}`, description: m.displayName, alias: true, resolved: id, ...caps(m) });
      if (!current.has(id)) current.set(id, { value: id, displayName: m.displayName, description: m.description, ...caps(m) });
    } else if (m.value !== 'default' && /^claude-/.test(id) && !current.has(id) && !legacy.has(id)) {
      legacy.set(id, { value: id, displayName: m.displayName, description: m.description, legacy: true, ...caps(m) });
    }
  }
  return [...aliases, ...current.values(), ...legacy.values()];
}

let inflight: Promise<Model[]> | null = null;

export function getModels(): Model[] {
  return kvGet<Model[]>('models:v2') ?? FALLBACK_MODELS;
}

/** Refresh from the CLI; keeps the last good list on failure. Broadcasts when the list changed. */
export function refreshModels(): Promise<Model[]> {
  return (inflight ??= (async () => {
    try {
      const next = normalize(await withCli((q) => q.supportedModels()));
      if (!next.length) return getModels();
      const prev = kvGet<Model[]>('models:v2');
      kvSet('models:v2', next);
      kvSet('models:checked', Date.now());
      if (JSON.stringify(prev) !== JSON.stringify(next)) bus.emit({ t: 'models', models: next });
      return next;
    } catch (e) {
      console.error('[models] refresh failed:', e instanceof Error ? e.message : e);
      return getModels();
    } finally { inflight = null; }
  })());
}

/** Concrete id for an alias (so a chat stays on the model it started with); ids pass through. */
export function resolveModel(m: string): string {
  return getModels().find((x) => x.alias && x.value === m)?.resolved ?? m;
}

export function startModelRefresh() {
  setTimeout(() => void refreshModels(), 3_000);
  setInterval(() => void refreshModels(), REFRESH_MS).unref?.();
}
