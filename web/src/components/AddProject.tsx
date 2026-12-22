import { useState } from 'react';
import { api } from '../lib/api';
import { toastError, ui, useStore } from '../lib/store';
import { Field, Modal } from './ui';

export function AddProject({ onClose }: { onClose: () => void }) {
  const root = useStore((s) => s.settings?.projectsRoot ?? '~/projects');
  const [mode, setMode] = useState<'open' | 'new' | 'clone'>('open');
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [clone, setClone] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const target = mode === 'open' ? path : `${root.replace(/\/$/, '')}/${name || clone.split('/').pop()?.replace(/\.git$/, '')}`;
      const p = await api.post('/projects', { path: target, name: name || undefined, init: mode === 'new', clone: mode === 'clone' ? clone : undefined });
      ui({ projectId: p.id });
      onClose();
    } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  return (
    <Modal title="Add project" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn p" disabled={busy} onClick={submit}>{busy ? 'Working…' : mode === 'open' ? 'Add' : mode === 'new' ? 'Create' : 'Clone'}</button></>}>
      <div className="seg" style={{ marginBottom: 16 }}>
        {(['open', 'new', 'clone'] as const).map((m) => <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>{m === 'open' ? 'Existing folder' : m === 'new' ? 'New project' : 'Clone repo'}</button>)}
      </div>
      {mode === 'open' && <Field label="Folder path" hint="Absolute path or ~/… on the Keel host."><input className="inp mono" autoFocus value={path} onChange={(e) => setPath(e.target.value)} placeholder="~/code/my-app" onKeyDown={(e) => e.key === 'Enter' && submit()} /></Field>}
      {mode === 'clone' && <Field label="Repository URL" hint="HTTPS or SSH; gh auth is used for private GitHub repos."><input className="inp mono" autoFocus value={clone} onChange={(e) => setClone(e.target.value)} placeholder="https://github.com/you/repo" /></Field>}
      {mode !== 'open' && <Field label="Name" hint={`Created under ${root}`}><input className="inp" autoFocus={mode === 'new'} value={name} onChange={(e) => setName(e.target.value)} placeholder={mode === 'clone' ? 'defaults to the repo name' : 'my-app'} /></Field>}
    </Modal>
  );
}
