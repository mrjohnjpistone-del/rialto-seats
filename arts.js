// Reads the Rialto's public Arts People pages (look only; it never starts a purchase).
const { ids } = require('./public/layout.js');
const BASE = process.env.ARTS_BASE || 'https://app.arts-people.com';
const HOME = BASE + '/index.php?ticketing=rmcac';
// Anything that is not one of these looks is treated as taken, so a change on
// their side can hide an open seat but can never sell a taken one twice.
const AVAILABLE = new Set(['seat', 'wc', 'companion', 'transfer', 'special', 'tooltip-theme-arrows', 'tooltip-target']);

async function get(url, jar) {
  for (let hop = 0; hop < 5; hop++) {
    const r = await fetch(url, {
      redirect: 'manual', signal: AbortSignal.timeout(20000),
      headers: { 'user-agent': 'Mozilla/5.0', cookie: [...jar].map(([k, v]) => k + '=' + v).join('; ') },
    });
    for (const c of r.headers.getSetCookie()) { const m = c.match(/^([^=]+)=([^;]*)/); if (m) jar.set(m[1], m[2]); }
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc) { url = new URL(loc, url).href; continue; }
    if (!r.ok) throw new Error('Arts People answered ' + r.status);
    return r.text();
  }
  throw new Error('Arts People kept redirecting');
}
const clean = (t) => t.replace(/<[^>]*>/g, ' ').replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

function performances(html) {
  const out = [];
  const re = /<a\s+href="[^"]*?(index\.php\?actions=\d+&(?:amp;)?p=\d+)"[^>]*>\s*(\w{3}, \w{3,9} \d+\w{2}, \d{4} at [^<]+?)\s*<\/a>/gi;
  let m; while ((m = re.exec(html))) out.push({ href: m[1].replace('&amp;', '&'), when: clean(m[2]) });
  return out;
}
// "Fri, Mar 12th, 2027 at 7:00 pm" and "Fri 3/12/27 7:00pm" both become "3/12/27 7:00pm"
function stamp(t) {
  let m = t.match(/(\d{1,2}\/\d{1,2}\/\d{2})\s+(\d{1,2}:\d\d)\s*([ap]m)/i);
  if (m) return m[1] + ' ' + m[2] + m[3].toLowerCase();
  m = t.match(/(\w{3})\w* (\d+)\w{2}, \d\d(\d\d) at (\d{1,2}:\d\d)\s*([ap]m)/i);
  if (!m) return null;
  const mo = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[1].toLowerCase()) + 1;
  return mo + '/' + m[2] + '/' + m[3] + ' ' + m[4] + m[5].toLowerCase();
}
function taken(html) {
  const state = new Map();
  const re = /<div\b[^>]*\bdata-seatno="([^"]+)"[^>]*>/gi;
  let m; while ((m = re.exec(html))) {
    const cls = (m[0].match(/\bclass="([^"]*)"/i) || [, ''])[1].split(/\s+/).filter(Boolean);
    state.set(m[1], cls.some((c) => !AVAILABLE.has(c)));
  }
  if (state.size !== ids.length || ids.some((x) => !state.has(x))) return null;
  return ids.filter((x) => state.get(x));
}

async function listShows() {
  const home = await get(HOME, new Map());
  const weeb = await fetch('https://rialtomorrilton.weebly.com/events--tickets.html', { signal: AbortSignal.timeout(20000) }).then((r) => r.text()).catch(() => '');
  const nums = [...new Set([...(home + weeb).matchAll(/[?&](?:amp;)?show=(\d+)/g)].map((m) => m[1]))];
  const out = [];
  for (const show of nums) {
    const html = await get(BASE + '/index.php?show=' + show, new Map());
    const og = html.match(/property="og:title"\s+content="([^"]*)"/i);
    const perfs = performances(html);
    let title = og && clean(og[1]);
    if (!title || /rialto community arts/i.test(title)) {
      const jar = new Map(); const h = await get(BASE + '/index.php?show=' + show, jar);
      const p = performances(h)[0];
      if (p) { const map = clean(await get(BASE + '/' + p.href, jar)); const t = map.match(/Select seats for\s+(.+?)\s+Performance:/i); if (t) title = t[1]; }
    }
    for (const p of perfs) out.push({ show, when: p.when, title: title || 'Rialto show' });
  }
  return out;
}
async function soldOnline({ show, when }) {
  const jar = new Map();
  const list = performances(await get(BASE + '/index.php?show=' + show, jar));
  const p = list.find((x) => x.when === when);
  if (!p) return { closed: true };
  const html = await get(BASE + '/' + p.href, jar);
  const perf = clean(html).match(/Performance:\s*(\w+ \d+\/\d+\/\d+ \d+:\d\d\s*[ap]m)/i);
  if (!perf || stamp(perf[1]) !== stamp(when)) return { closed: true };
  const seats = taken(html);
  return seats ? { seats } : { closed: true };
}
module.exports = { listShows, soldOnline, taken, performances, stamp };
