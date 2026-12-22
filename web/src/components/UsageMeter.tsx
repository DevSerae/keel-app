import { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { set, useStore } from '../lib/store';
import { linkClick, navigate } from '../lib/router';
import { ago, cx, until, usd } from '../lib/util';
import type { PlanUsage, UsageWindow } from '../lib/types';
import { Popover } from './ui';

/** "3h 12m" within a day, else "Tue 9am" / "Tue 9:30am". */
const reset = (t: number | null, now: number) => {
  if (!t) return '';
  if (t - now < 86_400_000) return until(t);
  const d = new Date(t), h = d.getHours(), m = d.getMinutes();
  return `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
};
const pctOf = (w: UsageWindow) => Math.max(0, Math.min(100, w.pct ?? 0));
const level = (w: UsageWindow) => (w.limited || pctOf(w) >= 90 ? 'err' : pctOf(w) >= 75 ? 'warn' : '');
const short = (w: UsageWindow) => (w.key === 'session' ? '5h' : w.key === 'week' ? 'Wk' : w.label.replace(/^Weekly · /, ''));

function useNow(ms = 30_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}
function useRefresh() {
  const [busy, setBusy] = useState(false);
  const run = (e?: React.MouseEvent) => {
    e?.preventDefault(); e?.stopPropagation();
    setBusy(true);
    api.get<PlanUsage | null>('/plan-usage?refresh=1').then((r) => r && set({ planUsage: r })).catch(() => {}).finally(() => setBusy(false));
  };
  return [busy, run] as const;
}
const tip = (u: PlanUsage | null) => (u
  ? `${u.plan ? `Claude ${u.plan[0]!.toUpperCase()}${u.plan.slice(1)} plan · ` : ''}updated ${ago(u.at) || 'now'} ago${u.error ? ` · last check failed: ${u.error}` : ''}`
  : 'Waiting for plan usage from Claude Code');

/** Full rows: label, bar, %, reset time. */
function Rows({ u, now }: { u: PlanUsage | null; now: number }) {
  const windows = u?.available ? u.windows.slice(0, 4) : [];
  if (!u) return <div className="u-row u-wait"><span className="u-l">Plan usage</span><span className="u-bar"><i style={{ width: 0 }} /></span><b className="u-p">…</b><small className="u-r" /></div>;
  return <>{windows.map((w) => (
    <div className="u-row" key={w.key}>
      <span className="u-l">{w.label}</span>
      <span className="u-bar"><i className={level(w)} style={{ width: `${pctOf(w)}%` }} /></span>
      <b className={cx('u-p', level(w))}>{w.limited ? 'limit' : `${Math.round(pctOf(w))}%`}</b>
      <small className="u-r">{reset(w.resetsAt, now)}</small>
    </div>
  ))}</>;
}

/** One line: tiny bars + percentages. */
function Compact({ u }: { u: PlanUsage | null }) {
  const windows = u?.available ? u.windows.slice(0, 2) : [];
  if (!windows.length) return <span className="u-c-item"><span className="u-mini"><i style={{ width: 0 }} /></span>{u ? 'n/a' : '…'}</span>;
  return <>{windows.map((w) => (
    <span className="u-c-item" key={w.key}>
      <span className="u-c-l">{short(w)}</span>
      <span className="u-mini"><i className={level(w)} style={{ width: `${pctOf(w)}%` }} /></span>
      <b className={cx(level(w))}>{w.limited ? 'limit' : `${Math.round(pctOf(w))}%`}</b>
    </span>
  ))}</>;
}

/** Sidebar footer meter. Collapses to one line; the choice is remembered. */
export function UsageMeter() {
  const u = useStore((s) => s.planUsage);
  const today = useStore((s) => s.today);
  const now = useNow();
  const [busy, refresh] = useRefresh();
  const [open, setOpen] = useState(() => localStorage.getItem('keel:usage-open') !== '0');
  const toggle = (e: React.MouseEvent) => { e.preventDefault(); setOpen((o) => { localStorage.setItem('keel:usage-open', o ? '0' : '1'); return !o; }); };
  const details = linkClick('/settings?tab=usage');
  const tg = <button className="u-ic" title={open ? 'Collapse' : 'Expand'} aria-expanded={open} onClick={toggle}>{open ? <ChevronDown size={13} /> : <ChevronUp size={13} />}</button>;
  if (!open) return (
    <div className="usage closed" title={tip(u)}>
      <a className="u-compact" href="/settings?tab=usage" onClick={details}><Compact u={u} /><span className="u-c-usd">{usd(today)}</span></a>
      {tg}
    </div>
  );
  return (
    <div className="usage" title={tip(u)}>
      <div className="u-head">
        <span>Plan usage{u?.error && <span className="u-stale"> · stale</span>}</span>
        <button className="u-ic" title="Refresh usage" onClick={refresh}><RefreshCw size={11} className={cx(busy && 'u-spin')} /></button>
        {tg}
      </div>
      <a className="u-body" href="/settings?tab=usage" onClick={details}>
        <Rows u={u} now={now} />
        <div className="u-foot"><span>{usd(today)} today</span>{u && !u.available && <span>· plan limits n/a</span>}</div>
      </a>
    </div>
  );
}

/** Header chip for when the sidebar is hidden (and on phones): compact bars, details on click. */
export function UsageChip() {
  const sidebar = useStore((s) => s.ui.sidebar);
  const u = useStore((s) => s.planUsage);
  const today = useStore((s) => s.today);
  const now = useNow();
  const [busy, refresh] = useRefresh();
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  if (sidebar && innerWidth > 900) return null;
  return (
    <>
      <button ref={setEl} className="chipx u-chip" title={tip(u)} onClick={() => setOpen((o) => !o)}><Compact u={u} /></button>
      {open && (
        <Popover anchor={el} onClose={() => setOpen(false)} align="right">
          <div className="usage u-pop">
            <Rows u={u} now={now} />
            <div className="u-foot">
              <span>{usd(today)} today</span>
              {u?.error && <span className="u-stale">· stale</span>}
              <button className="ib" style={{ marginLeft: 'auto' }} title="Refresh usage" onClick={refresh}><RefreshCw size={11} className={cx(busy && 'u-spin')} /></button>
            </div>
            <button className="btn sm" style={{ width: '100%', marginTop: 6 }} onClick={() => { setOpen(false); navigate('/settings?tab=usage'); }}>Usage details</button>
          </div>
        </Popover>
      )}
    </>
  );
}
