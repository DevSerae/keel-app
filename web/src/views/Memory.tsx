import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link2, Plus, Search, Trash2 } from 'lucide-react';
import { api, qs } from '../lib/api';
import { toastError, useStore } from '../lib/store';
import { navigate, useSearch } from '../lib/router';
import { ago, cx } from '../lib/util';
import { Field } from '../components/ui';
import { Markdown } from '../components/Markdown';
import { Main } from '../components/Terminal';
import { PageHead } from './common';

type Mem = { id: string; scope: string; title: string; body: string; category: string; tags: string; importance: number; hits: number; updated: number };
const CATS = ['decision', 'convention', 'architecture', 'gotcha', 'todo', 'reference', 'preference', 'note'];
const CAT_COLOR: Record<string, string> = { decision: '#8b7cff', convention: '#3ecf8e', architecture: '#7aa2ff', gotcha: '#f87171', todo: '#f5a524', reference: '#5fd4d4', preference: '#e879f9', note: '#a1a1aa',
  // extra categories other apps may write into a shared memory DB
  project: '#60a5fa', infra: '#2dd4bf', feedback: '#fb923c', user: '#f472b6', idea: '#facc15', other: '#a1a1aa' };

export function MemoryView() {
  const sp = useSearch();
  const projects = useStore((s) => s.projects);
  const pid = useStore((s) => s.ui.projectId);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [view, setView] = useState<'list' | 'graph'>('list');
  const [sel, setSel] = useState<string | 'new' | null>(sp.get('id'));
  const scope = pid ? `project:${pid}` : undefined;
  const list = useQuery({ queryKey: ['memories', q, scope], queryFn: () => api.get<Mem[]>(`/memories${qs({ q: q || undefined, scope })}`) });
  const graph = useQuery({ queryKey: ['memories', 'graph'], queryFn: () => api.get<{ nodes: Mem[]; links: { a: string; b: string }[]; store?: { kind: string; label: string } }>('/memories/graph') });
  const mems = (list.data ?? []).filter((m) => !cat || m.category === cat);
  const cats = [...new Set([...CATS, ...(graph.data?.nodes ?? []).map((m) => m.category).filter((c) => c !== 'index')])];
  const scopeName = (s: string) => (s === 'global' ? 'Global' : projects.find((p) => 'project:' + p.id === s)?.name ?? (s.startsWith('project:') ? 'Other app’s project' : s));
  useEffect(() => { const id = sp.get('id'); if (id) setSel(id); }, [sp]);

  return (
    <Main>
      <PageHead title="Memory" sub={<><span className="seg"><button className={cx(view === 'list' && 'on')} onClick={() => setView('list')}>List</button><button className={cx(view === 'graph' && 'on')} onClick={() => setView('graph')}>Graph</button></span>{graph.data?.store?.kind === 'postgres' && <span className="pill" title={`Shared database: ${graph.data.store.label}`} style={{ marginLeft: 8 }}>shared brain DB</span>}</>}>
        <button className="btn sm p" onClick={() => setSel('new')}><Plus size={12} /> Note</button>
      </PageHead>
      <div className="files" style={{ gridTemplateColumns: view === 'graph' ? '1fr 380px' : '340px 1fr' }}>
        {view === 'list' ? (
          <div className="ftree">
            <div className="search" style={{ margin: 8, width: 'auto' }}><Search size={13} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search memory…" style={{ background: 'none', border: 0, outline: 0, color: 'var(--t)', width: '100%' }} /></div>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', padding: '0 8px 8px' }}>
              <button className={cx('chipx', !cat && 'on')} onClick={() => setCat('')}>all</button>
              {cats.map((c) => <button key={c} className={cx('chipx', cat === c && 'on')} onClick={() => setCat(c)}><i style={{ width: 6, height: 6, borderRadius: 3, background: CAT_COLOR[c] }} />{c}</button>)}
            </div>
            {mems.map((m) => (
              <div key={m.id} className={cx('tree-it', sel === m.id && 'on')} style={{ display: 'block', padding: '7px 12px' }} onClick={() => setSel(m.id)}>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><i style={{ width: 7, height: 7, borderRadius: 4, background: CAT_COLOR[m.category] ?? '#888', flex: 'none' }} /><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--t)' }}>{m.title}</span></div>
                <div style={{ fontSize: 11, color: 'var(--t3)', marginLeft: 13 }}>{scopeName(m.scope)} · {ago(m.updated)}{m.hits ? ` · used ${m.hits}×` : ''}</div>
              </div>
            ))}
            {!mems.length && <div className="empty">Nothing yet. Agents save decisions, conventions and gotchas here with the remember tool; you can add notes too.</div>}
          </div>
        ) : <Graph data={graph.data} sel={typeof sel === 'string' ? sel : null} onPick={setSel} />}
        <div className="fedit" style={{ overflow: 'auto' }}>
          {sel ? <MemEditor key={sel} id={sel} all={graph.data?.nodes ?? []} links={graph.data?.links ?? []} scope={scope ?? 'global'} scopeName={scopeName} onDone={(id) => { setSel(id); if (!id) navigate('/memory', { replace: true }); }} />
            : <div className="empty" style={{ marginTop: '20vh' }}>Select a memory.</div>}
        </div>
      </div>
    </Main>
  );
}

function MemEditor({ id, all, links, scope, scopeName, onDone }: { id: string; all: Mem[]; links: { a: string; b: string }[]; scope: string; scopeName: (s: string) => string; onDone: (id: string | null) => void }) {
  const m = useQuery({ queryKey: ['memories', 'one', id], enabled: id !== 'new', queryFn: () => api.get<Mem>(`/memories/${id}`) });
  const [f, setF] = useState<Partial<Mem> | null>(id === 'new' ? { title: '', body: '', category: 'note', tags: '', importance: 3, scope } : null);
  const [edit, setEdit] = useState(id === 'new');
  const [linkQ, setLinkQ] = useState('');
  useEffect(() => { if (m.data) setF(m.data); }, [m.data]);
  if (!f) return <div className="empty">Loading…</div>;
  const linked = links.filter((l) => l.a === id || l.b === id).map((l) => all.find((n) => n.id === (l.a === id ? l.b : l.a))).filter(Boolean) as Mem[];
  const save = () => api.post<{ id: string } | string>('/memories', { ...f, id: id === 'new' ? undefined : id }).then((r: any) => { setEdit(false); onDone(typeof r === 'string' ? r : r?.id ?? id); }).catch(toastError);
  return (
    <div style={{ padding: '18px 26px', maxWidth: 820 }}>
      {edit ? <>
        <Field label="Title"><input className="inp" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus /></Field>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 90px', gap: 10 }}>
          <Field label="Category"><select className="inp" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{[...new Set([...CATS, f.category ?? 'note'])].map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Tags"><input className="inp" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} placeholder="auth, db" /></Field>
          <Field label="Importance"><input className="inp" type="number" min={1} max={5} value={f.importance} onChange={(e) => setF({ ...f, importance: Number(e.target.value) })} /></Field>
        </div>
        <Field label="Body (markdown)"><textarea className="inp mono" rows={14} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
        <div style={{ display: 'flex', gap: 8 }}><button className="btn p" onClick={save}>Save</button><button className="btn" onClick={() => (id === 'new' ? onDone(null) : setEdit(false))}>Cancel</button></div>
      </> : <>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 600, letterSpacing: '-.02em', flex: 1 }}>{f.title}</h2>
          <button className="btn sm" onClick={() => setEdit(true)}>Edit</button>
          <button className="ib" onClick={() => api.del(`/memories/${id}`).then(() => onDone(null)).catch(toastError)}><Trash2 /></button>
        </div>
        <div style={{ display: 'flex', gap: 6, margin: '8px 0 14px', flexWrap: 'wrap' }}>
          <span className="pill" style={{ color: CAT_COLOR[f.category!] }}>{f.category}</span><span className="pill">{scopeName(f.scope!)}</span><span className="pill">importance {f.importance}</span>
          {String(f.tags || '').split(',').filter(Boolean).map((t) => <span key={t} className="pill">#{t.trim()}</span>)}
        </div>
        <Markdown text={f.body ?? ''} />
        <div className="lbl" style={{ marginTop: 20 }}><Link2 size={12} /> Linked</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {linked.map((l) => <span key={l.id} className="chipx" style={{ cursor: 'pointer' }} onClick={() => onDone(l.id)}>{l.title}<span onClick={(e) => { e.stopPropagation(); api.post('/memories/link', { a: id, b: l.id, remove: true }).catch(toastError); }}>×</span></span>)}
          <span style={{ position: 'relative' }}>
            <input className="inp" style={{ width: 200, padding: '3px 8px', fontSize: 12 }} placeholder="Link to…" value={linkQ} onChange={(e) => setLinkQ(e.target.value)} />
            {linkQ && <div className="ac-pop" style={{ bottom: 'auto', top: '100%', width: 280 }}>{all.filter((n) => n.id !== id && n.title.toLowerCase().includes(linkQ.toLowerCase())).slice(0, 8).map((n) => <div key={n.id} className="it" onClick={() => { api.post('/memories/link', { a: id, b: n.id }).catch(toastError); setLinkQ(''); }}>{n.title}</div>)}</div>}
          </span>
        </div>
      </>}
    </div>
  );
}

function Graph({ data, sel, onPick }: { data?: { nodes: Mem[]; links: { a: string; b: string }[] }; sel: string | null; onPick: (id: string) => void }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const sim = useMemo(() => {
    if (!data) return null;
    const nodes = data.nodes.map((n, i) => ({ n, x: Math.cos(i) * 200 + Math.random() * 20, y: Math.sin(i) * 200 + Math.random() * 20, vx: 0, vy: 0 }));
    const idx = new Map(nodes.map((p, i) => [p.n.id, i]));
    const edges = data.links.map((l) => [idx.get(l.a), idx.get(l.b)]).filter((e) => e[0] != null && e[1] != null) as [number, number][];
    return { nodes, edges };
  }, [data]);
  useEffect(() => {
    const c = cv.current; if (!c || !sim) return;
    const ctx = c.getContext('2d')!;
    let raf = 0, t = 0;
    const view = { x: 0, y: 0, k: 1 };
    const step = () => {
      const { nodes, edges } = sim;
      if (t++ < 400) {
        for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i]!, b = nodes[j]!; let dx = a.x - b.x, dy = a.y - b.y; const d2 = dx * dx + dy * dy + 0.01; const f = 1800 / d2;
          dx *= f / Math.sqrt(d2); dy *= f / Math.sqrt(d2); a.vx += dx; a.vy += dy; b.vx -= dx; b.vy -= dy;
        }
        for (const [i, j] of edges) { const a = nodes[i]!, b = nodes[j]!; const dx = b.x - a.x, dy = b.y - a.y; a.vx += dx * 0.01; a.vy += dy * 0.01; b.vx -= dx * 0.01; b.vy -= dy * 0.01; }
        for (const p of nodes) { p.vx -= p.x * 0.004; p.vy -= p.y * 0.004; p.x += p.vx *= 0.82; p.y += p.vy *= 0.82; }
      }
      const W = c.clientWidth, H = c.clientHeight, dpr = devicePixelRatio;
      if (c.width !== W * dpr) { c.width = W * dpr; c.height = H * dpr; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      ctx.translate(W / 2 + view.x, H / 2 + view.y); ctx.scale(view.k, view.k);
      ctx.strokeStyle = 'rgba(255,255,255,.09)'; ctx.lineWidth = 1;
      for (const [i, j] of edges) { ctx.beginPath(); ctx.moveTo(nodes[i]!.x, nodes[i]!.y); ctx.lineTo(nodes[j]!.x, nodes[j]!.y); ctx.stroke(); }
      ctx.font = '11px Inter';
      for (const p of nodes) {
        const r = 3 + p.n.importance;
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fillStyle = CAT_COLOR[p.n.category] ?? '#888'; ctx.fill();
        if (p.n.id === sel) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,.09)'; }
        if (view.k > 0.7 || p.n.id === sel) { ctx.fillStyle = p.n.id === sel ? '#ededf0' : '#a1a1aa'; ctx.fillText(p.n.title.slice(0, 32), p.x + r + 4, p.y + 4); }
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    const toWorld = (e: MouseEvent) => ({ x: (e.offsetX - c.clientWidth / 2 - view.x) / view.k, y: (e.offsetY - c.clientHeight / 2 - view.y) / view.k });
    let drag: { x: number; y: number; moved: boolean } | null = null;
    const down = (e: MouseEvent) => { drag = { x: e.clientX, y: e.clientY, moved: false }; };
    const move = (e: MouseEvent) => { if (!drag) return; view.x += e.clientX - drag.x; view.y += e.clientY - drag.y; drag.moved ||= Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 2; drag.x = e.clientX; drag.y = e.clientY; };
    const up = (e: MouseEvent) => {
      if (drag && !drag.moved) { const w = toWorld(e); const hit = sim.nodes.find((p) => (p.x - w.x) ** 2 + (p.y - w.y) ** 2 < 120); if (hit) onPick(hit.n.id); }
      drag = null;
    };
    const wheel = (e: WheelEvent) => { e.preventDefault(); view.k = Math.max(0.2, Math.min(4, view.k * (e.deltaY < 0 ? 1.1 : 0.9))); };
    c.addEventListener('mousedown', down); window.addEventListener('mousemove', move); c.addEventListener('mouseup', up); c.addEventListener('wheel', wheel, { passive: false });
    return () => { cancelAnimationFrame(raf); c.removeEventListener('mousedown', down); window.removeEventListener('mousemove', move); c.removeEventListener('mouseup', up); c.removeEventListener('wheel', wheel); };
  }, [sim, sel]);
  return <canvas ref={cv} style={{ width: '100%', height: '100%', display: 'block', cursor: 'grab', borderRight: '1px solid var(--b)' }} />;
}
