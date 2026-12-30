'use strict';
/* 土台：端末への保存、窓、中継役との話 */
const $ = id => document.getElementById(id);
const dbp = new Promise((ok, ng) => {
  const r = indexedDB.open('fieldnote', 1);
  r.onupgradeneeded = () => { for (const n of ['kv', 'rec', 'blob']) r.result.createObjectStore(n); };
  r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error);
});
async function store(name, mode, f) {
  const t = (await dbp).transaction(name, mode), q = f(t.objectStore(name));
  return new Promise((ok, ng) => { t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => ng(t.error); });
}
const get = (s, k) => store(s, 'readonly', o => o.get(k));
const put = (s, k, v) => store(s, 'readwrite', o => o.put(v, k));
const del = (s, k) => store(s, 'readwrite', o => o.delete(k));
/* 日記の「書くページ」とおなじブラウザなら、Geminiの鍵とよく使う言葉を借りる */
async function fromKaku(k) {
  try {
    if (!indexedDB.databases || !(await indexedDB.databases()).some(d => d.name === 'kaku')) return undefined;
    return await new Promise(ok => {
      const r = indexedDB.open('kaku');
      r.onerror = () => ok(undefined);
      r.onsuccess = () => { const d = r.result; let v; try { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => { v = q.result; d.close(); ok(v); }; q.onerror = () => { d.close(); ok(undefined); }; } catch { d.close(); ok(undefined); } };
    });
  } catch { return undefined; }
}

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
const state = s => { $('state').textContent = s || ''; };
const p2 = n => String(n).padStart(2, '0');
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const btn = (text, f, cls) => { const b = el('button', cls, text); b.type = 'button'; b.onclick = f; return b; };
const b64 = buf => new Promise((ok, ng) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = ng; r.readAsDataURL(new Blob([buf])); });

/* 窓。body の中のボタンから pick(値) で閉じられる */
function ask(msg, { yes = 'OK', no = 'もどる', body = null } = {}) {
  return new Promise(ok => {
    const d = $('dlg');
    $('dlg-msg').textContent = msg;
    $('dlg-body').replaceChildren(...(body || []));
    $('dlg-yes').textContent = yes; $('dlg-yes').hidden = !yes;
    $('dlg-no').textContent = no; $('dlg-no').hidden = !no;
    const end = v => { d.oncancel = null; if (d.open) d.close(); ok(v); };
    $('dlg-yes').onclick = () => end(true); $('dlg-no').onclick = () => end(false);
    d.oncancel = e => { e.preventDefault(); end(false); };
    d.pick = end;
    if (d.open) d.close();
    d.showModal();
  });
}
const pick = v => $('dlg').pick(v);
const say = m => ask(m, { no: '' });

async function settings() {
  const s = await get('kv', 'settings') || {};
  const mk = (t, id, v) => { const l = el('label', '', t), i = el('input'); i.id = id; i.value = v || ''; i.autocapitalize = 'off'; i.autocomplete = 'off'; i.spellcheck = false; l.append(i); return l; };
  if (!await ask('中継役につなぐ。この端末で最初の一回だけです。', { yes: '保存', body: [mk('中継役のアドレス', 's-url', s.url), mk('合言葉', 's-pass', s.pass)] })) return null;
  const n = { url: $('s-url').value.trim(), pass: $('s-pass').value.trim() };
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(n.url) && !(location.hostname === 'localhost' && /^\/[\w-]+$/.test(n.url))) { await say('アドレスは https://script.google.com/ で始まり /exec で終わるものを貼ってください。'); return settings(); }
  await put('kv', 'settings', n); return n;
}
async function call(action, data) {
  const s = await get('kv', 'settings');
  if (!s) throw Object.assign(new Error('中継役の設定がまだです。'), { unset: true });
  let r;
  try { // text/plain にすると、Googleの中継役へそのまま届く
    r = await fetch(s.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...data, action, pass: s.pass }) });
    r = await r.json();
  } catch { throw Object.assign(new Error('つながりませんでした。記録はこの端末に残っています。'), { offline: true }); }
  if (!r.ok) throw Object.assign(new Error(r.error || 'うまくいきませんでした。'), { code: r.code, record: r.record });
  return r;
}
