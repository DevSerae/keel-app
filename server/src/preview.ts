import fs from 'node:fs';
import puppeteer, { type Browser } from 'puppeteer-core';

// Headless Chromium for dev-server previews: screenshot a URL, and "pick" the element at a point
// (selector + outerHTML) to quote into the composer.

const CANDIDATES = [process.env.KEEL_CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'].filter(Boolean) as string[];
export const chromiumPath = () => CANDIDATES.find((p) => fs.existsSync(p)) ?? null;

let browser: Promise<Browser> | null = null;
let idle: Timer | null = null;
function getBrowser() {
  const exe = chromiumPath();
  if (!exe) throw new Error('Chromium not found. Install chromium or set KEEL_CHROMIUM.');
  browser ??= puppeteer.launch({ executablePath: exe, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
  if (idle) clearTimeout(idle);
  idle = setTimeout(async () => { const b = await browser; browser = null; await b?.close().catch(() => {}); }, 5 * 60_000);
  return browser;
}

export async function screenshot(url: string, o: { width?: number; height?: number; fullPage?: boolean } = {}) {
  const b = await getBrowser();
  const page = await b.newPage();
  try {
    await page.setViewport({ width: o.width ?? 1280, height: o.height ?? 800, deviceScaleFactor: 1 });
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 30_000 }).catch(() => {});
    const png = await page.screenshot({ type: 'png', fullPage: !!o.fullPage });
    const title = await page.title().catch(() => '');
    return { png: Buffer.from(png), title };
  } finally { await page.close().catch(() => {}); }
}

export async function pick(url: string, x: number, y: number, o: { width?: number; height?: number } = {}) {
  const b = await getBrowser();
  const page = await b.newPage();
  try {
    await page.setViewport({ width: o.width ?? 1280, height: o.height ?? 800 });
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 30_000 }).catch(() => {});
    return await page.evaluate((px: number, py: number) => {
      const el = document.elementFromPoint(px, py) as HTMLElement | null;
      if (!el) return null;
      const sel = (e: Element): string => {
        if (e.id) return `#${CSS.escape(e.id)}`;
        const parts: string[] = [];
        let cur: Element | null = e;
        while (cur && cur.nodeType === 1 && parts.length < 5) {
          let s = cur.tagName.toLowerCase();
          const cls = [...cur.classList].slice(0, 2).map((c) => '.' + CSS.escape(c)).join('');
          s += cls;
          const p: Element | null = cur.parentElement;
          if (p) { const sib = [...p.children].filter((c) => c.tagName === cur!.tagName); if (sib.length > 1) s += `:nth-of-type(${sib.indexOf(cur) + 1})`; }
          parts.unshift(s);
          if (cur.id) break;
          cur = p;
        }
        return parts.join(' > ');
      };
      const r = el.getBoundingClientRect();
      return { selector: sel(el), html: el.outerHTML.slice(0, 3000), text: (el.innerText || '').slice(0, 500), rect: { x: r.x, y: r.y, w: r.width, h: r.height } };
    }, x, y);
  } finally { await page.close().catch(() => {}); }
}
