import type { ServerWebSocket } from 'bun';

// One WebSocket per open browser tab; every event goes to every tab (single owner).
export type WsData = { kind: 'events' } | { kind: 'term'; id: string };
const clients = new Set<ServerWebSocket<WsData>>();

export const bus = {
  add(ws: ServerWebSocket<WsData>) { clients.add(ws); },
  remove(ws: ServerWebSocket<WsData>) { clients.delete(ws); },
  emit(ev: { t: string; [k: string]: unknown }) {
    const s = JSON.stringify(ev);
    for (const c of clients) c.send(s);
  },
  get count() { return clients.size; },
};
