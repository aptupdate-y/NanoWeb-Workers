import { Problem, insist, digest, newKey, equal, standard, cleanSettings, address, startBrowser, getLink, verifier, quick, mapFailure, shieldStatus } from './core.mjs'

const seconds=1000, age=8*3600
const cookie='__Host-nano'
const headers={
  'Content-Security-Policy':"default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' blob:; base-uri 'none'; frame-ancestors 'none'; frame-src https://www.youtube-nocookie.com; form-action 'self'; object-src 'none'",
  'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','X-Robots-Tag':'noindex, nofollow',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=(), payment=()'
}
const json=(body,status=200,headers={})=>Response.json(body,{status,headers})
const sessionCookie=token=>({'Set-Cookie':cookie+'='+token+'; Path=/; Max-Age='+(token?age:0)+'; HttpOnly; Secure; SameSite=Strict'})
function errorResponse(e) {
  const err=mapFailure(e)
  return json({error:err.message},err.status)
}
function protect(res) {
  const h=new Headers(res.headers)
  for(const [k,v] of Object.entries(headers)) h.set(k,v)
  return new Response(res.body,{headers:h,status:res.status})
}
async function route(req,env) {
  const {pathname,origin,searchParams}=new URL(req.url)
  if(req.method==='GET' && pathname==='/healthz'){
    const nonce=searchParams.get('nonce')||''
    const attest=searchParams.get('attest')==='1'&&/^[a-f0-9]{64}$/.test(nonce)&&leaseEnabled(env)
    return json({app:'NanoWeb Workers',...(attest?{proof:await leaseProof(env,new URL(origin).hostname,nonce)}:{}),nonce:/^[a-f0-9-]{1,64}$/i.test(nonce)?nonce:''},200,{'Access-Control-Allow-Origin':'*'})
  }
  if(req.method==='GET' && ['/entry','/go','/entry.json'].includes(pathname)&&leaseEnabled(env)){
    const nonce=searchParams.get('nonce')
    if(pathname==='/entry.json')insist(env.DIRECTORY_SIGNING_KEY&&/^[a-f0-9]{32}$/.test(nonce),400,'请求无效')
    const res=await env.SITE.get(env.SITE.idFromName('main')).fetch(new Request('https://nano.internal/entry'))
    if(!res.ok)return res
    const {host,backup}=await res.json()
    if(pathname==='/entry.json'){
      const payload=JSON.stringify({nonce,host:new URL(origin).hostname,preferred:host,backup})
      const key=await crypto.subtle.importKey('jwk',JSON.parse(env.DIRECTORY_SIGNING_KEY),{name:'ECDSA',namedCurve:'P-256'},false,['sign'])
      const signature=leaseHex(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,leaseCodec.encode(payload)))
      return json({payload,signature},200,{'Access-Control-Allow-Origin':'*'})
    }
    if(pathname==='/go')return Response.redirect(leaseURL(host)+'/',302)
    const body=assets['/entry.html'][0].replaceAll('~PRIMARY~',host).replaceAll('~BACKUP~',backup)
    return new Response(body,{headers:{'Content-Type':'text/html; charset=utf-8'}})
  }
  if(req.method==='GET' && pathname!=='/entry.html'&& Object.hasOwn(assets,pathname)) {
    const [body,type]=assets[pathname]
    return new Response(body,{headers:{'Content-Type':type+'; charset=utf-8'}})
  }
  insist(pathname.startsWith('/api/'),404,'地址不存在')
  if(req.method==='POST'){
    insist(req.headers.get('Origin')===origin,403,'请求来源不匹配，请刷新页面')
    insist(req.headers.get('Content-Type')?.split(';')[0]==='application/json',415,'请求类型错误')
  } else insist(req.method==='GET' && pathname==='/api/state',405,'请求方式错误')
  return env.SITE.get(env.SITE.idFromName('main')).fetch(req)
}
export default {
  async scheduled(event,env) {
    if(!leaseEnabled(env))return
    const res=await env.SITE.get(env.SITE.idFromName('main')).fetch(new Request('https://nano.internal/renew',{method:'POST'}))
    if(!res.ok)throw Error('Domain check failed')
  },
  async fetch(req,env) {
    try { return protect(await route(req,env)) }
    catch(e) { return protect(errorResponse(e)) }
  }
}

async function parseBody(req) {
  if(!req.body)return {}
  const reader=req.body.getReader(), decoder=new TextDecoder()
  let length=0, text=''
  while(true){
    const {done,value}=await reader.read()
    if(done)break
    length+=value.byteLength
    if(length>24576){await reader.cancel();throw new Problem(413,'请求内容过长')}
    text+=decoder.decode(value,{stream:true})
  }
  try {
    const data=JSON.parse(text+decoder.decode())
    if(data && typeof data==='object' && !Array.isArray(data))return data
  } catch {}
  throw new Problem(400,'请求格式不正确')
}
export class NanoSite {
  constructor(ctx,env) {
    this.ctx=ctx
    this.env=env
    this.sql=ctx.storage.sql
    this.sql.exec(`CREATE TABLE IF NOT EXISTS site (id INTEGER PRIMARY KEY,salt TEXT,admin TEXT,viewer TEXT,settings TEXT);
      CREATE TABLE IF NOT EXISTS leases (id INTEGER PRIMARY KEY,state TEXT);
      CREATE TABLE IF NOT EXISTS binding (owner TEXT PRIMARY KEY,sid TEXT NOT NULL,deadline INTEGER);
      CREATE TABLE IF NOT EXISTS auth (key TEXT PRIMARY KEY,role TEXT,expires INTEGER);
      CREATE TABLE IF NOT EXISTS live (owner TEXT PRIMARY KEY,sid TEXT,target TEXT,deadline INTEGER);
      CREATE TABLE IF NOT EXISTS rate (key TEXT PRIMARY KEY,hits INTEGER,until INTEGER);
      CREATE INDEX IF NOT EXISTS authExpiry ON auth(expires);
      CREATE INDEX IF NOT EXISTS rateExpiry ON rate(until);`)
    if(!this.one('SELECT id FROM site WHERE id=1'))
      this.exec('INSERT INTO site VALUES(1,?,NULL,NULL,?)',newKey(),JSON.stringify(standard))
  }
  exec(sql,...args){return this.sql.exec(sql,...args)}
  one(sql,...args){return this.exec(sql,...args).toArray()[0]}
  site(){return this.one('SELECT * FROM site WHERE id=1')}
  auth(key){return this.one('SELECT * FROM auth WHERE key=? AND expires>?',key,Date.now())}
  live(key){return this.one('SELECT * FROM live WHERE owner=?',key)}
  throttle(key,n,window){
    const now=Date.now()
    this.exec('DELETE FROM rate WHERE until<=?',now)
    const {hits}=this.one('INSERT INTO rate VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET hits=hits+1 RETURNING hits',key,now+window)
    insist(hits<=n,429,'操作过于频繁，请稍后再试')
  }
  async schedule() {
    const next=this.one('SELECT MIN(deadline) AS t FROM (SELECT deadline FROM live UNION ALL SELECT deadline FROM binding)').t
    const t=next ? Math.max(Date.now()+500,next) : null
    if(t)await this.ctx.storage.setAlarm(t)
  }
  async endBinding(key) {
    const row=this.one('SELECT * FROM binding WHERE owner=?',key)
    if(!row)return
    try {await this.env.BROWSER.closeSession(row.sid)}catch(e){
      if(e?.status!==404){
        this.exec('UPDATE binding SET deadline=? WHERE owner=? AND sid=?',Date.now()+15000,key,row.sid)
        await this.schedule();return
      }
    }
    this.exec('DELETE FROM binding WHERE owner=? AND sid=?',key,row.sid)
  }
  async clearBindings(all=false){
    const expired=this.exec('SELECT owner FROM binding WHERE deadline<=? OR owner NOT IN (SELECT key FROM auth)',all?Number.MAX_SAFE_INTEGER:Date.now()).toArray()
    for(const row of expired)await this.endBinding(row.owner)
  }
  async exclusive(fn) {
    insist(!this.leaseBusy,409,'正在执行域名任务，请稍后再试')
    this.leaseBusy=true
    try{return await fn()}finally{this.leaseBusy=false}
  }
  async close(row) {
    if(!row)return true
    if(!row.sid) {
      this.exec('DELETE FROM live WHERE owner=? AND sid IS NULL',row.owner)
      return true
    }
    try {
      const br=this.env.BROWSER
      if(await br.getSession(row.sid))await br.closeSession(row.sid)
    } catch(e) {
      if(e?.status!==404){
        this.exec('UPDATE live SET deadline=? WHERE owner=? AND sid=?',Date.now()+20000,row.owner,row.sid)
        await this.schedule()
        return false
      }
    }
    this.exec('DELETE FROM live WHERE owner=? AND sid=?',row.owner,row.sid)
    return true
  }
  async alarm() {
    const now=Date.now()
    this.exec('DELETE FROM auth WHERE expires<=?',now)
    this.exec('DELETE FROM rate WHERE until<=?',now)
    await this.clearBindings()
    for(const row of this.exec('SELECT * FROM live WHERE deadline<=? OR owner NOT IN (SELECT key FROM auth)',now).toArray())
      await this.close(row)
    await this.schedule()
  }
  async revoke(key) {
    if(key) this.exec('DELETE FROM auth WHERE key=?',key)
    else this.exec('DELETE FROM auth')
    await this.clearBindings()
    const rows=this.exec('SELECT * FROM live WHERE owner NOT IN (SELECT key FROM auth)').toArray()
    for(const row of rows) await this.close(row)
  }
  async fetch(req) {
    try {return await this.handle(req)}catch(e){return errorResponse(e)}
  }
  async handle(req) {
    if(req.url==='https://nano.internal/renew'&&req.method==='POST'&&leaseEnabled(this.env))
      return this.exclusive(async()=>{await new LeaseManager(this).tick(true);return json({ok:true})})
    if(req.url==='https://nano.internal/entry'&&leaseEnabled(this.env)){
      const m=new LeaseManager(this)
      return json({host:leasePreferred(m.s,this.env),backup:this.env.LEASE_TARGET})
    }
    const path=new URL(req.url).pathname.slice(5)
    const token=req.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-nano=([a-f0-9]{64})(?:;|$)/)?.[1]
    const key=token?await digest(token):'-'
    const b=await parseBody(req)
    const s=this.site(),me=this.auth(key),config=JSON.parse(s.settings)
    if(path==='state') {
      const run=me&&this.live(key)
      return json({setup:!s.admin,ready:Boolean(s.admin||this.env.SETUP_KEY?.length>=20),
        salt:s.salt,role:me?.role||null,
        config:me?config:{title:config.title,caption:config.caption},
        deadline:run?.deadline||null, browser:!!this.env.BROWSER})
    }
    if(path==='login'||path==='setup'){
      const ip=await digest(s.salt+'|'+(req.headers.get('CF-Connecting-IP')||'local'))
      this.throttle('auth:'+ip,10,60000)
      this.throttle('auth-all',90,60000)
      if(path==='setup'){
        insist(!s.admin,409,'站点已初始化')
        insist(this.env.SETUP_KEY?.length>=20 && typeof b.code==='string' &&
          equal(await digest(this.env.SETUP_KEY),await digest(b.code)),403,'初始化密钥不正确或未配置')
        const admin=await verifier(b.admin), viewer=await verifier(b.viewer)
        insist(admin!==viewer,400,'两个密码必须不同')
        insist(this.one('UPDATE site SET admin=?,viewer=? WHERE id=1 AND admin IS NULL RETURNING id',admin,viewer),409,'站点已初始化')
        return json({ok:true})
      }
      const v=await verifier(b.proof), current=this.site()
      const role=equal(v,current.admin)?'admin':equal(v,current.viewer)?'viewer':null
      insist(role,401,'访问密码不正确')
      if(me)await this.revoke(key)
      const fresh=newKey(),hashed=await digest(fresh)
      insist(this.site()[role]===v,401,'密码已变更')
      this.exec('DELETE FROM auth WHERE expires<=?',Date.now())
      this.exec('INSERT INTO auth VALUES(?,?,?)',hashed,role,Date.now()+age*seconds)
      return json({ok:true},200,sessionCookie(fresh))
    }
    if(path==='logout'){
      if(me)await this.revoke(key)
      return json({ok:true},200,sessionCookie(''))
    }
    insist(me,401,'登录已失效，请重新登录')
    if(path==='lease'){
      insist(me.role==='admin',403,'需要管理权限')
      if(!leaseEnabled(this.env))return json({enabled:false})
      if(b.action==='status')return json(new LeaseManager(this).status(key))
      this.throttle('lease-owner',20,60000)
      insist(typeof b.unlock==='string'&&equal(await digest(this.env.LEASE_UNLOCK),await digest(b.unlock)),403,'域名管理码不正确')
      insist(this.auth(key)?.role==='admin',403,'请重新登录')
      return this.exclusive(async()=>json(await new LeaseManager(this).command(b,key)))
    }
    if(path==='settings'||path==='passwords'||path==='revoke'){
      insist(me.role==='admin',403,'此操作需要管理密码')
      if(path==='settings'){
        this.exec('UPDATE site SET settings=? WHERE id=1',JSON.stringify(cleanSettings(b.config)))
        return json({ok:true})
      }
      if(path==='passwords'){
        const old=await verifier(b.old)
        const a=b.admin?await verifier(b.admin):s.admin
        const v=b.viewer?await verifier(b.viewer):s.viewer
        insist(a!==v && (b.admin||b.viewer),400,'请设置不同的管理和访问密码')
        insist(this.auth(key)&&this.site().admin===old,403,'当前管理密码不正确')
        this.exec('UPDATE site SET admin=?,viewer=? WHERE id=1',a,v)
      }
      await this.revoke()
      return json({ok:true},200,sessionCookie(''))
    }
    if(path==='filters')return json(await shieldStatus(this))
    return this.browse(path,key,me,b,config)
  }
  async browse(path,key,me,b,config){
    const br=this.env.BROWSER
    insist(br,503,'未配置 Cloudflare Browser Run 绑定')
    const run=this.live(key)
    if(path==='stop'){
      insist(await this.close(run),503,'会话暂时无法关闭，后台将自动重试')
      return json({ok:true})
    }
    if(path==='usage') {
      const info=await br.limits()
      return json({used:typeof info.usedBrowserTimeSeconds==='number'?info.usedBrowserTimeSeconds:null,
        count:info.activeSessions?.length??null,limit:info.maxConcurrentSessions??null})
    }
    if(path==='resume'){
      insist(run && run.sid && run.deadline>Date.now(),410,'会话已结束')
      if(!await br.getSession(run.sid)){
        this.exec('DELETE FROM live WHERE owner=? AND sid=?',key,run.sid)
        throw new Problem(410,'远程浏览器已因空闲关闭')
      }
      const pages=await br.devtools.listTargets(run.sid)
      const target=pages.find(p=>p.id===run.target)||pages.find(p=>p.type==='page')
      insist(target,410,'未找到标签页，请结束本次会话后重试')
      const link=await getLink(br,run.sid,target.id)
      insist(this.auth(key)&&this.live(key)?.sid===run.sid,410,'会话已结束')
      return json({link,deadline:run.deadline})
    }
    insist(['start','shot','read'].includes(path),404,'功能不存在')
    const url=address(b.url)
    if(path!=='start'){
      this.throttle('quick',1,10000)
      return quick(br,path,url,this,b.shield)
    }
    insist(!run,409,'请先结束已有会话')
    insist(this.one('SELECT count(*) n FROM live').n<3,429,'站点会话已满，请稍后再试')
    this.throttle('start',1,20000)
    const deadline=Math.min(me.expires,Date.now()+config.seconds*seconds)
    const claim=newKey()
    this.exec('INSERT INTO live VALUES(?,NULL,?,?)',key,claim,deadline)
    let sid
    try {
      await this.schedule()
      const {link,target,shield}=await startBrowser(br,url,id=>{
        sid=id
        insist(this.one('UPDATE live SET sid=? WHERE owner=? AND target=? RETURNING owner',id,key,claim),410,'会话已取消')
      },this,b.shield)
      insist(this.auth(key)&&Date.now()<deadline&&this.one('UPDATE live SET target=? WHERE owner=? AND sid=? RETURNING owner',target,key,sid),410,'会话已结束')
      return json({link,deadline,shield})
    } catch(e) {
      if(sid) await this.close({owner:key,sid})
      else this.exec('DELETE FROM live WHERE owner=? AND target=?',key,claim)
      throw e
    }
  }
}
