// Runs the real laptop server and the real online page, then hammers them.
let Mx;
const { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { Engine, HOLD_MS } = require('./engine.js'); const { ids } = require('./public/layout.js'); const arts = require('./arts.js');
let pass = 0, fail = 0; const t = (n, c) => { if (c) pass++; else { fail++; console.log('FAIL ' + n); } };
const nap = (ms) => new Promise((r) => setTimeout(r, ms)), sid = () => require('crypto').randomBytes(16).toString('hex');
const throws = (f) => { try { f(); return false; } catch { return true; } };

function engine() {
  let now = 1e6; const e = new Engine(null, () => now); e.addShow({ title: 'T' }); t('388 seats', e.map().length === 388); e.show.open = true;
  t('balcony starts closed', e.map().split('.').length - 1 === 255 && throws(() => e.want('a', 'AA1', true, 'phone')) && throws(() => e.want('a', 'AA1', true, 'staff')));
  e.setBalcony(true); t('balcony opens', e.map() === '.'.repeat(388)); e.want('y', 'AA1', true, 'kiosk'); e.want('y', 'C7', true, 'kiosk'); e.want('w', 'AA2', true, 'kiosk'); const w = e.confirm('w');
  e.setBalcony(false); t('closing drops half-picked balcony seats', e.me('y').seats.join() === 'C7'); t('closing flags taken balcony seats', e.upstairs().join() === 'AA2'); now += HOLD_MS + 1; e.tick(); t('no late balcony sale', throws(() => e.pay(w.id, 'x'))); e.addShow({ title: 'T' }); t('next show still closed', e.map().includes('c')); e.setBalcony(true);
  t('closed until opened', throws(() => e.want('a', 'C7', true, 'kiosk'))); e.show.open = true;
  e.want('a', 'C7', true, 'kiosk'); t('second person refused', throws(() => e.want('b', 'C7', true, 'phone')));
  const o = e.confirm('a'); t('pickup no', o.no === 'R-10'); t('confirm twice same', e.confirm('a').id === o.id); t('no second order while held', throws(() => e.want('a', 'C8', true, 'kiosk')));
  now += HOLD_MS + 1; e.tick(); t('expired reopens', e.isOpen('C7') && e.me('a').status === 'expired');
  e.pay(o.id, 'x'); t('late pay ok while open', o.status === 'sold'); t('pay twice ok', e.pay(o.id, 'x').status === 'sold');
  e.want('b', 'C9', true, 'kiosk'); const p = e.confirm('b'); now += HOLD_MS + 1; e.tick(); e.want('c', 'C9', true, 'kiosk'); t('late pay refused once taken', throws(() => e.pay(p.id)));
  e.applyOnline(e.show.id, ['C7', 'D1']); t('online taken', !e.isOpen('D1')); t('conflict flagged', e.conflicts().length === 1 && e.conflicts()[0].seat === 'C7');
  e.want('s', 'E1', true, 'staff'); e.moveTo(o.id, 's'); t('move', o.seats[0] === 'E1' && e.conflicts().length === 0);
  e.reopen('D1'); t('reopen online', e.isOpen('D1')); e.applyOnline(e.show.id, ['C7', 'D1']); t('reopen sticks', e.isOpen('D1'));
  e.want('s', 'D1', true, 'staff'); e.markOnline('s'); t('manual online', !e.isOpen('D1'));
  e.want('s', 'F2', true, 'staff'); e.block('s'); t('block', !e.isOpen('F2')); e.reopen('F2'); t('unblock', e.isOpen('F2'));
  e.release(o.id); t('release', e.isOpen('E1')); t('bogus seat', throws(() => e.want('z', 'ZZ9', true, 'kiosk')));
  for (let i = 1; i <= 10; i++) e.want('m', 'AA' + i, true, 'phone'); t('max 10', throws(() => e.want('m', 'AA11', true, 'phone')));
  e.show.phone = false; t('phones off', throws(() => e.want('q', 'BB1', true, 'phone')));
  const html = (c) => ids.map((x, i) => `<div class="seat ${i === 0 ? c : ''}   " data-seatid="1" data-seatno="${x}"></div>`).join('');
  t('arts reserved', arts.taken(html('reserved')).join() === ids[0]); t('arts unknown = taken', arts.taken(html('weird')).length === 1); t('arts wheelchair = open', arts.taken(html('wc')).length === 0); t('arts partial page ignored', arts.taken(html('').slice(0, 900)) === null);
  t('arts dates', arts.stamp('Fri, Mar 12th, 2027 at 7:00 pm') === arts.stamp('Fri 3/12/27 7:00pm'));
}

(async () => {
  engine();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rseats-')), HP = 18191, RP = 18192, BP = 18193, KEY = 'k'.repeat(32);
  let saved = ''; const blob = http.createServer((q, r) => { let b = ''; q.on('data', (d) => b += d); q.on('end', () => { saved = b; r.end('{}'); }); }).listen(BP);
  const run = (env) => { const c = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); c.stderr.on('data', (d) => process.stdout.write('[err] ' + d)); return c; };
  const R = () => run({ MODE: 'relay', PORT: RP, RELAY_KEY: KEY, VIEW_KEY: 'viewviewview', BACKUP_URL: 'http://127.0.0.1:' + BP, BACKUP_KEY: 'x', BACKUP_EVERY: 300 });
  const H = () => run({ MODE: '', PORT: HP, DATA_DIR: dir, RELAY_URL: 'http://127.0.0.1:' + RP, RELAY_KEY: KEY });
  let r = R(), h = H(); const base = 'http://127.0.0.1:' + HP, rb = 'http://127.0.0.1:' + RP;
  const up = async (u) => { for (let i = 0; i < 80; i++) { try { if ((await fetch(u + '/health')).ok) return; } catch {} await nap(100); } };
  await up(base); await up(rb);
  const auth = () => JSON.parse(fs.readFileSync(path.join(dir, 'seats.json'))).auth;
  const call = async (u, o, ck) => { const x = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json', cookie: ck || '' }, body: JSON.stringify(o) }); return { code: x.status, ck: (x.headers.get('set-cookie') || '').split(';')[0], ...(await x.json().catch(() => ({}))) }; };
  const login = async (p, st) => (await call(base + '/api/login', { pin: p, station: st })).ck;
  const M = await login(auth().manager, 'Mgr'), B = await login(auth().seller, 'Box Office'), C = await login(auth().seller, 'Concessions'), K = await login(auth().seller, 'Kiosk');
  const op = (o, ck) => call(base + '/api/op', o, ck);
  t('stranger refused', (await op({ op: 'want', sid: sid(), seat: 'C7', on: true })).code === 403); t('kiosk cannot sell', (await op({ op: 'sellNow', sid: sid() }, K)).code === 403); t('seller cannot manage', (await op({ op: 'open', on: true }, B)).code === 403); t('odd op', (await op({ op: 'constructor' }, M)).code === 403);
  t('forged cookie', (await op({ op: 'open' }, M.slice(0, -4) + '0000')).code === 403);
  for (const f of ['/data/seats.json', '/server.js', '/online.json', '/../server.js']) t('private ' + f, (await fetch(base + f)).status === 404 && (await fetch(rb + f)).status === 404);
  await op({ op: 'addShow', title: 'Test <b>', when: 'now' }, M); await op({ op: 'open', on: true }, M); t('seller cannot open balcony', (await op({ op: 'balcony', on: true }, B)).code === 403); await op({ op: 'balcony', on: true }, M);

  // live lines
  async function listen(u, ck) { const seen = [], ac = new AbortController(); const x = await fetch(u, { signal: ac.signal, headers: { cookie: ck || '' } }); (async () => { let b = ''; try { for await (const c of x.body) { b += Buffer.from(c); let i; while ((i = b.indexOf('\n\n')) >= 0) { const e = b.slice(0, i); b = b.slice(i + 2); if (e.startsWith('data: ')) seen.push({ at: Date.now(), ...JSON.parse(e.slice(6)) }); } } } catch {} })(); return { seen, last: () => seen[seen.length - 1], stop: () => ac.abort() }; }
  await nap(1500); let tok = JSON.parse(fs.readFileSync(path.join(dir, 'seats.json'))); tok = tok.shows[tok.current].token;
  const ps = sid(), con = await listen(base + '/api/events?sid=x', C), ph = await listen(rb + '/s/' + tok + '/events?sid=' + ps); await nap(400);
  const pop = (o) => call(rb + '/s/' + tok + '/op', o); const at = (x) => ids.indexOf(x);
  const t0 = Date.now(), bs = sid(); await op({ op: 'want', sid: bs, seat: 'C7', on: true }, B); await op({ op: 'sellNow', sid: bs }, B); await nap(500);
  t('concessions sees box office sale', con.last().map[at('C7')] === 's'); t('phone sees it', ph.last().map[at('C7')] === 's');
  console.log('  sale reached concessions in ' + (con.seen.find((x) => x.map[at('C7')] === 's').at - t0) + ' ms, phone in ' + (ph.seen.find((x) => x.map[at('C7')] === 's').at - t0) + ' ms');
  t('phone takes seat', (await pop({ op: 'want', sid: ps, seat: 'C8', on: true })).me.seats[0] === 'C8'); t('phone refused sold seat', (await pop({ op: 'want', sid: ps, seat: 'C7', on: true })).code === 409);
  const pn = (await pop({ op: 'confirm', sid: ps })).me; t('phone pickup no', /^R-\d+$/.test(pn.no)); await nap(200);
  t('seller sees waiting order', con.last().staff.orders.some((o) => o.no === pn.no && o.status === 'held')); t('no secret ids leak', !JSON.stringify(con.last().staff).includes(ps) && !JSON.stringify(ph.last()).includes('"sid"'));
  await op({ op: 'pay', id: pn.id }, C); await nap(400); t('phone told paid', ph.last().me.status === 'sold'); t('phone cannot use seller ops', (await pop({ op: 'pay', sid: ps, id: pn.id })).code === 400); t('old QR refused', (await call(rb + '/s/' + 'a'.repeat(12) + '/op', { op: 'want', sid: sid(), seat: 'D7', on: true })).code === 410);

  const q = sid(); t('plain address opens the seats', (await (await fetch(rb + '/')).text()).includes('data-mode="phone"') && (await call(rb + '/op', { op: 'want', sid: q, seat: 'E7', on: true })).me.seats[0] === 'E7'); await call(rb + '/op', { op: 'cancel', sid: q }); t('old link forwards', (await fetch(rb + '/s/' + 'a'.repeat(12))).url === rb + '/');

  // team link
  const far = async (p, o, ck, ip) => { const x = await fetch(rb + p, { method: o ? 'POST' : 'GET', redirect: 'manual', headers: { 'content-type': 'application/json', cookie: ck || '', 'cf-connecting-ip': ip || '9.9.9.9' }, body: o ? JSON.stringify(o) : undefined }); const text = await x.text(); let j = {}; try { j = JSON.parse(text); } catch {} return { code: x.status, text, j, ck: (x.headers.get('set-cookie') || '').split(';')[0], to: x.headers.get('location') }; };
  t('team link off by default', (await far('/team/' + auth().team)).code === 404 && (await far('/manage', null, 'team=' + auth().team)).code === 403);
  await op({ op: 'team', on: true }, B); t('seller cannot turn it on', (await far('/team/' + auth().team)).code === 404); await op({ op: 'team', on: true }, M); await nap(500);
  t('wrong team link', (await far('/team/' + 'a'.repeat(32))).code === 404); t('code alone is not enough', (await far('/api/login', { pin: auth().manager, station: 'x' })).code === 403); const T = (await far('/team/' + auth().team)).ck;
  t('short link works', (await far('/staff' + auth().short)).ck === T && (await far('/STAFF' + auth().short)).ck === T); const bad = auth().short === '1111' ? '2222' : '1111'; t('wrong short link', (await far('/staff' + bad)).code === 404); for (let i = 0; i < 16; i++) await far('/staff' + bad, null, '', '7.7.7.7'); t('short link guessing locked', (await far('/staff' + auth().short, null, '', '7.7.7.7')).code === 404);
  t('link alone is not enough', (await far('/manage', null, T)).to === '/login' && (await far('/api/op', { op: 'open', on: false }, T)).code === 403 && (await far('/api/setup', null, T)).code === 404);
  t('private door not reachable', (await far('/start', null, T)).code === 404);
  const F = T + '; ' + (await far('/api/login', { pin: auth().manager, station: 'Home' }, T)).ck; t('remote manager page', (await far('/manage', null, F)).text.includes('Set up for tonight'));
  const lo = await far('/logout', null, F); t('log out', lo.to === '/login' && lo.ck === 'rs=');
  const fs1 = sid(), fl = await listen(rb + '/api/events?sid=' + fs1, F); await nap(300); t('remote sees staff view', fl.last() && fl.last().staff.orders.length > 0 && fl.last().shows.length === 1);
  t('remote picks', (await far('/api/op', { op: 'want', sid: fs1, seat: 'G7', on: true }, F)).j.me.seats[0] === 'G7'); await nap(400); t('remote pick shows live', con.last().map[at('G7')] === 'h' && fl.last().me.seats[0] === 'G7'); await far('/api/op', { op: 'sellNow', sid: fs1 }, F); await nap(400); t('remote sale reaches everyone', con.last().map[at('G7')] === 's' && ph.last().map[at('G7')] === 's');
  const ST = T + '; ' + (await far('/api/login', { pin: auth().seller, station: 'S' }, T)).ck; t('remote seller limited', (await far('/api/op', { op: 'open', on: false }, ST)).code === 403); const KT = T + '; ' + (await far('/api/login', { pin: auth().seller, station: 'Kiosk' }, T)).ck, kl = await listen(rb + '/api/events?sid=x', KT); await nap(300); t('remote kiosk gets no staff list', kl.last() && !kl.last().staff); kl.stop();
  let guess; for (let i = 0; i < 40; i++) guess = await far('/api/login', { pin: '1' }, T, '8.8.8.' + i); t('remote guessing locked from many addresses', guess.code === 429); t('theater sign-in unaffected', (await call(base + '/api/login', { pin: auth().seller, station: 'x' })).code === 200);
  const was = auth().team; await op({ op: 'newTeam' }, M); await nap(500); t('new link kills old', (await far('/team/' + was)).code === 404 && (await far('/api/op', { op: 'open', on: false }, F)).code === 403); await op({ op: 'team', on: false }, M); await nap(300); t('off again', (await far('/team/' + auth().team)).code === 404);
  const ch = await op({ op: 'newCode', which: 'manager' }, M); t('changing the code signs out old holders but not you', (await op({ op: 'open', on: true }, M)).code === 403 && (await op({ op: 'open', on: true }, ch.ck)).code === 200); Mx = ch.ck;

  // 60 people grab the same seat from four kinds of device, then everyone fights over the house
  let res = await Promise.all(Array.from({ length: 60 }, (_, i) => i % 3 ? op({ op: 'want', sid: sid(), seat: 'H10', on: true }, [Mx, B, C, K][i % 4]) : pop({ op: 'want', sid: sid(), seat: 'H10', on: true })));
  t('60 at once, exactly one wins', res.filter((x) => x.me && !x.error && x.me.seats.includes('H10')).length === 1);
  const won = new Map(); let dup = 0, deals = 0;
  await Promise.all(Array.from({ length: 12 }, async (_, w) => { for (let i = 0; i < 45; i++) { const s = sid(), seat = ids[Math.floor(Math.random() * 388)], ck = [B, C][w % 2]; if ((await op({ op: 'want', sid: s, seat, on: true }, ck)).error) continue; if ((await op({ op: 'sellNow', sid: s }, ck)).error) continue; deals++; if (won.has(seat)) dup++; won.set(seat, 1); } }));
  t('random rush: no double sale', dup === 0 && deals > 50); console.log('  rush: ' + deals + ' sales, ' + dup + ' doubles');

  const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'rseats2-')), h2 = run({ MODE: '', PORT: 18194, DATA_DIR: d2, RELAY_URL: 'http://127.0.0.1:' + RP, RELAY_KEY: KEY }); await up('http://127.0.0.1:18194'); await nap(1500); t('second laptop turned away', con.last().relay.up && (await pop({ op: 'want', sid: sid(), seat: 'C7', on: true })).map[at('C7')] === 's'); h2.kill();

  // internet goes out
  r.kill(); await nap(1500); const ns = sid(), free = ids.find((x) => !won.has(x) && !['C7', 'C8', 'H10'].includes(x));
  await op({ op: 'want', sid: ns, seat: free, on: true }, K); t('kiosk works offline', (await op({ op: 'confirm', sid: ns }, K)).me.status === 'held'); await nap(200); t('concessions live offline', con.last().map[at(free)] === 'h'); t('screens say phones off', con.last().relay.up === false);
  r = R(); await up(rb); await nap(5000); t('phones come back', con.last().relay.up === true); const p2 = await listen(rb + '/s/' + tok + '/events?sid=' + sid()); await nap(300); t('phone caught up', p2.last().map[at(free)] === 'h' && !p2.last().offline);

  // laptop dies mid-show
  const before = con.last().map; h.kill('SIGKILL'); await nap(1500); t('phone told lost', p2.last().offline === true); t('phone refused while laptop down', (await pop({ op: 'want', sid: sid(), seat: 'JJ1', on: true })).code === 409);
  h = H(); await up(base); const c2 = await listen(base + '/api/events?sid=x', C); await nap(300); t('every sale survived the crash', [...before].every((x, i) => x !== 's' || c2.last().map[i] === 's')); t('still signed in', c2.last().staff.orders.length > 0);
  await nap(4500); t('phone recovers', p2.last().offline === false); t('backup off site, no codes in it', saved.includes('"shows"') && !saved.includes(auth().secret) && !saved.includes('"auth"'));
  h.kill('SIGKILL'); await nap(400); fs.writeFileSync(path.join(dir, 'seats.json'), '{"sho'); h = H(); await up(base); const c3 = await listen(base + '/api/events?sid=x', C); await nap(300); t('damaged file: uses backup', c3.last() && c3.last().show.title === 'Test <b>');
  t('print list escapes', !(await (await fetch(base + '/print/list', { headers: { cookie: Mx } })).text()).includes('Test <b>')); t('sign', (await (await fetch(base + '/print/sign', { headers: { cookie: Mx } })).text()).includes('<svg')); t('list is private', !(await (await fetch(base + '/print/list', { headers: { cookie: B } })).text()).includes('Sold by'));
  t('home view', (await fetch(rb + '/m/viewviewview')).ok && (await fetch(rb + '/m/wrong')).status === 404);
  for (let i = 0; i < 8; i++) await call(base + '/api/login', { pin: '0' }); t('code guessing locked', (await call(base + '/api/login', { pin: auth().seller })).code === 429);
  console.log(`${pass} passed, ${fail} failed`); h.kill(); r.kill(); blob.close(); process.exit(fail ? 1 : 0);
})();
