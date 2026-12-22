import { useSyncExternalStore } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { api } from './api';
import type { Chat, Group, Model, Msg, Notification, PlanUsage, Project, UpdateStatus, RunView, SecretReq, Settings, Task } from './types';

export const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: 1 } } });

export type StreamBlock = { type: string; text: string; name?: string };
export type Stream = { msgId: string | null; blocks: StreamBlock[]; persisted: number };
export type Toast = { id: number; title: string; body?: string | null; level?: string; chatId?: string | null };
export type Inspector = 'overview' | 'changes' | 'files' | 'tasks' | 'context';

export type State = {
  phase: 'loading' | 'login' | 'ready' | 'error';
  error?: string;
  version: string;
  settings: Settings | null;
  projects: Project[];
  chats: Record<string, Chat>;
  groups: Group[];
  runs: Record<string, RunView>;
  secrets: SecretReq[];
  unread: number;
  models: Model[];
  planUsage: PlanUsage | null;
  update: UpdateStatus | null;
  /** How this browser is signed in (from /api/session). */
  identity: { via: string | null; email: string | null };
  today: number;
  init: any;
  home: string;
  msgs: Record<string, Msg[]>;
  more: Record<string, boolean>;
  tasks: Record<string, Task[]>;
  streams: Record<string, Stream>;
  conn: boolean;
  toasts: Toast[];
  ui: { sidebar: boolean; inspector: boolean; tab: Inspector; palette: boolean; terminal: boolean; projectId: string | null; newChat: boolean };
};

const ls = (k: string, d: any) => { try { const v = localStorage.getItem('keel:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } };
const narrow = () => window.matchMedia('(max-width: 900px)').matches;

let state: State = {
  phase: 'loading', version: '', settings: null, projects: [], chats: {}, groups: [], runs: {}, secrets: [], unread: 0, models: [], planUsage: null, update: null, identity: { via: null, email: null }, today: 0, init: null, home: '',
  msgs: {}, more: {}, tasks: {}, streams: {}, conn: false, toasts: [],
  ui: { sidebar: narrow() ? false : ls('sidebar', true), inspector: narrow() ? false : ls('inspector', true), tab: 'overview', palette: false, terminal: false, projectId: ls('project', null), newChat: false },
};
const subs = new Set<() => void>();
export const getState = () => state;
export function set(p: Partial<State> | ((s: State) => Partial<State>)) {
  state = { ...state, ...(typeof p === 'function' ? p(state) : p) };
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => { subs.add(f); return () => subs.delete(f); };
export function useStore<T>(sel: (s: State) => T): T { return useSyncExternalStore(subscribe, () => sel(state)); }
export function ui(p: Partial<State['ui']>) {
  set((s) => ({ ui: { ...s.ui, ...p } }));
  if ('sidebar' in p && !narrow()) localStorage.setItem('keel:sidebar', JSON.stringify(p.sidebar));
  if ('inspector' in p && !narrow()) localStorage.setItem('keel:inspector', JSON.stringify(p.inspector));
  if ('projectId' in p) localStorage.setItem('keel:project', JSON.stringify(p.projectId));
}

let toastId = 0;
export function toast(t: Omit<Toast, 'id'>, ms = 5000) {
  const id = ++toastId;
  set((s) => ({ toasts: [...s.toasts.slice(-4), { ...t, id }] }));
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })), ms);
}
export const toastError = (e: unknown) => toast({ title: 'Error', body: e instanceof Error ? e.message : String(e), level: 'error' }, 7000);

// ---------- boot ----------
export async function boot() {
  try {
    const sess = await api.get<{ ok: boolean; needPassword: boolean; via: string | null; email: string | null }>('/session');
    set({ identity: { via: sess.via ?? null, email: sess.email ?? null } });
    if (!sess.ok) { set({ phase: sess.needPassword ? 'login' : 'error', error: sess.needPassword ? undefined : 'Not authorised. Sign in through Cloudflare Access.' }); return; }
    const b = await api.get<any>('/boot');
    set({
      phase: 'ready', version: b.version, settings: b.settings, projects: b.projects, groups: b.groups, runs: b.runs, secrets: b.secrets, unread: b.unread,
      models: b.models, planUsage: b.planUsage ?? null, update: b.update ?? null, today: b.today, init: b.init, home: b.home ?? '', chats: Object.fromEntries((b.chats as Chat[]).map((c) => [c.id, c])),
    });
    applyCss(b.settings?.customCss);
    connect();
  } catch (e) {
    set({ phase: 'error', error: e instanceof Error ? e.message : String(e) });
  }
}
window.addEventListener('keel:unauthorized', () => { if (state.phase === 'ready') set({ phase: 'login' }); });

export function applyCss(css?: string) {
  let el = document.getElementById('keel-custom-css');
  if (!el) { el = document.createElement('style'); el.id = 'keel-custom-css'; document.head.appendChild(el); }
  el.textContent = css ?? '';
}

// ---------- chat data ----------
export async function loadChat(id: string) {
  const d = await api.get<any>(`/chats/${id}`);
  set((s) => ({
    chats: { ...s.chats, [id]: d.chat },
    msgs: { ...s.msgs, [id]: d.messages },
    more: { ...s.more, [id]: d.messages.length >= 400 },
    tasks: { ...s.tasks, [id]: d.tasks },
    runs: d.run ? { ...s.runs, [id]: d.run } : s.runs,
    streams: d.run?.partial?.length ? { ...s.streams, [id]: replay(d.run.partial) } : s.streams,
  }));
  return d as { chat: Chat; messages: Msg[]; subs: Chat[]; compare: Chat[] };
}
export async function loadOlder(id: string) {
  const cur = state.msgs[id];
  if (!cur?.length) return;
  const older = await api.get<Msg[]>(`/chats/${id}/messages?before=${cur[0]!.id}`);
  set((s) => ({ msgs: { ...s.msgs, [id]: [...older, ...(s.msgs[id] ?? [])] }, more: { ...s.more, [id]: older.length >= 400 } }));
}

function replay(partial: { ev: any; parent: string | null }[]) {
  let st: Stream = { msgId: null, blocks: [], persisted: 0 };
  for (const p of partial) if (!p.parent) st = applyStream(st, p.ev);
  return st;
}
function applyStream(st: Stream | undefined, ev: any): Stream {
  const s: Stream = st ? { ...st, blocks: [...st.blocks] } : { msgId: null, blocks: [], persisted: 0 };
  if (ev.type === 'message_start') return { msgId: ev.message?.id ?? null, blocks: [], persisted: 0 };
  if (ev.type === 'content_block_start') {
    const b = ev.content_block ?? {};
    s.blocks[ev.index] = { type: b.type, text: b.type === 'text' ? b.text ?? '' : '', name: b.name };
  } else if (ev.type === 'content_block_delta') {
    const cur = s.blocks[ev.index] ?? { type: 'text', text: '' };
    const d = ev.delta ?? {};
    const add = d.type === 'text_delta' ? d.text : d.type === 'thinking_delta' ? d.thinking : d.type === 'input_json_delta' ? d.partial_json : '';
    s.blocks[ev.index] = { ...cur, text: cur.text + (add ?? '') };
  }
  return s;
}

// stream deltas are coalesced per animation frame
let pendingStream: { chatId: string; ev: any }[] = [];
let raf = 0;
function flushStream() {
  raf = 0;
  const evs = pendingStream; pendingStream = [];
  set((s) => {
    const streams = { ...s.streams };
    for (const { chatId, ev } of evs) streams[chatId] = applyStream(streams[chatId], ev);
    return { streams };
  });
}

// ---------- websocket ----------
let ws: WebSocket | null = null;
let retry = 0;
let sinceConnect = false;
function connect() {
  ws?.close();
  const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws = sock;
  sock.onopen = () => { retry = 0; set({ conn: true }); };
  sock.onclose = () => {
    if (ws !== sock) return;
    set({ conn: false });
    setTimeout(connect, Math.min(10_000, 500 * 2 ** retry++));
  };
  sock.onmessage = (e) => { try { onEvent(JSON.parse(e.data)); } catch { /* ignore */ } };
}
setInterval(() => { if (ws?.readyState === 1) ws.send('ping'); }, 25_000);

const inv = (...keys: unknown[][]) => keys.forEach((k) => queryClient.invalidateQueries({ queryKey: k }));
export const currentChatId = () => location.pathname.match(/^\/c\/([\w-]+)/)?.[1] ?? null;

function onEvent(e: any) {
  switch (e.t) {
    case 'hello':
      set({ runs: e.runs, secrets: e.secrets });
      if (sinceConnect) { void resync(); }
      sinceConnect = true;
      return;
    case 'chat': set((s) => ({ chats: { ...s.chats, [e.chat.id]: e.chat } })); return;
    case 'chat_deleted': set((s) => { const chats = { ...s.chats }; delete chats[e.chatId]; return { chats }; }); return;
    case 'msg': {
      const m: Msg = e.m;
      set((s) => {
        const out: Partial<State> = {};
        const cur = s.msgs[m.chat_id];
        if (cur && !cur.some((x) => x.id === m.id)) out.msgs = { ...s.msgs, [m.chat_id]: [...cur, m] };
        const st = s.streams[m.chat_id];
        if (st && m.type === 'assistant' && !m.data.parent) {
          out.streams = { ...s.streams, [m.chat_id]: m.data.message?.id === st.msgId ? { ...st, persisted: st.persisted + (m.data.message?.content?.length ?? 1) } : { msgId: null, blocks: [], persisted: 0 } };
        } else if (m.type === 'result') {
          const streams = { ...s.streams }; delete streams[m.chat_id]; out.streams = streams;
        }
        return out;
      });
      if (m.type === 'result') inv(['checkpoints', m.chat_id], ['context', m.chat_id], ['git']);
      return;
    }
    case 'stream':
      if (e.parent) return;
      pendingStream.push({ chatId: e.chatId, ev: e.ev });
      if (!raf) raf = requestAnimationFrame(flushStream);
      return;
    case 'rewound': set((s) => ({ msgs: { ...s.msgs, [e.chatId]: (s.msgs[e.chatId] ?? []).filter((m) => m.id < e.from) } })); return;
    case 'status': set((s) => ({ runs: { ...s.runs, [e.chatId]: { ...(s.runs[e.chatId] ?? { queue: [], pending: [] }), status: e.status, activity: e.activity, since: e.since, resetAt: e.resetAt ?? s.runs[e.chatId]?.resetAt ?? null } as RunView } })); return;
    case 'queue': set((s) => ({ runs: { ...s.runs, [e.chatId]: { ...(s.runs[e.chatId] ?? { status: 'idle', activity: '', since: 0, pending: [], resetAt: null }), queue: e.queue } as RunView } })); return;
    case 'pending': set((s) => { const r = s.runs[e.chatId] ?? { status: 'waiting', activity: '', since: Date.now(), queue: [], pending: [], resetAt: null }; return { runs: { ...s.runs, [e.chatId]: { ...r, pending: [...r.pending.filter((p) => p.id !== e.req.id), e.req] } } }; }); return;
    case 'agents': set((s) => ({ runs: { ...s.runs, [e.chatId]: { ...(s.runs[e.chatId] ?? { status: 'idle', activity: '', since: 0, queue: [], pending: [], resetAt: null }), agents: e.agents } as RunView } })); return;
    case 'pending_done': set((s) => { const r = s.runs[e.chatId]; return r ? { runs: { ...s.runs, [e.chatId]: { ...r, pending: r.pending.filter((p) => p.id !== e.id) } } } : {}; }); return;
    case 'tasks': void api.get(`/chats/${e.chatId}/tasks`).then((t) => set((s) => ({ tasks: { ...s.tasks, [e.chatId]: t } }))); return;
    case 'error': toast({ title: 'Run error', body: String(e.error).slice(0, 300), level: 'error', chatId: e.chatId }, 8000); return;
    case 'notify': onNotify(e.n, e.silentIfVisible); return;
    case 'notify_read': inv(['notifications']); return;
    case 'secret': set((s) => ({ secrets: [...s.secrets, e.req] })); return;
    case 'secret_done': set((s) => ({ secrets: s.secrets.filter((x) => x.id !== e.id) })); return;
    case 'models': set({ models: e.models }); return;
    case 'plan_usage': set({ planUsage: e.usage }); return;
    case 'update': set({ update: e.status }); return;
    case 'settings': set({ settings: e.settings }); applyCss(e.settings.customCss); return;
    case 'projects': void api.get('/projects').then((p) => set({ projects: p })); return;
    case 'groups': void api.get('/groups').then((g) => set({ groups: g })); return;
    case 'usage': inv(['usage']); void api.get('/boot').then((b) => set({ today: b.today })).catch(() => {}); return;
    case 'limits': inv(['limits']); return;
    case 'changes': inv(['checkpoints', e.chatId], ['git']); return;
    case 'git': inv(['git']); return;
    case 'comments': inv(['comments']); return;
    case 'board': inv(['board', e.projectId]); return;
    case 'merge': inv(['merge']); return;
    case 'memory': inv(['memories']); return;
    case 'schedules': inv(['schedules']); return;
    case 'workflows': inv(['workflows']); return;
    case 'webhooks': inv(['webhooks']); return;
    case 'dev': case 'dev_exit': inv(['dev']); return;
    case 'dev_log': devLog.forEach((f) => f(e.id, e.data)); return;
  }
}
export const devLog = new Set<(id: string, data: string) => void>();

async function resync() {
  try {
    const b = await api.get<any>('/boot');
    set({ chats: Object.fromEntries((b.chats as Chat[]).map((c) => [c.id, c])), projects: b.projects, runs: b.runs, unread: b.unread, today: b.today });
    const id = currentChatId();
    if (id) await loadChat(id);
  } catch { /* next reconnect */ }
}

function onNotify(n: Notification, silentIfVisible: boolean) {
  set((s) => ({ unread: s.unread + 1 }));
  inv(['notifications']);
  const visible = document.visibilityState === 'visible';
  if (silentIfVisible && visible && currentChatId() === n.chat_id) return;
  toast({ title: n.title, body: n.body, level: n.level, chatId: n.chat_id });
  if (!visible && 'Notification' in window && Notification.permission === 'granted') {
    const bn = new Notification(n.title, { body: n.body ?? undefined, icon: '/favicon.svg', tag: n.id });
    bn.onclick = () => { window.focus(); if (n.chat_id) history.pushState(null, '', `/c/${n.chat_id}`), dispatchEvent(new PopStateEvent('popstate')); };
  }
  if (state.settings?.sound) chime();
}
let actx: AudioContext | null = null;
function chime() {
  try {
    actx ??= new AudioContext();
    const o = actx.createOscillator(), g = actx.createGain();
    o.frequency.value = 880; o.type = 'sine';
    g.gain.setValueAtTime(0.0001, actx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.08, actx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + 0.35);
    o.connect(g).connect(actx.destination); o.start(); o.stop(actx.currentTime + 0.4);
  } catch { /* no audio */ }
}

// ---------- derived ----------
/** Agents the chat launched that are still working (background agents outlive the turn that started them). */
export function agentsWorking(r?: RunView) { let n = 0; for (const a of r?.agents ?? []) if (a.status === 'running') n++; return n; }
export function chatStatus(c: Chat, r?: RunView) {
  if (r?.pending?.length || r?.status === 'waiting') return 'wait';
  if (r?.status === 'running' || agentsWorking(r)) return 'run';
  if (r?.status === 'limited') return 'lim';
  if (c.last_error) return 'err';
  if (c.unread) return 'unread';
  return c.settled ? 'ok' : '';
}
