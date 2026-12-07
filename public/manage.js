(function () {
  const $ = (i) => document.getElementById(i); let d = null, arts = [];
  Live(() => '/api/events', (x) => { d = x; draw(); }, (v) => { $('lost').hidden = v; });
  async function op(o) { const r = await postJSON('/api/op', o); if (r.error) toast(r.error); else if (r.map) { d = { ...d, ...r }; draw(); } return r; }
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => '&#' + c.charCodeAt(0) + ';');
  function draw() {
    const s = d.show, st = d.staff || {}, n = (c) => [...d.map].filter((x) => x === c).length;
    $('title').textContent = s ? (s.practice ? 'Practice: ' : '') + s.title : 'Pick a show to begin'; $('when').textContent = s ? s.when : '';
    $('nums').innerHTML = s ? [['Open', n('.')], ['Walk-in', n('s')], ['Online', n('o')], ['On hold', n('h')], ['Blocked', n('b')]].map((x) => `<div><b>${x[1]}</b>${x[0]}</div>`).join('') : '';
    $('open').hidden = !s; $('open').textContent = s && s.open ? 'Stop walk-in picking' : 'Start walk-in picking'; $('open').className = 'big ' + (s && s.open ? 'line' : 'ok');
    $('balc').textContent = d.balcony ? 'Close the balcony' : 'Open the balcony'; $('balcst').textContent = d.balcony ? 'Balcony is OPEN for seating' : 'Balcony is CLOSED'; $('balcst').className = 'status ' + (d.balcony ? 'good' : 'bad');
    $('shows').innerHTML = (s ? '' : '<option value="">No show yet</option>') + (d.shows || []).map((x) => `<option value="${x.id}" ${s && x.id === s.id ? 'selected' : ''}>${esc((x.practice ? 'Practice: ' : '') + x.title + (x.when ? ', ' + x.when : ''))}</option>`).join('');
    $('del').hidden = !s || !s.practice;
    const t = st.syncedAt && new Date(st.syncedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    $('sync').textContent = !s ? '' : !st.arts ? 'This show is not linked to the ticket site.' : (t ? 'Copied at ' + t + '. ' : '') + (st.syncNote || (t ? '' : 'Copying…'));
    $('sync').className = 'status ' + (t && !/Could not/.test(st.syncNote) ? 'good' : 'bad'); $('syncnow').hidden = !st.arts;
    $('relay').textContent = !d.relay.set ? 'The phone page is not set up on this laptop.' : d.relay.up ? 'Phones are connected.' : d.relay.other ? 'Another laptop is already running Rialto Seats. Close it there first.' : 'No internet: phones are off. Kiosk and sellers still work.';
    $('relay').className = 'status ' + (d.relay.up ? 'good' : 'bad');
    $('phone').hidden = $('newqr').hidden = !s; $('phone').textContent = s && s.phone ? 'Turn phones off' : 'Turn phones on';
  }
  async function setup() {
    const x = await (await fetch('/api/setup')).json();
    $('cs').textContent = x.seller; $('cm').textContent = x.manager;
    $('addrs').innerHTML = x.addrs.map((a) => `<div class="qr"><b>${a.url}</b>${a.qr}</div>`).join('') || '<p class="status bad">This laptop is not on any Wi-Fi.</p>';
    $('far').hidden = !x.view; $('far').href = x.view + '#back';
  }
  $('open').onclick = () => op({ op: 'open', on: !d.show.open });
  $('balc').onclick = () => confirm(d.balcony ? 'Close the balcony? No one will be able to pick seats up there.' : 'Open the balcony? Customers will be able to pick seats up there.') && op({ op: 'balcony', on: !d.balcony });
  $('phone').onclick = () => op({ op: 'phone', on: !d.show.phone });
  $('newqr').onclick = () => { if (confirm('The sign already posted will stop working, and you will need to print a new one. Continue?')) op({ op: 'newQr' }); };
  $('shows').onchange = (e) => e.target.value && op({ op: 'pickShow', id: e.target.value });
  $('practice').onclick = () => op({ op: 'addShow', title: 'Practice night', when: 'For training only', practice: true });
  $('del').onclick = () => confirm('Delete this practice show?') && op({ op: 'delShow', id: d.show.id });
  $('addman').onclick = () => { if ($('nt').value.trim()) { op({ op: 'addShow', title: $('nt').value, when: $('nw').value }); $('nt').value = $('nw').value = ''; } };
  $('find').onclick = async () => {
    $('find').disabled = true; $('find').textContent = 'Looking…';
    try { arts = await (await fetch('/api/arts')).json(); } catch { arts = { error: 'Could not reach the ticket site.' }; }
    $('find').disabled = false; $('find').textContent = 'Add a show from the ticket site';
    if (arts.error) return toast(arts.error);
    $('arts').innerHTML = arts.map((a, i) => `<option value="${i}">${esc(a.title + ', ' + a.when)}</option>`).join(''); $('artsbox').hidden = false;
  };
  $('addarts').onclick = () => { const a = arts[+$('arts').value]; op({ op: 'addShow', title: a.title, when: a.when, arts: { show: a.show, when: a.when } }); $('artsbox').hidden = true; };
  $('syncnow').onclick = async () => { $('syncnow').disabled = true; await postJSON('/api/sync'); $('syncnow').disabled = false; };
  document.querySelectorAll('[data-c]').forEach((b) => { b.onclick = async () => { if (confirm('Make a new ' + b.dataset.c + ' code?')) { await op({ op: 'newCode', which: b.dataset.c }); setup(); } }; });
  setup();
})();
