import { memo, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import hljs from 'highlight.js/lib/common';
import { Check, Copy } from 'lucide-react';
import { copy } from '../lib/util';

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [done, setDone] = useState(false);
  const html = useMemo(() => {
    try { return lang && hljs.getLanguage(lang) ? hljs.highlight(code, { language: lang }).value : code.length < 20_000 ? hljs.highlightAuto(code).value : null; } catch { return null; }
  }, [lang, code]);
  return (
    <div className="code">
      <div className="h"><span>{lang || 'text'}</span><button className="ib" style={{ width: 22, height: 22 }} title="Copy" onClick={() => { void copy(code); setDone(true); setTimeout(() => setDone(false), 1200); }}>{done ? <Check /> : <Copy />}</button></div>
      {html !== null ? <pre dangerouslySetInnerHTML={{ __html: html }} /> : <pre>{code}</pre>}
    </div>
  );
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: ({ children }) => <>{children}</>,
          code: ({ className, children }) => {
            const s = String(children ?? '');
            const m = /language-([\w+-]+)/.exec(className ?? '');
            if (!m && !s.includes('\n')) return <code>{children}</code>;
            return <CodeBlock lang={m?.[1] ?? ''} code={s.replace(/\n$/, '')} />;
          },
          a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>,
        }}
      >{text}</ReactMarkdown>
    </div>
  );
});
