import fs from 'node:fs';
import path from 'node:path';
import type { ServerWebSocket } from 'bun';
import { config } from './config';
import { bus, type WsData } from './bus';
import { authenticate } from './auth';
import { api } from './api';
import { runs } from './runs';
import { pendingSecrets } from './secrets';
import { handleHook } from './webhooks';
import { attach, detach, input } from './terminals';
import { startTicker } from './schedules';
import { getChat } from './db';
import { initMemory } from './memory';
import { startModelRefresh } from './models';
import { startPlanUsage, touchPlanUsage } from './planusage';
import { startUpdateChecks } from './updater';
import { getBoardTask, updateBoard } from './board';
import './automation';
import './workflows';
import './mergequeue';

// Board task chats: when the agent stops while the task is still "running", move it to review.
runs.onTurn((run) => {
  const c = getChat(run.chat.id);
  if (!c?.task_id) return;
  const t = getBoardTask(c.task_id);
  if (t?.status === 'running' && !run.active) updateBoard(t.id, { status: 'review' });
});

startTicker();
startModelRefresh();
startPlanUsage();
startUpdateChecks();
runs.onTurn((run) => { if (!run.busy) touchPlanUsage(20_000); });
void initMemory();

const webRoot = path.resolve(config.webDist);
const indexHtml = () => Bun.file(path.join(webRoot, 'index.html'));

function staticFile(pathname: string) {
  const p = path.join(webRoot, path.normalize(pathname).replace(/^(\.\.[/\\])+/, ''));
  if (!p.startsWith(webRoot)) return null;
  if (fs.existsSync(p) && fs.statSync(p).isFile()) {
    const immutable = pathname.startsWith('/assets/');
    return new Response(Bun.file(p), { headers: { 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' } });
  }
  return null;
}

const server = Bun.serve<WsData>({
  port: config.port,
  hostname: config.host,
  idleTimeout: 120,
  async fetch(req, srv) {
    const url = new URL(req.url);
    const ip = req.headers.get('cf-connecting-ip') ?? srv.requestIP(req)?.address;

    if (url.pathname.startsWith('/hook/')) return handleHook(url.pathname.slice(6), req);
    if (url.pathname === '/healthz') return new Response('ok');

    const needsAuth = url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws');
    if (needsAuth) {
      const a = await authenticate(req, ip);
      const open = url.pathname === '/api/login' || url.pathname === '/api/session';
      if (url.pathname === '/api/session') return Response.json({ ok: a.ok, needPassword: !!a.needPassword, via: a.via ?? null, email: a.email ?? null, version: config.version });
      if (!a.ok && !open) return Response.json({ error: 'unauthorized', needPassword: !!a.needPassword }, { status: 401 });

      if (url.pathname === '/ws') return srv.upgrade(req, { data: { kind: 'events' } }) ? undefined : new Response('upgrade failed', { status: 400 });
      const tm = url.pathname.match(/^\/ws\/term\/([\w-]+)$/);
      if (tm) return srv.upgrade(req, { data: { kind: 'term', id: tm[1]! } }) ? undefined : new Response('upgrade failed', { status: 400 });

      const sub = new URL(req.url); sub.pathname = url.pathname.slice(4);
      return api.fetch(new Request(sub, req));
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('not found', { status: 404 });
    const f = staticFile(url.pathname);
    if (f) return f;
    if (!fs.existsSync(path.join(webRoot, 'index.html'))) return new Response('Keel server is running. Build the web app: bun run build', { status: 200 });
    return new Response(indexHtml(), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' } });
  },
  websocket: {
    idleTimeout: 0,
    sendPings: true,
    open(ws: ServerWebSocket<WsData>) {
      if (ws.data.kind === 'events') {
        bus.add(ws);
        ws.send(JSON.stringify({ t: 'hello', runs: runs.states(), secrets: pendingSecrets(), version: config.version }));
        touchPlanUsage();
      } else attach(ws, ws.data.id);
    },
    message(ws: ServerWebSocket<WsData>, msg) {
      if (ws.data.kind === 'term') input(ws.data.id, typeof msg === 'string' ? msg : new TextDecoder().decode(msg));
      else if (msg === 'ping') ws.send('{"t":"pong"}');
    },
    close(ws: ServerWebSocket<WsData>) {
      if (ws.data.kind === 'events') bus.remove(ws);
      else detach(ws, ws.data.id);
    },
  },
});

console.log(`keel ${config.version} on http://${server.hostname}:${server.port}`);

const shutdown = () => { for (const r of runs.runs.values()) r.close(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
