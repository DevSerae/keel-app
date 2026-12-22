import { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { cx } from '../lib/util';
import { buzz } from './Mobile';

// Phones have no Esc / Tab / Ctrl / arrows: this strip sends them (shown only on touch screens, see .term-keys).
const KEYS: [string, string][] = [['Esc', '\x1b'], ['Tab', '\t'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['←', '\x1b[D'], ['→', '\x1b[C'], ['^C', '\x03'], ['|', '|'], ['/', '/'], ['~', '~'], ['-', '-']];

export function XtermView({ id }: { id: string }) {
  const el = useRef<HTMLDivElement>(null);
  const send = useRef<(s: string) => void>(() => {});
  const focus = useRef<() => void>(() => {});
  const ctrl = useRef(false);
  const [ctrlOn, setCtrlOn] = useState(false);
  useEffect(() => {
    const term = new XTerm({

      fontFamily: '"Geist Mono", ui-monospace, monospace', fontSize: 12.5, cursorBlink: true, allowProposedApi: true, scrollback: 5000,
      theme: { background: '#08080a', foreground: '#ededf0', cursor: '#8b7cff', selectionBackground: '#8b7cff44', black: '#141418', brightBlack: '#5c5c66', red: '#f87171', green: '#3ecf8e', yellow: '#f5a524', blue: '#7aa2ff', magenta: '#a99dff', cyan: '#5fd4d4', white: '#a1a1aa', brightWhite: '#ededf0' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el.current!);
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws/term/${id}`);
    const resize = () => { try { fit.fit(); if (ws.readyState === 1) ws.send('\x00' + JSON.stringify({ resize: true, cols: term.cols, rows: term.rows })); } catch { /* hidden */ } };
    ws.onopen = () => { resize(); term.focus(); };
    ws.onmessage = (e) => term.write(typeof e.data === 'string' ? e.data : new Uint8Array(e.data));
    send.current = (s) => { if (ws.readyState === 1) ws.send(s); };
    focus.current = () => term.focus();
    const d = term.onData((s) => {
      if (ctrl.current && s.length === 1) { // sticky Ctrl from the key strip: Ctrl+<letter>
        const c = s.toUpperCase().charCodeAt(0);
        if (c >= 64 && c <= 95) s = String.fromCharCode(c - 64);
        ctrl.current = false; setCtrlOn(false);
      }
      send.current(s);
    });
    const ro = new ResizeObserver(() => resize());
    ro.observe(el.current!);
    return () => { ro.disconnect(); d.dispose(); ws.close(); term.dispose(); };
  }, [id]);
  const tap = (s: string) => (e: React.MouseEvent) => { e.preventDefault(); send.current(s); focus.current(); buzz(5); };
  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div ref={el} style={{ flex: 1, minHeight: 0 }} />
      <div className="term-keys" onMouseDown={(e) => e.preventDefault()}>
        <button className={cx(ctrlOn && 'on')} onClick={(e) => { e.preventDefault(); ctrl.current = !ctrl.current; setCtrlOn(ctrl.current); focus.current(); buzz(5); }}>Ctrl</button>
        {KEYS.map(([l, s]) => <button key={l} onClick={tap(s)}>{l}</button>)}
      </div>
    </div>
  );
}

