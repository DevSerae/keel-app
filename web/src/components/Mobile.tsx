import { useEffect, useSyncExternalStore } from 'react';
import { getState, ui, useStore } from '../lib/store';

const narrowMq = () => window.matchMedia('(max-width: 900px)');
export const isNarrow = () => narrowMq().matches;
/** phone/tablet with a finger and no hover: Enter should insert a newline, the send button sends */
export const isTouchOnly = () => window.matchMedia('(pointer: coarse) and (hover: none)').matches;
export const buzz = (ms = 8) => { try { navigator.vibrate?.(ms); } catch { /* unsupported */ } };

export function useIsMobile() {
  return useSyncExternalStore(
    (cb) => { const m = narrowMq(); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb); },
    () => narrowMq().matches,
  );
}

// iOS ignores interactive-widget=resizes-content: the on-screen keyboard covers the bottom of a 100dvh layout.
// Track how much of the screen it takes so the composer and terminal keys stay above it.
function useKeyboardInset() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    // Only a focused text field brings up the keyboard. Without this check a zoomed page
    // (pinch, or content wider than the screen) looks like a keyboard and shrinks the app.
    const typing = () => { const a = document.activeElement as HTMLElement | null; return !!a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)); };
    const on = () => {
      const kb = typing() && Math.abs(vv.scale - 1) < 0.01 ? Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)) : 0;
      root.style.setProperty('--kb', kb > 80 ? `${kb}px` : '0px');
      root.classList.toggle('kb-open', kb > 80);
      if (kb > 80 && scrollY) scrollTo(0, 0);
    };
    vv.addEventListener('resize', on);
    vv.addEventListener('scroll', on);
    const later = () => setTimeout(on, 50);
    document.addEventListener('focusin', later);
    document.addEventListener('focusout', later);
    on();
    return () => { vv.removeEventListener('resize', on); vv.removeEventListener('scroll', on); document.removeEventListener('focusin', later); document.removeEventListener('focusout', later); };
  }, []);
}

const NO_SWIPE = 'input, textarea, select, pre, canvas, .xterm, .cm-editor, [contenteditable], [data-no-swipe], .popover, .ov, .term-keys, .drawer';
function blocked(el: EventTarget | null) {
  for (let n = el as HTMLElement | null; n && n !== document.body; n = n.parentElement) {
    if (n.matches(NO_SWIPE)) return true;
    if (n.matches('.sb, .ins')) break; // inside an open drawer: its lists only scroll vertically, the swipe closes it
    const ox = getComputedStyle(n).overflowX; // anything that scrolls sideways (kanban, tables, diffs, tab strips) keeps its own swipes
    if ((ox === 'auto' || ox === 'scroll') && n.scrollWidth > n.clientWidth + 2) return true;
  }
  return !!document.querySelector('.ov');
}

type Mode = 'sb-open' | 'sb-close' | 'ins-open' | 'ins-close';
type G = { x: number; y: number; t: number; mode: Mode | null; locked: boolean; dead: boolean; el: HTMLElement | null; w: number; dx: number };

// Phones: the sidebar and the chat's inspector follow the finger. Swipe right opens the sidebar (or closes the inspector),
// swipe left closes the sidebar (or opens the inspector in a chat). Release past a third of the way, or flick, to commit.
function useDrawerSwipes() {
  useEffect(() => {
    let g: G | null = null;
    const scrim = () => document.querySelector<HTMLElement>('.scrim');
    const clear = (el: HTMLElement | null) => {
      if (el) { el.style.transition = ''; el.style.transform = ''; el.style.visibility = ''; }
      const s = scrim(); if (s) { s.style.transition = ''; s.style.opacity = ''; }
    };
    const down = (e: TouchEvent) => {
      g = isNarrow() && e.touches.length === 1 && !blocked(e.target)
        ? { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY, t: Date.now(), mode: null, locked: false, dead: false, el: null, w: 0, dx: 0 } : null;
    };
    const move = (e: TouchEvent) => {
      if (!g || g.dead) return;
      const t = e.touches[0]!;
      const dx = t.clientX - g.x, dy = t.clientY - g.y;
      if (!g.locked) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        if (Math.abs(dy) > Math.abs(dx)) { g.dead = true; return; } // a scroll
        const s = getState().ui;
        const chat = location.pathname.startsWith('/c/');
        g.mode = s.sidebar ? (dx < 0 ? 'sb-close' : null)
          : chat && s.inspector ? (dx > 0 ? 'ins-close' : null)
          : dx > 0 ? 'sb-open' : chat ? 'ins-open' : null;
        if (!g.mode) { g.dead = true; return; }
        g.locked = true; g.x = t.clientX; g.t = Date.now();
        if (e.cancelable) e.preventDefault(); // claim the gesture before the browser starts scrolling or history-swiping
        g.el = g.mode === 'ins-open' ? null : document.querySelector<HTMLElement>(g.mode.startsWith('sb') ? '.sb' : '.ins');
        g.w = g.el?.offsetWidth || 150;
        if (g.el) { g.el.style.transition = 'none'; g.el.style.visibility = 'visible'; }
        const sc = scrim(); if (sc) sc.style.transition = 'none';
        return;
      }
      e.preventDefault();
      g.dx = t.clientX - g.x;
      const { el, w, mode } = g;
      if (!el) return;
      const off = mode === 'sb-open' ? Math.max(-w, Math.min(0, -w + g.dx)) : mode === 'sb-close' ? Math.max(-w, Math.min(0, g.dx)) : Math.max(0, Math.min(w, g.dx));
      el.style.transform = `translateX(${off}px)`;
      const sc = scrim();
      if (sc) sc.style.opacity = String(mode === 'ins-close' ? 1 - off / w : (w + off) / w);
    };
    const up = () => {
      if (!g?.locked) { g = null; return; }
      const { mode, el, w, dx, t } = g; g = null;
      const v = Math.abs(dx) / Math.max(1, Date.now() - t);
      const commit = Math.abs(dx) > w / 3 || (v > 0.45 && Math.abs(dx) > 30);
      if (mode === 'ins-open') { if (commit && dx < 0) { ui({ inspector: true }); buzz(); } return; }
      if (!el || !mode) return;
      const opening = mode === 'sb-open';
      const goOpen = commit ? opening : !opening; // not committed → back to where it was
      const target = mode.startsWith('sb') ? (goOpen ? 0 : -w) : (goOpen ? 0 : w);
      el.style.transition = 'transform .2s cubic-bezier(.1,.9,.2,1)';
      el.style.transform = `translateX(${target}px)`;
      const sc = scrim();
      if (sc) { sc.style.transition = 'opacity .2s'; sc.style.opacity = goOpen ? '1' : '0'; }
      setTimeout(() => {
        if (commit) {
          if (mode === 'sb-open') ui({ sidebar: true });
          else if (mode === 'sb-close') ui({ sidebar: false });
          else ui({ inspector: false });
          buzz();
        }
        requestAnimationFrame(() => clear(el));
      }, 200);
    };
    const cancel = () => { if (g?.locked) clear(g.el); g = null; };
    addEventListener('touchstart', down, { passive: true });
    addEventListener('touchmove', move, { passive: false });
    addEventListener('touchend', up, { passive: true });
    addEventListener('touchcancel', cancel);
    return () => { removeEventListener('touchstart', down); removeEventListener('touchmove', move); removeEventListener('touchend', up); removeEventListener('touchcancel', cancel); };
  }, []);
}

// Bottom sheets (dialogs on phones): drag the header down to dismiss.
function useSheetSwipe() {
  useEffect(() => {
    let s: { y: number; t: number; modal: HTMLElement; ov: HTMLElement; dy: number } | null = null;
    const down = (e: TouchEvent) => {
      const h = (e.target as HTMLElement).closest?.('.modal-h, .pal-in, .sheet-grip');
      const modal = h?.closest<HTMLElement>('.modal'); const ov = modal?.parentElement;
      if (!isNarrow() || !modal || !ov || e.touches.length !== 1 || (e.target as HTMLElement).closest('input, textarea, button')) { s = null; return; }
      s = { y: e.touches[0]!.clientY, t: Date.now(), modal, ov, dy: 0 };
    };
    const move = (e: TouchEvent) => {
      if (!s) return;
      s.dy = Math.max(0, e.touches[0]!.clientY - s.y);
      s.modal.style.transition = 'none';
      s.modal.style.transform = `translateY(${s.dy}px)`;
      e.preventDefault();
    };
    const up = () => {
      if (!s) return;
      const { modal, ov, dy, t } = s; s = null;
      if (dy > 90 || (dy > 30 && dy / Math.max(1, Date.now() - t) > 0.5)) {
        modal.style.transition = 'transform .16s ease-in';
        modal.style.transform = 'translateY(100%)';
        setTimeout(() => ov.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), 150); // overlay closes on mousedown of itself
        buzz(6);
      } else { modal.style.transition = 'transform .18s var(--dec)'; modal.style.transform = ''; }
    };
    addEventListener('touchstart', down, { passive: true });
    addEventListener('touchmove', move, { passive: false });
    addEventListener('touchend', up, { passive: true });
    return () => { removeEventListener('touchstart', down); removeEventListener('touchmove', move); removeEventListener('touchend', up); };
  }, []);
}

/** Scrim behind the phone drawers + all the touch behaviour. Rendered once by App. */
export function MobileLayer({ chat, path }: { chat: boolean; path: string }) {
  const mobile = useIsMobile();
  const sidebar = useStore((s) => s.ui.sidebar);
  const inspector = useStore((s) => s.ui.inspector);
  useKeyboardInset();
  useDrawerSwipes();
  useSheetSwipe();
  // picking a page or chat in the drawer closes it (also runs on first load: phones start with it shut)
  useEffect(() => { if (isNarrow() && getState().ui.sidebar) ui({ sidebar: false }); }, [path]);
  if (!mobile) return null;
  const on = sidebar || (chat && inspector);
  const close = (e: { preventDefault(): void }) => { e.preventDefault(); ui({ sidebar: false, inspector: false }); };
  return <div className={`scrim${on ? ' on' : ''}`} role="button" aria-label="Close panel" onPointerUp={close} onClick={close} />;
}
