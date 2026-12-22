import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { api } from '../lib/api';
import { toastError, ui, useStore, currentChatId, getState } from '../lib/store';
import { cx } from '../lib/util';

type T = { id: string; title: string; cwd: string; chatId: string | null };

const XtermView = lazy(() => import('./Xterm').then((m) => ({ default: m.XtermView })));

export function TerminalDrawer() {
  const open = useStore((s) => s.ui.terminal);
  const qc = useQueryClient();
  const [active, setActive] = useState<string | null>(null);
  const [h, setH] = useState(() => Number(localStorage.getItem('keel:termh')) || 300);
  const list = useQuery({ queryKey: ['terminals'], queryFn: () => api.get<T[]>('/terminals'), enabled: open });
  const terms = list.data ?? [];
  const create = async () => {
    const chatId = currentChatId();
    const st = getState();
    const p = st.projects.find((x) => x.id === st.ui.projectId);
    try {
      const t = await api.post<T>('/terminals', chatId ? { chatId } : { cwd: p?.path ?? '~' });
      await qc.invalidateQueries({ queryKey: ['terminals'] });
      setActive(t.id);
    } catch (e) { toastError(e); }
  };
  useEffect(() => { if (open && list.isSuccess && !terms.length) void create(); }, [open, list.isSuccess]);
  useEffect(() => { if (terms.length && !terms.some((t) => t.id === active)) setActive(terms[terms.length - 1]!.id); }, [terms, active]);
  if (!open) return null;
  const drag = (e: React.PointerEvent) => {
    const y0 = e.clientY, h0 = h;
    const mv = (ev: PointerEvent) => setH(Math.max(140, Math.min(window.innerHeight - 120, h0 + y0 - ev.clientY)));
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); localStorage.setItem('keel:termh', String(h)); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  };
  return (
    <div className="drawer" style={{ ['--termh' as any]: h + 'px' }}>
      <div className="grip" onPointerDown={drag} />
      <div className="tabs" style={{ padding: '5px 8px' }}>
        {terms.map((t) => (
          <button key={t.id} className={cx(active === t.id && 'on')} onClick={() => setActive(t.id)} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {t.title}
            <X size={11} onClick={(e) => { e.stopPropagation(); api.del(`/terminals/${t.id}`).then(() => qc.invalidateQueries({ queryKey: ['terminals'] })); }} />
          </button>
        ))}
        <button className="ib" onClick={create} title="New terminal"><Plus /></button>
        <span style={{ flex: 1 }} />
        <button className="ib" onClick={() => ui({ terminal: false })} title="Hide"><X /></button>
      </div>
      {active && <Suspense fallback={null}><XtermView key={active} id={active} /></Suspense>}
    </div>
  );
}

export function Main({ children, className }: { children: React.ReactNode; className?: string }) {
  return <main className={cx('main', className)}>{children}<TerminalDrawer /></main>;
}
