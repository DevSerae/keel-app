import { kvGet, kvSet } from './db';
import { bus } from './bus';
import { withCli } from './cliprobe';

// Claude plan usage (the numbers behind Claude Code's /usage): 5-hour and weekly windows.
// Polled from a short-lived CLI process while a browser is open, refreshed after each turn,
// and nudged live by the rate_limit_event that Claude Code emits during runs.

export type UsageWindow = { key: string; label: string; pct: number | null; resetsAt: number | null; limited?: boolean };
export type PlanUsage = {
  plan: string | null;
  /** False for API-key logins, where plan limits don't apply. */
  available: boolean;
  windows: UsageWindow[];
  extra: { enabled: boolean; used: number | null; limit: number | null; currency: string | null } | null;
  at: number;
  error?: string;
};

const KEY = 'plan:usage';
const POLL_MS = 2 * 60_000;

type Raw = { utilization: number | null; utilization_precise?: number | null; resets_at: string | null } | null | undefined;
const win = (key: string, label: string, r: Raw): UsageWindow | null =>
  r ? { key, label, pct: r.utilization_precise ?? r.utilization, resetsAt: r.resets_at ? Date.parse(r.resets_at) : null } : null;

function normalize(r: any): PlanUsage {
  const rl = r?.rate_limits ?? null;
  const windows = [
    win('session', '5-hour', rl?.five_hour),
    win('week', 'Weekly', rl?.seven_day),
    win('week_opus', 'Weekly · Opus', rl?.seven_day_opus),
    win('week_sonnet', 'Weekly · Sonnet', rl?.seven_day_sonnet),
    ...((rl?.model_scoped ?? []) as any[]).map((m, i) => win(`week_m${i}`, `Weekly · ${m.display_name}`, m)),
  ].filter((w): w is UsageWindow => !!w && w.pct != null);
  const x = rl?.extra_usage;
  return {
    plan: r?.subscription_type ?? null,
    available: !!r?.rate_limits_available,
    windows,
    extra: x ? { enabled: !!x.is_enabled, used: x.used_credits ?? null, limit: x.monthly_limit ?? null, currency: x.currency ?? null } : null,
    at: Date.now(),
  };
}

export const getPlanUsage = () => kvGet<PlanUsage>(KEY) ?? null;

function store(next: PlanUsage) {
  const prev = getPlanUsage();
  kvSet(KEY, next);
  const strip = (u: PlanUsage | null) => JSON.stringify(u && { ...u, at: 0 });
  if (strip(prev) !== strip(next)) bus.emit({ t: 'plan_usage', usage: next });
}

let inflight: Promise<PlanUsage | null> | null = null;
export function refreshPlanUsage(): Promise<PlanUsage | null> {
  return (inflight ??= (async () => {
    try {
      const r = await withCli((q) => (q as any).usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }));
      const next = normalize(r);
      store(next);
      return next;
    } catch (e) {
      const prev = getPlanUsage();
      // Keep the last numbers; just mark them as possibly stale.
      if (prev) store({ ...prev, error: e instanceof Error ? e.message : String(e) });
      return prev;
    } finally { inflight = null; }
  })());
}

/** Refresh if older than `maxAgeMs` (used when a tab connects and after turns). */
export function touchPlanUsage(maxAgeMs = 60_000) {
  const u = getPlanUsage();
  if (!u || Date.now() - u.at > maxAgeMs) void refreshPlanUsage();
}

/** Live patch from a run's rate_limit_event (utilization 0–1, resetsAt in seconds). */
export function applyRateLimitEvent(info: any) {
  const prev = getPlanUsage();
  if (!prev) { touchPlanUsage(0); return; }
  const uw = info?.unifiedWindows ?? {};
  const map: Record<string, string> = { five_hour: 'session', seven_day: 'week', seven_day_opus: 'week_opus', seven_day_sonnet: 'week_sonnet' };
  const windows = prev.windows.map((w) => {
    const src = Object.entries(map).find(([, k]) => k === w.key)?.[0];
    const e = src ? uw[src] : null;
    const limited = info?.status === 'rejected' && map[info?.rateLimitType] === w.key ? true : undefined;
    if (!e || typeof e.utilization !== 'number') return limited ? { ...w, limited } : w;
    // The event carries whole-percent precision; don't overwrite a finer value that rounds to the same.
    const pct = Math.abs((w.pct ?? -1) - e.utilization * 100) < 1 ? w.pct : e.utilization * 100;
    return { ...w, pct, resetsAt: e.resetsAt ? e.resetsAt * (e.resetsAt < 1e12 ? 1000 : 1) : w.resetsAt, ...(limited ? { limited } : {}) };
  });
  store({ ...prev, windows, at: Date.now(), error: undefined });
}

export function startPlanUsage() {
  setTimeout(() => touchPlanUsage(0), 5_000);
  setInterval(() => { if (bus.count > 0) touchPlanUsage(POLL_MS - 5_000); }, POLL_MS).unref?.();
}
