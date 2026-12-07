// The seat engine. The theater laptop runs exactly one of these, and every device
// (kiosk, box office, concessions, phones) asks it for seats. Each operation runs to
// completion before the next one starts, so a seat can only ever go to one person.
const crypto = require('crypto');
const { ids, seats } = require('./public/layout.js');
const BALCONY = new Set(seats.filter((s) => s.floor === 'B').map((s) => s.id));

const SEATS = new Set(ids);
const DRAFT_MS = 2 * 60e3;      // seats tapped but not confirmed
const HOLD_MS = 2 * 60e3;       // confirmed, walking to the counter to pay
const MAX_CUSTOMER = 10;
const MAX_STAFF = 60;
const ONLINE = new Set(['draft', 'held', 'sold']);

class Refuse extends Error {}
const refuse = (m) => { throw new Refuse(m); };
const rnd = (n) => crypto.randomBytes(n).toString('hex');

class Engine {
  constructor(state, now = Date.now) {
    this.s = state && state.shows ? state : { shows: {}, current: null };
    this.now = now;
  }
  get show() { return this.s.shows[this.s.current] || null; }
  need() { return this.show || refuse('No show is set up yet.'); }

  addShow({ title, when, arts = null, practice = false }) {
    const id = rnd(5);
    this.s.shows[id] = {
      id, title: String(title || 'Untitled show').slice(0, 120), when: String(when || '').slice(0, 80), arts, practice,
      open: false, phone: true, token: rnd(6), nextNo: 10, orders: {},
      online: [], manual: [], reopened: [], blocked: [], syncedAt: null, syncNote: '',
    };
    this.s.current = id;
    return this.s.shows[id];
  }
  pickShow(id) { if (!this.s.shows[id]) refuse('That show is gone.'); this.s.current = id; }

  // seat -> order that owns it right now
  owners(sh = this.show) {
    const m = new Map();
    for (const o of Object.values(sh.orders)) if (ONLINE.has(o.status)) for (const x of o.seats) m.set(x, o);
    return m;
  }
  onlineSet(sh = this.show) {
    const set = new Set([...sh.online, ...sh.manual]);
    sh.reopened.forEach((x) => set.delete(x));
    return set;
  }
  // . open   h held   s sold here   o sold online   b blocked   c balcony closed
  map() {
    const sh = this.show; if (!sh) return '.'.repeat(ids.length);
    const up = this.s.balcony === true;
    const own = this.owners(sh), on = this.onlineSet(sh), bl = new Set(sh.blocked);
    return ids.map((x) => {
      const o = own.get(x);
      return o ? (o.status === 'sold' ? 's' : 'h') : on.has(x) ? 'o' : !up && BALCONY.has(x) ? 'c' : bl.has(x) ? 'b' : '.';
    }).join('');
  }
  isOpen(x) { return SEATS.has(x) && this.map()[ids.indexOf(x)] === '.'; }
  bySid(sid) {
    let best = null;
    const sh = this.show; if (!sh) return null;
    for (const o of Object.values(sh.orders)) {
      if (o.sid !== sid) continue;
      if (!best || o.at > best.at || (o.at === best.at && ONLINE.has(o.status))) best = o;
    }
    return best;
  }
  draft(sid) { return Object.values(this.need().orders).find((o) => o.sid === sid && o.status === 'draft'); }
  order(id) { return this.need().orders[id] || refuse('That order is gone.'); }

  // The balcony is closed unless a manager has opened it. It stays that way from show to show.
  setBalcony(on) {
    this.s.balcony = Boolean(on);
    if (on) return;
    for (const sh of Object.values(this.s.shows)) for (const o of Object.values(sh.orders))
      if (o.status === 'draft') { o.seats = o.seats.filter((x) => !BALCONY.has(x)); if (!o.seats.length) delete sh.orders[o.id]; }
  }
  upstairs() {
    const sh = this.show; if (!sh || this.s.balcony === true) return [];
    const own = this.owners();
    return [...new Set([...own.keys(), ...this.onlineSet()])].filter((x) => BALCONY.has(x));
  }

  // ── picking ─────────────────────────────────────────────
  want(sid, seat, on, src) {
    const sh = this.need();
    const staff = src === 'staff';
    if (!staff && !sh.open) refuse('Walk-in seats are not open yet.');
    if (src === 'phone' && !sh.phone) refuse('Please pick your seats at the box office.');
    if (!SEATS.has(seat)) refuse('No such seat.');
    let d = this.draft(sid);
    const mine = d && d.seats.includes(seat);
    if (!on) {
      if (mine) {
        d.seats = d.seats.filter((x) => x !== seat);
        if (!d.seats.length) delete sh.orders[d.id];
      }
      return;
    }
    if (mine) return;
    if (!staff && Object.values(sh.orders).some((o) => o.sid === sid && o.status === 'held'))
      refuse('You already have seats waiting. Pay for those first, or start over.');
    if (!this.isOpen(seat)) refuse('Seat ' + seat + ' was just taken. Please pick another.');
    if (d && d.seats.length >= (staff ? MAX_STAFF : MAX_CUSTOMER))
      refuse('That is the most seats for one order. Please see the box office for more.');
    if (!d) { const id = rnd(6); d = sh.orders[id] = { id, sid, src, seats: [], status: 'draft', at: this.now() }; }
    d.seats.push(seat);
    d.exp = this.now() + (staff ? HOLD_MS : DRAFT_MS);
  }
  confirm(sid) {
    const held = Object.values(this.need().orders).find((o) => o.sid === sid && o.status === 'held');
    if (held) return held;
    const d = this.draft(sid) || refuse('Your seats timed out. Please pick again.');
    d.status = 'held'; d.no = 'R-' + this.show.nextNo++; d.exp = this.now() + HOLD_MS;
    return d;
  }
  cancel(sid) {
    for (const o of Object.values(this.need().orders))
      if (o.sid === sid && (o.status === 'draft' || o.status === 'held')) {
        if (o.status === 'draft') delete this.show.orders[o.id]; else { o.status = 'released'; o.seatsWere = o.seats; }
      }
  }

  // ── sellers ─────────────────────────────────────────────
  pay(id, by) {
    const o = this.order(id);
    if (o.status === 'sold') return o;
    if (o.status === 'expired' || o.status === 'released') {
      const gone = o.seats.filter((x) => !this.isOpen(x));
      if (gone.length) refuse('Too late: ' + gone.join(', ') + ' is no longer open. Please pick new seats.');
    } else if (o.status !== 'held') refuse('That order is not ready to pay.');
    o.status = 'sold'; o.by = by; o.paidAt = this.now(); delete o.exp;
    return o;
  }
  sellNow(sid, by) {
    const d = this.draft(sid) || refuse('Those seats timed out. Please pick them again.');
    d.no = 'R-' + this.show.nextNo++;
    d.status = 'held';
    return this.pay(d.id, by);
  }
  release(id) {
    const o = this.order(id);
    if (o.status === 'draft') delete this.show.orders[id]; else { o.status = 'released'; delete o.exp; }
    return o;
  }
  moveTo(id, sid) {
    const o = this.order(id), d = this.draft(sid) || refuse('Pick the new seats first.');
    if (o.status !== 'sold' && o.status !== 'held') refuse('That order is no longer active.');
    if (d.seats.length !== o.seats.length) refuse('Pick exactly ' + o.seats.length + ' new seat' + (o.seats.length > 1 ? 's' : '') + '.');
    o.seats = d.seats; delete this.show.orders[d.id];
    return o;
  }
  markOnline(sid) {
    const sh = this.need(), d = this.draft(sid) || refuse('Pick the seats first.');
    sh.manual = [...new Set([...sh.manual, ...d.seats])];
    sh.reopened = sh.reopened.filter((x) => !d.seats.includes(x));
    delete sh.orders[d.id];
  }
  block(sid) {
    const sh = this.need(), d = this.draft(sid) || refuse('Pick the seats first.');
    sh.blocked = [...new Set([...sh.blocked, ...d.seats])];
    delete sh.orders[d.id];
  }
  reopen(seat) {
    const sh = this.need();
    if (this.owners().has(seat)) refuse('That seat belongs to an order.');
    sh.manual = sh.manual.filter((x) => x !== seat);
    sh.blocked = sh.blocked.filter((x) => x !== seat);
    if (sh.online.includes(seat)) sh.reopened = [...new Set([...sh.reopened, seat])];
  }
  applyOnline(showId, list) {
    const sh = this.s.shows[showId]; if (!sh) return;
    sh.online = list.filter((x) => SEATS.has(x));
    sh.syncedAt = this.now(); sh.syncNote = '';
  }
  conflicts() {
    const sh = this.show; if (!sh) return [];
    const own = this.owners();
    return [...this.onlineSet()].filter((x) => own.has(x)).map((x) => ({ seat: x, no: own.get(x).no || 'being picked' }));
  }
  tick() {
    let changed = false;
    for (const sh of Object.values(this.s.shows)) for (const o of Object.values(sh.orders))
      if ((o.status === 'draft' || o.status === 'held') && o.exp <= this.now()) {
        if (o.status === 'draft') delete sh.orders[o.id]; else o.status = 'expired';
        changed = true;
      }
    return changed;
  }

  // ── what devices are shown ──────────────────────────────
  me(sid) {
    const o = sid && this.bySid(sid);
    return o ? { id: o.id, no: o.no, seats: o.seats, status: o.status, exp: o.exp || null } : null;
  }
  publicView() {
    const sh = this.show;
    return {
      now: this.now(), map: this.map(), balcony: this.s.balcony === true,
      show: sh && { id: sh.id, title: sh.title, when: sh.when, open: sh.open, phone: sh.phone, practice: sh.practice },
    };
  }
  staffView() {
    const sh = this.show; if (!sh) return { orders: [], conflicts: [] };
    return {
      orders: Object.values(sh.orders).filter((o) => o.status !== 'draft').map(({ sid, ...o }) => o),
      conflicts: this.conflicts(), upstairs: this.upstairs(), syncedAt: sh.syncedAt, syncNote: sh.syncNote, arts: sh.arts, token: sh.token,
    };
  }
  // Every open order keyed by the device that made it, for staff working over the internet.
  devicesView() {
    const out = {}, sh = this.show; if (!sh) return out;
    for (const o of Object.values(sh.orders)) if (o.src !== 'phone') out[o.sid] = this.me(o.sid);
    return out;
  }
  phonesView() {
    const out = {}, sh = this.show; if (!sh) return out;
    for (const o of Object.values(sh.orders)) if (o.src === 'phone') out[o.sid] = this.me(o.sid);
    return out;
  }
}
module.exports = { Engine, Refuse, DRAFT_MS, HOLD_MS };
