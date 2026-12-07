const fs = require('fs'), path = require('path'), crypto = require('crypto');
const PUB = path.join(__dirname, 'public');
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.ttf': 'font/ttf', '.html': 'text/html; charset=utf-8' };
const ASSETS = new Set(['/layout.js', '/map.js', '/pick.js', '/sell.js', '/manage.js', '/app.css', '/logo.png', '/limelight.ttf']);
const HEAD = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'cache-control': 'no-store' };

function send(res, code, text, type = 'text/html; charset=utf-8', extra = {}) { res.writeHead(code, { ...HEAD, 'content-type': type, ...extra }); res.end(text); }
const json = (res, code, o, extra) => send(res, code, JSON.stringify(o), 'application/json', extra);
function page(res, file, vars = {}) {
  let t = fs.readFileSync(path.join(PUB, file), 'utf8');
  if (vars.ROLE !== 'manager') t = t.replace(/<!--M-->[\s\S]*?<!--\/M-->/g, ''); // manager-only parts
  for (const k in vars) t = t.split('{{' + k + '}}').join(vars[k]);
  send(res, 200, t);
}
function staticFile(res, p) {
  if (!ASSETS.has(p)) return send(res, 404, '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>The Rialto</title><link rel="stylesheet" href="/app.css"><div class="full"><h1>That page is not here</h1><a class="back" href="/">&#9664; Go back</a></div>');
  const big = /\.(png|ttf)$/.test(p);
  send(res, 200, fs.readFileSync(path.join(PUB, p.slice(1))), TYPES[path.extname(p)], { 'cache-control': big ? 'public, max-age=86400' : 'no-cache' });
}
function body(req, max = 1e5) {
  return new Promise((ok, no) => {
    if (!/^application\/json/.test(req.headers['content-type'] || '')) return no(new Error('json only'));
    let n = 0; const parts = [];
    req.on('data', (d) => { n += d.length; if (n > max) { const e = new Error('too big'); e.code = 413; no(e); req.destroy(); } else parts.push(d); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(parts).toString() || '{}')); } catch (e) { no(e); } });
    req.on('error', no);
  });
}
// A live line to one device. Pings let the device notice a dead connection quickly.
function sse(req, res, closed) {
  res.writeHead(200, { ...HEAD, 'content-type': 'text/event-stream', 'x-accel-buffering': 'no' });
  res.write(':ok\n\n');
  const t = setInterval(() => res.write('event: ping\ndata: 1\n\n'), 5000);
  let done = false;
  const fin = () => { if (done) return; done = true; clearInterval(t); closed(); };
  res.on('close', fin); res.on('error', fin);
  return { write: (o) => { if (!done) res.write('data: ' + JSON.stringify(o) + '\n\n'); }, end: () => { fin(); res.end(); } };
}
function safeEq(a, b) {
  const h = (x) => crypto.createHash('sha256').update(String(x)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}
module.exports = { send, json, page, staticFile, body, sse, safeEq };
