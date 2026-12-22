import type { ServerWebSocket, Subprocess } from 'bun';
import { uid, now } from './db';
import type { WsData } from './bus';

// PTY terminals via Bun's built-in terminal support. Survive tab reloads; scrollback is replayed on attach.

type Term = { id: string; title: string; cwd: string; proc: Subprocess; buf: string; clients: Set<ServerWebSocket<WsData>>; started: number; cols: number; rows: number; chatId: string | null };
const terms = new Map<string, Term>();
const MAX = 256 * 1024;

export function openTerminal(cwd: string, o: { cols?: number; rows?: number; chatId?: string | null; command?: string } = {}) {
  const id = uid();
  const cols = o.cols ?? 120, rows = o.rows ?? 32;
  const t: Term = { id, title: o.command ? o.command.slice(0, 40) : cwd.split('/').pop() || cwd, cwd, buf: '', clients: new Set(), started: now(), cols, rows, chatId: o.chatId ?? null, proc: null as any };
  const shell = process.env.SHELL || 'bash';
  t.proc = Bun.spawn(o.command ? [shell, '-lc', o.command] : [shell, '-l'], {
    cwd, env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' } as Record<string, string>,
    terminal: {
      cols, rows,
      data(_term: unknown, d: Uint8Array) {
        const s = new TextDecoder().decode(d);
        t.buf = (t.buf + s).slice(-MAX);
        for (const c of t.clients) c.send(s);
      },
    },
  } as any);
  void t.proc.exited.then(() => {
    for (const c of t.clients) { c.send('\r\n\x1b[2m[process exited]\x1b[0m\r\n'); c.close(); }
    terms.delete(id);
  });
  terms.set(id, t);
  return view(t);
}
const view = (t: Term) => ({ id: t.id, title: t.title, cwd: t.cwd, started: t.started, chatId: t.chatId });
export const listTerminals = () => [...terms.values()].map(view);
export function closeTerminal(id: string) { terms.get(id)?.proc.kill(); terms.delete(id); }

export function attach(ws: ServerWebSocket<WsData>, id: string) {
  const t = terms.get(id);
  if (!t) { ws.close(4404, 'no such terminal'); return; }
  t.clients.add(ws);
  if (t.buf) ws.send(t.buf);
}
export function detach(ws: ServerWebSocket<WsData>, id: string) { terms.get(id)?.clients.delete(ws); }
export function input(id: string, msg: string) {
  const t = terms.get(id);
  if (!t) return;
  if (msg.startsWith('\x00{')) {
    try { const r = JSON.parse(msg.slice(1)); if (r.resize) { t.cols = r.cols; t.rows = r.rows; (t.proc as any).terminal?.resize(r.cols, r.rows); } } catch { /* ignore */ }
    return;
  }
  (t.proc as any).terminal?.write(msg);
}
