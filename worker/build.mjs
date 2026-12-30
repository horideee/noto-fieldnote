import fs from 'node:fs';
const mime={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8',json:'application/json; charset=utf-8'};
const assets={};for(const f of fs.readdirSync('web')){const m=mime[f.split('.').pop()];if(m)assets['/'+f]=[m,fs.readFileSync('web/'+f,'utf8')]}
fs.mkdirSync('dist/server',{recursive:true});fs.writeFileSync('dist/server/index.js','const ASSETS = '+JSON.stringify(assets)+';\n'+fs.readFileSync('worker/api.mjs','utf8'));
