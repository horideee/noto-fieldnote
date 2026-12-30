'use strict';
/* 声の部品：Geminiでの文字起こし、文と声の時間合わせ、音量とこもりの手当て、MP3。
   numaken-homepage の kaku/kaku.js から写したもの。base.js のあとに読みこむ */
const plain = ps => (ps || []).map(p => p.map(x => x[1]).join('')).join('\n\n');
const lines = text => text.split(/\n{2,}/).map(p => p.match(/.+\n?/g) || [p]);
function timed(text, len) {
  const T = /^\s*(?:[\[［(（]\s*([\d:：.]+)\s*[\]］)）]|(\d{1,2}[:：]\d{2}(?:\.\d+)?)(?=\s))\s*/;
  const ps = text.split(/\n{2,}/).map(p => p.split('\n').filter(x => x.trim()).map(l => { const m = l.match(T), t = m && sec((m[1] || m[2]).replace(/：/g, ':')); return t == null ? [null, l.trim()] : [t, l.replace(T, '').trim()]; }).filter(x => x[1])).filter(p => p.length);
  const rows = ps.flat(); if (rows.filter(x => x[0] != null).length * 2 <= rows.length) return null;
  ps.forEach(p => p.forEach((x, i) => { if (i < p.length - 1) x[1] += '\n'; }));
  sane(rows, len); return ps;
}
/* 詩を直しても、時間は残す。変わっていない行を目印にして、直した行は、もとの行の時間をつぐ。くり返しの行があるので、順番ごと見くらべる */
function carry(old, ps, len = 3600) {
  const a = old.flat(), b = ps.flat(), n = a.length, m = b.length, same = (i, j) => a[i][1].trim() === b[j].trim();
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = same(i, j) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const t = b.map(() => null);
  if (n === m && b.filter((x, i) => same(i, i)).length === L[0][0]) a.forEach((x, i) => { t[i] = x[0]; }); // 言葉を直しただけ
  else for (let i = 0, j = 0, i0 = 0, j0 = 0; ;) {
    const end = i >= n || j >= m;
    if (end || same(i, j)) { // 目印と目印のあいだ。行の数がおなじなら一行ずつ、ちがえば頭の行だけつぐ
      const i1 = end ? n : i, j1 = end ? m : j;
      if (i1 > i0) for (let k = j0; k < (i1 - i0 === j1 - j0 ? j1 : Math.min(j1, j0 + 1)); k++) t[k] = a[i0 + k - j0][0];
      if (end) break;
      t[j++] = a[i++][0]; i0 = i; j0 = j;
    } else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
  }
  let q = 0; const out = ps.map(p => p.map(x => [t[q++], x])); spread(out.flat(), true); out.flat().forEach(x => { if (x[0] > len - .5) x[0] = Math.max(0, len - .5); }); return out;
}
/* ---------- Gemini（鍵は本人のもの。この端末の中だけに置き、Googleにしか送らない） ---------- */
const GEM = 'https://generativelanguage.googleapis.com/v1beta/models/', MODELS = ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'], WAIT = [4, 10];
const oops = m => Object.assign(new Error(m), { told: true });
async function gemKey() {
  let k = await get('kv', 'gemini') || await fromKaku('gemini'); if (k) return k;
  const l = document.createElement('label'), i = document.createElement('input'), a = document.createElement('a');
  l.textContent = 'Geminiの鍵'; i.id = 's-gem'; i.type = 'password'; i.autocomplete = 'off'; l.append(i);
  a.href = 'https://aistudio.google.com/apikey'; a.target = '_blank'; a.rel = 'noopener'; a.textContent = '鍵を作るページをひらく';
  if (!await ask('この端末で最初の一回だけ、Geminiの鍵を貼ってください。無料で作れます。', { yes: '保存', body: [a, l] })) return null;
  k = i.value.trim(); if (!k) return null;
  await put('kv', 'gemini', k); return k;
}
async function gemini(buf, type, prompt, schema) {
  if (buf.byteLength > 14e6) throw oops('この音は長すぎて、Geminiに送れません。');
  const key = await gemKey(); if (!key) return null;
  const data = await new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result.split(',')[1]); f.onerror = no; f.readAsDataURL(new Blob([buf])); });
  return JSON.parse(await post(key, { contents: [{ parts: [{ inlineData: { mimeType: /webm|mp4|m4a/.exec(type || '') ? type.split(';')[0] : 'audio/mp3', data } }, { text: prompt }] }], generationConfig: { responseMimeType: 'application/json', responseSchema: schema } }, s => { JSON.parse(s); }, { say: 'Geminiが聞いています', slow: 25 + buf.byteLength / 1e5, limit: 180, models: MODELS.slice(0, 2) }));
}
const QUICK = { thinkingConfig: { thinkingLevel: 'low' } }; // 長く考えこませない
let halt = null; // 待っているあいだだけ、やめるための関数が入る
$('b-halt').addEventListener('click', () => { if (halt) halt(); });
/* 少しずつ届く返事を読む。終わったら、まとめて届いたときと同じ形にして返す */
async function flow(r, show) {
  const rd = r.body.getReader(), td = new TextDecoder(); let rest = '', text = '', why;
  for (;;) {
    const { done, value } = await rd.read(); rest += done ? td.decode() + '\n' : td.decode(value, { stream: true });
    const ls = rest.split(/\r?\n/); rest = ls.pop();
    for (const l of ls) if (l.startsWith('data:')) {
      const c = (JSON.parse(l.slice(5)).candidates || [])[0]; if (!c) continue;
      const t = ((c.content && c.content.parts) || []).filter(x => !x.thought).map(x => x.text || '').join('');
      if (c.finishReason) why = c.finishReason; if (t) { text += t; show(text); }
    }
    if (done) return { candidates: [{ finishReason: why, content: { parts: [{ text }] } }] };
  }
}
/* Geminiに頼んで、返ってきた文を返す。check は、使える返事かを見る。
   show があれば、できた字から順に渡す。
   slow 秒たっても返事がなければ、ほかの型にも同時に頼み、先に返ってきたほうを使う。limit 秒であきらめる */
function post(key, what, check, { say, slow, limit, show, models = MODELS }) {
  const body = JSON.stringify(what), order = [...models, WAIT[0], ...models, WAIT[1], ...models], skip = new Set(), live = new Map(), timers = new Set();
  return new Promise((ok, no) => {
    let i = 0, over = false, last = 'busy', rest = false, first = null; const t0 = Date.now();
    const later = (f, s) => { const t = setTimeout(() => { timers.delete(t); if (!over) f(); }, s * 1000); timers.add(t); };
    const clock = setInterval(() => state(`${say} ${Math.floor((Date.now() - t0) / 1000)}秒`), 500); state(say); document.body.classList.add('asking');
    const end = f => { if (over) return; over = true; clearInterval(clock); timers.forEach(clearTimeout); live.forEach(c => c.abort()); halt = null; state(''); document.body.classList.remove('asking'); f(); };
    const fail = (m, again) => end(() => no(Object.assign(oops(m), { again }))); // again：時間をおけば通るかもしれない
    halt = () => end(() => no(Object.assign(oops('やめました。'), { halted: true })));
    const lost = () => fail(last === 'none' ? 'Geminiから文字が返ってきませんでした。もう一度ためしてください。' : last === 'spent' ? 'Geminiの無料で使える分を使いきったようです。時間をおいてためしてください。' : 'Geminiが混んでいて、返事がありませんでした。鍵は合っています。しばらくしてから、もう一度押してください。', last !== 'none');
    later(lost, limit);
    const next = () => {
      if (skip.size === models.length) { if (!over) lost(); return; } // どれも、もう頼めない
      while (!over && !rest && i < order.length) {
        const m = order[i];
        if (typeof m === 'number') { if (live.size) return; i++; rest = true; later(() => { rest = false; next(); }, m); return; }
        i++; if (skip.has(m) || live.has(m)) continue;
        run(m); return;
      }
      if (!over && !rest && !live.size) lost();
    };
    const run = async m => {
      const c = new AbortController(); let moved = false; const go = () => { if (!moved && !over) { moved = true; next(); } };
      live.set(m, c); later(go, slow);
      let r, j; try { r = await fetch(GEM + m + (show ? ':streamGenerateContent?alt=sse' : ':generateContent'), { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body, signal: c.signal }); j = show && r.ok ? await flow(r, t => { if (over || (first && first !== m)) return; if (!first) { first = m; moved = true; live.forEach((x, k) => { if (k !== m) x.abort(); }); } show(t); }) : await r.json(); } catch { r = null; }
      live.delete(m); if (over || (first && first !== m)) return; // 先に話しはじめたほうだけを使う
      if (!r) { if (!live.size) fail('Geminiにつながりませんでした。電波のあるところで、もう一度ためしてください。', true); return; }
      if (r.ok) {
        const a = (j.candidates || [])[0], out = a && a.content && (a.content.parts || []).filter(x => !x.thought).map(x => x.text || '').join('');
        try { if (a.finishReason !== 'STOP') throw 0; check(out); end(() => ok(out)); return; } catch { last = 'none'; skip.add(m); if (first === m) { first = null; show(''); moved = false; } }
      } else if ([404, 429, 500, 503, 504].includes(r.status)) {
        if (r.status === 404 || r.status === 429) skip.add(m); // 使えない、使いきった
        last = r.status === 429 ? 'spent' : 'busy';
      } else if (r.status === 401 || r.status === 403 || /API_KEY|API key/.test(JSON.stringify(j.error || ''))) {
        await store('kv', 'readwrite', o => o.delete('gemini')); fail('Geminiの鍵がちがうようです。もう一度押して、鍵を貼りなおしてください。', true); return;
      } else { fail(`Geminiがうまく動きませんでした（${r.status}）。`); return; }
      if (moved) { if (!live.size) next(); } else go();
    };
    next();
  });
}
const S = (type, more) => ({ type, ...more }), STR = S('STRING'), list = items => S('ARRAY', { items });
const kana = t => t.replace(/([公下忠従]僕)|僕/g, (m, x) => x || 'ぼく').replace(/俺/g, 'おれ');
const RULE = '一人称の「僕」「俺」は、かならずひらがなで「ぼく」「おれ」と書く。言っていない言葉は足さない。';
/* よく使う言葉。声といっしょにGeminiへ渡す。直したものはこの端末に残る */
const WORDS = ['能登（のと）', '珠洲（すず）', '飯田町（いいだまち）', '千羽鶴（せんばづる）', '歌の千羽鶴', '越谷（こしがや）', 'ごりごりハウス', '沼田謙二朗（ぬまたけんじろう）', 'ヌマケン', 'ホリデーくん', 'ローカルフォーク', 'サイレンスゲリラ', 'フィールドフォーク', '定住ボーイズ', '仮埋葬（かりまいそう）', '避難日記', 'はてなブログ', 'Gemini（ジェミニ）', 'Claude（クロード）'].join('\n');
const words = async () => await get('kv', 'words') ?? await fromKaku('words') ?? WORDS;
async function editWords() {
  const t = document.createElement('textarea'); t.id = 'wd-t'; t.rows = 12; t.value = await words(); t.setAttribute('aria-label', 'よく使う言葉');
  if (await ask('よく使う言葉。一行に一つ。まちがえやすいものは、（ ）に読みを入れてください。', { yes: '保存', body: [t] })) await put('kv', 'words', t.value.trim());
}
const hint = async () => { const w = (await words()).split('\n').map(x => x.trim()).filter(Boolean); return w.length ? `
・つぎの言葉がよく出てくる。（ ）の中は読み。音が近く、話の流れに合うときは、この字で書く。読みは書かない。言っていないのに入れない。
${w.join('、')}` : ''; };
/* しゃべり：段落の並び */
async function hear(buf, type) {
  const r = await gemini(buf, type, `日本語の話し声です。話した言葉を、そのまま文字にしてください。
・要約しない。言いかえない。きれいな書き言葉に直さない。「まあ」「なんか」「うーん」や言いなおしも、口調として残す。
・句読点をつける。人の言葉や会話は「」でくくる。
・話が変わるところで段落を分ける。
・聞きとれないところは、想像で埋めずに（聞きとれず）と書く。
・${RULE}${await hint()}`, S('OBJECT', { properties: { paragraphs: list(STR) }, required: ['paragraphs'] }));
  if (!r) return null;
  const p = (r.paragraphs || []).map(x => kana(String(x)).trim()).filter(Boolean); if (!p.length) throw oops('しゃべっている声が見つかりませんでした。');
  return p.map(x => [[null, x]]);
}
/* 歌：詩を起こす */
const sec = t => { const m = String(t ?? '').match(/^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/); return m ? (+m[1] || 0) * 3600 + m[2] * 60 + +m[3] : null; };
async function hearSong(buf, type, len) {
  const r = await gemini(buf, type, `日本語の弾き語りの歌です。歌っている詩を文字にしてください。
・歌の息つぎで行を分ける。伴奏だけのところや、詩のまとまりの変わり目で連を分ける。
・行の終わりに句読点はつけない。くり返しも、歌ったとおりに書く。
・time には、その行を歌いはじめる時刻を MM:SS.s の形で書く。
・聞きとれないところは、想像で埋めずに（聞きとれず）と書く。
・${RULE}${await hint()}`, S('OBJECT', { properties: { stanzas: list(S('OBJECT', { properties: { lines: list(S('OBJECT', { properties: { time: STR, text: STR }, required: ['time', 'text'] })) }, required: ['lines'] })) }, required: ['stanzas'] }));
  if (!r) return null;
  const ps = (r.stanzas || []).map(p => (p.lines || []).filter(x => String(x.text || '').trim()).map((x, i, a) => [sec(x.time), kana(String(x.text)).trim() + (i < a.length - 1 ? '\n' : '')])).filter(p => p.length);
  if (!ps.length) throw oops('歌っている声が見つかりませんでした。');
  sane(ps.flat(), len); return ps;
}
/* 歌：できている詩に、歌いはじめる時間だけをつける。詩は一字も変えない */
async function timeSong(ps, buf, type, len) {
  const rows = ps.flat();
  const r = await gemini(buf, type, `日本語の弾き語りの歌と、その詩です。詩の行ごとに、歌いはじめる時刻を聞いて MM:SS.s の形で答えてください。n は行の番号です。
・前奏や間奏では、歌いだすまで待つ。くり返しの行は、歌われる順番どおりに合わせる。
・歌われていない行は、答えに入れない。
${rows.map((x, i) => `${i + 1}: ${x[1].trim()}`).join('\n')}`, S('OBJECT', { properties: { lines: list(S('OBJECT', { properties: { n: S('INTEGER'), time: STR }, required: ['n', 'time'] })) }, required: ['lines'] }));
  if (!r) return false;
  rows.forEach(x => { x[0] = null; });
  for (const x of r.lines || []) if (rows[x.n - 1]) rows[x.n - 1][0] = sec(x.time);
  sane(rows, len);
  if (!rows.some(x => x[0] != null)) throw oops('歌と詩を、うまく合わせられませんでした。詩だけつけておきます。');
  return true;
}
/* 順番が前後した時間と、歌より長い時間は捨てる。いちばん多く残る並びをえらぶ */
function sane(rows, len) {
  const c = rows.filter(x => { if (x[0] == null || x[0] >= len) x[0] = null; return x[0] != null; }), best = c.map(() => 1), from = c.map(() => -1);
  let end = -1;
  c.forEach((x, i) => { for (let j = 0; j < i; j++) if (c[j][0] < x[0] && best[j] + 1 > best[i]) { best[i] = best[j] + 1; from[i] = j; } if (end < 0 || best[i] > best[end]) end = i; });
  const keep = new Set(); for (; end >= 0; end = from[end]) keep.add(c[end]);
  c.forEach(x => { if (!keep.has(x)) x[0] = null; });
  spread(rows);
}
/* 前後の行の時間がわかっていれば、あいだの行は字の長さで割りふる。ends なら、頭と終わりの行も、ほかの行の速さから見当をつける */
function spread(rows, ends) {
  const at = rows.flatMap((x, i) => x[0] == null ? [] : [i]), sum = (a, b) => rows.slice(a, b).reduce((w, x) => w + weight(x[1]), 0), r = t => Math.round(t * 10) / 10;
  if (!at.length) return;
  const f = at[0], z = at[at.length - 1], pace = z > f ? (rows[z][0] - rows[f][0]) / sum(f, z) : .3;
  for (let n = 1; n < at.length; n++) {
    const i = at[n - 1], e = at[n], a = rows[i][0], d = rows[e][0] - a, W = sum(i, e);
    for (let k = i + 1; k < e; k++) rows[k][0] = r(a + d * sum(i, k) / W);
  }
  if (!ends) return;
  for (let k = f - 1; k >= 0; k--) rows[k][0] = r(Math.max(0, rows[f][0] - pace * sum(k, f)));
  for (let k = z + 1; k < rows.length; k++) rows[k][0] = r(rows[z][0] + pace * sum(z, k));
}
/* 文を短く切って、声の切れ目に合わせる。声の長さと文の長さがいちばん釣り合う切り方を選ぶ */
function phrases(p) {
  const out = []; let x = '', deep = 0;
  const words = s => s.replace(/[。！？!?、…\n\s」』「『（）()]/g, '').length;
  for (let i = 0; i < p.length; i++) {
    const c = p[i]; x += c;
    if (/[「『（(]/.test(c)) deep++; else if (/[」』）)]/.test(c)) deep = Math.max(0, deep - 1);
    if (/[。！？!?、…\n]/.test(p[i + 1] || '') || /[」』）)]/.test(p[i + 1] || '')) continue; // 句読点と閉じ括弧は前の文につける
    // 括弧の中の「、」では切らない。短すぎるもの（「まあ、」など）は、つぎとつなぐ
    const stop = /[。！？!?…\n][」』）)]*$/.test(x);
    if ((stop && (!deep || x.length > 30) || (/、$/.test(x) && !deep && words(x) > 2)) && words(x) > 1) { out.push(x); x = ''; }
  }
  if (x) { if (words(x) || !out.length) out.push(x); else out[out.length - 1] += x; }
  return out;
}
const weight = s => { let w = 0; for (const c of s) w += /[ゃゅょぁぃぅぇぉャュョァィゥェォ]/.test(c) ? .2 : /[ぁ-んァ-ヶー]/.test(c) ? 1 : /[一-龠々]/.test(c) ? 1.8 : /[0-9０-９]/.test(c) ? 2 : /[A-Za-z]/.test(c) ? .8 : 0; return Math.max(.5, w); };
async function fit(text, buf) {
  const O = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  let c; for (const r of [8000, 22050, 44100]) try { c = new O(1, 1, r); break; } catch { /* 次の細かさで */ }
  const a = await c.decodeAudioData(buf);
  return align(text, a.getChannelData(0), a.sampleRate);
}
function align(text, d, rate) {
  const F = .02, n = Math.round(rate * F), v = [];
  for (let i = 0; i + n <= d.length; i += n) { let x = 0; for (let j = i; j < i + n; j++) x += d[j] * d[j]; v.push(Math.sqrt(x / n)); }
  const s = [...v].sort((x, y) => x - y), floor = Math.max(s[Math.floor(v.length * .92)] * .07, s[Math.floor(v.length * .05)] * 2);
  const on = v.map(x => x > floor);
  // V[i]：i までに声が出ていた長さ。切れ目の候補は、黙ったあとの出だしと、声の途中の0.3秒ごと
  const V = [0]; for (const x of on) V.push(V[V.length - 1] + (x ? F : 0));
  const cand = []; let quiet = 9, begun = false;
  on.forEach((x, i) => {
    if (x) { if (quiet >= .12 || !begun) cand.push([i, begun ? quiet : 9]); else if (i % 15 === 0) cand.push([i, 0]); quiet = 0; begun = true; } else quiet += F;
  });
  if (!cand.length) throw new Error('声がない');
  const ps = text.split(/\n{2,}/).map(phrases), seg = ps.flat(), last = ps.map(p => p.length); { let q = 0; last.forEach((x, i) => { q += x; last[i] = q; }); }
  const w = seg.map(weight), W = w.reduce((x, y) => x + y, 0), all = V[V.length - 1], per = all / W;
  const reach = Math.min(90, Math.max(12, all * .12)); // 平均の速さからのずれは、ここまで許す
  let acc = 0, prev = [{ c: 0, j: 0, from: null }];
  const back = [];
  for (let i = 1; i < seg.length; i++) { // i 番目の文が始まる場所を決める
    acc += w[i - 1]; const want = acc * per, e = w[i - 1] * per, end = seg[i - 1], big = last.includes(i) ? 2 : /[。！？!?\n]/.test(end) ? 1.4 : .7, cur = [];
    for (let j = 1; j < cand.length; j++) {
      const [f, q] = cand[j]; if (Math.abs(V[f] - want) > reach) continue;
      const gap = q ? big * Math.max(0, 1 - q / (big > 1 ? .7 : .35)) : big * 2.2; let b = null;
      for (const p of prev) {
        if (p.j >= j) break;
        const u = V[f] - V[cand[p.j][0]]; if (u < e * .3 || u > e * 3 + .6) continue;
        const l = Math.log((u + .15) / (e + .15)), x = p.c + l * l * 3 * Math.min(2, .5 + e / 2) + gap; if (!b || x < b.c) b = { c: x, j, from: p };
      }
      if (b) cur.push(b);
    }
    if (!cur.length) return plan(ps, w, V, per); // うまく合わないときは、長さの割合で
    prev = cur; back.push(cur);
  }
  let best = null; for (const p of prev) { const u = all - V[cand[p.j][0]], e = w[w.length - 1] * per, l = Math.log((u + .15) / (e + .15)), x = p.c + l * l * 3; if (!best || x < best.x) best = { x, p }; }
  const t = []; for (let p = best.p; p; p = p.from) t.unshift(cand[p.j][0] * F);
  let q = 0; return ps.map((p, i) => p.map(x => [Math.round(t[q++] * 10) / 10, x]));
}
function plan(ps, w, V, per) {
  let acc = 0, i = 0, q = 0;
  return ps.map(p => p.map(x => { while (i < V.length - 1 && V[i] < acc * per) i++; acc += w[q++]; return [Math.round(i * .2) / 10, x]; }));
}

/* 音の高さごとの手当て。type: hp 低い音を切る、lp 高い音を切る、ls 低い側を増減、hs 高い側を増減 */
function filter(type, rate, hz, dB = 0) {
  const w = 2 * Math.PI * hz / rate, c = Math.cos(w), q = Math.sin(w) / Math.SQRT2, A = 10 ** (dB / 40), k = 2 * Math.sqrt(A) * q;
  let b0, b1, b2, a0 = 1 + q, a1 = -2 * c, a2 = 1 - q;
  if (type === 'hp') { b0 = b2 = (1 + c) / 2; b1 = -(1 + c); }
  else if (type === 'lp') { b0 = b2 = (1 - c) / 2; b1 = 1 - c; }
  else {
    const d = type === 'ls' ? 1 : -1;
    b0 = A * (A + 1 - d * (A - 1) * c + k); b1 = d * 2 * A * (A - 1 - d * (A + 1) * c); b2 = A * (A + 1 - d * (A - 1) * c - k);
    a0 = A + 1 + d * (A - 1) * c + k; a1 = -d * 2 * (A - 1 + d * (A + 1) * c); a2 = A + 1 + d * (A - 1) * c - k;
  }
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return x => { const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
}
/* こもった録音だけ、声の立つところ（1〜6kHz）を起こす。スマホのようにもう立っている音は変えない */
function clear(f, rate, song) {
  const l1 = filter('hp', rate, 60), l2 = filter('lp', rate, 500), m1 = filter('hp', rate, 1000), m2 = filter('lp', rate, 6000);
  const B = Math.round(rate * .4), L = [], M = [];
  for (let i = 0; i + B <= f.length; i += B) {
    let l = 0, m = 0; for (let j = i; j < i + B; j++) { const a = l2(l1(f[j])), b = m2(m1(f[j])); l += a * a; m += b * b; }
    L.push(l); M.push(m);
  }
  const loud = Math.max(0, ...L.map((l, i) => l + M[i])) / 30; let l = 0, m = 0;
  L.forEach((x, i) => { if (x + M[i] > loud) { l += x; m += M[i]; } });
  if (!l || !m) return 0;
  const lack = Math.min(10, -6.5 - 10 * Math.log10(m / l)); // スマホの録音と比べて足りない分。10dBまで
  if (lack < 2) return 0;
  if (song) { // 歌はひかえめに。上は4dBまで、下は少しだけ
    const k = Math.min(4, lack / 2), a = filter('ls', rate, 280, -k / 2), b = filter('hs', rate, 1300, k);
    for (let i = 0; i < f.length; i++) f[i] = b(a(f[i]));
    return lack;
  }
  const h = filter('hp', rate, 75), a = filter('ls', rate, 280, -lack / 2), b = filter('hs', rate, 1300, lack / 2);
  for (let i = 0; i < f.length; i++) f[i] = b(a(h(f[i])));
  return lack;
}
/* 端末がちがっても、声の大きさをそろえる。黙っているところは測らず、全体を同じだけ持ち上げ、割れる山だけおさえる */
function even(f, rate) {
  const B = Math.round(rate * .4), db = x => 10 * Math.log10(x + 1e-12), pow = [];
  for (let i = 0; i + B <= f.length; i += B) { let p = 0; for (let j = i; j < i + B; j++) p += f[j] * f[j]; pow.push(p / B); }
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  let v = pow.filter(p => db(p) > -60); if (!v.length) return; // 無音
  const m = db(mean(v)); v = v.filter(p => db(p) > m - 10);
  const g = 10 ** (Math.max(-6, Math.min(24, -15.5 - db(mean(v)))) / 20); // 上げるのは24dBまで
  limit(f, rate, g);
}
/* g倍にする。はみ出す山だけ、少し手前からなだらかに下げる */
function limit(f, rate, g) {
  const top = .89;
  const H = Math.round(rate * .005), n = Math.ceil(f.length / H), lim = new Float32Array(n + 1).fill(1);
  for (let k = 0; k < n; k++) { let p = 0; for (let j = k * H, e = Math.min(f.length, j + H); j < e; j++) p = Math.max(p, Math.abs(f[j])); if (p * g > top) lim[k] = top / (p * g); }
  const low = lim.map((_, k) => Math.min(lim[Math.max(0, k - 1)], lim[k], lim[Math.min(n, k + 1)]));
  const up = 1 - Math.exp(-5 / 120); // ゆっくり戻す
  for (let k = 1; k <= n; k++) low[k] = Math.min(low[k], low[k - 1] + (1 - low[k - 1]) * up);
  for (let k = n - 1; k >= 0; k--) low[k] = Math.min(low[k], low[k + 1] * 1.12); // 山の少し手前から下げる
  for (let i = 0; i < f.length; i++) { const k = Math.floor(i / H), t = i / H - k; f[i] *= g * (low[k] + (low[k + 1] - low[k]) * t); }
}

/* 弾き語り：強弱は残す。全体を同じだけ上げて、飛び出した山だけ少し下げる */
function level(f, rate, goal = -13, over = 3.5) {
  let p = 0, e = 0, n = 0; const B = Math.round(rate * .4);
  for (let i = 0; i + B <= f.length; i += B) { let q = 0; for (let j = i; j < i + B; j++) { q += f[j] * f[j]; p = Math.max(p, Math.abs(f[j])); } if (q / B > 1e-6) { e += q / B; n++; } }
  for (let i = f.length - f.length % B; i < f.length; i++) p = Math.max(p, Math.abs(f[i]));
  if (!n || !p) return;
  // 声の録音より少し大きめに（本人の耳で決めた）。いちばん大きい山は、下げても11dBまで
  limit(f, rate, Math.min(.89 / p * over, 10 ** ((goal - 10 * Math.log10(e / n)) / 20), 16));
}

/* どの端末でも鳴り、長さも正しく出るよう、MP3にする */
async function toMp3(blob, song, long) {
  const AC = window.AudioContext || window.webkitAudioContext, OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  // 長い話は、端末が息切れしないように細かさを落とす（声には足りる）
  const ac = long ? new OC(1, 1, 16000) : new AC();
  let buf; try { buf = await ac.decodeAudioData(await blob.arrayBuffer()); } finally { if (ac.close) ac.close(); }
  const rate = [44100, 48000, 32000, 16000].includes(buf.sampleRate) ? buf.sampleRate : 0;
  if (!rate) return null;
  const f = buf.getChannelData(0), ch = buf.numberOfChannels;
  for (let c = 1; c < ch; c++) { const o = buf.getChannelData(c); for (let i = 0; i < f.length; i++) f[i] += o[i]; }
  if (ch > 1) for (let i = 0; i < f.length; i++) f[i] /= ch;
  if (song === '2') level(f, rate, -20, 1); // まわりの音は、割れない範囲で大きさだけ
  else { if (!long) clear(f, rate, song); if (song) level(f, rate); else even(f, rate); }
  const enc = new lamejs.Mp3Encoder(1, rate, long ? 40 : song ? 192 : 96), out = [], N = 1152, s = new Int16Array(N);
  for (let i = 0; i < f.length; i += N) {
    const n = Math.min(N, f.length - i);
    for (let j = 0; j < n; j++) s[j] = Math.max(-1, Math.min(1, f[i + j])) * 32767;
    const b = enc.encodeBuffer(n === N ? s : s.subarray(0, n)); if (b.length) out.push(new Uint8Array(b));
    if (i % (N * 400) === 0) await new Promise(r => setTimeout(r));
  }
  const e = enc.flush(); if (e.length) out.push(new Uint8Array(e));
  return new Blob(out, { type: 'audio/mpeg' });
}

