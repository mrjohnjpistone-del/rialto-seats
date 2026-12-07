// Box office and concessions.
(function () {
  const $ = (i) => document.getElementById(i), mgr = document.body.dataset.role === 'manager';
  let sid = newSid(), d = null, ok = false, moving = null, sel = null, busy = false;
  const tell = () => dispatchEvent(new CustomEvent('seats', { detail: d }));
  addEventListener('managed', (e) => { d = { ...d, ...e.detail, me: d && d.me }; draw(); });
  const maps = { O: SeatMap($('O'), 'O', tap), B: SeatMap($('B'), 'B', tap) };
  maps.O.zoom('A'); maps.B.zoom('A');
  const live = Live(() => '/api/events?sid=' + sid, (x) => { d = x; draw(); tell(); }, (v) => { ok = v; $('lost').hidden = v; draw(); });
  async function op(o) {
    if (!ok) { toast('Not connected.'); return { error: 1 }; }
    if (busy) return { error: 1 };
    busy = true; const r = await postJSON('/api/op', { ...o, sid }); busy = false;
    if (r.map) { live.sync(r); d = { ...d, ...r }; draw(); tell(); }
    if (r.error) toast(r.error);
    return r;
  }
  const orders = () => (d && d.staff && d.staff.orders) || [];
  function tap(s, st) {
    if (st === 'open' || st === 'mine') { sel = null; return op({ op: 'want', seat: s.id, on: st === 'open' }); }
    const o = orders().find((x) => (x.status === 'sold' || x.status === 'held') && x.seats.includes(s.id));
    sel = o ? { id: o.id } : { seat: s.id, st };
    draw(); $('picked').scrollIntoView({ block: 'nearest' });
  }
  const btn = (a, v, t, c) => `<button class="${c || ''}" data-a="${a}" data-v="${v}">${t}</button>`;
  function card(o, hot) {
    const t = o.status === 'held' ? `<span data-exp="${o.exp}"></span>` : o.status === 'expired' ? 'timed out' : 'paid';
    const acts = o.status === 'sold' ? btn('move', o.id, 'Move seats') + btn('release', o.id, 'Undo sale', 'line')
      : btn('pay', o.id, 'Paid', 'ok') + (o.status === 'held' ? btn('move', o.id, 'Move') + btn('release', o.id, 'Release', 'line') : '');
    return `<div class="card ${hot ? 'hot' : ''}"><div class="top"><span class="no">${o.no}</span><span>${t}</span></div><div class="s">${seatList(o.seats)} <span class="note">(${o.seats.length})</span></div><div class="row">${acts}</div></div>`;
  }
  function draw() {
    if (!d) return;
    document.querySelector('.sell').classList.toggle('noshow', !d.show);
    $('title').textContent = d.show ? d.show.title : 'No show is set up'; $('when').textContent = d.show ? (d.show.practice ? ' PRACTICE ' : ' ') + d.show.when + (d.show.open ? '' : ' (walk-in picking is off)') : '';
    const mine = new Set(d.me && d.me.status === 'draft' ? d.me.seats : []);
    const cur = sel && sel.id && orders().find((o) => o.id === sel.id);
    const mark = new Set(cur ? cur.seats : sel && sel.seat ? [sel.seat] : []);
    maps.O.update(d.map, mine, mark); maps.B.update(d.map, mine, mark);
    $('nopen').textContent = [...d.map].filter((x) => x === '.').length;
    const c = (d.staff && d.staff.conflicts) || [], up = (d.staff && d.staff.upstairs) || [];
    $('Bh').textContent = d.balcony ? 'Balcony' : 'Balcony is closed'; $('B').hidden = !d.balcony && !up.length;
    $('warn').innerHTML = c.length ? `<div class="warn">Also sold online: ${c.map((x) => x.seat + ' (' + x.no + ')').join(', ')}. Please move that walk-in to another seat.</div>` : '';
    if (up.length) $('warn').innerHTML += `<div class="warn">The balcony is closed, but these seats up there are taken: ${seatList(up)}. Please move them downstairs.</div>`;

    const m = moving && orders().find((o) => o.id === moving); if (moving && !m) moving = null;
    $('cart').hidden = !mine.size && !m;
    $('cart').innerHTML = m
      ? `<div class="no">Moving ${m.no}</div><div>From ${seatList(m.seats)}. Tap ${m.seats.length} new seat${m.seats.length > 1 ? 's' : ''}${mine.size ? ': <b>' + seatList([...mine]) + '</b>' : '.'}</div><div class="row">${mine.size === m.seats.length ? btn('moveTo', m.id, 'Move them', 'ok') : ''}${btn('stop', '', 'Cancel', 'line')}</div>`
      : `<div class="top"><span class="no">${mine.size} seat${mine.size === 1 ? '' : 's'}</span><span data-exp="${(d.me && d.me.exp) || 0}"></span></div><div class="s">${seatList([...mine])}</div><div class="row">${btn('sellNow', '', 'Paid', 'ok')}${btn('cancel', '', 'Clear', 'line')}</div><div class="row">${btn('markOnline', '', 'Mark sold online', 'line')}${mgr ? btn('block', '', 'Block', 'line') : ''}</div>`;
    $('picked').innerHTML = cur ? card(cur, true) : sel && sel.seat ? `<div class="card hot"><div class="no">${sel.seat}</div><div>${sel.st === 'online' ? 'Sold online.' : sel.st === 'block' ? 'Blocked.' : sel.st === 'closed' ? 'The balcony is closed.' : 'Someone is picking this seat right now.'}</div><div class="row">${sel.st === 'online' || sel.st === 'block' ? btn('reopen', sel.seat, 'Put back on sale') : ''}${btn('unsel', '', 'Close', 'line')}</div></div>` : '';
    const f = $('find').value.replace(/\D/g, ''), hit = (o) => !f || o.no === 'R-' + f;
    const held = orders().filter((o) => o.status === 'held' && hit(o)).sort((a, b) => a.exp - b.exp);
    const late = f ? orders().filter((o) => (o.status === 'expired' || o.status === 'sold') && hit(o)) : [];
    $('wait').innerHTML = held.map((o) => card(o, !!f)).join('') + late.map((o) => card(o)).join('') || `<p class="note">${f ? 'No order R-' + f + '.' : 'Nobody is waiting.'}</p>`;
    const sold = orders().filter((o) => o.status === 'sold').sort((a, b) => b.paidAt - a.paidAt);
    $('nsold').textContent = sold.length; $('sold').innerHTML = sold.map((o) => card(o)).join('');
    if (!ok) document.querySelectorAll('aside button').forEach((b) => { b.disabled = true; });
    clocks();
  }
  const clocks = () => document.querySelectorAll('[data-exp]').forEach((e) => { e.textContent = clock(live.left(+e.dataset.exp)); });
  setInterval(clocks, 500);
  $('find').oninput = draw;
  document.querySelector('aside').onclick = async (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a, v = b.dataset.v;
    if (a === 'unsel') { sel = null; return draw(); }
    if (a === 'move') { moving = v; sel = null; return draw(); }
    if (a === 'stop') { moving = null; await op({ op: 'cancel' }); return draw(); }
    if (a === 'release') { const o = orders().find((x) => x.id === v); if (!confirm((o.status === 'sold' ? 'Undo the sale of ' : 'Release ') + seatList(o.seats) + '? The seats go back on sale.')) return; }
    if (a === 'reopen' && !confirm('Put ' + v + ' back on sale?')) return;
    const r = await op(a === 'reopen' ? { op: a, seat: v } : { op: a, id: v });
    if (r.error) return;
    if (a === 'pay' || a === 'sellNow') { toast('Sold'); $('find').value = ''; }
    sel = null; moving = null; draw();
  };
})();
