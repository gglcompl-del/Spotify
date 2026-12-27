// Media Portal backend (Render): static + proxy API ke DB-Spotify di panel.
// Frontend HTTPS -> backend ini (HTTPS) -> http://IP:25573 (server-side, bukan mixed content).
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const PORT=process.env.PORT||10000;
const DB_API_URL=(process.env.DB_API_URL||'http://172.236.132.17:25573').replace(/\/$/,'');
const DB_API_KEY=process.env.DB_API_KEY||'';
const SESSION_SECRET=process.env.SESSION_SECRET||DB_API_KEY;
function send(res,code,obj){res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(obj))}
function body(req){return new Promise((resolve,reject)=>{let s='';req.on('data',c=>{s+=c;if(s.length>2e6)req.destroy()});req.on('end',()=>{try{resolve(s?JSON.parse(s):{})}catch(e){reject(e)}});req.on('error',reject)})}
async function dbFetch(p,opts={}){const r=await fetch(DB_API_URL+p,{...opts,headers:{'Content-Type':'application/json',...(opts.headers||{})},signal:AbortSignal.timeout(15000)});let j={};try{j=await r.json()}catch(e){}return{status:r.status,j}}
function makeToken(username){const exp=Date.now()+30*864e5;const payload=Buffer.from(JSON.stringify({u:username,exp})).toString('base64url');const sig=crypto.createHmac('sha256',SESSION_SECRET).update(payload).digest('base64url');return payload+'.'+sig}
function authUser(req){const h=req.headers.authorization||'';if(!h.startsWith('Bearer ')||!SESSION_SECRET)return null;const[payload,sig]=h.slice(7).split('.');if(!payload||!sig)return null;const good=crypto.createHmac('sha256',SESSION_SECRET).update(payload).digest('base64url');if(sig.length!==good.length||!crypto.timingSafeEqual(Buffer.from(sig),Buffer.from(good)))return null;try{const o=JSON.parse(Buffer.from(payload,'base64url').toString());return o.exp>Date.now()?o.u:null}catch(e){return null}}
let writeQueue=Promise.resolve();
function trimHistory(h){h=h&&typeof h==='object'?h:{};const out={youtube:Array.isArray(h.youtube)?h.youtube.slice(0,50):[],spotify:Array.isArray(h.spotify)?h.spotify.slice(0,50):[],ai:{}};if(h.ai&&typeof h.ai==='object')for(const k of Object.keys(h.ai).slice(0,30)){if(Array.isArray(h.ai[k]))out.ai[k]=h.ai[k].slice(-60).map(m=>({role:String(m.role||'').slice(0,20),text:String(m.text||'').slice(0,2000),at:m.at||0}))}return out}
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ico':'image/x-icon'};
http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://x');
 try{
  if(url.pathname==='/health'){try{const{status,j}=await dbFetch('/health');return send(res,200,{ok:true,db:status===200&&!!j.ok,users:j.users})}catch(e){return send(res,200,{ok:true,db:false})}}
  if(req.method==='POST'&&(url.pathname==='/api/register'||url.pathname==='/api/login')){
   const b=await body(req);
   const{status,j}=await dbFetch(url.pathname,{method:'POST',body:JSON.stringify({username:b.username,password:b.password,turnstileToken:b.turnstileToken||''})});
   if(url.pathname==='/api/login'&&j.ok)return send(res,200,{ok:true,username:j.username,token:makeToken(j.username)});
   return send(res,status,j);
  }
  if(url.pathname==='/api/history'){
   const user=authUser(req);if(!user)return send(res,401,{ok:false,error:'Sesi habis, login lagi'});
   if(!DB_API_KEY)return send(res,500,{ok:false,error:'DB_API_KEY belum diset di Render'});
   if(req.method==='GET'){const{status,j}=await dbFetch('/api/db',{headers:{Authorization:'Bearer '+DB_API_KEY}});if(status!==200)return send(res,502,{ok:false,error:'DB tidak terjangkau'});const histories=(j.data&&j.data.histories)||{};return send(res,200,{ok:true,history:trimHistory(histories[user])})}
   if(req.method==='PUT'){const b=await body(req);const history=trimHistory(b.history);
    const task=writeQueue.then(async()=>{const{status,j}=await dbFetch('/api/db',{headers:{Authorization:'Bearer '+DB_API_KEY}});if(status!==200)throw new Error('db');const data=(j.data&&typeof j.data==='object')?j.data:{};data.histories=data.histories||{};data.histories[user]=history;const payload=JSON.stringify({data});if(payload.length>900000)throw new Error('too-big');const r=await dbFetch('/api/db',{method:'PUT',headers:{Authorization:'Bearer '+DB_API_KEY},body:payload});if(r.status!==200)throw new Error('db-put')});
    writeQueue=task.catch(()=>{});await task;return send(res,200,{ok:true})}
  }
  if(req.method==='POST'&&url.pathname==='/api/logout')return send(res,200,{ok:true});
  if(url.pathname.startsWith('/api/'))return send(res,404,{ok:false,error:'Not found'});
  // static
  let file=url.pathname==='/'?'index.html':url.pathname.slice(1);
  if(!/^[a-zA-Z0-9._-]+$/.test(file))return send(res,404,{ok:false,error:'Not found'});
  const fp=path.join(__dirname,file);
  fs.readFile(fp,(err,data)=>{if(err)return send(res,404,{ok:false,error:'Not found'});res.writeHead(200,{'Content-Type':MIME[path.extname(file)]||'application/octet-stream','Cache-Control':'no-cache'});res.end(data)});
 }catch(e){return send(res,e.message==='too-big'?413:502,{ok:false,error:e.message==='too-big'?'History terlalu besar':'Server/DB tidak terjangkau, coba lagi'})}
}).listen(PORT,'0.0.0.0',()=>console.log('media-portal listening '+PORT+' db '+DB_API_URL));
