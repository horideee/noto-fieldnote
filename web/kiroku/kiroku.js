'use strict';
/* 記録するページ。
   書いたものは、まずこの端末にしまい（IndexedDB）、つながったときに中継役へ送る。
   原本と下書きはGoogleドライブ、「公開」したものだけがサイトに出る */
const MAX_REC = 1800, LONG = 900, MAX_LONG = 2700; // 録音30分まで。15分をこえる音は細かさを落とし、45分をこえる音は原本だけ
const MAX_SEND = 34e6;                              // 中継役が一度に受けとれる大きさ
const IMG = m => m.kind === 'photo' || m.kind === 'receipt';
const NAME = { photo: '写真', receipt: 'レシート', koe: '声', uta: '歌', oto: '音' };
const recs = new Map();                             // 記録ぜんぶ。{…, rev, live, dirty, n, tried}
let cur = null, rec = null, folder = '', tag = '能登', busy = false;

/* ---------- 記録をしまう ---------- */
let writing = Promise.resolve();
const keep = r => writing = writing.then(() => put('rec', r.id, JSON.parse(JSON.stringify(r)))).catch(() => state('この端末に保存できていません。空きを見てください'));
function touch(r) { r.dirty = true; r.n = (r.n || 0) + 1; keep(r); chip(); later(); }
let soon; function later(ms = 4000) { clearTimeout(soon); soon = setTimeout(sync, ms); }

function fresh(at = new Date()) {
  const r = { id: newId(), date: `${at.getFullYear()}-${p2(at.getMonth() + 1)}-${p2(at.getDate())}`, time: `${p2(at.getHours())}:${p2(at.getMinutes())}`, tag, title: '', body: '', place: '', address: '', lat: null, lng: null, acc: null, mapShare: false, media: [], rev: 0, live: null, n: 0 };
  recs.set(r.id, r); return r;
}
const blank = r => !r.title && !r.body.trim() && !r.media.length;

/* ---------- 中継役へ送る ---------- */
let syncing = null, again = false;
function sync() {
  if (syncing) { again = true; return syncing; }
  syncing = run().catch(e => { if (e.unset) state('まだドライブにつないでいません'); else if (e.offline) state('電波待ち。この端末には残っています'); else { state(''); note(e.message); } if (e.code === 'pass') del('kv', 'settings'); })
    .finally(() => { syncing = null; chip(); if (again) { again = false; later(500); } });
  return syncing;
}
async function run() {
  const todo = [...recs.values()].filter(r => r.dirty && !(blank(r) && !r.rev));
  if (!todo.length) return;
  for (const r of todo) { state('ドライブにしまっています'); await push(r); }
  state('');
}
/* ファイルを一つ送る。role は orig（原本）か pub（公開用） */
async function sendFile(r, m, role) {
  if (m[role]) return;
  const b = await get('blob', `${m.id}:${role}`); if (!b) return;
  if (b.buf.byteLength > MAX_SEND) return;
  state(`${NAME[m.kind]}を送っています（${(b.buf.byteLength / 1e6).toFixed(1)}MB）`);
  m[role] = (await call('file', { mid: m.id, role, kind: m.kind, type: b.type, date: r.date, time: r.time, data: await b64(b.buf) })).file;
  await keep(r);
}
async function push(r) {
  for (const m of [...r.media]) { await sendFile(r, m, 'orig'); if (IMG(m) || !m.orig) await sendFile(r, m, 'pub'); }
  const n = r.n, op = newId(); r.tried = [...(r.tried || []), op].slice(-20); await keep(r);
  const { tried, dirty, n: _n, live, ...record } = r;
  let got;
  try { got = await call('save', { op, record }); }
  catch (e) {
    if (e.code !== 'conflict') throw e;
    // 返事が届かなかっただけで、前に送った分がしまわれていた
    if (r.tried.includes(e.record.op)) { r.rev = e.record.rev; r.live = e.record.live; await keep(r); return push(r); }
    await split(r, e.record); return;
  }
  r.rev = got.record.rev; r.live = got.record.live;
  if (r.n === n) { r.dirty = false; r.tried = []; }
  await keep(r);
  // 送りおえた原本は、公開用があれば端末から消して場所をあける
  for (const m of r.media) if (m.orig && await get('blob', m.id + ':pub')) await del('blob', m.id + ':orig');
}
/* 別の端末でも直されていた。どちらも消さず、こちらの分を別の記録にする */
async function split(mine, theirs) {
  const copy = JSON.parse(JSON.stringify(mine)); Object.assign(copy, { id: newId(), rev: 0, live: null, tried: [], dirty: true });
  for (const m of copy.media) { const id = newId(); for (const k of ['orig', 'pub']) { const b = await get('blob', `${m.id}:${k}`); if (b) await put('blob', `${id}:${k}`, b); else if (m[k]) { const g = await fetchFile(mine.id, m, k).catch(() => null); if (g) await put('blob', `${id}:${k}`, g); } m[k] = ''; } m.id = id; }
  recs.set(copy.id, copy); await keep(copy); take(theirs);
  if (cur === mine || (cur && cur.id === mine.id)) openRec(copy.id); else showList();
  note('別の端末でも直されていたので、こちらの分は別の記録として残しました。'); later(500);
}
function take(r) { const x = { ...r, dirty: false, n: 0, tried: [] }; recs.set(r.id, x); keep(x); return x; }
async function pull() {
  try {
    const got = await call('list', {}); folder = got.folder; await put('kv', 'folder', folder);
    const seen = new Set();
    for (const r of got.records) {
      seen.add(r.id); const mine = recs.get(r.id);
      if (mine && (mine.dirty || (mine.rev === r.rev && JSON.stringify(mine.live) === JSON.stringify(r.live)))) continue;
      if (cur && cur.id === r.id) { if (typing()) continue; take(r); openRec(r.id); } else take(r);
    }
    for (const r of [...recs.values()]) if (r.rev && !r.dirty && !seen.has(r.id) && r !== cur) { recs.delete(r.id); await del('rec', r.id); }
    if (!cur) showList(); state('');
  } catch (e) { if (e.unset) state('まだドライブにつないでいません'); else if (e.offline) state('電波待ち'); else { if (e.code === 'pass') await del('kv', 'settings'); note(e.message); } }
}
const typing = () => /^(INPUT|TEXTAREA)$/.test((document.activeElement || {}).tagName || '');
async function fetchFile(id, m, role) {
  const g = await call('get', { id, mid: m.id, role }), b = Uint8Array.from(atob(g.data), c => c.charCodeAt(0));
  return { buf: b.buffer, type: g.type };
}
/* 手もとになければ、ドライブから取りよせる */
async function blobOf(r, m, role) {
  let b = await get('blob', `${m.id}:${role}`);
  if (!b && m[role]) { state('ドライブから取りよせています'); try { b = await fetchFile(r.id, m, role); await put('blob', `${m.id}:${role}`, b); } finally { state(''); } }
  return b || null;
}

/* ---------- 画面：一覧 ---------- */
let noteTimer; function note(t) { const n = $('note'); n.textContent = t; n.hidden = !t; clearTimeout(noteTimer); if (t) noteTimer = setTimeout(() => { n.hidden = true; }, 9000); }
$('note').onclick = () => { $('note').hidden = true; };
const status = r => r.live ? (r.dirty || r.live.rev !== r.rev ? ['公開中（直した分はまだ）', 'live half'] : ['公開中', 'live']) : r.dirty || r.media.some(m => !m.orig && !m.pub) ? ['この端末だけ', 'only'] : ['しまった', ''];
const day = d => { const [y, m, n] = d.split('-').map(Number); return `${m}月${n}日（${'日月火水木金土'[new Date(y, m - 1, n).getDay()]}）`; };
function showList() {
  cur = null; $('edit').hidden = true; $('home').hidden = false; $('b-back').hidden = true; $('b-pub').hidden = true; $('b-menu').hidden = false; $('name').hidden = false;
  const rs = [...recs.values()].filter(r => !(blank(r) && !r.rev)).sort((a, b) => (a.date + a.time < b.date + b.time ? 1 : -1)), out = []; let d = '';
  for (const r of rs) {
    if (r.date !== d) { d = r.date; out.push(el('h2', '', day(d))); }
    const b = btn('', () => openRec(r.id), 'line'), t = el('span', 'line-t'), pics = el('span', 'pics'), [s, c] = status(r), head = el('span', 'line-h');
    head.append(el('b', '', r.time), el('span', 'where', r.place), el('span', 'chip ' + c, s)); t.append(head);
    const words = r.title || r.body.trim() || r.media.filter(m => !IMG(m)).map(m => m.title || plain(m.ps) || NAME[m.kind]).join('、');
    if (words) t.append(el('span', 'words', words.slice(0, 90)));
    for (const m of r.media.filter(IMG).slice(0, 5)) { const i = el('img'); i.alt = NAME[m.kind]; i.src = m.thumb; if (m.thumb) pics.append(i); else pics.append(el('span', 'nopic', NAME[m.kind])); }
    b.append(t); if (pics.children.length) t.append(pics); out.push(b);
  }
  if (!out.length) out.push(el('p', 'none', 'まだ記録はありません。下のボタンから。'));
  $('home').replaceChildren(...out);
}
function chip() { if (cur) { const [s, c] = status(cur); $('chip').textContent = s; $('chip').className = 'chip ' + c; $('b-pub').textContent = cur.live ? '更新' : '公開'; } else if (!$('home').hidden) showList(); }

/* ---------- 画面：一つの記録 ---------- */
const urls = new Set(); const url = b => { const u = URL.createObjectURL(new Blob([b.buf], { type: b.type })); urls.add(u); return u; };
const FIELDS = ['date', 'time', 'tag', 'title', 'place', 'address'];
function openRec(id) {
  const r = recs.get(id); if (!r) return showList();
  Koe.stop(); urls.forEach(u => URL.revokeObjectURL(u)); urls.clear();
  cur = r; $('home').hidden = true; $('edit').hidden = false; $('b-back').hidden = false; $('b-pub').hidden = false; $('b-menu').hidden = true; $('name').hidden = true;
  for (const f of FIELDS) $('f-' + f).value = r[f] || '';
  $('f-body').value = r.body; grow(); coords(); $('near').replaceChildren(); $('loc').textContent = ''; media(); chip(); scrollTo(0, 0);
}
function grow() { const t = $('f-body'); t.style.height = 'auto'; t.style.height = Math.max(130, t.scrollHeight + 2) + 'px'; }
for (const f of FIELDS) $('f-' + f).addEventListener('input', () => { if (!cur) return; const v = $('f-' + f).value; if ((f === 'date' && !/^\d{4}-\d\d-\d\d$/.test(v)) || (f === 'time' && !/^\d\d:\d\d$/.test(v))) return; cur[f] = v; if (f === 'tag') { tag = v; put('kv', 'tag', v); } touch(cur); });
$('f-body').addEventListener('input', () => { cur.body = $('f-body').value; grow(); touch(cur); });
$('f-map').addEventListener('change', () => { cur.mapShare = $('f-map').checked; touch(cur); });
function coords() {
  const r = cur, has = r.lat != null; $('f-map').checked = r.mapShare; $('f-map').disabled = !has; $('b-near').hidden = $('b-noloc').hidden = !has;
  $('latlng').value = has ? `${r.lat}, ${r.lng}` : '';
}
$('latlng').addEventListener('change', async () => {
  const m = $('latlng').value.match(/(-?\d+(?:\.\d+)?)\s*[,、 ]\s*(-?\d+(?:\.\d+)?)/);
  if (!m || Math.abs(m[1]) > 90 || Math.abs(m[2]) > 180) { coords(); $('loc').textContent = '緯度と経度を、37.43, 137.26 のように入れてください。'; return; }
  await setLoc(cur, +m[1], +m[2], null, true);
});
$('b-noloc').onclick = () => { Object.assign(cur, { lat: null, lng: null, acc: null, address: '', mapShare: false }); $('f-address').value = ''; coords(); $('near').replaceChildren(); touch(cur); };
$('b-del').onclick = async () => {
  const r = cur;
  if (!await ask(r.live ? 'この記録を消しますか。サイトからも消えます。原本はドライブのゴミ箱に30日残ります。' : 'この記録を消しますか。' + (r.rev ? '原本はドライブのゴミ箱に30日残ります。' : 'もどせません。'), { yes: '消す' })) return;
  try {
    if (syncing) await syncing;
    if (r.rev) { state('消しています'); await call('delete', { id: r.id }); state(''); }
    recs.delete(r.id); await writing; await del('rec', r.id); for (const m of r.media) { await del('blob', m.id + ':orig'); await del('blob', m.id + ':pub'); } showList();
  } catch (e) { state(''); say(e.message); }
};
function leave() { if (rec) { note('録音中です。止めてからもどってください。'); return; } const r = cur; if (r && blank(r) && !r.rev) { recs.delete(r.id); writing = writing.then(() => del('rec', r.id)); } showList(); later(300); }
$('b-back').onclick = leave;

/* ---------- 添付 ---------- */
async function media() {
  const r = cur, box = $('media'), out = [];
  for (const m of r.media) {
    const w = el('div', 'att'), tools = el('div', 'att-b'); w.dataset.id = m.id;
    if (IMG(m)) {
      const i = el('img'); i.alt = NAME[m.kind]; if (m.thumb) i.src = m.thumb; w.append(i);
      get('blob', m.id + ':pub').then(b => { if (b && cur === r) i.src = url(b); });
      if (m.kind === 'receipt') w.append(el('small', '', 'レシート（ふつうは公開しません）'));
      if (!m.pub && !m.thumb) w.append(el('small', '', 'この写真は読めない形です。原本だけしまいます。'));
    } else {
      const p = el('div', 'pl'); w.append(p); sound(r, m, p);
      const t = el('input'); t.value = m.title; t.placeholder = '題名'; t.setAttribute('aria-label', '題名'); t.oninput = () => { m.title = t.value; touch(r); }; w.append(t, el('small', 'wait', waiting(m)));
      tools.append(btn(m.ps ? '文字を直す' : '文字にする', () => moji(r, m)));
    }
    tools.append(btn('はずす', async () => { if (!await ask(`この${NAME[m.kind]}をはずしますか。${m.orig ? 'ドライブの原本は残ります。' : 'もどせません。'}`, { yes: 'はずす' })) return; r.media.splice(r.media.indexOf(m), 1); touch(r); if (cur === r) media(); }));
    w.append(tools); out.push(w);
  }
  box.replaceChildren(...out);
}
async function sound(r, m, p) {
  const b = await get('blob', m.id + ':pub') || await get('blob', m.id + ':orig');
  if (cur !== r) return;
  if (b) p.replaceChildren(Koe.make({ src: url(b), title: '', kind: m.kind, ps: m.ps }));
  else p.replaceChildren(btn('聞く（ドライブから）', async () => { try { await blobOf(r, m, m.pub ? 'pub' : 'orig'); sound(r, m, p); } catch (e) { state(''); say(e.message); } }));
}
/* 写真についている、撮った日時と場所を読む */
function exif(buf) {
  try {
    const d = new DataView(buf); if (d.getUint16(0) !== 0xffd8) return {};
    for (let p = 2; p + 4 < d.byteLength;) {
      const k = d.getUint16(p), n = d.getUint16(p + 2); if ((k & 0xff00) !== 0xff00 || k === 0xffda) return {};
      if (k === 0xffe1 && d.getUint32(p + 4) === 0x45786966) {
        const t = p + 10, le = d.getUint16(t) === 0x4949, u16 = o => d.getUint16(t + o, le), u32 = o => d.getUint32(t + o, le), size = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
        const ifd = o => { const m = {}; for (let i = 0, c = u16(o); i < c; i++) { const e = o + 2 + i * 12, type = u16(e + 2), cnt = u32(e + 4), at = (size[type] || 1) * cnt > 4 ? u32(e + 8) : e + 8; m[u16(e)] = { type, cnt, at }; } return m; };
        const text = x => { let s = ''; for (let i = 0; i < x.cnt; i++) { const c = d.getUint8(t + x.at + i); if (c) s += String.fromCharCode(c); } return s; };
        const deg = x => [0, 1, 2].reduce((v, i) => v + u32(x.at + i * 8) / (u32(x.at + i * 8 + 4) || 1) / 60 ** i, 0);
        const a = ifd(u32(4)), out = {}, sub = a[0x8769] ? ifd(u32(a[0x8769].at)) : {}, g = a[0x8825] ? ifd(u32(a[0x8825].at)) : {};
        const w = sub[0x9003] && text(sub[0x9003]).match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d)/); if (w && w[1] > '1990') { out.date = `${w[1]}-${w[2]}-${w[3]}`; out.time = `${w[4]}:${w[5]}`; }
        if (g[2] && g[4]) { const la = deg(g[2]) * (g[1] && text(g[1])[0] === 'S' ? -1 : 1), ln = deg(g[4]) * (g[3] && text(g[3])[0] === 'W' ? -1 : 1); if ((la || ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180) { out.lat = +la.toFixed(6); out.lng = +ln.toFixed(6); } }
        return out;
      }
      p += 2 + n;
    }
  } catch { /* 読めない写真は、日時なし */ }
  return {};
}
/* 公開用の写真。描きなおすので、撮った場所や機種の情報は残らない */
async function shrink(file, max, q) {
  const u = URL.createObjectURL(file);
  try {
    const i = new Image(); i.src = u; await i.decode();
    const k = Math.min(1, max / Math.max(i.naturalWidth, i.naturalHeight)), c = el('canvas'); c.width = Math.round(i.naturalWidth * k); c.height = Math.round(i.naturalHeight * k);
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(i, 0, 0, c.width, c.height);
    const b = await new Promise(ok => c.toBlob(ok, 'image/jpeg', q)), w = c.width, h = c.height; c.width = c.height = 0;
    return b && { b, w, h };
  } finally { URL.revokeObjectURL(u); }
}
async function addPics(r, files, kind, isNew) {
  let first = isNew;
  for (const f of files) {
    const m = { id: newId(), kind, name: f.name, type: f.type || 'image/jpeg', title: '', share: kind === 'photo', thumb: '', w: null, h: null, ps: null, orig: '', pub: '' };
    state('写真をしまっています');
    const buf = await f.arrayBuffer(); await put('blob', m.id + ':orig', { buf, type: m.type });
    if (first) { // 前に撮った写真なら、その日時と場所の記録にする
      first = false; const x = exif(buf), old = x.date && Math.abs(new Date(`${x.date}T${x.time}`) - Date.now()) > 6e5;
      if (old) { r.date = x.date; r.time = x.time; r.past = true; if (x.lat == null) { Object.assign(r, { lat: null, lng: null, acc: null, address: '', place: r.auto ? '' : r.place, mapShare: false }); } note('写真を撮った日時の記録にしました。'); }
      if (x.lat != null) { r.past = true; setLoc(r, x.lat, x.lng, null); }
    }
    try { const p = await shrink(f, 1600, .82), t = await shrink(f, 200, .7); await put('blob', m.id + ':pub', { buf: await p.b.arrayBuffer(), type: 'image/jpeg' }); m.w = p.w; m.h = p.h; m.thumb = 'data:image/jpeg;base64,' + await b64(await t.b.arrayBuffer()); } catch { m.share = false; }
    r.media.push(m); touch(r);
  }
  state(''); if (cur === r) openRec(r.id);
}
const isAudio = f => /^(audio|video)\//.test(f.type) || /\.(m4a|mp3|wav|aac|caf|qta|mp4|mov)$/i.test(f.name);
async function addSounds(r, files) {
  for (const f of files) {
    const kind = await ask(`「${f.name}」は、どの音ですか。`, { yes: '', no: 'やめる', body: [['しゃべり', 'koe'], ['弾き語り', 'uta'], ['まわりの音（波、風、町など）', 'oto']].map(([t, k]) => btn(t, () => pick(k))) });
    if (!kind) continue;
    if (f.size > 2e8) { await say('大きすぎて入れられません。ボイスメモの「編集」で分けてください。'); continue; }
    if (f.size > MAX_SEND) await say('大きい音なので、原本はドライブに送れません。整えた音だけをしまいます。原本は端末に残しておいてください。');
    const m = { id: newId(), kind, name: f.name, type: f.type || 'audio/mp4', title: '', share: true, thumb: '', w: null, h: null, ps: null, orig: '', pub: '' };
    state('音をしまっています'); await put('blob', m.id + ':orig', { buf: await f.arrayBuffer(), type: m.type });
    r.media.push(m); state('');
    if (f.size > MAX_SEND) await ready(r, m).catch(e => say(e.message));
    touch(r); wish(r, m);
  }
  if (cur === r) openRec(r.id);
  turn('rec');
}
const secs = blob => new Promise(ok => { const u = URL.createObjectURL(blob), a = new Audio(), end = v => { URL.revokeObjectURL(u); ok(isFinite(v) ? v : 0); }; a.preload = 'metadata'; a.onloadedmetadata = () => end(a.duration); a.onerror = () => end(0); setTimeout(() => end(0), 8000); a.src = u; });
/* 公開用の音。音量とこもりを整えてMP3にする。文字にするときも、これを使う */
async function ready(r, m) {
  let b = await blobOf(r, m, 'pub'); if (b) return b;
  const o = await blobOf(r, m, 'orig'); if (!o) throw new Error('もとの音が見つかりません。録った端末で開いてください。');
  state('音を整えています');
  try {
    const raw = new Blob([o.buf], { type: o.type }), s = await secs(raw);
    if (s > MAX_LONG) throw new Error('長すぎて整えられません。45分までです。原本はそのまま残っています。');
    const p = await toMp3(raw, { koe: false, uta: true, oto: '2' }[m.kind], s > LONG).catch(() => null);
    if (!p) throw new Error('この音は読めませんでした。原本はそのまま残っています。');
    b = { buf: await p.arrayBuffer(), type: 'audio/mpeg' }; await put('blob', m.id + ':pub', b); return b;
  } finally { state(''); }
}

/* ---------- 声を文字にする ---------- */
async function moji(r, m) {
  if (busy || rec) return; if (turning) { note('いま文字にしているところです。終わってから押してください。'); return; } busy = true; Koe.stop();
  try {
    let old = m.ps || [], text = plain(old); const song = m.kind === 'uta';
    for (;;) {
      const t = el('textarea'); t.id = 'mj-t'; t.rows = 11; t.value = text; t.setAttribute('aria-label', '声の文字'); t.placeholder = song ? '詩を貼るか、Geminiにまかせる' : '';
      const g = btn('', () => pick('gem'), 'main'), k = btn('「僕」「俺」をひらがなにする', () => { t.value = kana(t.value); see(); }), w = btn('よく使う言葉', () => pick('words')), i = btn('保存して、文を日記にも入れる', () => pick('into'));
      const see = () => { const none = !t.value.trim(); g.textContent = none ? 'Geminiで文字にする' : 'Geminiで歌と合わせる'; g.hidden = !none && !song; i.hidden = none; k.hidden = kana(t.value) === t.value; }; t.oninput = see; see();
      const v = await ask(song ? '歌の詩。空にして保存すると、消えます。' : '声の文字。空にして保存すると、消えます。', { yes: '保存', body: [g, t, i, k, w] });
      if (!v) return;
      text = t.value.replace(/\r/g, '').trim();
      if (v === 'words') { await editWords(); continue; }
      if (v === 'gem') {
        try {
          const b = await ready(r, m), len = await secs(new Blob([b.buf], { type: b.type })) || 3600;
          if (text) { const x = carry(old, lines(text), len); if (await timeSong(x, b.buf.slice(0), b.type, len)) old = x; }
          else { const x = song ? await hearSong(b.buf.slice(0), b.type, len) : await hear(b.buf.slice(0), b.type); if (x) { old = x; text = plain(x); } }
          if (text) { m.ps = await timeUp(r, m, old, text); touch(r); } // とちゅうで閉じても残るように
        } catch (e) { state(''); if (!e.halted) await say(e.told || !(e instanceof TypeError) ? e.message : 'うまくいきませんでした。もう一度ためしてください。'); }
        old = m.ps || old; continue;
      }
      m.ps = text ? await timeUp(r, m, old, text) : null;
      if (v === 'into') r.body = (r.body.trimEnd() + '\n\n' + text).trimStart();
      touch(r); break;
    }
  } catch (e) { state(''); await say(e.message); }
  finally { busy = false; state(''); if (cur === r) openRec(r.id); }
}
/* 録った声と歌は、ひとりでに文字にする。待っている分はこの端末だけに覚えておき、電波がなければ、つながったときにやる */
let line = [], turning = null, asked = false;
const GAP = [60, 120, 300, 600];
const keepLine = () => put('kv', 'moji', line.map(({ rid, mid }) => ({ rid, mid }))).catch(() => {});
function wish(r, m) { if (m.kind === 'oto' || m.ps || line.some(q => q.mid === m.id)) return; line.push({ rid: r.id, mid: m.id, at: 0, n: 0 }); keepLine(); }
const find = q => { const r = recs.get(q.rid), m = r && r.media.find(m => m.id === q.mid); return m && !m.ps ? [r, m] : null; };
const idle = async () => { while (busy) await new Promise(f => setTimeout(f, 400)); };
async function turn(now) { // now は、録りおえたばかり、電波がもどった、など
  if (now) line.forEach(q => { q.at = 0; });
  if (turning || rec || busy || !navigator.onLine) return;
  const n = line.length; line = line.filter(find); if (line.length !== n) keepLine();
  const q = line.find(q => q.at <= Date.now()); if (!q) return;
  turning = q.mid; let gone = true;
  try {
    if (!await get('kv', 'gemini') && !await fromKaku('gemini')) {
      gone = false; if (now !== 'rec' || asked || $('dlg').open || busy) return;
      asked = true; if (!await gemKey()) return;
    }
    gone = true; let [r, m] = find(q); mark(m);
    const b = await ready(r, m), len = await secs(new Blob([b.buf], { type: b.type })) || 3600;
    const x = m.kind === 'uta' ? await hearSong(b.buf.slice(0), b.type, len) : await hear(b.buf.slice(0), b.type);
    if (!x) { gone = false; return; }
    const ps = await timeUp(r, m, x, plain(x)); await idle(); // 公開のとちゅうでは書きかえない
    const f = find(q); if (f) { [r, m] = f; m.ps = ps; touch(r); }
  } catch (e) {
    if (e.again || e instanceof TypeError || !navigator.onLine) { gone = false; q.at = Date.now() + GAP[Math.min(q.n++, 3)] * 1000; if (e.again && !await get('kv', 'gemini')) { asked = false; note(e.message); } }
    else if (!e.halted) note('自動で文字にできませんでした。' + e.message);
  } finally {
    turning = null; state(''); if (gone) { line = line.filter(x => x !== q); keepLine(); }
    const r = recs.get(q.rid), m = r && r.media.find(m => m.id === q.mid); if (m) mark(m, true);
    if (gone) setTimeout(turn, 300);
  }
}
/* 添付の一つだけを描きなおす。書いているとちゅうの欄にはさわらない */
function mark(m, all) {
  const w = cur && document.querySelector(`.att[data-id="${m.id}"]`); if (!w) return;
  w.querySelector('.wait').textContent = waiting(m); w.querySelector('.att-b button').textContent = m.ps ? '文字を直す' : '文字にする';
  if (!all || !m.ps) return; if (Koe.busy()) setTimeout(() => mark(m, true), 1000); else { sound(cur, m, w.querySelector('.pl')); }
}
const waiting = m => m.ps || !line.some(q => q.mid === m.id) ? '' : turning === m.id ? '文字にしています。このまま書いていて大丈夫です' : '文字はまだです。あとで自動で入ります';
/* 文に、はじまる秒をつける */
async function timeUp(r, m, old, text) {
  if (m.kind === 'uta') return timed(text, 3600) || carry(old, lines(text));
  if (text === plain(old) && old.flat().some(x => x[0] != null)) return old;
  if (m.kind === 'koe') { state('声と文字を合わせています'); await new Promise(f => setTimeout(f, 30)); try { return await fit(text, (await ready(r, m)).buf.slice(0)); } catch { /* 合わせられなければ、文だけ */ } finally { state(''); } }
  return text.split(/\n{2,}/).map(p => [[null, p]]);
}

/* ---------- 録る ---------- */
async function start(r, kind) {
  if (rec || busy) return; busy = true; Koe.stop();
  try {
    if (!navigator.mediaDevices || !window.MediaRecorder) throw 0;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: kind === 'uta' ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : true });
    const type = ['audio/mp4', 'audio/webm'].find(t => MediaRecorder.isTypeSupported(t)) || '';
    const mr = new MediaRecorder(stream, { ...(type && { mimeType: type }), audioBitsPerSecond: kind === 'uta' ? 256000 : 96000 });
    const x = rec = { r, kind, mr, stream, id: newId(), n: 0, chunks: [], t0: Date.now(), jobs: [] };
    const info = { rid: r.id, kind, type: mr.mimeType, id: x.id };
    // 録りながら端末にしまう。とちゅうで落ちても、そこまでは残る
    mr.ondataavailable = e => { if (!e.data.size) return; x.chunks.push(e.data); const i = x.n++; x.jobs.push(e.data.arrayBuffer().then(buf => put('blob', `part:${x.id}:${p2(i).padStart(5, '0')}`, buf)).catch(() => {})); };
    mr.onstop = () => done(x);
    stream.getTracks()[0].onended = () => stop();
    await put('kv', 'recording', info); keep(r);
    mr.start(5000); $('recbar').hidden = false; $('tools').hidden = true;
    const tick = () => { const s = Math.floor((Date.now() - x.t0) / 1000); $('clock').textContent = `${Math.floor(s / 60)}:${p2(s % 60)}`; if (s >= MAX_REC) stop(); }; tick(); x.timer = setInterval(tick, 500);
    if (navigator.wakeLock) navigator.wakeLock.request('screen').then(w => { if (rec === x) x.wake = w; else w.release(); }).catch(() => {});
  } catch { if (rec) { rec.stream.getTracks().forEach(t => t.stop()); rec = null; } say('マイクが使えません。設定で、このページのマイクを許可してください。'); }
  finally { busy = false; }
}
function stop() { if (!rec || rec.ending) return; rec.ending = true; clearInterval(rec.timer); if (rec.mr.state !== 'inactive') rec.mr.stop(); else done(rec); }
$('b-stop').onclick = stop;
async function done(x) {
  if (x.closed) return; x.closed = true; x.ending = true; clearInterval(x.timer);
  x.stream.getTracks().forEach(t => { t.onended = null; t.stop(); }); if (x.wake) x.wake.release().catch(() => {});
  rec = null; $('recbar').hidden = true; $('tools').hidden = false;
  try { await Promise.all(x.jobs); if (x.chunks.length) await voice(x.r, x.kind, x.id, new Blob(x.chunks, { type: x.mr.mimeType })); await clean(x.id); }
  catch { say('声をしまえませんでした。端末の空きを見てください。'); }
  if (cur === x.r) openRec(x.r.id);
  turn('rec');
}
async function voice(r, kind, id, blob) {
  if (r.media.some(m => m.id === id)) return;
  const type = blob.type.split(';')[0] || 'audio/mp4'; await put('blob', id + ':orig', { buf: await blob.arrayBuffer(), type });
  r.media.push({ id, kind, name: '録音', type, title: '', share: true, thumb: '', w: null, h: null, ps: null, orig: '', pub: '' }); touch(r); wish(r, r.media.at(-1)); await writing;
}
async function clean(id) { await store('blob', 'readwrite', o => o.delete(IDBKeyRange.bound(`part:${id}:`, `part:${id}:~`))); await del('kv', 'recording'); }
/* 前に録っている途中で落ちた声を、ひろいなおす */
async function rescue() {
  const i = await get('kv', 'recording'); if (!i) return;
  const parts = await store('blob', 'readonly', o => o.getAll(IDBKeyRange.bound(`part:${i.id}:`, `part:${i.id}:~`)));
  const r = recs.get(i.rid) || fresh();
  if (parts && parts.length) { await voice(r, i.kind, i.id, new Blob(parts, { type: i.type })); note('とちゅうで切れた録音を、残っているところまでしまいました。'); }
  await clean(i.id);
}

/* ---------- 場所 ---------- */
let muni = null;
async function addressOf(lat, lng) { // 国土地理院。送るのは約10メートルにまるめた位置だけ
  const r = await (await fetch(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}`)).json(), c = r.results; if (!c) return '';
  muni = muni || await get('kv', 'muni');
  if (!muni) { muni = {}; for (const x of (await (await fetch('https://maps.gsi.go.jp/js/muni.js')).text()).matchAll(/MUNI_ARRAY\["(\d+)"\]\s*=\s*'[^,']*,([^,']*),\d+,([^']*)'/g)) muni[x[1]] = x[2] + x[3].replace(/[\s　]/g, ''); await put('kv', 'muni', muni); }
  return (muni[String(+c.muniCd)] || '') + (c.lv01Nm && c.lv01Nm !== '－' ? c.lv01Nm : '');
}
const town = a => a.replace(/^.{2,3}?[都道府県]/, '');
/* 店や施設の名前は、住所のあとにつける。選びなおしたら、名前だけ入れかわる */
function withShop(r, name) { const a = town(r.address || ''), p = r.place.trim(); return !p || p === name || (a && p.startsWith(a)) ? [a, name].filter(Boolean).join('　') : p.includes(name) ? p : `${p}　${name}`; }
async function setLoc(r, lat, lng, acc, force) {
  Object.assign(r, { lat, lng, acc, mapShare: r.lat == null ? true : r.mapShare }); touch(r); if (cur === r) coords();
  try {
    const a = await addressOf(lat, lng); if (r.lat !== lat || !a) return;
    r.address = a; const short = town(a);
    if (!r.place || r.auto === r.place || force) { r.place = r.auto = short; } touch(r);
    if (cur === r) { $('f-address').value = r.address; if (document.activeElement !== $('f-place')) $('f-place').value = r.place; $('loc').textContent = acc ? `誤差は約${Math.round(acc)}メートル` : ''; }
  } catch { if (cur === r) $('loc').textContent = '位置はとれました。住所は、電波のあるところで「現在地」を押すと入ります。'; }
}
function locate(r, force) {
  if (!navigator.geolocation) { $('loc').textContent = 'この端末では位置がとれません。'; return; }
  if (cur === r) $('loc').textContent = '位置をとっています';
  navigator.geolocation.getCurrentPosition(p => { if (r.past && !force) { if (cur === r) $('loc').textContent = ''; return; } setLoc(r, +p.coords.latitude.toFixed(6), +p.coords.longitude.toFixed(6), Math.round(p.coords.accuracy), force); },
    e => { if (cur === r) $('loc').textContent = e.code === 1 ? '位置情報が許可されていません。iPhoneの設定で許可すると使えます。' : '位置がとれませんでした。もう一度「現在地」を押してください。'; }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
}
$('b-loc').onclick = async () => { if (cur.lat != null && !await ask('いまの場所に入れかえますか。', { yes: '入れかえる' })) return; locate(cur, true); };
$('b-near').onclick = async () => {
  const r = cur, n = $('near'); n.textContent = '近くをさがしています'; $('b-near').disabled = true;
  try {
    const a = +r.lat.toFixed(4), o = +r.lng.toFixed(4), q = `[out:json][timeout:15];nwr(around:350,${a},${o})[~"^(amenity|shop|tourism|leisure|office|railway|public_transport|historic|man_made|harbour)$"~"."][name];out center 60;`;
    const c = new AbortController(), tm = setTimeout(() => c.abort(), 20000), j = await (await fetch('https://overpass-api.de/api/interpreter?data=' + encodeURIComponent(q), { signal: c.signal })).json(); clearTimeout(tm);
    const seen = new Set(), ps = j.elements.map(x => ({ name: x.tags['name:ja'] || x.tags.name, d: Math.hypot(((x.lat ?? x.center.lat) - r.lat) * 111320, ((x.lon ?? x.center.lon) - r.lng) * 111320 * Math.cos(r.lat * Math.PI / 180)) })).sort((x, y) => x.d - y.d).filter(x => !seen.has(x.name) && seen.add(x.name)).slice(0, 14);
    if (cur !== r) return;
    n.replaceChildren(...ps.map(x => btn(`${x.name}　${Math.round(x.d / 10) * 10}m`, () => { r.place = $('f-place').value = withShop(r, x.name); touch(r); n.replaceChildren(); })), ps.length ? el('small', '', '© OpenStreetMap contributors') : el('small', '', '地図にのっている施設が近くにありません。手で書いてください。'));
  } catch { if (cur === r) n.textContent = 'さがせませんでした。手で書いてください。'; }
  finally { $('b-near').disabled = false; }
};

/* ---------- 公開 ---------- */
$('b-pub').onclick = async () => {
  const r = cur; if (!r || busy || rec) return; if (blank(r)) { say('まだ何も書いていません。'); return; }
  busy = true;
  try {
    const box = (on, f, ...kids) => { const l = el('label', 'share'), c = el('input'); c.type = 'checkbox'; c.checked = on; c.onchange = () => f(c.checked); l.append(c, ...kids); return l; };
    let map = r.mapShare; const sh = new Map(r.media.map(m => [m, m.share])), body = [];
    const what = el('p', 'out'); what.textContent = [`${day(r.date)} ${r.time}`, r.place && '場所：' + r.place, r.title, r.body.trim().slice(0, 160) + (r.body.trim().length > 160 ? '…' : '')].filter(Boolean).join('\n'); body.push(what);
    if (r.lat != null) body.push(box(map, v => { map = v; }, el('span', '', 'サイトの地図に印を出す（正確な位置）')));
    for (const m of r.media) { const kids = []; if (IMG(m)) { if (!m.thumb) continue; const i = el('img'); i.src = m.thumb; i.alt = ''; kids.push(i); } kids.push(el('span', '', NAME[m.kind] + (m.title ? `「${m.title}」` : '') + (m.ps ? '（文字つき）' : ''))); body.push(box(m.share, v => sh.set(m, v), ...kids)); }
    if (r.media.some(IMG)) body.push(el('small', '', '顔、表札、ナンバー、名前が写っていないか見てください。'));
    body.push(el('small', '', '印のあるものだけがサイトに出ます。一度出すと、あとで消してもGitHubの履歴には残ります。'));
    if (r.media.some(m => line.some(q => q.mid === m.id))) body.push(el('small', '', '声の文字がまだ入っていません。いま出すと声だけが出ます。文字は、入ったあとの「更新」で出ます。'));
    if (r.live) body.push(btn('サイトからひっこめる', () => pick('hide')));
    const v = await ask(r.live ? 'サイトの記録を更新しますか。' : 'サイトに公開しますか。', { yes: r.live ? '更新する' : '公開する', body });
    if (!v) return;
    if (v === 'hide') { if (syncing) await syncing; state('ひっこめています'); r.live = (await call('hide', { id: r.id })).record.live; await keep(r); state(''); chip(); await say('ひっこめました。サイトから消えるまで1、2分かかります。'); return; }
    if (map !== r.mapShare || [...sh].some(([m, s]) => m.share !== s)) { r.mapShare = map; sh.forEach((s, m) => { m.share = s; }); touch(r); }
    if (!await get('kv', 'settings') && !await settings()) return;
    if (syncing) await syncing; clearTimeout(soon);
    for (const m of r.media.filter(m => m.share && !m.pub)) { if (!IMG(m)) await ready(r, m); await sendFile(r, m, 'pub'); if (!m.pub) throw new Error(`${NAME[m.kind]}の公開用を作れませんでした。印をはずすと、ほかは公開できます。`); r.dirty = true; }
    if (r.dirty || !r.rev) { state('ドライブにしまっています'); await push(r); }
    if (r.dirty || recs.get(r.id) !== r) throw new Error('しまっているあいだに内容が変わりました。もう一度「公開」を押してください。');
    state('サイトに出しています');
    r.live = (await call('publish', { id: r.id, rev: r.rev })).record.live; await keep(r); state(''); if (cur === r) openRec(r.id);
    const a = el('a', '', 'サイトを見る'); a.href = `../#r-${r.id}`; a.target = '_blank'; a.rel = 'noopener';
    await ask('公開しました。サイトに出るまで1、2分かかります。', { no: '', body: [a] });
  } catch (e) { state(''); await say(e.message); if (e.code === 'pass') { await del('kv', 'settings'); await settings(); } }
  finally { busy = false; state(''); chip(); }
};

/* ---------- 下のボタン ---------- */
function begin() { if (cur) return [cur, false]; const r = fresh(); openRec(r.id); locate(r); return [r, true]; }
$('b-write').onclick = () => { begin(); $('f-body').focus(); };
for (const [b, i] of [['b-photo', 'i-photo'], ['b-receipt', 'i-receipt'], ['b-sound', 'i-sound']]) $(b).onclick = () => { if (!busy && !rec) $(i).click(); };
for (const [i, kind] of [['i-photo', 'photo'], ['i-receipt', 'receipt'], ['i-sound', '']]) $(i).onchange = async e => {
  const fs = [...e.target.files]; e.target.value = ''; if (!fs.length) return; const [r, isNew] = begin();
  try { if (kind) await addPics(r, fs, kind, isNew); else await addSounds(r, fs); } catch { state(''); say('しまえませんでした。端末の空きを見てください。'); }
};
$('b-koe').onclick = () => start(begin()[0], 'koe'); $('b-uta').onclick = () => start(begin()[0], 'uta');
// Macでは、写真や音を引っぱってきて落としてもいい
addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
addEventListener('drop', async e => { if (!e.dataTransfer.files.length) return; e.preventDefault(); if (busy || rec) return; const fs = [...e.dataTransfer.files], im = fs.filter(f => /^image\//.test(f.type)), au = fs.filter(isAudio), [r, isNew] = begin(); if (im.length) await addPics(r, im, 'photo', isNew); if (au.length) await addSounds(r, au); });

$('b-menu').onclick = async () => {
  const f = folder || await get('kv', 'folder'), link = (t, h) => { const a = el('a', '', t); a.href = h; a.target = '_blank'; a.rel = 'noopener'; return a; };
  const v = await ask('', { yes: '', no: '閉じる', body: [link('サイトを見る', '../'), ...(f ? [link('ドライブの原本をひらく（まとめて書き出し）', f)] : []), btn('よく使う言葉', () => pick('words')), btn('Geminiの鍵を入れなおす', () => pick('key')), btn('中継役の設定', () => pick('set'))] });
  if (v === 'words') await editWords(); else if (v === 'key') { await put('kv', 'gemini', ''); await gemKey(); turn(true); } else if (v === 'set' && await settings()) { await pull(); later(300); }
};
addEventListener('online', () => { later(500); turn(true); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { stop(); } else { later(500); if (!busy) pull(); newer(); turn(true); } });
setInterval(() => { if (!document.hidden && navigator.onLine) { sync(); turn(); } }, 60000);

/* 開きっぱなしのとき、このページが新しくなっていたら読み直す */
let mine = null;
async function newer() {
  const t = await fetch('kiroku.js', { cache: 'no-cache' }).then(r => r.ok ? r.text() : null).catch(() => null); if (!t) return;
  if (!mine) { mine = t; return; } if (t === mine || rec || busy || turning || cur || document.hidden || $('dlg').open) return; await writing; location.reload();
}
(async () => {
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  tag = await get('kv', 'tag') ?? tag;
  for (const r of await store('rec', 'readonly', o => o.getAll())) recs.set(r.id, r);
  line = (await get('kv', 'moji') || []).map(q => ({ ...q, at: 0, n: 0 }));
  await rescue(); showList(); document.body.dataset.ready = '1'; newer(); turn(true);
  if (!await get('kv', 'settings')) { state('まだドライブにつないでいません'); return; }
  await pull(); sync();
})().catch(() => say('このブラウザでは記録を残せません。Safariのふつうの画面で開いてください。'));
