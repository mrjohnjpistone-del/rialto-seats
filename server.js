// Rialto walk-in seats. Zero dependencies.
//   MODE=relay  -> the online half that phones reach (relay.js)
//   otherwise   -> the theater laptop, which owns every seat and needs no internet
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { Engine, Refuse } = require('./engine.js');
const { send, json, page, staticFile, body, sse, safeEq } = require('./web.js');
const PORT = +(process.env.PORT || 8090);

if (process.env.MODE === 'relay') {
  require('./relay.js')().listen(PORT, () => console.log('relay on ' + PORT));
} else startHost();

function startHost() {
  const arts = require('./arts.js'), qrcode = require('./qrcode.js');
  const { ids, seats: LAY } = require('./public/layout.js');
  const DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
  fs.mkdirSync(DIR, { recursive: true });
  const FILE = path.join(DIR, 'seats.json'), BAK = path.join(DIR, 'seats.backup.json'), LOG = path.join(DIR, 'sales-log.txt');
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'online.json'), 'utf8')); } catch {}
  const RELAY = process.env.RELAY_URL || cfg.url || '', RKEY = process.env.RELAY_KEY || cfg.key || '', VIEWKEY = cfg.view || '';

  // ── records: written to disk before anyone is told "yes" ──
  function load() {
    for (const f of [FILE, BAK]) { try { const s = JSON.parse(fs.readFileSync(f, 'utf8')); if (s.shows) return s; } catch (e) { if (e.code !== 'ENOENT') console.error('Could not read ' + f); } }
    if (fs.existsSync(FILE)) { console.error('The records are damaged. Not starting over on top of them: ' + FILE); process.exit(1); }
    return null;
  }
  const eng = new Engine(load());
  const pin = () => String(crypto.randomInt(100000, 1000000));
  if (!eng.s.auth) eng.s.auth = { seller: pin(), manager: pin(), secret: crypto.randomBytes(32).toString('hex'), boot: crypto.randomBytes(16).toString('hex') };
  const A = () => eng.s.auth;
  if (!A().team) A().team = crypto.randomBytes(16).toString('hex');
  const short = () => String(crypto.randomInt(1000, 10000));
  if (!A().short) A().short = short();
  if (!A().host) A().host = crypto.randomBytes(8).toString('hex');
  const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  function writeFile(text) {
    const tmp = FILE + '.tmp', fd = fs.openSync(tmp, 'w');
    try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    for (let i = 0; ; i++) { try { fs.renameSync(tmp, FILE); return; } catch (e) { if (i > 8) throw e; nap(25); } } // antivirus can briefly lock the file
  }
  let good = JSON.stringify(eng.s); writeFile(good); fs.copyFileSync(FILE, BAK);
  fs.writeFileSync(path.join(DIR, 'open-key.txt'), A().boot);
  setInterval(() => { try { fs.copyFileSync(FILE, BAK); } catch {} }, 5 * 60e3).unref();
  const log = (t) => { try { fs.appendFileSync(LOG, new Date().toLocaleString('en-US') + '  ' + t + '\r\n'); } catch {} };

  function act(fn) {
    try {
      const r = fn(); const text = JSON.stringify(eng.s);
      if (text !== good) { writeFile(text); good = text; changed(); }
      return r;
    } catch (e) { eng.s = JSON.parse(good); throw e; }
  }

  // ── live updates ──
  const clients = new Set();
  function viewFor(c) {
    const v = { ...eng.publicView(), me: eng.me(c.sid) };
    if (c.role !== 'kiosk') { v.staff = eng.staffView(); v.relay = { set: Boolean(RELAY), up: relayUp, other: relayOther }; }
    if (c.role === 'manager') v.shows = Object.values(eng.s.shows).map((s) => ({ id: s.id, title: s.title, when: s.when, practice: s.practice })).reverse();
    return v;
  }
  function changed() { clients.forEach((c) => c.write(viewFor(c))); relaySoon(); }
  setInterval(() => { try { act(() => eng.tick()); } catch (e) { console.error(e.message); } }, 1000).unref();

  // ── line out to the online page ──
  let relayUp = false, relayOther = false, backupAt = 0, timer = null;
  const post = (p, o) => fetch(RELAY + p, { method: 'POST', body: JSON.stringify(o), signal: AbortSignal.timeout(15e3), headers: { 'content-type': 'application/json', 'x-relay-key': RKEY, 'x-host': A().host } });
  let pushing = false, again = false;
  async function relayState() {
    if (!RELAY) return;
    if (pushing) { again = true; return; }
    pushing = true;
    try {
      do {
        again = false;
        const o = { view: eng.publicView(), phones: eng.phonesView(), token: eng.show && eng.show.token };
        if (eng.s.remote) { o.team = A().team; o.short = A().short; o.staff = { seller: viewFor({ role: 'seller' }), manager: viewFor({ role: 'manager' }) }; o.devices = eng.devicesView(); }
        if (Date.now() - backupAt > 20e3) { backupAt = Date.now(); const { auth, ...rest } = eng.s; o.backup = rest; }
        await post('/relay/state', o);
      } while (again);
    } catch {} finally { pushing = false; }
  }
  function relaySoon() { if (RELAY && !timer) timer = setTimeout(() => { timer = null; relayState(); }, 60); }
  function setUp(v) { if (v !== relayUp) { relayUp = v; clients.forEach((c) => c.write(viewFor(c))); } }
  async function relayLoop() {
    for (;;) {
      const ac = new AbortController(); let dog;
      const pet = (ms) => { clearTimeout(dog); dog = setTimeout(() => ac.abort(), ms); };
      try {
        pet(90e3); // the free online service may need a minute to wake up
        const r = await fetch(RELAY + '/relay/stream', { signal: ac.signal, headers: { 'x-relay-key': RKEY, 'x-host': A().host } });
        relayOther = r.status === 423;
        if (!r.ok) throw new Error('online page answered ' + r.status);
        await relayState(); setUp(true);
        let buf = ''; const dec = new TextDecoder();
        for await (const chunk of r.body) {
          pet(20e3); buf += dec.decode(chunk, { stream: true });
          let i; while ((i = buf.indexOf('\n\n')) >= 0) {
            const ev = buf.slice(0, i); buf = buf.slice(i + 2);
            if (ev.startsWith('data: ')) fromPhone(JSON.parse(ev.slice(6)));
          }
        }
      } catch {}
      clearTimeout(dog); ac.abort(); setUp(false);
      await new Promise((ok) => setTimeout(ok, 3000));
    }
  }
  // A team member somewhere else: the online page passes their request here and it goes through the same sign-in.
  const TUNNEL = crypto.randomBytes(16).toString('hex'), REMOTE_OK = /^\/(login|logout|manage|sell|kiosk|sold\.csv|api\/(login|op|sync|arts|setup)|print\/(list|sign))$/;
  async function fromTeam(m) {
    let result = { status: 403, body: '{"error":"Remote access is off."}', headers: { 'content-type': 'application/json' } };
    try {
      if (eng.s.remote && REMOTE_OK.test(m.http.path)) {
        const r = await fetch('http://127.0.0.1:' + PORT + m.http.path, { method: m.http.method === 'POST' ? 'POST' : 'GET', body: m.http.method === 'POST' ? m.http.body : undefined, redirect: 'manual', signal: AbortSignal.timeout(40e3), headers: { cookie: m.http.cookie || '', 'content-type': m.http.type || 'text/plain', 'x-tunnel': TUNNEL, 'x-from': String(m.http.ip) } });
        const headers = {}; for (const h of ['content-type', 'location', 'content-disposition']) if (r.headers.get(h)) headers[h] = r.headers.get(h);
        if (r.headers.getSetCookie()[0]) headers['set-cookie'] = r.headers.getSetCookie()[0];
        result = { status: r.status, headers, body: await r.text() };
      }
    } catch { result = { status: 502, body: '{"error":"The theater laptop did not answer."}', headers: { 'content-type': 'application/json' } }; }
    post('/relay/reply', { id: m.id, result }).catch(() => {});
  }
  function fromPhone(m) {
    if (m.http) return fromTeam(m);
    if (m.whois !== undefined) { const w = eng.s.remote && who({ headers: { cookie: m.whois } }); post('/relay/reply', { id: m.id, result: { role: w ? w.role : null } }).catch(() => {}); return; }
    let result;
    try {
      if (!eng.show || m.token !== eng.show.token) throw new Refuse('This code is from an earlier show.');
      act(() => m.op === 'want' ? eng.want(m.sid, m.seat, m.on, 'phone') : m.op === 'confirm' ? eng.confirm(m.sid) : eng.cancel(m.sid));
      result = { ...eng.publicView(), me: eng.me(m.sid) };
    } catch (e) { result = { error: e instanceof Refuse ? e.message : 'Something went wrong. Please see a seller.', ...eng.publicView(), me: eng.me(m.sid) }; }
    post('/relay/reply', { id: m.id, result }).catch(() => {});
  }
  if (RELAY) { relayLoop(); setInterval(() => { backupAt = Math.min(backupAt, Date.now() - 1); relayState(); }, 20e3).unref(); }

  // ── online sales from Arts People ──
  async function sync(why) {
    const sh = eng.show; if (!sh || !sh.arts) return;
    try {
      const r = await arts.soldOnline(sh.arts);
      act(() => {
        const s = eng.s.shows[sh.id]; if (!s) return;
        if (r.seats) eng.applyOnline(sh.id, r.seats);
        else s.syncNote = s.syncedAt ? 'Online sales have closed. Using the last copy.' : 'This show is not on sale online, so no online seats were copied.';
      });
    } catch (e) {
      act(() => { const s = eng.s.shows[sh.id]; if (s) s.syncNote = 'Could not reach online sales.' + (s.syncedAt ? ' Using the last copy.' : ' No online seats have been copied yet.'); });
      if (why === 'open') return;
    }
  }
  setInterval(() => { const s = eng.show; if (s && s.arts && !/have closed/.test(s.syncNote)) sync('timer'); }, 3 * 60e3).unref();

  // ── sign-in ──
  // The code is part of the signature, so changing a code signs out everyone who used it.
  const sign = (t, role) => crypto.createHmac('sha256', A().secret + (role === 'manager' ? A().manager : A().seller)).update(t).digest('hex');
  function cookie(role, station) {
    const t = Buffer.from(JSON.stringify({ role, station, exp: Date.now() + 20 * 3600e3 })).toString('base64url');
    return { 'set-cookie': 'rs=' + t + '.' + sign(t, role) + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=72000' };
  }
  function who(req) {
    const m = (req.headers.cookie || '').match(/(?:^|;\s*)rs=([\w-]+)\.([a-f0-9]+)/);
    if (!m) return null;
    try { const w = JSON.parse(Buffer.from(m[1], 'base64url')); return Object.hasOwn(RANK, w.role) && safeEq(sign(m[1], w.role), m[2]) && w.exp > Date.now() ? w : null; } catch { return null; }
  }
  const fails = new Map();
  const RANK = { kiosk: 1, seller: 2, manager: 3 };
  const addrs = () => Object.entries(os.networkInterfaces()).filter(([n]) => !/vEthernet|WSL|docker|VirtualBox|VMware|Bluetooth/i.test(n)).flatMap(([, l]) => l).filter((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254')).map((i) => i.address);
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function qr(text) { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 8, margin: 16, scalable: true }); }

  const OPS = {
    want: [1, (b, w) => eng.want(b.sid, b.seat, Boolean(b.on), w.role === 'kiosk' ? 'kiosk' : 'staff')],
    confirm: [1, (b) => eng.confirm(b.sid)],
    cancel: [1, (b) => eng.cancel(b.sid)],
    pay: [2, (b, w) => { const o = eng.pay(b.id, w.station); log('SOLD ' + o.no + ' ' + o.seats.join(' ') + ' by ' + w.station); }],
    sellNow: [2, (b, w) => { const o = eng.sellNow(b.sid, w.station); log('SOLD ' + o.no + ' ' + o.seats.join(' ') + ' by ' + w.station); }],
    release: [2, (b, w) => { const o = eng.release(b.id); log('RELEASED ' + o.no + ' ' + o.seats.join(' ') + ' by ' + w.station); }],
    moveTo: [2, (b, w) => { const was = eng.order(b.id).seats.join(' '); const o = eng.moveTo(b.id, b.sid); log('MOVED ' + o.no + ' from ' + was + ' to ' + o.seats.join(' ') + ' by ' + w.station); }],
    markOnline: [2, (b) => eng.markOnline(b.sid)],
    reopen: [2, (b, w) => { eng.reopen(b.seat); log('REOPENED ' + b.seat + ' by ' + w.station); }],
    block: [3, (b) => eng.block(b.sid)],
    addShow: [3, (b) => { eng.addShow({ title: b.title, when: b.when, arts: b.arts && /^\d+$/.test(b.arts.show) ? { show: b.arts.show, when: String(b.arts.when) } : null, practice: Boolean(b.practice) }); }],
    pickShow: [3, (b) => eng.pickShow(b.id)],
    delShow: [3, (b) => { const s = eng.s.shows[b.id]; if (!s || !s.practice) throw new Refuse('Only practice shows can be deleted.'); delete eng.s.shows[b.id]; if (eng.s.current === b.id) eng.s.current = null; }],
    open: [3, (b) => { eng.need().open = Boolean(b.on); log((b.on ? 'OPENED ' : 'CLOSED ') + eng.show.title + ' ' + eng.show.when); }],
    phone: [3, (b) => { eng.need().phone = Boolean(b.on); }],
    balcony: [3, (b) => { eng.setBalcony(b.on); log('BALCONY ' + (b.on ? 'opened' : 'closed')); }],
    team: [3, (b, w) => { eng.s.remote = Boolean(b.on); log('TEAM LINK ' + (b.on ? 'on' : 'off') + ' by ' + w.station); }],
    newTeam: [3, () => { A().team = crypto.randomBytes(16).toString('hex'); const was = A().short; while (A().short === was) A().short = short(); }],
    newCode: [3, (b) => { if (b.which !== 'seller' && b.which !== 'manager') throw new Refuse('?'); A()[b.which] = pin(); }],
  };

  const BACK = '<div class="nav"><a href="/manage">&#9664; Back to Manager</a><button onclick="print()">Print</button></div><style>.nav{display:flex;justify-content:space-between;gap:16px;background:#b5121b;padding:14px 18px;margin:0 0 18px;font-family:Arial,sans-serif;position:sticky;top:0}.nav a,.nav button{font:bold 22px Arial,sans-serif!important;margin:0!important;padding:14px 22px;border:3px solid #f6b81a;border-radius:12px;background:#fff;color:#b5121b;text-decoration:none;cursor:pointer}@media print{.nav{display:none!important}}</style>';
  const STYLE = '<style>@page{margin:.6in}body{font:15px/1.4 Arial,sans-serif;color:#111;margin:0}.in{margin:24px}h1{margin:0 0 4px}table{border-collapse:collapse;width:100%;margin-top:14px}td,th{border:1px solid #999;padding:5px 8px;text-align:left}@media print{button{display:none}}</style>';
  // Keep a Windows laptop from falling asleep while this is running.
  if (process.platform === 'win32' && process.env.KEEP_AWAKE) require('child_process').spawn('powershell', ['-NoProfile', '-Command',
    `Add-Type -Name P -Namespace W -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'; [void][W.P]::SetThreadExecutionState(2147483651); Wait-Process -Id ${process.pid}`], { stdio: 'ignore', windowsHide: true }).on('error', () => {});
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x'), p = u.pathname, w = who(req), rank = w ? RANK[w.role] : 0;
    const home = { kiosk: '/kiosk', seller: '/sell', manager: '/manage' };
    const go = (to, extra) => { res.writeHead(302, { location: to, ...extra }); res.end(); };
    try {
      if (p === '/health') return json(res, 200, { ok: true, app: 'rialto-seats' });
      if (p === '/start') { if (!safeEq(u.searchParams.get('k') || '', A().boot)) return go('/'); return go('/manage', cookie('manager', 'Manager laptop')); }
      if (p === '/') return w ? go(home[w.role]) : page(res, 'login.html', { BACK: '' });
      if (p === '/logout') return go('/login', { 'set-cookie': 'rs=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0' });
      if (p === '/login') return page(res, 'login.html', { BACK: w ? `<a class="back" href="${home[w.role]}">&#9664; Back</a>` : '' });
      if (p === '/api/login' && req.method === 'POST') {
        const far = req.headers['x-tunnel'] === TUNNEL, b = await body(req), ip = far ? 'far ' + req.headers['x-from'] : req.socket.remoteAddress, f = fails.get(ip);
        const g = fails.get('far'); if (far && g && g.n >= 30 && Date.now() - g.t < 15 * 60e3) return json(res, 429, { error: 'Too many wrong codes. Wait 15 minutes.' });
        if (far && !safeEq(b.pin, A().manager) && !safeEq(b.pin, A().seller)) fails.set('far', { n: (g && Date.now() - g.t < 15 * 60e3 ? g.n : 0) + 1, t: Date.now() });
        if (f && f.n >= 8 && Date.now() - f.t < 5 * 60e3) return json(res, 429, { error: 'Too many tries. Wait 5 minutes.' });
        const role = safeEq(b.pin, A().manager) ? 'manager' : safeEq(b.pin, A().seller) ? 'seller' : null;
        if (!role) { fails.set(ip, { n: (f && Date.now() - f.t < 5 * 60e3 ? f.n : 0) + 1, t: Date.now() }); return json(res, 401, { error: 'That code is not right.' }); }
        fails.delete(ip);
        const kiosk = b.station === 'Kiosk';
        return json(res, 200, { to: kiosk ? '/kiosk' : home[role] }, cookie(kiosk ? 'kiosk' : role, String(b.station || 'Box Office').slice(0, 30)));
      }
      if (p === '/kiosk') return rank >= 1 ? page(res, 'pick.html', { MODE: 'kiosk' }) : go('/login');
      if (p === '/sell') return rank === 3 ? go('/manage') : rank === 2 ? page(res, 'sell.html', { STATION: esc(w.station), ROLE: 'seller' }) : go('/login');
      if (p === '/manage') return rank >= 3 ? page(res, 'sell.html', { STATION: esc(w.station), ROLE: 'manager' }) : go('/login');

      if (p === '/api/events') {
        if (!rank) return json(res, 401, {});
        const c = sse(req, res, () => clients.delete(c));
        c.role = w.role; c.sid = u.searchParams.get('sid') || ''; clients.add(c); c.write(viewFor(c)); return;
      }
      if (p === '/api/op' && req.method === 'POST') {
        const b = await body(req), op = Object.hasOwn(OPS, b.op) && OPS[b.op];
        if (!op || rank < op[0]) return json(res, 403, { error: 'Please sign in again.' });
        const c = { role: w.role, sid: String(b.sid || '') };
        try { act(() => op[1](b, w)); if ((b.op === 'open' && b.on) || b.op === 'addShow' || b.op === 'pickShow') sync('open'); if (b.op === 'team') relaySoon(); return json(res, 200, viewFor(c), b.op === 'newCode' ? cookie(w.role, w.station) : {}); }
        catch (e) { if (!(e instanceof Refuse)) { console.error(e); return json(res, 500, { error: 'The laptop could not save that. Nothing was changed.' }); } return json(res, 409, { error: e.message, ...viewFor(c) }); }
      }
      if (rank >= 3) {
        if (p === '/api/sync' && req.method === 'POST') { await sync('ask'); return json(res, 200, { note: eng.show && eng.show.syncNote }); }
        if (p === '/api/arts') { try { return json(res, 200, await arts.listShows()); } catch (e) { return json(res, 502, { error: 'Could not reach the ticket site.' }); } }
        if (p === '/api/setup') {
          return json(res, 200, { seller: A().seller, manager: A().manager, remote: Boolean(eng.s.remote), team: RELAY ? RELAY + '/staff' + A().short : '', view: RELAY && VIEWKEY ? RELAY + '/m/' + VIEWKEY : '', addrs: addrs().map((a) => ({ url: 'http://' + a + ':' + PORT, qr: qr('http://' + a + ':' + PORT) })) });
        }
        const sh = eng.show;
        if (p === '/print/sign') {
          if (!RELAY) return send(res, 200, '<!doctype html><title>Lobby sign</title>' + BACK + '<h1 style="font-family:Arial;padding:20px">The online page is not connected yet.</h1>');
          const url = RELAY + '/', plain = RELAY.replace(/^https?:\/\//, '');
          return send(res, 200, `<!doctype html><title>Lobby sign</title><style>@font-face{font-family:Lime;src:url(/limelight.ttf)}@page{size:letter;margin:.5in}body{font-family:Arial,sans-serif;text-align:center;margin:0;color:#1c1410}img{height:1.5in}h1{font:400 50pt/1.05 Lime,serif;color:#b5121b;margin:.15in 0}.q{width:4.5in;margin:0 auto;border:8px solid #b5121b;border-radius:16px}.q svg{display:block;width:100%;height:auto}h2{font-size:24pt;margin:.2in 0 .05in}p{font-size:18pt;margin:.08in}button{font-size:16pt;margin:10px}@media print{button{display:none}}</style>${BACK}<img src="/logo.png"><h1>Pick your seats</h1><div class="q">${qr(url)}</div><h2>Scan with your phone camera</h2><p>1. Tap the seats you want.&nbsp;&nbsp; 2. Get your pickup number.<br>3. Pay at the box office or concessions within 2 minutes.</p><p>Or type in <b>${esc(plain)}</b></p>`);
        }
        if ((p === '/print/list' || p === '/sold.csv') && sh) {
          const own = eng.owners(), on = eng.onlineSet(), bl = new Set(sh.blocked);
          const rows = LAY.map((s) => { const o = own.get(s.id); return o && o.status === 'sold' ? [s.id, 'Walk-in', o.no, o.by] : on.has(s.id) ? [s.id, 'Online', '', ''] : bl.has(s.id) ? [s.id, 'Blocked', '', ''] : null; }).filter(Boolean);
          const n = (k) => rows.filter((r) => r[1] === k).length;
          if (p === '/sold.csv') return send(res, 200, 'Seat,Type,Pickup number,Sold by\r\n' + rows.map((r) => r.map((x) => '"' + String(x || '').replace(/"/g, '""').replace(/^[=+@-]/, "'$&") + '"').join(',')).join('\r\n'), 'text/csv', { 'content-disposition': 'attachment; filename="rialto-seats.csv"' });
          return send(res, 200, `<!doctype html><title>Seats sold</title>${STYLE}${BACK}<div class="in"><h1>${esc(sh.title)}</h1>${esc(sh.when)}<p><b>${n('Walk-in')}</b> walk-in, <b>${n('Online')}</b> online, <b>${n('Blocked')}</b> blocked, <b>${[...eng.map()].filter((x) => x === '.').length}</b> open${eng.s.balcony === true ? '' : ' (balcony closed)'}</p><table><tr><th>Seat<th>Type<th>Pickup number<th>Sold by</tr>${rows.map((r) => '<tr>' + r.map((x) => '<td>' + esc(x)).join('') + '</tr>').join('')}</table>`);
        }
      }
      if (p === '/print/list' || p === '/print/sign') return rank >= 3 ? send(res, 200, '<!doctype html><title>No show</title>' + BACK + '<h1 style="font-family:Arial;padding:20px">Pick a show on the Manager page first.</h1>') : go('/login');
      return staticFile(res, p);
    } catch (e) { if (!res.headersSent) json(res, 400, { error: 'Bad request.' }); }
  });
  server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? 'Rialto Seats is already running on this laptop.' : e.message); process.exit(e.code === 'EADDRINUSE' ? 3 : 1); });
  if (process.env.OPEN) server.once('listening', () => require('child_process').spawn('rundll32.exe', ['url.dll,FileProtocolHandler', 'http://localhost:' + PORT + '/start?k=' + A().boot], { stdio: 'ignore' }).on('error', () => {}));
  server.listen(PORT, '0.0.0.0', () => console.log('\n  RIALTO SEATS IS RUNNING. Leave this window open during the show.\n\n  Other devices on the theater Wi-Fi:\n' + addrs().map((a) => '     http://' + a + ':' + PORT).join('\n') + '\n'));
}
