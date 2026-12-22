import { useState } from 'react';
import { api } from '../lib/api';
import { boot } from '../lib/store';

export function Login() {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const go = async () => {
    try { await api.post('/login', { password: pw }); await boot(); } catch { setErr('Wrong password'); }
  };
  return (
    <div style={{ height: '100%', display: 'grid', placeItems: 'center' }}>
      <div className="panel" style={{ width: 340, padding: 28, textAlign: 'center' }}>
        <div className="logo" style={{ width: 44, height: 44, borderRadius: 12, margin: '0 auto 14px' }} />
        <div style={{ fontSize: 18, fontWeight: 600, marginBottom: 4 }}>Keel</div>
        <div style={{ color: 'var(--t3)', fontSize: 13, marginBottom: 18 }}>Sign in to continue</div>
        <input className="inp" type="password" autoFocus value={pw} placeholder="Password" onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go()} />
        {err && <div style={{ color: 'var(--err)', fontSize: 12.5, marginTop: 8 }}>{err}</div>}
        <button className="btn p" style={{ width: '100%', marginTop: 12, justifyContent: 'center' }} onClick={go}>Sign in</button>
      </div>
    </div>
  );
}
