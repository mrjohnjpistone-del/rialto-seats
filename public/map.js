// Draws the house and keeps a live line to the laptop. Shared by every screen.
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const el = (t, a, kids) => { const n = document.createElementNS(NS, t); for (const k in a) n.setAttribute(k, a[k]); (kids || []).forEach((c) => n.append(c)); return n; };
  const WORD = { '.': 'open', h: 'on hold', s: 'taken', o: 'taken', b: 'not for sale', c: 'balcony closed' };
  const VIEWS = {
    O: { A: [0, 0, 540, 352], L: [0, 0, 160, 352], C: [148, 0, 232, 352], R: [384, 0, 156, 352] },
    B: { A: [0, 0, 560, 218], L: [0, 0, 160, 218], C: [142, 0, 240, 218], R: [402, 0, 158, 218] },
  };

  window.SeatMap = function (box, floor, onSeat) {
    const svg = el('svg', { class: 'house', preserveAspectRatio: 'xMidYMin meet', role: 'group', 'aria-label': LAYOUT.floors[floor].name + ' seats' });
    const text = (x, y, t, c) => { const n = el('text', { x, y, class: c }); n.textContent = t; svg.append(n); };
    if (floor === 'O') {
      svg.append(el('path', { d: 'M108 4 H432 L418 30 Q270 44 122 30 Z', class: 'stage' }));
      text(270, 25, 'STAGE', 'stage-t');
      svg.append(el('rect', { x: 172, y: 306, width: 196, height: 34, rx: 5, class: 'booth' })); text(270, 327, 'TECH BOOTH', 'booth-t');
    } else text(270, 8, 'FRONT OF BALCONY', 'front-t');
    const seen = new Set();
    LAYOUT.labels.filter((l) => l.floor === floor).forEach((l) => {
      const k = l.side + l.row; if (seen.has(k)) return; seen.add(k);
      text(l.x, l.y + 13.5, l.row, 'row-t');
    });
    const nodes = {};
    LAYOUT.seats.forEach((s, i) => {
      if (s.floor !== floor) return;
      const t = el('text', { x: 9, y: 12.6 }); t.textContent = s.n;
      const g = el('g', { class: 'seat', transform: `translate(${s.x} ${s.y})`, tabindex: 0, role: 'button' }, [
        el('rect', { x: -1, y: -1, width: 20, height: 20, fill: 'transparent' }),
        el('path', { class: 'body', d: 'M1.5 5.5 Q1.5 1 6 1 H12 Q16.5 1 16.5 5.5 V14.5 Q16.5 17 14 17 H4 Q1.5 17 1.5 14.5 Z' }), t,
        el('path', { class: 'x', d: 'M5.5 5.5 L12.5 12.5 M12.5 5.5 L5.5 12.5' }),
      ]);
      const hit = () => onSeat && onSeat(s, g.dataset.st);
      g.addEventListener('click', hit);
      g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); hit(); } });
      svg.append(g); nodes[s.id] = { g, i, s, was: null };
    });
    box.append(svg);
    return {
      svg,
      zoom(side) { const v = VIEWS[floor][side] || VIEWS[floor].A; svg.setAttribute('viewBox', v.join(' ')); svg.dataset.side = side; },
      update(map, mine, mark) {
        for (const id in nodes) {
          const n = nodes[id], me = mine && mine.has(id);
          const st = me ? 'mine' : { '.': 'open', h: 'hold', s: 'taken', o: 'online', b: 'block', c: 'closed' }[map[n.i]];
          const key = st + (mark && mark.has(id) ? '!' : '');
          if (key === n.was) continue; n.was = key;
          n.g.dataset.st = st; n.g.classList.toggle('mark', key.endsWith('!'));
          n.g.setAttribute('aria-label', `Row ${n.s.row} seat ${n.s.n}, ${me ? 'your seat' : WORD[map[n.i]]}`);
        }
      },
    };
  };

  // Live line with a fast "we lost it" signal.
  window.Live = function (url, onData, onState) {
    let es, last = 0, ok = null, skew = 0;
    const state = (v) => { if (v !== ok) { ok = v; onState(v); } };
    function connect() {
      if (es) es.close();
      es = new EventSource(url()); last = Date.now();
      es.onmessage = (e) => { last = Date.now(); state(true); const d = JSON.parse(e.data); if (d.now) skew = d.now - Date.now(); onData(d); };
      es.addEventListener('ping', () => { last = Date.now(); state(true); });
      es.onerror = () => { state(false); };
    }
    connect();
    setInterval(() => { if (Date.now() - last > 12000) { state(false); connect(); } }, 2500);
    return { left: (exp) => Math.max(0, exp - Date.now() - skew), reconnect: connect, sync(d) { if (d.now) skew = d.now - Date.now(); } };
  };
  window.clock = (ms) => { const s = Math.ceil(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  window.newSid = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  window.postJSON = async (url, o) => {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 10000);
    try { const r = await fetch(url, { method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(o || {}) }); return await r.json(); }
    catch { return { error: 'That did not go through. Please try again.' }; } finally { clearTimeout(t); }
  };
  let tt; window.toast = (m) => { const t = document.getElementById('toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 4500); };
  window.seatList = (a) => a.slice().sort((x, y) => LAYOUT.ids.indexOf(x) - LAYOUT.ids.indexOf(y)).join(', ');
})();
