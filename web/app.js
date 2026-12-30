'use strict';
/* 読む画面。records.json には、公開を押した記録だけが入っている（relay/Code.gs の open_） */
(() => {
  const $ = id => document.getElementById(id), el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const KINDS = [['all', 'すべて'], ['photo', '写真'], ['sound', '音声・文字'], ['text', '日記'], ['receipt', 'レシート']];
  const NAME = { photo: '写真', receipt: 'レシート', koe: '音声・文字', uta: '歌', oto: '音' }, HOME = [[37.25, 136.95], 9];
  let all = [], raw = '', kind = 'all', tag = '', date = 'all', newest = true, map = null, pins = null; const markers = new Map();
  const day = d => { const [y, m, n] = d.split('-').map(Number); return `${m}月${n}日（${'日月火水木金土'[new Date(y, m - 1, n).getDay()]}）`; };
  const has = (r, k) => k === 'all' || (k === 'text' ? !!r.body.trim() : r.media.some(m => k === 'sound' ? /^(koe|uta|oto)$/.test(m.kind) : m.kind === k));
  const shown = () => all.filter(r => has(r, kind) && (!tag || r.tag === tag) && (date === 'all' || r.date === date));
  const label = r => r.place || r.title || day(r.date);

  function setup() {
    if (!window.L) { $('map').textContent = '地図を読み込めませんでした。'; return; }
    map = L.map('map', { scrollWheelZoom: false }).setView(...HOME); pins = L.layerGroup().addTo(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 16, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
  }
  function pin() {
    if (!map) return; pins.clearLayers(); markers.clear();
    // 番号は旅の順。おなじ場所は一つの印にまとめる
    const spots = new Map(); for (const r of shown().sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1))) if (r.lat != null) { const k = r.lat + ',' + r.lng; spots.set(k, [...(spots.get(k) || []), r]); }
    let n = 0;
    for (const rs of spots.values()) {
      const i = L.divIcon({ className: '', html: `<div class="pin"><span>${++n}</span></div>`, iconSize: [27, 27], iconAnchor: [14, 27], popupAnchor: [0, -24] }), box = el('div');
      for (const r of rs) { const a = el('a', '', `${day(r.date)} ${r.time}　${label(r)}`); a.href = '#r-' + r.id; a.style.display = 'block'; box.append(a); }
      const m = L.marker([rs[0].lat, rs[0].lng], { icon: i, title: label(rs[0]) }).addTo(pins).bindPopup(box, { maxHeight: 180 }); for (const r of rs) markers.set(r.id, m);
    }
  }
  function focus(r) { const m = markers.get(r.id); if (!m) return; $('map-section').scrollIntoView({ block: 'center', behavior: 'smooth' }); map.setView(m.getLatLng(), 13); m.openPopup(); $('map-caption').textContent = `${label(r)}　約1キロにぼかした位置`; }
  function whole() { if (!map) return; const p = [...markers.values()].map(m => m.getLatLng()); if (p.length) map.fitBounds(p, { padding: [40, 40], maxZoom: 13 }); else map.setView(...HOME); $('map-caption').textContent = '約1キロにぼかした位置'; }

  function entry(r) {
    const a = el('article', 'entry'), m = el('div', 'entry-main'); a.id = 'r-' + r.id; a.append(el('div', 'time', r.time), m);
    if (r.place) { if (r.lat != null) { const b = el('button', 'place', '⌖ ' + r.place); b.type = 'button'; b.onclick = () => focus(r); m.append(b); } else m.append(el('span', 'place-t', r.place)); }
    const kinds = [...new Set([...(r.body.trim() ? ['日記'] : []), ...r.media.map(x => NAME[x.kind])])]; m.append(el('span', 'type', kinds.join('・')));
    if (r.title) m.append(el('h4', '', r.title));
    if (r.body.trim()) m.append(el('p', 'body', r.body.trim()));
    for (const x of r.media) {
      if (!/^media\/[0-9a-f]{16}\.(jpg|mp3)$/.test(x.src)) continue;
      if (x.kind === 'photo' || x.kind === 'receipt') { const f = el('figure', 'photo'), i = el('img'); i.loading = 'lazy'; i.src = x.src; i.alt = x.title || `${NAME[x.kind]}${r.place ? '　' + r.place : ''}`; if (x.w && x.h) { i.width = x.w; i.height = x.h; } f.append(i); m.append(f); }
      else m.append(Koe.make({ src: x.src, title: x.title, kind: x.kind, ps: x.ps, open: false }));
    }
    return a;
  }
  function chips(box, items, now, set) { box.replaceChildren(...items.map(([v, t]) => { const b = el('button', v === now ? 'selected' : '', t); b.type = 'button'; b.setAttribute('aria-pressed', v === now); b.onclick = () => { set(v); render(); }; return b; })); }
  function render() {
    Koe.stop();
    const tags = [...new Set(all.map(r => r.tag).filter(Boolean))], days = [...new Set(all.map(r => r.date))].sort().reverse();
    $('filterbar').hidden = !all.length; $('order').hidden = all.length < 2; $('order').textContent = newest ? '古い順にする' : '新しい順にする';
    chips($('tags'), tags.length > 1 ? [['', '全部'], ...tags.map(t => [t, t])] : [], tag, v => { tag = v; });
    chips($('filters'), KINDS.filter(([k]) => k === 'all' || all.some(r => has(r, k))), kind, v => { kind = v; });
    $('date-filter').replaceChildren(...[['all', 'すべての日'], ...days.map(d => [d, day(d)])].map(([v, t]) => { const o = el('option', '', t); o.value = v; o.selected = v === date; return o; }));
    const rs = shown().sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1) * (newest ? -1 : 1)), out = []; let d = '', sec;
    for (const r of rs) { if (r.date !== d) { d = r.date; sec = el('section', 'day'); sec.append(el('h3', '', day(d))); out.push(sec); } sec.append(entry(r)); }
    $('timeline').replaceChildren(...(out.length ? out : [el('p', 'empty', all.length ? '該当する記録はありません。' : '記録はまだありません。')])); pin();
  }
  async function load(first) {
    try {
      const r = await fetch('records.json', { cache: 'no-cache' }); if (!r.ok) throw 0; const t = await r.text();
      if (t === raw || (!first && Koe.busy())) return; raw = t; all = JSON.parse(t);
      if (first) { render(); whole(); jump(); return; }
      // 読んでいる途中で足されても、見ている場所を動かさない
      const see = [...document.querySelectorAll('.entry')].find(e => e.getBoundingClientRect().bottom > 0), id = see && see.id, y = see && see.getBoundingClientRect().top, open = document.querySelector('.moji[open]');
      if (open) { raw = ''; return; }
      render(); const e = id && $(id); if (e && scrollY > 300) scrollBy({ top: e.getBoundingClientRect().top - y, behavior: 'instant' });
    } catch { if (first) $('timeline').textContent = '記録を読み込めませんでした。'; }
  }
  function jump() { const e = /^#r-[0-9a-f]{16}$/.test(location.hash) && $(location.hash.slice(1)); if (e) e.scrollIntoView(); }
  addEventListener('hashchange', () => { if (/^#r-/.test(location.hash) && !$(location.hash.slice(1))) { kind = 'all'; tag = ''; date = 'all'; render(); } jump(); });
  $('date-filter').onchange = e => { date = e.target.value; render(); };
  $('order').onclick = () => { newest = !newest; render(); };
  $('reset-map').onclick = whole;
  setup(); load(true); setInterval(() => { if (!document.hidden) load(); }, 60000); document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
})();
