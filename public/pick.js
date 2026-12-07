// The customer's screen: lobby kiosk, a phone, or a look-only view.
(function () {
  const $ = (i) => document.getElementById(i), mode = document.body.dataset.mode;
  const kiosk = mode === 'kiosk', phone = mode === 'phone', look = mode === 'view';
  const base = location.pathname.replace(/\/$/, '');
  const KEY = 'rialto-' + base;
  let sid = (phone && localStorage.getItem(KEY)) || newSid();
  if (phone) localStorage.setItem(KEY, sid);
  let d = null, ok = false, floor = 'O', side = 'C', busy = false, touched = Date.now(), fullAt = 0;
  // What this person has asked for, shown at once and corrected by the laptop's answer.
  const pend = new Map();

  const maps = { O: SeatMap($('O'), 'O', tap), B: SeatMap($('B'), 'B', tap) };
  const small = matchMedia('(max-width:600px)');
  function frame() {
    ['O', 'B'].forEach((f) => { $(f).hidden = f !== floor; maps[f].zoom(small.matches ? side : 'A'); });
    document.querySelectorAll('#floors button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.f === floor));
    document.querySelectorAll('#sides button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.s === side));
  }
  small.addEventListener('change', frame);
  $('floors').onclick = (e) => { if (e.target.dataset.f) { floor = e.target.dataset.f; frame(); } };
  $('sides').onclick = (e) => { if (e.target.dataset.s) { side = e.target.dataset.s; frame(); draw(); } };
  addEventListener('pointerdown', () => { touched = Date.now(); });

  const opUrl = kiosk ? '/api/op' : base + '/op';
  const live = Live(() => (kiosk ? '/api/events' : base + '/events') + '?sid=' + sid, (x) => { d = x; draw(); }, (v) => { ok = v; draw(); });
  async function op(o) {
    const at = sid, r = await postJSON(opUrl, { ...o, sid });
    if (at !== sid) return r;
    if (r.map) { live.sync(r); d = { ...d, ...r }; }
    if (r.error) toast(r.error);
    return r;
  }
  const mineNow = () => {
    const m = new Set(d && d.me && d.me.status === 'draft' ? d.me.seats : []);
    pend.forEach((on, s) => (on ? m.add(s) : m.delete(s)));
    return m;
  };
  async function tap(s, st) {
    // In the full chart on a phone the seats are too small to hit, so a tap opens that section.
    if (small.matches && side === 'A') { side = s.side; frame(); draw(); $(floor).scrollTop = Math.max(0, (s.y - 60) * 1.5); return; }
    if (look || !usable() || pend.has(s.id)) return;
    if (st !== 'open' && st !== 'mine') return toast(st === 'hold' ? 'Someone is holding that seat.' : 'That seat is taken.');
    const on = st === 'open';
    pend.set(s.id, on); draw();
    await op({ op: 'want', seat: s.id, on });
    pend.delete(s.id); draw();
  }
  const usable = () => ok && d && !d.offline && !d.ended && d.show && d.show.open && (!phone || d.show.phone);
  function reset() { sid = newSid(); if (phone) localStorage.setItem(KEY, sid); pend.clear(); if (d) d.me = null; fullAt = 0; shown = ''; live.reconnect(); draw(); }

  $('done').onclick = async () => { if (busy || pend.size) return; busy = true; draw(); await op({ op: 'confirm' }); busy = false; draw(); };
  $('over').onclick = async () => { await op({ op: 'cancel' }); reset(); floor = 'O'; frame(); };

  let shown = '';
  function full(html, key) { const f = $('full'); if (!html) { f.hidden = true; shown = ''; return; } if (key !== shown) { f.innerHTML = html; shown = key; } f.hidden = false; }
  const msg = (h, t, b) => `<h1 class="deco" style="font-size:40px;color:var(--red)">${h}</h1><p style="font-size:21px;max-width:26em;margin:0">${t}</p>${b || ''}`;

  function draw() {
    const lost = !ok || (d && d.offline);
    $('lost').hidden = !lost || !d;
    $('lost').textContent = phone ? 'Lost touch with the box office. Reconnecting…' : 'Not connected. Please see a seller.';
    if (!d) return;
    if (d.ended) return full(msg('This code has expired', 'Please scan the one posted in the lobby.'), 'ended');
    if (!d.show && !look && !kiosk) return full(msg('The Rialto', d.offline ? 'The box office is not online yet. Please check back or see a seller.' : 'No show is on sale right now.'), 'none' + !!d.offline);
    if (!d.show) { $('title').textContent = 'No show right now'; $('when').textContent = 'Please check with the box office.'; $('done').disabled = true; return full(''); }
    $('title').textContent = d.show.title; $('when').textContent = (d.show.practice ? 'PRACTICE. ' : '') + d.show.when;
    $('floors').hidden = !d.balcony;
    if (!d.balcony && floor === 'B') { floor = 'O'; frame(); }
    const me = d.me, mine = mineNow();
    maps.O.update(d.map, mine); maps.B.update(d.map, mine);
    if (look) {
      const n = (c) => [...d.map].filter((x) => x === c).length;
      $('ph').textContent = n('.') + ' seats open'; $('hint').textContent = `${n('s')} walk-in, ${n('o')} online, ${n('h')} on hold, ${n('b')} blocked`; $('done').hidden = true; return;
    }
    $('zoomtip').hidden = !(small.matches && side === 'A');
    $('hint').textContent = 'Green seats are open. Tap a blue seat to let it go.';
    const list = [...mine];
    $('ph').textContent = list.length ? list.length + (list.length > 1 ? ' seats' : ' seat') : 'Tap the seats you want';
    $('chips').innerHTML = list.length ? seatList(list).split(', ').map((s) => `<b>${s}</b>`).join('') : '';
    $('done').disabled = !list.length || !usable() || busy || pend.size > 0; $('over').hidden = !list.length;

    if (me && me.status === 'held') {
      full(`<div class="ticket"><div>Your pickup number</div><div class="no">${me.no}</div><div class="where">Seats ${seatList(me.seats)}</div><div style="font-size:20px">Tell this number to the <b>box office</b> or <b>concessions</b> and pay within</div><div class="time" id="left"></div></div>${kiosk ? '<button class="go big" id="bye">Done</button>' : '<button class="line" id="drop">Change my seats</button>'}`, 'held' + me.no + me.seats);
      if (!fullAt) fullAt = Date.now();
      if ($('bye')) $('bye').onclick = reset;
      if ($('drop')) $('drop').onclick = async () => { const r = await op({ op: 'cancel' }); if (!r.error) reset(); };
      clockTick(); return;
    }
    if (me && me.status === 'sold') { full(`<div class="ticket"><div class="deco" style="font-size:40px;color:var(--open)">Enjoy the show!</div><div class="where">Seats ${seatList(me.seats)}</div><div>Paid. Pickup number ${me.no}.</div></div><button class="line" id="more">Pick more seats</button>`, 'sold' + me.no + me.seats); $('more').onclick = reset; return; }
    if (me && (me.status === 'expired' || me.status === 'released')) { full(msg(me.status === 'expired' ? 'Time ran out' : 'Seats released', 'Your seats went back on sale. You can pick again.', '<button class="go big" id="re">Pick seats</button>'), 'exp' + me.no); $('re').onclick = reset; return; }
    if (!d.show.open && kiosk) { $('ph').textContent = 'Not open yet'; $('hint').textContent = 'Please check with the box office.'; return full(''); }
    if (!d.show.open) return full(msg(d.show.title.replace(/[<&]/g, ''), 'Walk-in seats are not open yet. Please check with the box office.'), 'closed');
    if (phone && !d.show.phone) return full(msg('See the box office', 'Please pick your seats at the kiosk or the box office.'), 'nophone');
    full('');
  }
  function clockTick() { const l = $('left'); if (l && d && d.me && d.me.exp) l.textContent = clock(live.left(d.me.exp)); }
  setInterval(() => {
    clockTick();
    if (!kiosk) return;
    if (fullAt && Date.now() - fullAt > 20000) return reset();                       // next customer
    if (!fullAt && mineNow().size && Date.now() - touched > 60000) $('over').click(); // walked away
    else if (!fullAt && floor !== 'O' && Date.now() - touched > 60000) { floor = 'O'; frame(); }
  }, 500);
  $('staff').hidden = !kiosk;
  if (look && location.hash === '#back') { $('goback').hidden = false; $('goback').onclick = () => history.back(); }
  if (kiosk) addEventListener('contextmenu', (e) => e.preventDefault());
  frame();
})();
