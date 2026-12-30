'use strict';
/* 声の再生。口はホリデーくん、歌はギターを持ったヌマケン（どちらも本人の手描き）。
   サイト（app.js）と記録するページ（kiroku/）の両方で使う */
const KAO = new URL('koe/', document.currentScript.src).href;
const Koe = (() => {
  const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  let playing = null; // いま鳴っているもの。ほかを鳴らしたら止める

  /* 声の大きさを先に測っておく。口は三段階（閉じる、半分、大きく） */
  async function measure(src, song) {
    const buf = await (await fetch(src)).arrayBuffer(), O = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    let c; for (const r of [8000, 22050, 44100]) try { c = new O(1, 1, r); break; } catch { /* 次の細かさで */ }
    const b = await c.decodeAudioData(buf), d = b.getChannelData(0), n = Math.round(b.sampleRate / 25), v = [];
    for (let i = 0; i + n <= d.length; i += n) { let x = 0; for (let j = i; j < i + n; j++) x += d[j] * d[j]; v.push(Math.sqrt(x / n)); }
    const loud = [...v].sort((x, y) => x - y)[Math.floor(v.length * .9)] || 1, [lo, hi] = song ? [.4, .8] : [.25, .72];
    return v.map((_, i) => { const w = v.slice(Math.max(0, i - 2), i + 3), x = w.reduce((p, q) => p + q) / w.length; return x > loud * hi ? 2 : x > loud * lo ? 1 : 0; });
  }

  /* 時間のぬけた行は、前後の行のあいだを字の数で割りふる */
  function fill(ps) {
    const all = ps.flat().map(x => [...x]), size = (a, b) => all.slice(a, b).reduce((n, x) => n + Math.max(1, x[1].trim().length), 0);
    for (let i = 0, e; i < all.length; i = e) {
      for (e = i + 1; e < all.length && all[e][0] == null;) e++;
      if (e < all.length && all[i][0] != null) for (let k = i + 1; k < e; k++) all[k][0] = all[i][0] + (all[e][0] - all[i][0]) * size(i, k) / size(i, e);
    }
    let q = 0; return ps.map(p => p.map(() => all[q++]));
  }

  /* kind：koe しゃべり、uta 歌、oto まわりの音。ps：[[[はじまる秒 または null, 文], …], …段落] */
  function make({ src, title, kind, ps, open }) {
    const box = el('div', 'koe ' + kind), top = el('div', 'koe-top'), kao = el('button', 'kao'), main = el('div', 'koe-main'), a = new Audio();
    a.preload = 'metadata'; a.src = src;
    kao.type = 'button'; kao.tabIndex = -1; kao.setAttribute('aria-hidden', 'true');
    for (const n of kind === 'uta' ? ['uta1', 'uta2', 'uta3'] : ['kao1', 'kao3', 'kao2']) { const i = el('img'); i.src = KAO + n + '.png'; i.alt = ''; kao.append(i); }
    if (title) main.append(el('strong', '', title));
    const row = el('div', 'koe-row'), play = el('button', 'play', '▶'), bar = el('input'), time = el('span', 'koe-time', '0:00');
    play.type = 'button'; play.setAttribute('aria-label', '再生');
    bar.type = 'range'; bar.min = 0; bar.max = 1000; bar.value = 0; bar.setAttribute('aria-label', '再生の位置');
    row.append(play, bar, time);
    const sp = el('div', 'koe-sp'); sp.setAttribute('role', 'group'); sp.setAttribute('aria-label', '再生の速さ');
    const speed = v => { a.defaultPlaybackRate = a.playbackRate = v; for (const b of sp.children) b.setAttribute('aria-pressed', +b.dataset.v === v); };
    for (const v of [.8, 1, 1.25, 1.5, 2]) { const b = el('button', '', ''); b.innerHTML = v + '<i>倍</i>'; b.type = 'button'; b.dataset.v = v; b.onclick = () => speed(v); sp.append(b); }
    speed(1); main.append(row, sp); top.append(kao, main); box.append(top);

    let drag = false, tries = 0, mouth = null, asked = false, now = 0, last = 0;
    const show = () => { const d = a.duration; if (!isFinite(d)) return; if (!drag) bar.value = a.currentTime / d * 1000; time.textContent = `${clock(a.currentTime)} / ${clock(d)}`; };
    const go = () => { if (playing && playing !== a) playing.pause(); playing = a; a.play().catch(() => {}); };
    const face = n => { now = n; kao.dataset.n = n; };
    const talk = t => {
      if (a.paused) { face(0); return; }
      const to = mouth ? mouth[Math.floor(a.currentTime * 25)] || 0 : 0;
      if (to !== now && t - last > (now === 1 ? 90 : 150)) { face(now + Math.sign(to - now)); last = t; } // かならず半分を通る
      follow(); requestAnimationFrame(talk);
    };
    for (const e of ['timeupdate', 'loadedmetadata', 'durationchange', 'seeked']) a.addEventListener(e, () => { show(); follow(); });
    for (const e of ['play', 'pause', 'ended']) a.addEventListener(e, () => { play.textContent = a.paused ? '▶' : '❙❙'; play.setAttribute('aria-label', a.paused ? '再生' : '止める'); });
    a.addEventListener('playing', () => { if (kind !== 'oto' && !asked) { asked = true; measure(a.currentSrc || src, kind === 'uta').then(m => { mouth = m; }, () => { asked = false; }); } requestAnimationFrame(talk); });
    // 公開したばかりの声は、置かれるまで1、2分かかる
    a.addEventListener('error', () => { if (tries++ < 8 && !/^blob:/.test(src)) { time.textContent = '準備中'; setTimeout(() => { a.src = `${src}?${tries}`; }, 15000); } else time.textContent = '鳴りません'; });
    play.onclick = kao.onclick = () => { if (a.paused) go(); else a.pause(); };
    bar.oninput = () => { drag = true; if (isFinite(a.duration)) time.textContent = `${clock(bar.value / 1000 * a.duration)} / ${clock(a.duration)}`; };
    bar.onchange = () => { drag = false; if (isFinite(a.duration)) a.currentTime = bar.value / 1000 * a.duration; };

    /* 文字：しゃべっている所を黄色く。押すと、そこから鳴る */
    const ts = []; let lit = null, hands = 0, m = null;
    if (ps && ps.length) {
      const d = el('details', 'moji'); d.open = !!open; d.append(el('summary', '', '文字で読む')); m = el('div', 'moji-t'); m.tabIndex = 0;
      for (const p of fill(ps)) {
        const e = el('p');
        for (const [t, s] of p) { const x = el('span', '', s); e.append(x); if (t != null) { ts.push([t, x]); x.className = 't'; x.onclick = () => { if (String(getSelection())) return; a.currentTime = t; go(); }; } }
        m.append(e);
      }
      for (const e of ['wheel', 'touchmove', 'keydown']) m.addEventListener(e, () => { hands = Date.now(); }, { passive: true });
      d.append(m); box.append(d);
    }
    function follow() {
      if (!ts.length) return;
      let c = null; if (!(a.paused && !a.currentTime) && !a.ended) for (const x of ts) if (x[0] <= a.currentTime + .05) c = x[1]; else break;
      if (c === lit) return;
      if (lit) lit.classList.remove('on'); lit = c; if (!c) return; c.classList.add('on');
      if (Date.now() - hands > 4000) m.scrollTo({ top: c.offsetTop - m.offsetTop - m.clientHeight * .35, behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
    }
    box.stop = () => a.pause();
    return box;
  }
  return { make, busy: () => !!playing && !playing.paused, stop: () => { if (playing) playing.pause(); } };
})();
