import { memo, useState } from 'react';
import { Check, ChevronDown, ChevronRight, MessageSquarePlus, Undo2, X } from 'lucide-react';
import { api } from '../lib/api';
import { toastError } from '../lib/store';
import { cx } from '../lib/util';
import type { FileDiff, Hunk } from '../lib/types';

export type HunkMode = 'unstaged' | 'staged' | 'readonly';
type Ctx = { cwd?: string; chatId?: string; mode: HunkMode; onChanged?: () => void; comments?: any[] };

function lineNums(h: Hunk) {
  let o = h.oldStart, n = h.newStart;
  return h.lines.map((l) => {
    const c = l[0];
    if (c === '+') return { c: 'ad', o: '', n: String(n++), t: l.slice(1) };
    if (c === '-') return { c: 'rm', o: String(o++), n: '', t: l.slice(1) };
    if (c === '\\') return { c: 'hh', o: '', n: '', t: l };
    return { c: '', o: String(o++), n: String(n++), t: l.slice(1) };
  });
}

const HunkView = memo(function HunkView({ file, h, ctx }: { file: string; h: Hunk; ctx: Ctx }) {
  const [busy, setBusy] = useState(false);
  const [cm, setCm] = useState<{ line: number; text: string } | null>(null);
  const act = async (action: 'accept' | 'reject' | 'unstage') => {
    setBusy(true);
    try { await api.post('/git/hunk', { hunkId: h.id, action, cwd: ctx.cwd, chatId: ctx.chatId }); ctx.onChanged?.(); } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const addComment = async () => {
    if (!cm?.text.trim() || !ctx.chatId) return;
    try { await api.post(`/chats/${ctx.chatId}/comments`, { file, line: cm.line, hunk: h.header, body: cm.text }); setCm(null); ctx.onChanged?.(); } catch (e) { toastError(e); }
  };
  const rows = lineNums(h);
  const comments = (ctx.comments ?? []).filter((c) => c.file === file);
  return (
    <div className="hunk">
      <div className="hunk-h">
        <span className="mono">{h.header}</span>
        <span style={{ flex: 1 }} />
        {ctx.mode === 'unstaged' && <>
          <button className="btn sm ghost" disabled={busy} onClick={() => act('reject')} title="Discard this hunk"><X size={12} /> Reject</button>
          <button className="btn sm" disabled={busy} onClick={() => act('accept')} title="Stage this hunk"><Check size={12} /> Accept</button>
        </>}
        {ctx.mode === 'staged' && <button className="btn sm ghost" disabled={busy} onClick={() => act('unstage')}><Undo2 size={12} /> Unstage</button>}
      </div>
      <div className="dl">
        {rows.map((r, i) => {
          const ln = Number(r.n || r.o);
          const here = comments.filter((c) => c.line === ln && r.n);
          return (
            <div key={i}>
              <div className={cx('dline', r.c)}>
                <span className="ln">{r.o}</span><span className="ln">{r.n}</span>
                {ctx.chatId && r.n && <button className="addc" title="Comment" onClick={() => setCm({ line: ln, text: '' })}><MessageSquarePlus size={11} /></button>}
                <span className="tx">{r.c === 'ad' ? '+' : r.c === 'rm' ? '−' : ' '}{r.t}</span>
              </div>
              {here.map((c) => <div key={c.id} className="cmt"><b>You</b> {c.body}<button className="ib" onClick={() => api.del(`/comments/${c.id}`).then(ctx.onChanged).catch(toastError)}><X size={11} /></button></div>)}
              {cm && cm.line === ln && r.n && (
                <div className="cmt edit">
                  <textarea className="inp" rows={2} autoFocus value={cm.text} onChange={(e) => setCm({ ...cm, text: e.target.value })} placeholder="Leave a note for the agent…"
                    onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void addComment(); if (e.key === 'Escape') setCm(null); }} />
                  <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', marginTop: 6 }}><button className="btn sm ghost" onClick={() => setCm(null)}>Cancel</button><button className="btn sm p" onClick={addComment}>Add comment</button></div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
});

export function FileDiffView({ d, ctx, open: open0 = true }: { d: FileDiff; ctx: Ctx; open?: boolean }) {
  const [open, setOpen] = useState(open0);
  const name = d.isDeleted ? d.oldPath : d.newPath;
  const add = d.hunks.reduce((n, h) => n + h.lines.filter((l) => l[0] === '+').length, 0);
  const del = d.hunks.reduce((n, h) => n + h.lines.filter((l) => l[0] === '-').length, 0);
  return (
    <div className="fdiff">
      <div className="fdiff-h" onClick={() => setOpen((o) => !o)}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span className="mono" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
        {d.isNew && <span className="pill ok">new</span>}{d.isDeleted && <span className="pill err">deleted</span>}
        <span className="add mono">+{add}</span><span className="del mono">−{del}</span>
        {ctx.mode !== 'readonly' && ctx.cwd !== undefined && (
          <span onClick={(e) => e.stopPropagation()} style={{ display: 'flex', gap: 4 }}>
            {ctx.mode === 'unstaged' && <button className="ib" title="Stage file" onClick={() => api.post('/git/stage', { file: name, on: true, cwd: ctx.cwd, chatId: ctx.chatId }).then(ctx.onChanged).catch(toastError)}><Check /></button>}
            {ctx.mode === 'staged' && <button className="ib" title="Unstage file" onClick={() => api.post('/git/stage', { file: name, on: false, cwd: ctx.cwd, chatId: ctx.chatId }).then(ctx.onChanged).catch(toastError)}><Undo2 /></button>}
          </span>
        )}
      </div>
      {open && (d.binary ? <div className="empty">Binary file</div> : d.hunks.map((h) => <HunkView key={h.id} file={name} h={h} ctx={ctx} />))}
    </div>
  );
}

export function DiffList({ files, ctx }: { files: FileDiff[]; ctx: Ctx }) {
  if (!files.length) return <div className="empty">No changes.</div>;
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{files.map((d) => <FileDiffView key={(d.newPath || d.oldPath) + ctx.mode} d={d} ctx={ctx} open={files.length < 12} />)}</div>;
}
