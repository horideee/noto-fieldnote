const json=(data,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
// DENY BY DEFAULT: original Sites identity headers are not trustworthy on a standalone host.
// Implement verified authentication before deploying a writable API.
const isOwner=()=>false;
const clean=(s,n)=>String(s||'').trim().slice(0,n);
const validId=s=>/^[0-9a-f-]{36}$/.test(s);
const maxBytes=20*1024*1024;
let municipalityText='', municipalityExpires=0, lastReverse=0;
async function reverseAddress(lat,lng){
  const u=new URL('https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress');
  u.searchParams.set('lat',lat.toFixed(4));u.searchParams.set('lon',lng.toFixed(4));
  const opts={signal:AbortSignal.timeout(8500),headers:{'User-Agent':'Noto Fieldnote (owner-requested address lookup)'}};
  const r=await fetch(u,opts);if(!r.ok)throw Error('住所サービスが応答しません。');
  const d=(await r.json()).results;if(!d||!/^\d{4,5}$/.test(String(d.muniCd||'')))return null;
  if(!municipalityText||Date.now()>municipalityExpires){const m=await fetch('https://maps.gsi.go.jp/js/muni.js',opts);if(!m.ok)throw Error('市区町村データを取得できませんでした。');municipalityText=await m.text();municipalityExpires=Date.now()+86400000}
  const code=String(Number(d.muniCd)),re=new RegExp('MUNI_ARRAY\\["'+code+'"\\]\\s*=\\s*[\'" ]([^\'"]+)[\'"]');
  const match=municipalityText.match(re);if(!match)return null;
  const parts=match[1].split(',');const municipality=(parts[1]||'')+(parts[3]||'').replace(/\s|　/g,'');const district=clean(d.lv01Nm,120);
  return {address:municipality+district,municipality,district};
}
let lastNearby=0;
const nearbyCache=new Map();
async function nearbyPlaces(lat,lng){
 const a=Number(lat.toFixed(4)),b=Number(lng.toFixed(4)),key=a+','+b;
 const cached=nearbyCache.get(key);if(cached&&Date.now()-cached.at<300000)return cached.places;
 if(Date.now()-lastNearby<2500)throw Error('少し待ってから再検索してください。');
 lastNearby=Date.now();
 const latPad=.003,lngPad=.003/Math.max(.1,Math.cos(a*Math.PI/180)),bbox=[a-latPad,b-lngPad,a+latPad,b+lngPad].map(n=>n.toFixed(5)).join(',');
 const query='[out:json][timeout:12];nwr('+bbox+')[~"^(amenity|shop|tourism|leisure|office|railway|public_transport|healthcare|historic)$"~"."][~"^(name|name:ja|brand|brand:ja)$"~"."];out center;';
 const url=new URL('https://overpass-api.de/api/interpreter');url.searchParams.set('data',query);
 const response=await fetch(url,{signal:AbortSignal.timeout(16000),headers:{'User-Agent':'Noto Fieldnote (personal owner-triggered nearby lookup)'}});
 if(!response.ok)throw Error('候補検索サービスに接続できません。');
 const body=await response.json();if(!Array.isArray(body.elements))throw Error('候補の検索結果を読み取れませんでした。');
 const rs=body.elements.flatMap(x=>{const t=x.tags||{},name=clean(t['name:ja']||t.name||t['brand:ja']||t.brand,160);const y=x.lat??x.center?.lat,z=x.lon??x.center?.lon;if(!name||!Number.isFinite(y)||!Number.isFinite(z))return [];
 const dist=Math.round(Math.hypot((y-a)*111320,(z-b)*111320*Math.cos(a*Math.PI/180)));if(dist>350)return [];return [{name,distance:Math.round(dist/10)*10}]}).sort((a,b)=>a.distance-b.distance);
 const seen=new Set(),places=rs.filter(x=>{if(seen.has(x.name))return false;seen.add(x.name);return true}).slice(0,15);
 if(nearbyCache.size>=12)nearbyCache.delete(nearbyCache.keys().next().value);nearbyCache.set(key,{places,at:Date.now()});return places;
}
function expose(row,owner){
 const d=JSON.parse(row.data); const pub=!!row.published;
 const media=d.media.filter(m=>owner||m.share).map(m=>({id:m.id,kind:m.kind,name:m.kind==='audio'?'音声':m.kind==='receipt'?'レシート':'写真',src:'/api/media/'+row.id+'/'+m.id+(owner?'?original=1':''),share:m.share,preview:m.preview?'/api/media/'+row.id+'/'+m.id+'?preview=1':null}));
 return {id:row.id,createdAt:row.created_at,published:pub,title:d.title,body:d.body,place:d.place,address:owner?d.address||'':undefined,date:d.date,time:d.time,transcript:d.transcript,media,lat:owner?d.lat:d.mapShare&&d.lat!=null?Math.round(d.lat*100)/100:null,lng:owner?d.lng:d.mapShare&&d.lng!=null?Math.round(d.lng*100)/100:null,mapShare:d.mapShare};
}
async function api(req,env,url){
 const owner=isOwner(req,env), p=url.pathname;
 if(p==='/api/session'&&req.method==='GET')return json({owner, signedIn:false});
 if(p==='/api/records'&&req.method==='GET'){
   const all=owner&&url.searchParams.get('all')==='1';
   const rows=await env.DB.prepare('SELECT * FROM field_records '+(all?'':'WHERE published=1 ')+'ORDER BY created_at DESC LIMIT 500').all();
   return json({records:rows.results.map(r=>expose(r,all))});
 }
 if(p.startsWith('/api/media/')&&['GET','HEAD'].includes(req.method)){
   const [id,mid]=p.split('/').slice(3); if(!validId(id)||!validId(mid))return json({error:'Not found'},404);
   const row=await env.DB.prepare('SELECT * FROM field_records WHERE id=?').bind(id).first();if(!row)return json({error:'Not found'},404);
   const item=JSON.parse(row.data).media.find(m=>m.id===mid);
   const orig=owner&&url.searchParams.get('original')==='1';
   if(!item||(!owner&&(!row.published||!item.share)))return json({error:'Not found'},404);
   const key=(!orig&&item.kind!=='audio')?item.preview:item.key;
   if(!key)return json({error:'Not found'},404);
   const range=req.headers.get('Range'); let opts={}; if(range){const m=/^bytes=(\d+)-(\d*)$/.exec(range);if(m){opts.range={offset:+m[1]};if(m[2])opts.range.length=+m[2]-+m[1]+1;}}
   let file;try{file=await env.BUCKET.get(key,opts)}catch{return new Response(null,{status:416})}
   if(!file)return json({error:'Not found'},404);
   const headers=new Headers({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes'});file.writeHttpMetadata(headers);if(orig&&item.kind!=='audio')headers.set('Content-Disposition','attachment');
   if(file.range&&file.range.offset!==undefined&&opts.range){let end=file.range.offset+file.range.length-1;headers.set('Content-Range','bytes '+file.range.offset+'-'+end+'/'+file.size);headers.set('Content-Length',String(file.range.length));}
   return new Response(req.method==='HEAD'?null:file.body,{status:headers.has('Content-Range')?206:200,headers});
 }
 if(!owner)return json({error:'本人のログインが必要です。'},403);
 if(req.headers.get('Origin')!==url.origin)return json({error:'不正なリクエストです。'},403);
 if(p==='/api/reverse-address'&&req.method==='POST'){
  const input=await req.json();const lat=Number(input.lat),lng=Number(input.lng);
  if(input.lat==null||input.lng==null||!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)return json({error:'緯度・経度を確認してください。'},400);
  if(Date.now()-lastReverse<1000)return json({error:'少し待ってから再試行してください。'},429);
  lastReverse=Date.now();
  try{const result=await reverseAddress(lat,lng);return result?json(result):json({error:'付近の住所を取得できませんでした。手入力してください。'},404)}catch{return json({error:'住所サービスとの通信に失敗しました。座標は保存できます。'},502)}
 }
 if(p==='/api/nearby'&&req.method==='POST'){
  const input=await req.json(),lat=Number(input.lat),lng=Number(input.lng);
  if(input.lat==null||input.lng==null||!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)return json({error:'緯度・経度を確認してください。'},400);
  try{return json({places:await nearbyPlaces(lat,lng)})}catch{return json({error:'近くの施設を検索できませんでした。少し待って再試行するか、店名を手入力してください。'},502)}
 }
 if(p==='/api/records'&&req.method==='POST'){
   if(Number(req.headers.get('Content-Length'))>55*1024*1024)return json({error:'ファイルが大きすぎます。'},413);
   const form=await req.formData(); const id=crypto.randomUUID();const media=[];const stored=[];
   const meta=JSON.parse(String(form.get('meta')||'{}'));
   const lat=meta.lat==null?null:Number(meta.lat),lng=meta.lng==null?null:Number(meta.lng);
   const coord=Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=90&&Math.abs(lng)<=180;
   const d={title:clean(meta.title,200)||'無題の記録',body:clean(meta.body,30000),place:clean(meta.place,200),address:clean(meta.address,200),date:clean(meta.date,10),time:clean(meta.time,5),lat:coord?lat:null,lng:coord?lng:null,mapShare:!!meta.mapShare,transcript:clean(meta.transcript,30000),media};
   if(!/^\d{4}-\d\d-\d\d$/.test(d.date)||!/^\d\d:\d\d$/.test(d.time))return json({error:'日付と時刻を入力してください。'},400);
   const files=form.getAll('files');const previews=form.getAll('previews');const kinds=meta.kinds||[];const shares=meta.shares||[];
   if(files.length>12||files.reduce((sum,f)=>sum+(f.size||0),0)>40*1024*1024)return json({error:'添付は12件・合計40MBまでです。'},400);
   if(!d.body&&!d.place&&!meta.title&&!files.length)return json({error:'記録する内容を入力してください。'},400);
   try{
    for(let i=0;i<files.length;i++){
     const f=files[i], kind=kinds[i];if(!['photo','receipt','audio'].includes(kind)||typeof f!=='object'||f.size>maxBytes||!f.size)throw Error('ファイルは1件20MBまでです。');
     const mime=f.type||'application/octet-stream';
     if(kind==='audio'&&!/^(audio\/(mp4|mpeg|wav|x-wav|webm|ogg|aac|m4a|x-m4a|flac|3gpp)|video\/(webm|mp4))$/.test(mime))throw Error('対応していない音声形式です。');
     if(kind!=='audio'&&!/^image\/(jpeg|png|webp|heic|heif|gif|avif|tiff|bmp)$/.test(mime))throw Error('対応していない画像形式です。');
     const mid=crypto.randomUUID(), key=id+'/'+mid+'/orig';await env.BUCKET.put(key,f.stream(),{httpMetadata:{contentType:mime}});stored.push(key);
     let preview=null;const pr=previews[i];if(kind!=='audio'&&pr&&typeof pr==='object'&&pr.size>0&&pr.size<=5*1024*1024&&pr.type==='image/jpeg'){preview=id+'/'+mid+'/preview';await env.BUCKET.put(preview,pr.stream(),{httpMetadata:{contentType:'image/jpeg'}});stored.push(preview)}
     media.push({id:mid,key,preview,kind,share:!!shares[i]&&(kind==='audio'||!!preview)});
    }
    await env.DB.prepare('INSERT INTO field_records (id,created_at,published,data) VALUES (?,?,0,?)').bind(id,new Date().toISOString(),JSON.stringify(d)).run();
   }catch(err){await Promise.allSettled(stored.map(k=>env.BUCKET.delete(k)));return json({error:err.message||'保存できませんでした。'},400)}
   return json({id},201);
 }
 const match=/^\/api\/records\/([0-9a-f-]{36})$/.exec(p);
 if(match){
  const id=match[1],row=await env.DB.prepare('SELECT * FROM field_records WHERE id=?').bind(id).first();if(!row)return json({error:'記録が見つかりません。'},404);const d=JSON.parse(row.data);
  if(req.method==='PATCH'){
   const m=await req.json();if(typeof m.title==='string')d.title=clean(m.title,200)||'無題の記録';if(typeof m.body==='string')d.body=clean(m.body,30000);if(typeof m.place==='string')d.place=clean(m.place,200);if(typeof m.address==='string')d.address=clean(m.address,200);if(typeof m.transcript==='string')d.transcript=clean(m.transcript,30000);if(typeof m.mapShare==='boolean')d.mapShare=m.mapShare;if(Object.hasOwn(m,'lat')||Object.hasOwn(m,'lng')){if(m.lat==null&&m.lng==null){d.lat=null;d.lng=null;d.mapShare=false}else{const lat=Number(m.lat),lng=Number(m.lng);if(m.lat==null||m.lng==null||!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)return json({error:'緯度・経度を確認してください。'},400);d.lat=lat;d.lng=lng}}
   if(Array.isArray(m.shares))d.media.forEach(x=>{x.share=m.shares.includes(x.id)&&(x.kind==='audio'||!!x.preview)});
   const pub=typeof m.published==='boolean'?Number(m.published):row.published;
   await env.DB.prepare('UPDATE field_records SET published=?,data=? WHERE id=?').bind(pub,JSON.stringify(d),id).run();return json({ok:true});
  }
  if(req.method==='DELETE'){
   await env.DB.prepare('DELETE FROM field_records WHERE id=?').bind(id).run();await Promise.allSettled(d.media.flatMap(m=>[m.key,m.preview].filter(Boolean)).map(k=>env.BUCKET.delete(k)));return json({ok:true});
  }
 }
 return json({error:'Not found'},404);
}
export default {async fetch(req,env){const u=new URL(req.url);try{if(u.pathname.startsWith('/api/'))return await api(req,env,u);const path=u.pathname==='/'?'/index.html':u.pathname;const a=ASSETS[path];if(!a)return new Response('Not found',{status:404});return new Response(a[1],{headers:{'Content-Type':a[0],'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'}})}catch(e){console.error('Request failed',e.message);return json({error:'保存・読み込みに失敗しました。通信を確認して再試行してください。'},500)}}};
