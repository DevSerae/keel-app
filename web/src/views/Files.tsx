import { lazy, Suspense, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight, Eye, File, FilePlus, Folder, FolderPlus, Save, Search, Trash2, X } from 'lucide-react';
import { api, qs } from '../lib/api';
import { toast, toastError, useStore } from '../lib/store';
import { navigate, useSearch } from '../lib/router';
import { cx } from '../lib/util';
import { Ask, Confirm } from '../components/ui';
import { Markdown } from '../components/Markdown';
import { Main } from '../components/Terminal';
import { PageHead, useProject } from './common';

const Editor = lazy(() => import('../components/Editor').then((m) => ({ default: m.Editor })));
type Ent = { name: string; path: string; dir: boolean; size: number; mtime: number; heavy?: boolean };
type Doc = { path: string; content: string; saved: string; mtime: number };
const IMG = /\.(png|jpe?g|gif|webp|svg|avif|ico)$/i;

function Tree({ path, depth, open, toggle, sel, onOpen }: { path: string; depth: number; open: Set<string>; toggle: (p: string) => void; sel: string | null; onOpen: (p: string) => void }) {
  const q = useQuery({ queryKey: ['fs', path], queryFn: () => api.get<Ent[]>(`/fs/list${qs({ path })}`), staleTime: 10_000 });
  return (
    <>
      {(q.data ?? []).map((e) => (
        <div key={e.path}>
          <div className={cx('tree-it', sel === e.path && 'on')} style={{ paddingLeft: 8 + depth * 14 }} onClick={() => (e.dir ? toggle(e.path) : onOpen(e.path))}>
            {e.dir ? (open.has(e.path) ? <ChevronDown size={12} /> : <ChevronRight size={12} />) : <span style={{ width: 12 }} />}
            {e.dir ? <Folder size={13} color="var(--acc)" /> : <File size={13} color="var(--t3)" />}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: e.heavy ? 'var(--t3)' : undefined }}>{e.name}</span>
          </div>
          {e.dir && open.has(e.path) && !e.heavy && <Tree path={e.path} depth={depth + 1} open={open} toggle={toggle} sel={sel} onOpen={onOpen} />}
        </div>
      ))}
    </>
  );
}

export function FilesView() {
  const project = useProject();
  const home = useStore((s) => s.home);
  const sp = useSearch();
  const qc = useQueryClient();
  const root = project?.path ?? home ?? '/';
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [docs, setDocs] = useState<Doc[]>([]);
  const [cur, setCur] = useState<string | null>(null);
  const [grep, setGrep] = useState('');
  const [gq, setGq] = useState('');
  const [preview, setPreview] = useState(false);
  const [ask, setAsk] = useState<null | 'file' | 'dir'>(null);
  const [del, setDel] = useState<string | null>(null);
  const hits = useQuery({ queryKey: ['grep', root, gq], enabled: gq.length > 1, queryFn: () => api.get<{ file: string; line: number; text: string }[]>(`/fs/grep${qs({ root, q: gq })}`) });

  const openFile = async (p: string) => {
    setCur(p);
    if (docs.some((d) => d.path === p) || IMG.test(p)) { if (IMG.test(p) && !docs.some((d) => d.path === p)) setDocs((d) => [...d, { path: p, content: '', saved: '', mtime: 0 }]); return; }
    try { const r = await api.get<{ content: string; mtime: number }>(`/fs/read${qs({ path: p })}`); setDocs((d) => [...d, { path: p, content: r.content, saved: r.content, mtime: r.mtime }]); } catch (e) { toastError(e); }
  };
  useEffect(() => { const o = sp.get('open'); if (o) { void openFile(o); navigate('/files', { replace: true }); } }, [sp]);
  const doc = docs.find((d) => d.path === cur);
  const save = async () => {
    if (!doc) return;
    try {
      const r = await api.put<{ mtime: number }>('/fs/write', { path: doc.path, content: doc.content, mtime: doc.mtime });
      setDocs((ds) => ds.map((d) => (d.path === doc.path ? { ...d, saved: d.content, mtime: r.mtime } : d)));
      toast({ title: 'Saved', level: 'ok' }, 1500);
    } catch (e) { toastError(e); }
  };
  const close = (p: string) => { setDocs((d) => d.filter((x) => x.path !== p)); if (cur === p) setCur(docs.find((x) => x.path !== p)?.path ?? null); };
  const toggle = (p: string) => setOpen((s) => { const n = new Set(s); n.has(p) ? n.delete(p) : n.add(p); return n; });
  const base = cur && !IMG.test(cur) ? cur.slice(0, cur.lastIndexOf('/')) : root;

  return (
    <Main>
      <PageHead title="Files" sub={<span className="mono" style={{ fontSize: 12 }}>{root}</span>}>
        <button className="ib" title="New file" onClick={() => setAsk('file')}><FilePlus /></button>
        <button className="ib" title="New folder" onClick={() => setAsk('dir')}><FolderPlus /></button>
      </PageHead>
      <div className="files">
        <div className="ftree">
          <div className="search" style={{ margin: 8, width: 'auto' }}><Search size={13} /><input value={grep} onChange={(e) => setGrep(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && setGq(grep)} placeholder="Search in files (↵)" style={{ background: 'none', border: 0, outline: 0, color: 'var(--t)', width: '100%' }} />{gq && <X size={12} style={{ cursor: 'pointer' }} onClick={() => { setGq(''); setGrep(''); }} />}</div>
          {gq ? (
            <div>{(hits.data ?? []).map((h, i) => (
              <div key={i} className="tree-it" style={{ display: 'block', paddingLeft: 12 }} onClick={() => openFile(h.file.startsWith('/') ? h.file : root + '/' + h.file)}>
                <div className="mono" style={{ fontSize: 11, color: 'var(--acc)' }}>{h.file}:{h.line}</div>
                <div className="mono" style={{ fontSize: 11.5, color: 'var(--t2)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{h.text}</div>
              </div>
            ))}{hits.isFetching && <div className="empty">Searching…</div>}</div>
          ) : <Tree path={root} depth={0} open={open} toggle={toggle} sel={cur} onOpen={openFile} />}
        </div>
        <div className="fedit">
          {docs.length > 0 && (
            <div className="tabs" style={{ padding: '5px 8px' }}>
              {docs.map((d) => (
                <button key={d.path} className={cx(cur === d.path && 'on')} onClick={() => setCur(d.path)} style={{ display: 'flex', gap: 6, alignItems: 'center' }} title={d.path}>
                  {d.path.split('/').pop()}{d.content !== d.saved && <span style={{ color: 'var(--acc)' }}>●</span>}
                  <X size={11} onClick={(e) => { e.stopPropagation(); close(d.path); }} />
                </button>
              ))}
              <span style={{ flex: 1 }} />
              {doc && /\.(md|mdx)$/i.test(doc.path) && <button className={cx('ib', preview && 'on')} title="Preview" onClick={() => setPreview((x) => !x)}><Eye /></button>}
              {doc && !IMG.test(doc.path) && <button className="ib" title="Save (⌘S)" onClick={save} disabled={doc.content === doc.saved}><Save /></button>}
              {doc && <button className="ib" title="Delete file" onClick={() => setDel(doc.path)}><Trash2 /></button>}
            </div>
          )}
          <div style={{ flex: 1, minHeight: 0 }}>
            {!doc ? <div className="empty" style={{ marginTop: '20vh' }}>Open a file from the tree, or press ⌘K and type a file name.</div>
              : IMG.test(doc.path) ? <div style={{ display: 'grid', placeItems: 'center', height: '100%' }}><img src={`/api/fs/raw?path=${encodeURIComponent(doc.path)}`} style={{ maxWidth: '90%', maxHeight: '90%' }} /></div>
              : preview && /\.(md|mdx)$/i.test(doc.path) ? <div style={{ overflow: 'auto', height: '100%', padding: '10px 28px' }}><Markdown text={doc.content} /></div>
              : <Suspense fallback={<div className="empty">Loading editor…</div>}><Editor path={doc.path} value={doc.content} onSave={save} onChange={(v) => setDocs((ds) => ds.map((d) => (d.path === doc.path ? { ...d, content: v } : d)))} /></Suspense>}
          </div>
        </div>
      </div>
      {ask && <Ask title={ask === 'file' ? 'New file' : 'New folder'} label={`In ${base}`} placeholder={ask === 'file' ? 'name.ts' : 'folder'} ok="Create" onClose={() => setAsk(null)}
        onOk={async (n) => {
          if (!n) return;
          const p = base + '/' + n;
          try {
            if (ask === 'dir') await api.post('/fs/mkdir', { path: p });
            else { await api.put('/fs/write', { path: p, content: '' }); void openFile(p); }
            qc.invalidateQueries({ queryKey: ['fs'] });
          } catch (e) { toastError(e); }
        }} />}
      {del && <Confirm title="Delete file?" body={del} danger ok="Delete" onClose={() => setDel(null)} onOk={() => api.post('/fs/delete', { path: del }).then(() => { close(del); qc.invalidateQueries({ queryKey: ['fs'] }); setDel(null); }).catch(toastError)} />}
    </Main>
  );
}
