// WebSocket client with auto-reconnect.
export function normalizeServerUrl(input) {
  let s = String(input || '').trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) s = s.replace(/^http/i, 'ws');
  if (!/^wss?:\/\//i.test(s)) s = 'ws://' + s;
  const u = new URL(s);
  if (!u.pathname || u.pathname === '/') u.pathname = '/ws';
  return u.toString();
}

export class NetClient {
  constructor(url, { name, token, onMessage, onStatus }) {
    this.url = normalizeServerUrl(url);
    this.name = name;
    this.token = token;
    this.onMessage = onMessage;
    this.onStatus = onStatus || (() => {});
    this.closed = false;
    this.retry = 0;
    this.connect();
  }
  connect() {
    this.onStatus('connecting');
    let ws;
    try { ws = new WebSocket(this.url); } catch (e) { this.onStatus('error', e.message); return; }
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.onStatus('open');
      this.send('hello', { name: this.name, token: this.token });
    };
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'welcome') this.token = m.token;
      this.onMessage(m);
    };
    ws.onclose = () => {
      if (this.closed) return;
      this.onStatus('closed');
      const delay = Math.min(10000, 500 * 2 ** this.retry++);
      this.timer = setTimeout(() => this.connect(), delay);
    };
    ws.onerror = () => { /* close follows */ };
  }
  send(t, payload = {}) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify({ t, ...payload }));
  }
  close() {
    this.closed = true;
    clearTimeout(this.timer);
    try { this.ws?.close(); } catch {}
  }
}
