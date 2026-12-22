import fs from 'node:fs';
import path from 'node:path';
import type { Subprocess } from 'bun';
import { bus } from './bus';
import { now, uid } from './db';

// .keel/actions.json in a project:
// { "setup": "bun install", "dev": "bun run dev", "cleanup": "...", "gates": { "test": "bun test", "lint": "...", "typecheck": "..." },
//   "actions": [{ "name": "Build", "command": "bun run build" }] }

export type Actions = { setup?: string; dev?: string; cleanup?: string; gates?: Record<string, string>; actions?: { name: string; command: string }[] };

export function loadActions(projectPath: string): Actions {
  for (const f of ['.keel/actions.json']) {
    try { return JSON.parse(fs.readFileSync(path.join(projectPath, f), 'utf8')); } catch { /* next */ }
  }
  return detectActions(projectPath);
}
export function saveActions(projectPath: string, a: Actions) {
  fs.mkdirSync(path.join(projectPath, '.keel'), { recursive: true });
  fs.writeFileSync(path.join(projectPath, '.keel/actions.json'), JSON.stringify(a, null, 2) + '\n');
}

/** Sensible defaults from package.json / Makefile / Cargo / pyproject when there's no actions.json. */
export function detectActions(p: string): Actions {
  const a: Actions = { gates: {}, actions: [] };
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(p, 'package.json'), 'utf8'));
    const pm = fs.existsSync(path.join(p, 'bun.lock')) || fs.existsSync(path.join(p, 'bun.lockb')) ? 'bun' : fs.existsSync(path.join(p, 'pnpm-lock.yaml')) ? 'pnpm' : fs.existsSync(path.join(p, 'yarn.lock')) ? 'yarn' : 'npm';
    a.setup = `${pm} install`;
    const s = pkg.scripts ?? {};
    if (s.dev) a.dev = `${pm} run dev`; else if (s.start) a.dev = `${pm} run start`;
    if (s.test) a.gates!.test = `${pm} run test`;
    if (s.lint) a.gates!.lint = `${pm} run lint`;
    if (s.typecheck) a.gates!.typecheck = `${pm} run typecheck`;
    if (s.build) a.actions!.push({ name: 'Build', command: `${pm} run build` });
  } catch { /* not node */ }
  if (fs.existsSync(path.join(p, 'Cargo.toml'))) { a.gates!.test ??= 'cargo test'; a.gates!.lint ??= 'cargo clippy -- -D warnings'; a.actions!.push({ name: 'Build', command: 'cargo build' }); }
  if (fs.existsSync(path.join(p, 'pyproject.toml'))) { a.gates!.test ??= 'pytest -q'; }
  if (fs.existsSync(path.join(p, 'go.mod'))) { a.gates!.test ??= 'go test ./...'; a.gates!.lint ??= 'go vet ./...'; }
  return a;
}

// ---- dev servers ----
type Dev = { id: string; cwd: string; command: string; proc: Subprocess; log: string; port: number | null; started: number; chatId: string | null };
const devs = new Map<string, Dev>();
const PORT_RE = /(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::\]):(\d{2,5})/;

export function startDev(cwd: string, command: string, chatId: string | null) {
  for (const d of devs.values()) if (d.cwd === cwd) stopDev(d.id);
  const id = uid();
  const proc = Bun.spawn(['bash', '-lc', command], { cwd, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, FORCE_COLOR: '0', BROWSER: 'none' } });
  const d: Dev = { id, cwd, command, proc, log: '', port: null, started: now(), chatId };
  devs.set(id, d);
  const read = async (s: ReadableStream<Uint8Array>) => {
    const dec = new TextDecoder();
    for await (const chunk of s) {
      const t = dec.decode(chunk);
      d.log = (d.log + t).slice(-100_000);
      if (!d.port) { const m = t.replace(/\x1b\[[0-9;]*m/g, '').match(PORT_RE); if (m) { d.port = Number(m[1]); bus.emit({ t: 'dev', dev: view(d) }); } }
      bus.emit({ t: 'dev_log', id, data: t });
    }
  };
  void read(proc.stdout as ReadableStream<Uint8Array>); void read(proc.stderr as ReadableStream<Uint8Array>);
  void proc.exited.then(() => { devs.delete(id); bus.emit({ t: 'dev_exit', id }); });
  bus.emit({ t: 'dev', dev: view(d) });
  return view(d);
}
export function stopDev(id: string) { const d = devs.get(id); if (d) { d.proc.kill(); devs.delete(id); bus.emit({ t: 'dev_exit', id }); } }
const view = (d: Dev) => ({ id: d.id, cwd: d.cwd, command: d.command, port: d.port, started: d.started, chatId: d.chatId, running: true });
export const listDevs = () => [...devs.values()].map((d) => ({ ...view(d), log: d.log.slice(-20_000) }));
export const devPorts = () => new Set([...devs.values()].map((d) => d.port).filter(Boolean) as number[]);

// ---- gates ----
export async function runGates(projectPath: string, cwd: string, only?: string[]) {
  const { shell } = await import('./sh');
  const gates = loadActions(projectPath).gates ?? {};
  const results: { name: string; ok: boolean; out: string; ms: number }[] = [];
  for (const [name, cmd] of Object.entries(gates)) {
    if (only && !only.includes(name)) continue;
    const t = now();
    const r = await shell(cmd, { cwd, timeout: 900_000 });
    results.push({ name, ok: r.code === 0, out: (r.out + r.err).slice(-8000), ms: now() - t });
  }
  return results;
}
