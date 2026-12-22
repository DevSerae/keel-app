import { lazy, Suspense, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderGit2, House, Plus, X } from 'lucide-react';
import { api } from '../lib/api';
import { cx, shortPath } from '../lib/util';
import { toastError, useStore } from '../lib/store';
import { Main } from '../components/Terminal';
import { PageHead, useProject } from './common';

type T = { id: string; title: string; cwd: string; chatId: string | null };
const XtermView = lazy(() => import('../components/Xterm').then((m) => ({ default: m.XtermView })));

/** Full-page terminal. Same server-side terminals as the ⌃` drawer: they keep running across reloads and tabs. */
export function ShellView() {
  const qc = useQueryClient();
  const project = useProject();
  const home = useStore((s) => s.home);
  const list = useQuery({ queryKey: ['terminals'], queryFn: () => api.get<T[]>('/terminals'), refetchInterval: 15_000 });
  const terms = list.data ?? [];
  const [active, setActive] = useState<string | null>(() => localStorage.getItem('keel:shell'));
  const pick = (id: string) => { setActive(id); localStorage.setItem('keel:shell', id); };
  const create = async (cwd: string) => {
    try {
      const t = await api.post<T>('/terminals', { cwd });
      await qc.invalidateQueries({ queryKey: ['terminals'] });
      pick(t.id);
    } catch (e) { toastError(e); }
  };
  const close = (id: string) => api.del(`/terminals/${id}`).then(() => qc.invalidateQueries({ queryKey: ['terminals'] })).catch(toastError);
  useEffect(() => { if (list.isSuccess && !terms.length) void create(project?.path ?? '~'); }, [list.isSuccess, terms.length]);
  useEffect(() => { if (terms.length && !terms.some((t) => t.id === active)) pick(terms[terms.length - 1]!.id); }, [terms, active]);
  return (
    <Main>
      <PageHead title="Terminal">
        {project && <button className="btn sm" title={project.path} onClick={() => create(project.path)}><FolderGit2 size={13} /> New in {project.name}</button>}
        <button className="btn sm" title={home || '~'} onClick={() => create('~')}><House size={13} /> New in ~</button>
      </PageHead>
      <div className="tabs shell-tabs">
        {terms.map((t) => (
          <button key={t.id} className={cx(active === t.id && 'on')} onClick={() => pick(t.id)} title={shortPath(t.cwd, home)}>
            {t.title}
            <X size={11} onClick={(e) => { e.stopPropagation(); void close(t.id); }} />
          </button>
        ))}
        <button className="ib" title="New terminal" onClick={() => create(project?.path ?? '~')}><Plus /></button>
      </div>
      <div className="shell-body">
        {active && terms.some((t) => t.id === active) && <Suspense fallback={null}><XtermView key={active} id={active} /></Suspense>}
      </div>
    </Main>
  );
}
