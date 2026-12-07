// The online half (Render). Phones reach this page on their own cell data.
// It sells nothing itself: every tap is handed to the theater laptop, which decides.
const http = require('http');
const { send, body, json, page, staticFile, sse, safeEq } = require('./web.js');

module.exports = function relay() {
  const KEY = process.env.RELAY_KEY || '';
  const VIEW = process.env.VIEW_KEY || '';
  const { BACKUP_URL, BACKUP_KEY } = process.env;
  if (KEY.length < 24) { console.error('RELAY_KEY is missing.'); process.exit(1); }

  let host = null, hostId = '', last = null, seen = 0, seq = 0;
  const waiting = new Map(), phones = new Set(), rate = new Map();
  const online = () => Boolean(host && Date.now() - seen < 50e3);

  function view(sid) {
    if (!last) return { offline: true };
    return { ...last.view, now: last.view.now + (Date.now() - seen), offline: !online(), me: (sid && last.phones[sid]) || null };
  }
  const push = () => phones.forEach((c) => {
    if (c.token && (!last || c.token !== last.token)) { c.write({ ended: true }); return; }
    c.write(view(c.sid));
  });
  function ask(msg) {
    return new Promise((ok) => {
      if (!online()) return ok({ error: 'We lost touch with the box office. Please see a seller.' });
      const id = ++seq;
      const t = setTimeout(() => { waiting.delete(id); ok({ error: 'That took too long. Please try again.' }); }, 8000);
      waiting.set(id, (r) => { clearTimeout(t); waiting.delete(id); ok(r); });
      host.write({ id, ...msg });
    });
  }
  function tooFast(key, max) {
    const n = Date.now(), r = rate.get(key);
    if (!r || n - r.t > 10e3) { rate.set(key, { t: n, c: 1 }); return false; }
    return ++r.c > max;
  }
  setInterval(() => { const n = Date.now(); for (const [k, r] of rate) if (n - r.t > 20e3) rate.delete(k); push(); }, 10e3).unref();

  // Off-site copy of the theater laptop's records.
  let dirty = null;
  setInterval(async () => {
    if (!dirty || !BACKUP_URL) return;
    const out = dirty; dirty = null;
    try {
      const r = await fetch(BACKUP_URL, { method: 'PUT', body: out, signal: AbortSignal.timeout(20e3), headers: { 'content-type': 'application/json', 'x-staff-key': BACKUP_KEY } });
      if (!r.ok) throw new Error(r.status);
    } catch (e) { console.error('backup failed', e.message); dirty = dirty || out; }
  }, +process.env.BACKUP_EVERY || 30e3).unref();

  const SID = /^[a-f0-9]{32}$/;
  return http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, 'http://x'), p = u.pathname;
      if (p === '/health') return json(res, 200, { ok: true });

      if (p.startsWith('/relay/')) {
        if (!safeEq(req.headers['x-relay-key'] || '', KEY)) return json(res, 401, { error: 'no' });
        const from = String(req.headers['x-host'] || '');
        // Only one laptop may run the show. A second one is turned away while the first is alive.
        if (hostId && hostId !== from && online()) return json(res, 423, { error: 'another laptop' });
        if (p === '/relay/stream') {
          if (host) host.end();
          hostId = from;
          const h = sse(req, res, () => { if (host === h) { host = null; push(); } });
          host = h; seen = Date.now();
          return;
        }
        if (from !== hostId) return json(res, 423, {});
        const b = await body(req, 4e6);
        if (p === '/relay/state') {
          seen = Date.now(); last = { view: b.view, phones: b.phones || {}, token: b.token };
          if (b.backup) dirty = JSON.stringify(b.backup);
          push(); return json(res, 200, { ok: true });
        }
        if (p === '/relay/reply') { const w = waiting.get(b.id); if (w) w(b.result); return json(res, 200, { ok: true }); }
        return json(res, 404, {});
      }

      let m;
      // The plain address always opens the current show. Older links carried a show code; send those here too.
      if (p === '/') return page(res, 'pick.html', { MODE: 'phone' });
      if (/^\/s\/[a-f0-9]{12}\/?$/.test(p)) { res.writeHead(302, { location: '/' }); return res.end(); }
      if ((m = p.match(/^(?:\/s\/([a-f0-9]{12}))?\/events$/))) {
        const sid = u.searchParams.get('sid') || '';
        if (!SID.test(sid)) return json(res, 400, { error: 'bad' });
        if (phones.size > 800) return json(res, 503, { error: 'busy' });
        const c = sse(req, res, () => phones.delete(c));
        c.sid = sid; c.token = m[1]; phones.add(c);
        c.write(m[1] && last && last.token !== m[1] ? { ended: true } : view(sid));
        return;
      }
      if ((m = p.match(/^(?:\/s\/([a-f0-9]{12}))?\/op$/)) && req.method === 'POST') {
        const b = await body(req, 2000);
        if (!SID.test(b.sid || '') || !['want', 'confirm', 'cancel'].includes(b.op)) return json(res, 400, { error: 'bad' });
        // Cell carriers share addresses, so the per-address limit is generous.
        const ip = req.headers['cf-connecting-ip'] || req.socket.remoteAddress;
        if (tooFast(b.sid, 30) || tooFast(ip, 200)) return json(res, 429, { error: 'Slow down a moment.' });
        if (!last) return json(res, 503, { error: 'The box office is not online yet. Please see a seller.' });
        if (m[1] && last.token !== m[1]) return json(res, 410, { error: 'This code is from an earlier show. Please scan the one in the lobby.' });
        const r = await ask({ op: b.op, sid: b.sid, token: last.token, seat: String(b.seat || ''), on: Boolean(b.on) });
        return json(res, r.error ? 409 : 200, r);
      }
      if (VIEW && (m = p.match(/^\/m\/([^/]+)(\/events)?$/)) && safeEq(m[1], VIEW)) {
        if (!m[2]) return page(res, 'pick.html', { MODE: 'view' });
        const c = sse(req, res, () => phones.delete(c)); c.viewer = true; phones.add(c); c.write(view()); return;
      }
      return staticFile(res, p);
    } catch (e) { if (!res.headersSent) json(res, e.code === 413 ? 413 : 400, { error: 'Bad request.' }); }
  });
};
