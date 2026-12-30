/**
 * 能登フィールドノートの中継役（Google Apps Script）。
 * 原本・下書き・レシート・正確な位置は、本人のGoogleドライブに置く。
 * 「公開」と言われたものだけを、GitHubの web/ に出す。
 *
 * 鍵はここに書かない。「プロジェクトの設定 > スクリプト プロパティ」に入れる。
 *   GITHUB_TOKEN   noto-fieldnote だけに Contents の読み書きを許したトークン
 *   PASS           junbi を実行すると自動で入る合言葉
 *   ROOT, BOOK     junbi を実行すると自動で入る（ドライブのフォルダと、記録の帳面）
 */
var REPO = 'horideee/noto-fieldnote', BRANCH = 'main';
var FOLDER = '能登フィールドノート';
var ID = /^[0-9a-f]{16}$/;

/** 最初に一回、これを実行する。フォルダを作り、つながりを確かめ、合言葉を出す。何も公開しない。 */
function junbi() {
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('PASS')) p.setProperty('PASS', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 40));
  if (!p.getProperty('ROOT')) p.setProperty('ROOT', DriveApp.createFolder(FOLDER).getId());
  if (!p.getProperty('BOOK')) p.setProperty('BOOK', root_().createFile('記録の帳面（さわらない）.json', '{"records":{}}', 'application/json').getId());
  var r = gh_('get', '');
  if (r.code !== 200 || !r.body.permissions || !r.body.permissions.push) throw new Error('GitHubのトークンが合っていません（' + r.code + '）');
  console.log('ドライブ：' + root_().getUrl() + '\nGitHub：つながりました\n合言葉：' + p.getProperty('PASS'));
}

function doGet() { return ContentService.createTextOutput('能登フィールドノートの中継役'); }

function doPost(e) {
  var out;
  try {
    var q = JSON.parse(e.postData.contents), pass = PropertiesService.getScriptProperties().getProperty('PASS');
    if (!pass || q.pass !== pass) out = { ok: false, code: 'pass', error: '合言葉がちがいます。もう一度入れてください。' };
    else if (q.action === 'list') out = { ok: true, records: values_(readBook_().records), folder: root_().getUrl() };
    else if (q.action === 'file') out = { ok: true, file: putFile_(q) };
    else if (q.action === 'get') out = getFile_(q);
    else if (q.action === 'save') out = locked_(function () { return save_(q); });
    else if (q.action === 'publish') out = locked_(function () { return publish_(q); });
    else if (q.action === 'hide') out = locked_(function () { return hide_(q); });
    else if (q.action === 'delete') out = locked_(function () { return delete_(q); });
    else throw new Error('知らない頼みごとです。');
  } catch (x) { out = { ok: false, error: String(x.message || x) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function prop_(k) {
  var v = PropertiesService.getScriptProperties().getProperty(k);
  if (!v) throw new Error('中継役の ' + k + ' が空です。');
  return v.trim();
}
function locked_(f) { var l = LockService.getScriptLock(); l.waitLock(30000); try { return f(); } finally { l.releaseLock(); } }
function values_(o) { return Object.keys(o).map(function (k) { return o[k]; }); }

/* ---- ドライブ ---- */
function root_() { return DriveApp.getFolderById(prop_('ROOT')); }
function readBook_() { return JSON.parse(DriveApp.getFileById(prop_('BOOK')).getBlob().getDataAsString('UTF-8')); }
function writeBook_(b) { DriveApp.getFileById(prop_('BOOK')).setContent(JSON.stringify(b)); }
function dir_(parent, name) { var i = parent.getFoldersByName(name); return i.hasNext() ? i.next() : parent.createFolder(name); }
function dayDir_(date) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) throw new Error('日付の形が合いません。');
  return locked_(function () { return dir_(root_(), date); });
}
var EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'image/heif': 'heif', 'image/webp': 'webp', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/webm': 'webm', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/aac': 'aac' };
var KIND = { photo: '写真', receipt: 'レシート', koe: '声', uta: '歌', oto: '音' };
/** ファイルを一つしまう。同じものを二度送っても、二つにならない */
function putFile_(q) {
  if (!ID.test(q.mid) || !KIND[q.kind] || (q.role !== 'orig' && q.role !== 'pub') || !q.data) throw new Error('ファイルの形が合いません。');
  if (q.role === 'pub' && q.type !== 'image/jpeg' && q.type !== 'audio/mpeg') throw new Error('公開用の形が合いません。');
  var day = dayDir_(q.date), at = q.role === 'pub' ? dir_(day, '公開用') : day;
  var name = String(q.time || '').replace(/\D/g, '').slice(0, 4) + '_' + KIND[q.kind] + '_' + q.mid + '.' + (EXT[q.type] || 'bin');
  var old = at.getFilesByName(name);
  if (old.hasNext()) return old.next().getId();
  return at.createFile(Utilities.newBlob(Utilities.base64Decode(q.data), q.type || 'application/octet-stream', name)).getId();
}
/** 帳面にのっているファイルだけを返す */
function getFile_(q) {
  var r = readBook_().records[q.id], m = r && (r.media || []).filter(function (m) { return m.id === q.mid; })[0];
  var id = m && (q.role === 'pub' ? m.pub : m.orig);
  if (!id) throw new Error('ファイルが見つかりません。');
  var b = DriveApp.getFileById(id).getBlob();
  return { ok: true, type: b.getContentType(), data: Utilities.base64Encode(b.getBytes()) };
}

/* ---- 記録 ---- */
function str_(s, n) { return String(s == null ? '' : s).slice(0, n); }
function num_(x, max) { return typeof x === 'number' && isFinite(x) && Math.abs(x) <= max ? x : null; }
function clean_(r) {
  if (!r || !ID.test(r.id) || !/^\d{4}-\d\d-\d\d$/.test(r.date) || !/^\d\d:\d\d$/.test(r.time)) throw new Error('記録の形が合いません。');
  var lat = num_(r.lat, 90), lng = num_(r.lng, 180), ok = lat !== null && lng !== null;
  return {
    id: r.id, date: r.date, time: r.time, tag: str_(r.tag, 60), title: str_(r.title, 200), body: str_(r.body, 60000),
    place: str_(r.place, 200), address: str_(r.address, 200), lat: ok ? lat : null, lng: ok ? lng : null, acc: num_(r.acc, 1e7), mapShare: ok && !!r.mapShare,
    media: (r.media || []).slice(0, 60).map(function (m) {
      if (!ID.test(m.id) || !KIND[m.kind]) throw new Error('添付の形が合いません。');
      return { id: m.id, kind: m.kind, name: str_(m.name, 200), type: str_(m.type, 60), title: str_(m.title, 200), share: !!m.share, thumb: /^data:image\/jpeg;base64,[A-Za-z0-9+\/=]*$/.test(m.thumb || '') ? str_(m.thumb, 40000) : '', w: num_(m.w, 1e5), h: num_(m.h, 1e5), ps: words_(m.ps), orig: str_(m.orig, 100), pub: str_(m.pub, 100) };
    })
  };
}
function words_(ps) {
  if (!Array.isArray(ps)) return null;
  return ps.map(function (p) { return p.map(function (x) { return [num_(x[0], 1e6), str_(x[1], 5000)]; }); });
}
function save_(q) {
  var b = readBook_(), r = clean_(q.record), old = b.records[r.id];
  // 別の端末で先に直されていたら、上書きしない
  if (old && old.rev !== q.record.rev) {
    if (old.op && old.op === q.op) return { ok: true, record: old }; // さっきの頼みが、もう済んでいた
    return { ok: false, code: 'conflict', error: '別の端末で直されています。', record: old };
  }
  r.rev = (old ? old.rev : 0) + 1; r.op = str_(q.op, 40); r.updated = new Date().toISOString();
  r.live = old ? old.live || null : null; // 公開中のものの控え。端末からは書きかえられない
  b.records[r.id] = r; writeBook_(b); diary_(b, r.date); if (old && old.date !== r.date) diary_(b, old.date);
  return { ok: true, record: r };
}
/** その日の記録を、人が読める一枚の文にしておく（書き出し用） */
function diary_(b, date) {
  var rs = values_(b.records).filter(function (r) { return r.date === date; }).sort(function (x, y) { return x.time < y.time ? -1 : 1; });
  var t = rs.map(function (r) {
    return ['▼' + r.time + (r.title ? '　' + r.title : ''), r.place, r.lat !== null ? r.address + '（' + r.lat + ', ' + r.lng + '）' : r.address, r.body].concat(r.media.map(function (m) {
      return '［' + KIND[m.kind] + '　' + (m.title || m.name) + '　' + m.id + '］' + (m.ps ? '\n' + m.ps.map(function (p) { return p.map(function (x) { return x[1]; }).join(''); }).join('\n\n') : '');
    })).filter(String).join('\n');
  }).join('\n\n\n');
  var d = dir_(root_(), date), i = d.getFilesByName(date + '.txt');
  if (i.hasNext()) i.next().setContent(t); else d.createFile(date + '.txt', t, 'text/plain');
}
function delete_(q) {
  var b = readBook_(), r = b.records[q.id];
  if (!r) return { ok: true };
  if (r.live) hide_(q);
  b = readBook_(); r = b.records[q.id];
  // すぐには消さず、ドライブのゴミ箱へ（30日はもどせる）
  r.media.forEach(function (m) { [m.orig, m.pub].forEach(function (id) { if (id) try { DriveApp.getFileById(id).setTrashed(true); } catch (x) { /* もうない */ } }); });
  delete b.records[q.id]; writeBook_(b); diary_(b, r.date);
  return { ok: true };
}

/* ---- 公開（GitHub） ---- */
function gh_(method, path, data) {
  var o = { method: method, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + prop_('GITHUB_TOKEN'), Accept: 'application/vnd.github+json' } };
  if (data) { o.contentType = 'application/json'; o.payload = JSON.stringify(data); }
  var r = UrlFetchApp.fetch('https://api.github.com/repos/' + REPO + path, o), b = {};
  try { b = JSON.parse(r.getContentText()); } catch (x) { /* 中身のない返事 */ }
  return { code: r.getResponseCode(), body: b };
}
function need_(r) { if (r.code < 200 || r.code > 299) throw new Error('GitHubに出せませんでした（' + r.code + '）。もう一度ためしてください。'); return r.body; }
/** 公開してよい項目だけを、一つずつ写す。ここに書いていないものは外に出ない */
function open_(r) {
  return {
    id: r.id, date: r.date, time: r.time, tag: r.tag, title: r.title, body: r.body, place: r.place,
    lat: r.mapShare ? Math.round(r.lat * 100) / 100 : null, lng: r.mapShare ? Math.round(r.lng * 100) / 100 : null,
    media: shared_(r).map(function (m) { return { kind: m.kind, src: src_(m), title: m.title, w: m.w, h: m.h, ps: m.ps }; })
  };
}
function shared_(r) { return r.media.filter(function (m) { return m.share; }); }
function src_(m) { return 'media/' + m.id + (m.kind === 'photo' || m.kind === 'receipt' ? '.jpg' : '.mp3'); }
/** 変わるものを全部まとめて、一回で出す。途中で切れても、半分だけ出ることはない */
function commit_(message, change, add, remove) {
  for (var n = 0; n < 3; n++) {
    var head = need_(gh_('get', '/git/ref/heads/' + BRANCH)).object.sha, base = need_(gh_('get', '/git/commits/' + head)).tree.sha;
    var f = need_(gh_('get', '/contents/web/records.json?ref=' + head));
    var text = f.content ? Utilities.newBlob(Utilities.base64Decode(f.content.replace(/\s/g, ''))).getDataAsString('UTF-8')
      : Utilities.newBlob(Utilities.base64Decode(need_(gh_('get', '/git/blobs/' + f.sha)).content.replace(/\s/g, ''))).getDataAsString('UTF-8');
    var list = change(JSON.parse(text));
    var have = {}; need_(gh_('get', '/git/trees/' + base + '?recursive=1')).tree.forEach(function (t) { have[t.path] = 1; });
    var tree = [{ path: 'web/records.json', mode: '100644', type: 'blob', content: JSON.stringify(list) + '\n' }];
    add.forEach(function (a) { if (have['web/' + a.src]) return; if (!a.sha) a.sha = need_(gh_('post', '/git/blobs', { encoding: 'base64', content: Utilities.base64Encode(DriveApp.getFileById(a.file).getBlob().getBytes()) })).sha; tree.push({ path: 'web/' + a.src, mode: '100644', type: 'blob', sha: a.sha }); });
    remove.forEach(function (s) { if (have['web/' + s]) tree.push({ path: 'web/' + s, mode: '100644', type: 'blob', sha: null }); });
    var t = need_(gh_('post', '/git/trees', { base_tree: base, tree: tree })).sha;
    if (t === base) return;
    var c = need_(gh_('post', '/git/commits', { message: message, tree: t, parents: [head] })).sha;
    var r = gh_('patch', '/git/refs/heads/' + BRANCH, { sha: c });
    if (r.code === 200) return;
    if (r.code !== 422 && r.code !== 409) need_(r);
  }
  throw new Error('GitHubが混みあっています。もう一度ためしてください。');
}
function publish_(q) {
  var b = readBook_(), r = b.records[q.id];
  if (!r) throw new Error('記録が見つかりません。');
  if (r.rev !== q.rev) throw new Error('別の端末で直されています。読み直してから公開してください。');
  shared_(r).forEach(function (m) { if (!m.pub) throw new Error('公開用のファイルがまだしまわれていません。'); });
  var now = shared_(r).map(src_), was = (r.live && r.live.src) || [];
  commit_('記録を公開する', function (l) { l = l.filter(function (x) { return x.id !== r.id; }); l.push(open_(r)); return l; },
    shared_(r).map(function (m) { return { src: src_(m), file: m.pub }; }), was.filter(function (s) { return now.indexOf(s) < 0; }));
  r.live = { rev: r.rev, src: now, at: new Date().toISOString() }; writeBook_(b);
  return { ok: true, record: r };
}
function hide_(q) {
  var b = readBook_(), r = b.records[q.id];
  if (!r) throw new Error('記録が見つかりません。');
  if (r.live) {
    commit_('記録をひっこめる', function (l) { return l.filter(function (x) { return x.id !== r.id; }); }, [], r.live.src);
    r.live = null; writeBook_(b);
  }
  return { ok: true, record: r };
}
