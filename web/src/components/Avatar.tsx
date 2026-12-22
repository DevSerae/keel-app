import { useEffect, useRef, useState } from 'react';
import { useStore } from '../lib/store';
import type { Settings } from '../lib/types';
import { Modal } from './ui';

export const AVATAR_COLORS: Record<string, string> = {
  violet: 'linear-gradient(135deg,#f0abfc,#818cf8)',
  ocean: 'linear-gradient(135deg,#67e8f9,#3b82f6)',
  mint: 'linear-gradient(135deg,#86efac,#14b8a6)',
  sunset: 'linear-gradient(135deg,#fdba74,#f43f5e)',
  gold: 'linear-gradient(135deg,#fde68a,#f59e0b)',
  slate: 'linear-gradient(135deg,#a1a1aa,#3f3f46)',
};
export const SHAPES = { circle: '50%', rounded: '28%', square: '10%' } as const;
export type Profile = Settings['profile'];
export const DEFAULT_PROFILE: Profile = { name: 'Owner', avatar: '', color: 'violet', text: '', shape: 'circle' };

export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';
/** `color` is a preset name or a custom pair "#rrggbb,#rrggbb". */
export const customPair = (c: string): [string, string] | null => (/^#[0-9a-f]{6},#[0-9a-f]{6}$/i.test(c) ? (c.split(',') as [string, string]) : null);
const background = (c: string) => { const p = customPair(c); return p ? `linear-gradient(135deg,${p[0]},${p[1]})` : AVATAR_COLORS[c] ?? AVATAR_COLORS.violet!; };
const ink = (c: string) => {
  const hex = customPair(c)?.[0];
  if (!hex) return c === 'slate' ? '#f4f4f5' : '#0b0b10';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! > 0.55 ? '#0b0b10' : '#f4f4f5';
};

/** Profile picture: uploaded image, or initials / emoji on the chosen colour and shape. */
export function Avatar({ p, size = 24 }: { p?: Partial<Profile> | null; size?: number }) {
  const q = { ...DEFAULT_PROFILE, ...(p ?? {}) };
  const style = { width: size, height: size, fontSize: Math.round(size * 0.4), borderRadius: SHAPES[q.shape as keyof typeof SHAPES] ?? '50%' };
  if (q.avatar) return <img className="av" src={q.avatar} alt={q.name} style={style} />;
  const label = q.text.trim() || initials(q.name || 'Owner');
  return <span className="av" style={{ ...style, background: background(q.color), color: ink(q.color) }}>{size >= 20 ? label : ''}</span>;
}

/** The owner's avatar from settings. */
export function MyAvatar({ size = 24 }: { size?: number }) {
  const p = useStore((s) => s.settings?.profile);
  return <Avatar p={p} size={size} />;
}

const FRAME = 260, OUT = 256;

/** Drag to position, slider to zoom; returns a square webp data URL. */
export function AvatarCropper({ src, shape, onDone, onClose }: { src: string; shape: string; onDone: (dataUrl: string) => void; onClose: () => void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [off, setOff] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  useEffect(() => {
    const i = new Image();
    i.onload = () => { setImg(i); const s = FRAME / Math.min(i.width, i.height); setOff({ x: (FRAME - i.width * s) / 2, y: (FRAME - i.height * s) / 2 }); };
    i.src = src;
  }, [src]);
  if (!img) return null;
  const scale = (FRAME / Math.min(img.width, img.height)) * zoom;
  const W = img.width * scale, H = img.height * scale;
  const clamp = (o: { x: number; y: number }, w = W, h = H) => ({ x: Math.min(0, Math.max(FRAME - w, o.x)), y: Math.min(0, Math.max(FRAME - h, o.y)) });
  const pos = clamp(off);
  const setZ = (z: number) => {
    // keep the frame centre fixed while zooming
    const s2 = (FRAME / Math.min(img.width, img.height)) * z;
    const cx = (FRAME / 2 - pos.x) / scale, cy = (FRAME / 2 - pos.y) / scale;
    setOff(clamp({ x: FRAME / 2 - cx * s2, y: FRAME / 2 - cy * s2 }, img.width * s2, img.height * s2));
    setZoom(z);
  };
  const done = () => {
    const c = document.createElement('canvas');
    c.width = c.height = OUT;
    c.getContext('2d')!.drawImage(img, -pos.x / scale, -pos.y / scale, FRAME / scale, FRAME / scale, 0, 0, OUT, OUT);
    onDone(c.toDataURL('image/webp', 0.86));
    onClose();
  };
  return (
    <Modal title="Adjust picture" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn p" onClick={done}>Use picture</button></>}>
      <div className="crop" style={{ width: FRAME, height: FRAME }}
        onPointerDown={(e) => { (e.target as HTMLElement).setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, ox: pos.x, oy: pos.y }; }}
        onPointerMove={(e) => { const d = drag.current; if (d) setOff(clamp({ x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y })); }}
        onPointerUp={() => { drag.current = null; }}
        onWheel={(e) => setZ(Math.min(5, Math.max(1, zoom - e.deltaY * 0.002)))}>
        <img src={src} alt="" draggable={false} style={{ width: W, height: H, transform: `translate(${pos.x}px, ${pos.y}px)` }} />
        <div className="crop-mask" style={{ borderRadius: SHAPES[shape as keyof typeof SHAPES] ?? '50%' }} />
      </div>
      <label className="crop-zoom">Zoom <input type="range" min={1} max={5} step={0.01} value={zoom} onChange={(e) => setZ(Number(e.target.value))} /></label>
    </Modal>
  );
}

export const readFile = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error('Could not read that image')); r.readAsDataURL(f); });
