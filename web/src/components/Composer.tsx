import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUp, AtSign, Brain, Gauge, GitBranch, ImagePlus, Pencil, Shield, Square, Trash2, X, Zap } from 'lucide-react';
import { api, qs } from '../lib/api';
import { toastError, useStore } from '../lib/store';
import { cx, fileToAttachment, modelName } from '../lib/util';
import type { Chat } from '../lib/types';
import { MenuButton } from './ui';
import { EFFORTS, MODES } from './NewChat';
import { isTouchOnly } from './Mobile';
import { openClaudeLogin } from './ClaudeLogin';

type Att = { name: string; mediaType: string; data: string };
const BUILTIN = [
  { name: 'goal', description: 'Keep working until a goal is met' },
  { name: 'compact', description: 'Summarise the conversation to free context' },
  { name: 'review', description: 'Review the current changes' },
  { name: 'clear', description: 'Start a fresh session in this chat' },
  { name: 'login', description: 'Sign Claude Code in on the server' },
];

export function Composer({ chat }: { chat: Chat }) {
  const run = useStore((s) => s.runs[chat.id]);
  const models = useStore((s) => s.models);
  const busy = !!run && run.status !== 'idle';
  const [text, setText] = useState(() => sessionStorage.getItem('draft:' + chat.id) ?? '');
  const [imgs, setImgs] = useState<Att[]>([]);
  const [ac, setAc] = useState<{ kind: '@' | '/'; q: string; start: number } | null>(null);
  const [sel, setSel] = useState(0);
  const ta = useRef<HTMLTextAreaElement>(null);
  const fileIn = useRef<HTMLInputElement>(null);

  useEffect(() => { setText(sessionStorage.getItem('draft:' + chat.id) ?? ''); setImgs([]); }, [chat.id]);
  useEffect(() => { text ? sessionStorage.setItem('draft:' + chat.id, text) : sessionStorage.removeItem('draft:' + chat.id); }, [text, chat.id]);
  // Size the textarea from a hidden twin so the real one never collapses to one line mid-keystroke
  // (that resized the chat feed above it on every key and made it jump while a run was streaming).
  const ghost = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ta.current, g = ghost.current; if (!el || !g) return;
    g.style.width = el.offsetWidth + 'px';
    g.value = el.value;
    const h = Math.min(g.scrollHeight, window.innerHeight * 0.4) + 'px';
    if (el.style.height !== h) el.style.height = h;
  }, [text]);
  useEffect(() => { const f = () => ta.current?.focus(); window.addEventListener('keel:focus-composer', f); return () => window.removeEventListener('keel:focus-composer', f); }, []);

  const ctx = useQuery({ queryKey: ['context', chat.id], queryFn: () => api.get<any>(`/chats/${chat.id}/context`), staleTime: 30_000, enabled: !!chat.session_id });
  const files = useQuery({
    queryKey: ['ac-files', chat.cwd, ac?.q], enabled: ac?.kind === '@',
    queryFn: () => api.get<string[]>(`/fs/find${qs({ root: chat.cwd, q: ac!.q || '.' })}`), staleTime: 5000,
  });
  const cmds = useQuery({ queryKey: ['commands', chat.id], enabled: ac?.kind === '/', queryFn: () => api.get<any[]>(`/chats/${chat.id}/commands`), staleTime: 300_000 });

  const acItems = useMemo(() => {
    if (!ac) return [];
    if (ac.kind === '@') return (files.data ?? []).slice(0, 12).map((f) => ({ label: f, hint: '', insert: '@' + f + ' ' }));
    const all = [...BUILTIN, ...(cmds.data ?? []).filter((c: any) => !BUILTIN.some((b) => b.name === c.name))];
    return all.filter((c: any) => c.name.toLowerCase().includes(ac.q.toLowerCase())).slice(0, 14).map((c: any) => ({ label: '/' + c.name, hint: c.description ?? '', insert: '/' + c.name + ' ' }));
  }, [ac, files.data, cmds.data]);

  const onChange = (v: string, caret: number) => {
    setText(v);
    const before = v.slice(0, caret);
    const m = before.match(/(^|\s)@([\w./-]*)$/);
    const s = before.match(/^\/([\w:-]*)$/);
    if (m) setAc({ kind: '@', q: m[2]!, start: caret - m[2]!.length - 1 });
    else if (s) setAc({ kind: '/', q: s[1]!, start: 0 });
    else setAc(null);
    setSel(0);
  };
  const pickAc = (i: number) => {
    const it = acItems[i]; if (!it || !ac) return;
    const caret = ta.current?.selectionStart ?? text.length;
    const v = text.slice(0, ac.start) + it.insert + text.slice(caret);
    setText(v); setAc(null);
    requestAnimationFrame(() => { const p = ac.start + it.insert.length; ta.current?.setSelectionRange(p, p); ta.current?.focus(); });
  };

  const send = async (steer = false) => {
    const t = text.trim();
    if (!t && !imgs.length) return;
    if (t === '/login') { setText(''); setAc(null); openClaudeLogin(); return; }
    if (t === '/clear') { await api.post(`/chats/${chat.id}/clear`).catch(toastError); setText(''); return; }
    const payload = { text: t, images: imgs.length ? imgs : undefined, steer };
    setText(''); setImgs([]); setAc(null);
    try { await api.post(`/chats/${chat.id}/send`, payload); } catch (e) { toastError(e); setText(t); }
  };
  const addFiles = async (fl: FileList | File[]) => {
    const out: Att[] = [];
    for (const f of Array.from(fl)) if (f.type.startsWith('image/')) out.push(await fileToAttachment(f));
    if (out.length) setImgs((x) => [...x, ...out]);
  };
  const patch = (p: Partial<Chat>) => api.patch(`/chats/${chat.id}`, p).catch(toastError);
  const pct = ctx.data?.percentage as number | undefined;

  return (
    <div className="composer-wrap">
      {!!run?.queue?.length && (
        <div className="queue">
          {run.queue.map((q) => (
            <div className="qi" key={q.id}>
              <span style={{ color: 'var(--t3)', fontSize: 11 }}>queued</span>
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{q.text}</span>
              <button className="ib" title="Send now as steer" onClick={async () => { await api.del(`/chats/${chat.id}/queue/${q.id}`); await api.post(`/chats/${chat.id}/send`, { text: q.text, steer: true }); }}><Zap /></button>
              <button className="ib" title="Edit" onClick={() => { const v = prompt('Edit queued message', q.text); if (v != null) api.patch(`/chats/${chat.id}/queue/${q.id}`, { text: v }).catch(toastError); }}><Pencil /></button>
              <button className="ib" title="Remove" onClick={() => api.del(`/chats/${chat.id}/queue/${q.id}`).catch(toastError)}><Trash2 /></button>
            </div>
          ))}
        </div>
      )}
      <div className="composer" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void addFiles(e.dataTransfer.files); }}>
        {ac && acItems.length > 0 && (
          <div className="ac-pop">
            {acItems.map((it, i) => <div key={it.label} className={cx('it', i === sel && 'on')} onMouseDown={(e) => { e.preventDefault(); pickAc(i); }}>{ac.kind === '@' ? <AtSign size={13} /> : <Zap size={13} />}<span className="mono">{it.label}</span>{it.hint && <small>{it.hint}</small>}</div>)}
          </div>
        )}
        {imgs.length > 0 && (
          <div style={{ display: 'flex', gap: 6, padding: '10px 12px 0', flexWrap: 'wrap' }}>
            {imgs.map((im, i) => (
              <span key={i} style={{ position: 'relative' }}>
                <img src={`data:${im.mediaType};base64,${im.data}`} style={{ height: 52, borderRadius: 8, border: '1px solid var(--b)' }} />
                <button className="ib" style={{ position: 'absolute', top: -6, right: -6, width: 18, height: 18, background: 'var(--s3)', borderRadius: 9 }} onClick={() => setImgs((x) => x.filter((_, j) => j !== i))}><X size={10} /></button>
              </span>
            ))}
          </div>
        )}
        <textarea ref={ghost} rows={1} aria-hidden tabIndex={-1} readOnly className="ta-ghost" />
        <textarea ref={ta} rows={1} value={text} placeholder={busy ? 'Queue a follow-up… (⇧↵ newline, ⌘↵ steer)' : 'Ask Keel to build, fix or explain… (@ files, / commands)'}
          onChange={(e) => onChange(e.target.value, e.target.selectionStart)}
          onPaste={(e) => { const fs = Array.from(e.clipboardData.files); if (fs.length) { e.preventDefault(); void addFiles(fs); } }}
          onKeyDown={(e) => {
            if (ac && acItems.length) {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => (s + 1) % acItems.length); return; }
              if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => (s - 1 + acItems.length) % acItems.length); return; }
              if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); pickAc(sel); return; }
              if (e.key === 'Escape') { setAc(null); return; }
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !isTouchOnly()) { e.preventDefault(); void send(busy && (e.metaKey || e.ctrlKey)); }
            if (e.key === 'Escape' && busy) api.post(`/chats/${chat.id}/interrupt`).catch(toastError);
          }} />
        <div className="bar">
          <button className="ib" title="Attach image" onClick={() => fileIn.current?.click()}><ImagePlus /></button>
          <input ref={fileIn} type="file" accept="image/*" multiple hidden onChange={(e) => e.target.files && addFiles(e.target.files)} />
          <MenuButton up label={<><Brain />{modelName(chat.model)}</>} title="Model">
            {(close) => models.filter((m) => !m.alias && (!m.legacy || m.value === chat.model)).map((m) => <div key={m.value} className="it" onClick={() => { patch({ model: m.value }); close(); }}>{m.displayName}{chat.model === m.value && ' ✓'}<small>{m.description}</small></div>)}
          </MenuButton>
          <MenuButton up label={<><Gauge />{chat.effort ?? 'effort'}</>} title="Effort">
            {(close) => EFFORTS.map((e) => <div key={e} className="it" onClick={() => { patch({ effort: e }); close(); }}>{e}{chat.effort === e && ' ✓'}</div>)}
          </MenuButton>
          <MenuButton up label={<><Shield />{MODES.find((m) => m.v === chat.mode)?.l ?? chat.mode}</>} title="Permission mode">
            {(close) => MODES.map((m) => <div key={m.v} className="it" onClick={() => { patch({ mode: m.v }); close(); }}>{m.l}{chat.mode === m.v && ' ✓'}<small>{m.d}</small></div>)}
          </MenuButton>
          {chat.branch && <span className="chipx" title={chat.worktree ? 'Worktree branch' : 'Branch'}><GitBranch />{chat.branch}</span>}
          {pct != null && <span className={cx('chipx')} title="Context used" style={{ color: pct > 80 ? 'var(--err)' : pct > 60 ? 'var(--warn)' : undefined }}>{Math.round(pct)}% ctx</span>}
          {busy && text.trim() && <button className="chipx" title="Inject into the running turn (⌘↵)" onClick={() => send(true)}><Zap />Steer</button>}
          {busy && !text.trim() && !imgs.length
            ? <button className="send stop" title="Stop (Esc)" onClick={() => api.post(`/chats/${chat.id}/interrupt`).catch(toastError)}><Square /></button>
            : <button className="send" disabled={!text.trim() && !imgs.length} onClick={() => send(false)} title={busy ? 'Queue' : 'Send'}><ArrowUp /></button>}
        </div>
      </div>
    </div>
  );
}
