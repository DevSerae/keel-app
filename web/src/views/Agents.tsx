import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Columns3, GitMerge, Square, Trash2 } from 'lucide-react';
import { api, qs } from '../lib/api';
import { chatStatus, toastError, useStore } from '../lib/store';
import { navigate } from '../lib/router';
import { ago, cx, dur, modelName, usd } from '../lib/util';
import { Main } from '../components/Terminal';
import { PageHead } from './common';

export function AgentsView() {
  const chats = useStore((s) => s.chats);
  const runs = useStore((s) => s.runs);
  const projectId = useStore((s) => s.ui.projectId);
  const merge = useQuery({ queryKey: ['merge', projectId], queryFn: () => api.get<any[]>(`/merge${qs({ projectId: projectId ?? undefined })}`) });
  const live = Object.entries(runs).filter(([, r]) => r.status !== 'idle').map(([id, r]) => ({ c: chats[id], r })).filter((x) => x.c);
  const groups = useMemo(() => {
    const m = new Map<string, typeof chats[string][]>();
    for (const c of Object.values(chats)) if (c.compare_id && !c.archived) m.set(c.compare_id, [...(m.get(c.compare_id) ?? []), c]);
    return [...m.values()].sort((a, b) => b[0]!.created - a[0]!.created).slice(0, 10);
  }, [chats]);
  const worktrees = Object.values(chats).filter((c) => c.worktree && !c.archived && (!projectId || c.project_id === projectId)).sort((a, b) => b.updated - a.updated);
  return (
    <Main>
      <PageHead title="Agents" />
      <div className="page"><div className="page-in">
        <div className="panel">
          <div className="panel-h">Running now <small>{live.length}</small></div>
          {!live.length && <div className="empty">No agents running.</div>}
          {live.map(({ c, r }) => (
            <div key={c!.id} className="ag" onClick={() => navigate(`/c/${c!.id}`)}>
              <span className={cx('st', chatStatus(c!, r))} />
              <div style={{ flex: 1, minWidth: 0 }}><div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c!.title}</div><small>{r.status === 'waiting' ? 'Waiting for you' : r.activity} · {dur(Date.now() - r.since)}{r.queue.length ? ` · ${r.queue.length} queued` : ''}</small></div>
              <small className="mono">{modelName(c!.model)} · {usd(c!.cost_usd)}</small>
              <button className="ib" title="Interrupt" onClick={(e) => { e.stopPropagation(); api.post(`/chats/${c!.id}/interrupt`).catch(toastError); }}><Square /></button>
            </div>
          ))}
        </div>
        <div className="panel">
          <div className="panel-h"><GitMerge size={14} /> Merge queue</div>
          {!(merge.data ?? []).length && <div className="empty">Nothing queued. Use Merge on a worktree chat.</div>}
          <table className="tbl"><tbody>
            {(merge.data ?? []).map((m) => (
              <tr key={m.id}>
                <td>{chats[m.chat_id]?.title ?? m.branch}</td>
                <td className="mono" style={{ color: 'var(--t3)' }}>{m.branch} → {m.base}</td>
                <td><span className={cx('pill', m.status === 'merged' ? 'ok' : m.status === 'conflict' || m.status === 'failed' ? 'err' : '')}>{m.status}</span></td>
                <td style={{ color: 'var(--t3)' }}>{ago(m.updated)}</td>
                <td style={{ textAlign: 'right' }}>
                  {m.status === 'conflict' && <button className="btn sm" onClick={() => api.post(`/merge/${m.id}/agent`).catch(toastError)}>Ask agent</button>}
                  <button className="ib" onClick={() => api.del(`/merge/${m.id}`).then(() => merge.refetch()).catch(toastError)}><Trash2 /></button>
                </td>
              </tr>
            ))}
          </tbody></table>
        </div>
        <div className="panel">
          <div className="panel-h"><Columns3 size={14} /> Compare runs</div>
          {!groups.length && <div className="empty">Start a chat with “Compare models” to run the same prompt on several models in parallel worktrees.</div>}
          {groups.map((g) => (
            <div key={g[0]!.compare_id!} style={{ display: 'grid', gridTemplateColumns: `repeat(${g.length}, 1fr)`, gap: 8, marginBottom: 10 }}>
              {g.map((c) => (
                <div key={c.id} className="ag" style={{ flexDirection: 'column', alignItems: 'flex-start' }} onClick={() => navigate(`/c/${c.id}`)}>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}><span className={cx('st', chatStatus(c, runs[c.id]))} /><b style={{ fontWeight: 500 }}>{modelName(c.model)}</b></div>
                  <small>{c.title}</small><small className="mono">{usd(c.cost_usd)} · {ago(c.updated)}</small>
                </div>
              ))}
            </div>
          ))}
        </div>
        <div className="panel">
          <div className="panel-h">Worktree chats <small>{worktrees.length}</small></div>
          <table className="tbl"><tbody>
            {worktrees.map((c) => (
              <tr key={c.id} className="click" onClick={() => navigate(`/c/${c.id}`)}>
                <td style={{ width: 18 }}><span className={cx('st', chatStatus(c, runs[c.id]))} /></td><td>{c.title}</td>
                <td className="mono" style={{ color: 'var(--t3)' }}>{c.branch}</td><td style={{ color: 'var(--t3)', textAlign: 'right' }}>{ago(c.updated)}</td>
              </tr>
            ))}
          </tbody></table>
        </div>
      </div></div>
    </Main>
  );
}
