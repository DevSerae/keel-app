import fs from 'node:fs';
import { memoryHealth, memoryStore } from './memory';
import os from 'node:os';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { config, authConfigured } from './config';
import { run } from './sh';
import { chromiumPath } from './preview';
import { claudeEnv } from './runs';

type Check = { name: string; ok: boolean | null; detail: string };

async function claudeAccount(): Promise<Check> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 30_000);
  try {
    const q = query({ prompt: (async function* () { await new Promise((r) => setTimeout(r, 60_000)); })() as any, options: { abortController: ac, env: claudeEnv(), persistSession: false } as any });
    const info: any = await q.accountInfo();
    q.close();
    return { name: 'Claude login', ok: true, detail: [info?.email, info?.subscriptionType ?? info?.organization].filter(Boolean).join(' · ') || 'signed in' };
  } catch (e) {
    return { name: 'Claude login', ok: false, detail: `${e instanceof Error ? e.message : e}. Run \`claude\` once in a terminal and /login.` };
  } finally { clearTimeout(timer); }
}

export async function doctor() {
  const checks: Check[] = [];
  const v = async (name: string, cmd: string[], hint: string) => {
    const r = await run(cmd, { timeout: 10_000 }).catch(() => ({ code: 127, out: '', err: '' }));
    checks.push({ name, ok: r.code === 0, detail: r.code === 0 ? (r.out || r.err).trim().split('\n')[0]!.slice(0, 120) : hint });
  };
  checks.push({ name: 'Bun', ok: true, detail: Bun.version });
  await v('git', ['git', '--version'], 'git is required');
  await v('GitHub CLI', ['gh', 'auth', 'status'], 'install gh and run `gh auth login` for push/PR');
  await v('ripgrep', ['rg', '--version'], 'optional: faster code search');
  const chrome = chromiumPath();
  checks.push({ name: 'Chromium (previews)', ok: chrome ? true : null, detail: chrome ?? 'optional: install chromium for preview screenshots' });
  checks.push(await claudeAccount());
  checks.push({ name: 'Auth', ok: authConfigured() ? true : null, detail: authConfigured() ? [config.cfTeam && 'Cloudflare Access', config.password && 'password'].filter(Boolean).join(' + ') : 'none configured — only loopback requests are answered' });
  const st = fs.statfsSync(config.dataDir);
  const freeGb = (st.bavail * st.bsize) / 1e9;
  checks.push({ name: 'Disk (data dir)', ok: freeGb > 2, detail: `${freeGb.toFixed(1)} GB free at ${config.dataDir}` });
  const dbMb = fs.statSync(config.dbPath).size / 1e6;
  checks.push({ name: 'Database', ok: true, detail: `${dbMb.toFixed(1)} MB` });
  try {
    const m = await memoryHealth();
    checks.push({ name: 'Memory store', ok: true, detail: `${m.notes} notes in ${m.kind === 'postgres' ? `shared DB ${m.label}` : m.label}` });
  } catch (e) { checks.push({ name: 'Memory store', ok: false, detail: `${memoryStore().label}: ${(e as Error).message} (check Settings → General → Memory storage, or KEEL_MEMORY_DB)` }); }
  checks.push({ name: 'Memory', ok: os.freemem() > 256e6, detail: `${(os.freemem() / 1e9).toFixed(1)} GB free of ${(os.totalmem() / 1e9).toFixed(1)} GB` });
  return checks;
}
