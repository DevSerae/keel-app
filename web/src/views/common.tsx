import type { ReactNode } from 'react';
import { PanelLeft } from 'lucide-react';
import { ui, useStore } from '../lib/store';
import { UsageChip } from '../components/UsageMeter';

export function PageHead({ title, children, sub }: { title: ReactNode; children?: ReactNode; sub?: ReactNode }) {
  const sidebar = useStore((s) => s.ui.sidebar);
  const projects = useStore((s) => s.projects);
  const pid = useStore((s) => s.ui.projectId);
  const p = projects.find((x) => x.id === pid);
  return (
    <header className="hd">
      {!sidebar && <button className="ib" onClick={() => ui({ sidebar: true })}><PanelLeft /></button>}
      <div className="crumb">{p && <>{p.name} / </>}<b>{title}</b>{sub && <span style={{ marginLeft: 8 }}>{sub}</span>}</div>
      <div className="r">{children}<UsageChip /></div>
    </header>
  );
}

export function useProject() {
  const projects = useStore((s) => s.projects);
  const pid = useStore((s) => s.ui.projectId);
  return projects.find((x) => x.id === pid) ?? null;
}

export function NeedProject({ what }: { what: string }) {
  const projects = useStore((s) => s.projects);
  return (
    <div className="empty" style={{ margin: '12vh auto', maxWidth: 420 }}>
      Pick a project to see its {what}.
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'center', marginTop: 12 }}>
        {projects.map((p) => <button key={p.id} className="btn sm" onClick={() => ui({ projectId: p.id })}>{p.name}</button>)}
      </div>
    </div>
  );
}
