import { useEffect, useRef } from 'react';
import { EditorState, Compartment } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { indentWithTab } from '@codemirror/commands';
import { oneDark } from '@codemirror/theme-one-dark';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';

function lang(path: string) {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  if (['ts', 'tsx', 'mts', 'cts'].includes(ext)) return javascript({ typescript: true, jsx: ext === 'tsx' });
  if (['js', 'jsx', 'mjs', 'cjs'].includes(ext)) return javascript({ jsx: true });
  if (ext === 'json' || ext === 'jsonc') return json();
  if (['css', 'scss', 'less'].includes(ext)) return css();
  if (['html', 'htm', 'vue', 'svelte'].includes(ext)) return html();
  if (['md', 'mdx', 'markdown'].includes(ext)) return markdown();
  if (ext === 'py') return python();
  return [];
}

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '12.5px', backgroundColor: 'var(--bg)' },
  '.cm-scroller': { fontFamily: '"Geist Mono", ui-monospace, monospace', lineHeight: '1.6' },
  '.cm-gutters': { backgroundColor: 'var(--bg)', borderRight: '1px solid var(--b)', color: 'var(--t3)' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'rgba(139,124,255,.06)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'rgba(139,124,255,.25) !important' },
  '.cm-cursor': { borderLeftColor: 'var(--acc)' },
}, { dark: true });

export function Editor({ path, value, onChange, onSave, readOnly }: { path: string; value: string; onChange?: (v: string) => void; onSave?: () => void; readOnly?: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const cb = useRef({ onChange, onSave });
  cb.current = { onChange, onSave };
  const ro = useRef(new Compartment());
  useEffect(() => {
    const v = new EditorView({
      parent: el.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup, oneDark, theme, lang(path), keymap.of([indentWithTab, { key: 'Mod-s', preventDefault: true, run: () => { cb.current.onSave?.(); return true; } }]),
          ro.current.of(EditorState.readOnly.of(!!readOnly)),
          EditorView.updateListener.of((u) => { if (u.docChanged) cb.current.onChange?.(u.state.doc.toString()); }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
  }, [path]);
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);
  useEffect(() => { view.current?.dispatch({ effects: ro.current.reconfigure(EditorState.readOnly.of(!!readOnly)) }); }, [readOnly]);
  return <div ref={el} style={{ height: '100%', overflow: 'hidden' }} />;
}
