import fs from 'node:fs';
import path from 'node:path';
import { config } from './config';
import { kvGet, kvSet } from './db';
import { bus } from './bus';
import { run } from './sh';
import { notify } from './notifications';

// Self-updater: checks the GitHub repo's latest release (or highest v* tag), and can apply it to this
// install: fetch the tag → checkout → bun install → build → exit so systemd restarts Keel.
// A failed install/build rolls back to the commit it started from.

/** owner/name of the repo to follow. Override with KEEL_UPDATE_REPO; KEEL_UPDATES=off disables checks. */
export const UPDATE_REPO = process.env.KEEL_UPDATE_REPO || 'DevSerae/keel-app';
const ENABLED = (process.env.KEEL_UPDATES ?? 'on') !== 'off';
/** Overridable for tests / mirrors. */
const API = (process.env.KEEL_UPDATE_API || 'https://api.github.com').replace(/\/$/, '');
const GIT = (process.env.KEEL_UPDATE_GIT || 'https://github.com').replace(/\/$/, '');
const ROOT = path.resolve(import.meta.dir, '../..');
const CHECK_MS = 6 * 3600_000;
/** systemd sets INVOCATION_ID for services; with Restart=on-failure a non-zero exit brings Keel back. */
const SUPERVISED = !!process.env.INVOCATION_ID || process.env.KEEL_SUPERVISED === '1';

export type UpdateStatus = {
  enabled: boolean;
  repo: string;
  current: string;
  latest: string | null;
  available: boolean;
  notes: string | null;
  url: string | null;
  publishedAt: string | null;
  checkedAt: number | null;
  error: string | null;
  /** idle | checking | applying | restarting | failed | done-restart-manually */
  state: string;
  log: string[];
  canApply: { ok: boolean; reason?: string };
};

const parse = (v: string) => (v.replace(/^v/, '').match(/^(\d+)\.(\d+)\.(\d+)/) ?? []).slice(1).map(Number);
export function newer(a: string, b: string) {
  const x = parse(a), y = parse(b);
  if (x.length !== 3 || y.length !== 3) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  return false;
}

let st: UpdateStatus = {
  enabled: ENABLED, repo: UPDATE_REPO, current: config.version, latest: null, available: false, notes: null, url: null,
  publishedAt: null, checkedAt: null, error: null, state: 'idle', log: [], canApply: { ok: false },
  ...(kvGet<Partial<UpdateStatus>>('update:status') ?? {}),
};
// fresh process: never resume a stale in-flight state, and re-derive what depends on this build
st = { ...st, current: config.version, repo: UPDATE_REPO, enabled: ENABLED, available: !!st.latest && newer(st.latest, config.version), state: st.state === 'failed' ? 'failed' : 'idle' };

function emit(p: Partial<UpdateStatus>) {
  st = { ...st, ...p };
  kvSet('update:status', { ...st, log: st.log.slice(-200) });
  bus.emit({ t: 'update', status: st });
}
const log = (line: string) => { st.log = [...st.log, `${new Date().toISOString().slice(11, 19)} ${line}`].slice(-200); emit({}); };

export const getUpdateStatus = () => st;

const gh = (p: string) => fetch(`${API}/repos/${UPDATE_REPO}${p}`, {
  headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'keel-updater', 'X-GitHub-Api-Version': '2022-11-28' },
  signal: AbortSignal.timeout(15_000),
});

async function canApply(): Promise<UpdateStatus['canApply']> {
  if (!fs.existsSync(path.join(ROOT, '.git'))) return { ok: false, reason: 'This install is not a git checkout, so it can’t update itself. Download the release instead.' };
  const g = await run(['git', 'status', '--porcelain', '--untracked-files=no'], { cwd: ROOT });
  if (g.code !== 0) return { ok: false, reason: 'git is not available here.' };
  const dirty = g.out.split('\n').filter(Boolean).map((l) => l.slice(3)).filter((f) => f !== 'bun.lock');
  if (dirty.length) return { ok: false, reason: `Local changes in ${dirty.slice(0, 5).join(', ')}${dirty.length > 5 ? '…' : ''}. Commit or discard them first.` };
  if (!SUPERVISED) return { ok: true, reason: 'Keel isn’t running under systemd, so restart it yourself after the update.' };
  return { ok: true };
}

export async function checkForUpdate(): Promise<UpdateStatus> {
  if (!ENABLED) { emit({ error: 'Update checks are off (KEEL_UPDATES=off).' }); return st; }
  if (st.state === 'applying' || st.state === 'restarting') return st;
  emit({ state: 'checking' });
  try {
    let latest: string | null = null, notes: string | null = null, url: string | null = null, publishedAt: string | null = null;
    const r = await gh('/releases/latest');
    if (r.ok) {
      const j = await r.json() as any;
      latest = j.tag_name; notes = j.body || null; url = j.html_url; publishedAt = j.published_at;
    } else if (r.status === 404) {
      const t = await gh('/tags?per_page=50');
      if (!t.ok) throw new Error(`GitHub answered ${t.status} for ${UPDATE_REPO}`);
      const tags = ((await t.json()) as { name: string }[]).map((x) => x.name).filter((n) => parse(n).length === 3);
      latest = tags.sort((a, b) => (newer(a, b) ? -1 : newer(b, a) ? 1 : 0))[0] ?? null;
      url = latest ? `https://github.com/${UPDATE_REPO}/releases/tag/${latest}` : null;
    } else throw new Error(`GitHub answered ${r.status} for ${UPDATE_REPO}`);
    const available = !!latest && newer(latest, config.version);
    emit({ latest, notes, url, publishedAt, available, checkedAt: Date.now(), error: null, state: st.state === 'failed' ? 'failed' : 'idle', canApply: await canApply() });
    if (available && kvGet('update:notified') !== latest) {
      kvSet('update:notified', latest);
      notify({ title: `Keel ${latest} is available`, body: `You have ${config.version}. Settings → Updates to install it.`, level: 'info' });
    }
  } catch (e) {
    emit({ error: e instanceof Error ? e.message : String(e), checkedAt: Date.now(), state: 'idle' });
  }
  return st;
}

async function step(label: string, cmd: string[], timeout = 300_000) {
  log(`$ ${label}`);
  const r = await run(cmd, { cwd: ROOT, timeout, env: { CI: '1' } });
  const tail = (r.err || r.out).trim().split('\n').slice(-6);
  for (const l of tail) if (l.trim()) log(`  ${l.slice(0, 200)}`);
  if (r.code !== 0) throw new Error(`${label} failed (exit ${r.code})`);
  return r.out.trim();
}

export async function applyUpdate(busyChats: number): Promise<UpdateStatus> {
  if (st.state === 'applying' || st.state === 'restarting') return st;
  if (!st.latest || !st.available) throw new Error('No update to install. Check for updates first.');
  const ca = await canApply();
  if (!ca.ok) throw new Error(ca.reason);
  const tag = st.latest;
  if (!/^v?\d+\.\d+\.\d+[\w.-]*$/.test(tag)) throw new Error(`Refusing odd tag name ${tag}`);
  const bun = process.execPath;
  emit({ state: 'applying', log: [], error: null });
  log(`Updating ${config.version} → ${tag} from ${UPDATE_REPO}${busyChats ? ` (${busyChats} running chat(s) will be stopped by the restart)` : ''}`);
  const prev = (await run(['git', 'rev-parse', 'HEAD'], { cwd: ROOT })).out.trim();
  const branch = (await run(['git', 'symbolic-ref', '-q', '--short', 'HEAD'], { cwd: ROOT })).out.trim();
  try {
    await run(['git', 'checkout', '--', 'bun.lock'], { cwd: ROOT });
    await step(`git fetch ${tag}`, ['git', 'fetch', '--force', '--no-tags', `${GIT}/${UPDATE_REPO}.git`, `+refs/tags/${tag}:refs/tags/${tag}`], 180_000);
    await step(`git checkout ${tag}`, ['git', '-c', 'advice.detachedHead=false', 'checkout', '--detach', `refs/tags/${tag}`]);
    await step('bun install', [bun, 'install'], 600_000);
    await step('bun run build', [bun, 'run', 'build'], 600_000);
    if (!fs.existsSync(path.join(ROOT, 'web/dist/index.html'))) throw new Error('build produced no web/dist/index.html');
  } catch (e) {
    log(`✗ ${e instanceof Error ? e.message : e}. Rolling back to ${prev.slice(0, 8)}…`);
    try {
      await run(['git', 'checkout', '--', 'bun.lock'], { cwd: ROOT });
      await step('git checkout (rollback)', ['git', '-c', 'advice.detachedHead=false', 'checkout', '--force', branch || prev]);
      await step('bun install (rollback)', [bun, 'install'], 600_000);
      await step('bun run build (rollback)', [bun, 'run', 'build'], 600_000);
      log('Rolled back. Keel is unchanged.');
    } catch (r) { log(`✗ Rollback problem: ${r instanceof Error ? r.message : r}. Check ${ROOT} by hand.`); }
    emit({ state: 'failed', error: e instanceof Error ? e.message : String(e) });
    return st;
  }
  if (!SUPERVISED) {
    log(`✓ Installed ${tag}. Restart Keel to run it.`);
    emit({ state: 'done-restart-manually' });
    return st;
  }
  log(`✓ Installed ${tag}. Restarting…`);
  emit({ state: 'restarting' });
  // non-zero exit: systemd's Restart=on-failure starts the new version
  setTimeout(() => process.exit(75), 1500);
  return st;
}

export function startUpdateChecks() {
  if (!ENABLED) return;
  setTimeout(() => void checkForUpdate(), 20_000);
  setInterval(() => void checkForUpdate(), CHECK_MS).unref?.();
}
