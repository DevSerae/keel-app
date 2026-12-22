import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '../lib/util';

export function Modal({ title, onClose, children, footer, wide }: { title?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  return createPortal(
    <div className="ov" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx('modal', wide && 'wide')}>
        {title && <div className="modal-h">{title}</div>}
        <div className="modal-b">{children}</div>
        {footer && <div className="modal-f">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export const Toggle = ({ on, onChange, title }: { on: boolean; onChange: (v: boolean) => void; title?: string }) => (
  <button type="button" title={title} className={cx('toggle', on && 'on')} onClick={(e) => { e.stopPropagation(); onChange(!on); }} />
);

export function Meter({ label, value, max, fmt = (n: number) => String(n), right }: { label: string; value: number; max: number; fmt?: (n: number) => string; right?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <>
      <div className="meter"><span>{label}</span><b>{right ?? `${fmt(value)}${max ? ` / ${fmt(max)}` : ''}`}</b></div>
      <div className="track"><i className={pct > 90 ? 'err' : pct > 75 ? 'warn' : ''} style={{ width: `${pct}%` }} /></div>
    </>
  );
}

export const Field = ({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) => (
  <div style={{ marginBottom: 14 }}>
    <label className="lbl">{label}</label>
    {children}
    {hint && <div style={{ fontSize: 11.5, color: 'var(--t3)', marginTop: 4 }}>{hint}</div>}
  </div>
);

/** Anchored popover menu. */
export function Popover({ anchor, onClose, children, align = 'left', up }: { anchor: HTMLElement | null; onClose: () => void; children: ReactNode; align?: 'left' | 'right'; up?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    if (!anchor || !ref.current) return;
    const r = anchor.getBoundingClientRect(), m = ref.current.getBoundingClientRect();
    let left = align === 'right' ? r.right - m.width : r.left;
    left = Math.max(8, Math.min(left, innerWidth - m.width - 8));
    let top = up ? r.top - m.height - 6 : r.bottom + 6;
    if (!up && top + m.height > innerHeight - 8) top = Math.max(8, r.top - m.height - 6);
    setPos({ top, left });
  }, [anchor, align, up]);
  useEffect(() => {
    const d = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose(); };
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    setTimeout(() => document.addEventListener('mousedown', d));
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', d); document.removeEventListener('keydown', k); };
  }, [anchor, onClose]);
  return createPortal(<div ref={ref} className="popover" style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999 }} onClick={(e) => e.stopPropagation()}>{children}</div>, document.body);
}

/** Button that opens a popover. */
export function MenuButton({ label, children, className = 'chipx', title, align, up }: { label: ReactNode; children: (close: () => void) => ReactNode; className?: string; title?: string; align?: 'left' | 'right'; up?: boolean }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={setEl} type="button" className={className} title={title} onClick={() => setOpen((o) => !o)}>{label}</button>
      {open && <Popover anchor={el} onClose={() => setOpen(false)} align={align} up={up}>{children(() => setOpen(false))}</Popover>}
    </>
  );
}

export function Confirm({ title, body, ok = 'Confirm', danger, onOk, onClose }: { title: string; body?: ReactNode; ok?: string; danger?: boolean; onOk: () => void; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className={cx('btn', danger ? 'danger' : 'p')} autoFocus onClick={() => { onOk(); onClose(); }}>{ok}</button></>}>
      {body && <div style={{ color: 'var(--t2)' }}>{body}</div>}
    </Modal>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;

/** Prompt-style modal returning a string. */
export function Ask({ title, label, initial = '', multiline, ok = 'Save', onOk, onClose, placeholder }: { title: string; label?: string; initial?: string; multiline?: boolean; ok?: string; onOk: (v: string) => void; onClose: () => void; placeholder?: string }) {
  const [v, setV] = useState(initial);
  const submit = () => { if (v.trim()) { onOk(v.trim()); onClose(); } };
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn p" onClick={submit}>{ok}</button></>}>
      {label && <label className="lbl">{label}</label>}
      {multiline
        ? <textarea className="inp" rows={8} autoFocus value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); }} />
        : <input className="inp" autoFocus value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />}
    </Modal>
  );
}
