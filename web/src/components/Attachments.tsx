import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, ExternalLink, FileText, ImageOff, X } from 'lucide-react';

export type Att = { name: string; mediaType: string; id?: string };
const url = (chatId: string, a: Att) => `/api/attachments/${chatId}/${a.id}`;

/** Thumbnails under a sent message; click an image to view it full size. */
export function Attachments({ chatId, items }: { chatId: string; items: Att[] }) {
  const images = items.filter((a) => a.id && a.mediaType.startsWith('image/'));
  const [view, setView] = useState<number | null>(null);
  return (
    <div className="atts">
      {items.map((a, i) => {
        if (!a.id) return <span key={i} className="chipx" title="Sent before Keel kept attachments, so there is nothing to show"><ImageOff size={12} /> {a.name}</span>;
        if (!a.mediaType.startsWith('image/')) return <a key={i} className="chipx" href={url(chatId, a)} target="_blank" rel="noreferrer"><FileText size={12} /> {a.name}</a>;
        return (
          <button key={i} className="att-th" title={`${a.name} · click to view`} onClick={() => setView(images.indexOf(a))}>
            <img src={url(chatId, a)} alt={a.name} loading="lazy" />
          </button>
        );
      })}
      {view != null && images[view] && <Lightbox chatId={chatId} items={images} index={view} onIndex={setView} onClose={() => setView(null)} />}
    </div>
  );
}

function Lightbox({ chatId, items, index, onIndex, onClose }: { chatId: string; items: Att[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const a = items[index]!;
  const many = items.length > 1;
  const go = (d: number) => onIndex((index + d + items.length) % items.length);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      else if (many && e.key === 'ArrowRight') go(1);
      else if (many && e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  });
  return createPortal(
    <div className="lb" onClick={onClose}>
      <div className="lb-bar" onClick={(e) => e.stopPropagation()}>
        <span className="lb-name">{a.name}{many && <small> · {index + 1} / {items.length}</small>}</span>
        <a className="ib" href={url(chatId, a)} target="_blank" rel="noreferrer" title="Open in new tab"><ExternalLink /></a>
        <button className="ib" title="Close (Esc)" onClick={onClose}><X /></button>
      </div>
      {many && <button className="lb-nav l" title="Previous (←)" onClick={(e) => { e.stopPropagation(); go(-1); }}><ChevronLeft /></button>}
      <img className="lb-img" src={url(chatId, a)} alt={a.name} onClick={(e) => e.stopPropagation()} />
      {many && <button className="lb-nav r" title="Next (→)" onClick={(e) => { e.stopPropagation(); go(1); }}><ChevronRight /></button>}
    </div>,
    document.body,
  );
}
