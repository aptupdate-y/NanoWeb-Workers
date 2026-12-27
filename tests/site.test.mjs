import test from 'node:test'
import { strict as assert } from 'node:assert'
import { DatabaseSync } from 'node:sqlite'
import worker, { NanoSite,address,cleanSettings,digest,standard } from '../dist/worker.js'
import pages from '../scripts/_worker.js'
const host='https://demo.example.org'
const admin=await digest('test admin'), viewer=await digest('test viewer')
const code=crypto.randomUUID()
function fixture(){
  const db=new DatabaseSync(':memory:')
  const live=new Set()
  const closed=[]
  const br={
    async acquire(opts){assert.equal(opts.recording,false);const sessionId=crypto.randomUUID();live.add(sessionId);return {sessionId}},
    async getSession(id){return live.has(id)?{sessionId:id}:null},
    async closeSession(id){closed.push(id);live.delete(id);return {status:'closed'}},
    devtools:{
      newTarget:async()=>({id:'tab'}),activateTarget:async()=>{},listTargets:async()=>[{id:'tab',type:'page'}]
    },
    async getLiveView(id,opts){
      assert.equal(opts.expiresInMs,60000);assert.equal(opts.mode,'full')
      return {devtoolsFrontendUrl:'https://live.browser.run/ui/view?mode=full&wss='+id}
    },
    async quickAction(op,opts){
      assert.equal(opts.cacheTTL,0)
      if(op==='screenshot')return new Response(new Uint8Array([255,216,255,217]),{headers:{'Content-Type':'image/jpeg'}})
      return Response.json({result:'<script>ignored</script>'})
    },
    async limits(){return {activeSessions:[{id:'private'}],usedBrowserTimeSeconds:6,maxConcurrentSessions:3}}
  }
  const storage={
    sql:{exec(sql,...args){
      if(sql.includes('CREATE TABLE')){db.exec(sql);return}
      const rows=db.prepare(sql).all(...args)
      return {toArray:()=>rows}
    }},
    async setAlarm(when){this.when=when}
  }
  const env={SETUP_KEY:code,BROWSER:br}
  const site=new NanoSite({storage},env)
  env.SITE={get:()=>site,idFromName:k=>k}
  async function call(path,body,cookie='',origin=host,viaPages=false) {
    const base=viaPages?'https://demo.pages.dev':host
    const req=new Request(base+'/api/'+path,{method:body!==undefined?'POST':'GET',headers:{'Content-Type':'application/json',Origin:origin,Cookie:cookie},body:JSON.stringify(body)})
    return viaPages?pages.fetch(req,{NANO:{fetch:r=>worker.fetch(r,env)}}):worker.fetch(req,env)
  }
  async function setup(){
    const r=await call('setup',{admin,viewer,code})
    assert.equal(r.status,200)
  }
  async function login(proof=viewer) {
    const r=await call('login',{proof})
    assert.equal(r.status,200)
    const c=r.headers.get('Set-Cookie')
    assert.match(c,/^__Host-nano=.*HttpOnly; Secure; SameSite=Strict/)
    return c.split(';')[0]
  }
  return {db,br,live,closed,call,setup,login,storage,site,env}
}
test('only public-looking HTTP(S) names, no IPs, credentials, special ports or JS',()=>{
  assert.equal(address('example.org/path?a=2'),'https://example.org/path?a=2')
  for(const url of ['file:///etc','javascript:alert(1)','https://name:pass@example.org','http://127.1/','2130706433','[::1]','https://foo.internal','site.test','foo.com:25','ftp://site.tld','http://a.com:8888'])assert.throws(()=>address(url),{status:400})
  assert.throws(()=>cleanSettings({...standard,links:[{name:'x',url:'javascript:alert(1)'}]}))
})
test('public landing and endpoint probe do not touch the remote browser',async()=>{
  const r=await worker.fetch(new Request(host+'/healthz?nonce=aa10'),{})
  assert.equal((await r.json()).nonce,'aa10')
  assert.equal(r.headers.get('Access-Control-Allow-Origin'),'*')
  const home=await worker.fetch(new Request(host+'/'),{})
  assert.match(home.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/)
  assert.match(await home.text(),/NanoWeb/)
})
test('setup protected, single-use, origin and Pages forwarding checked',async()=>{
  const f=fixture()
  assert.equal((await f.call('setup',{admin,viewer,code:'wrong'})).status,403)
  assert.equal((await f.call('setup',{admin,viewer,code},'','https://other.invalid')).status,403)
  assert.equal((await f.call('setup',{admin,viewer,code},'','https://demo.pages.dev',true)).status,200)
  assert.equal((await f.call('setup',{admin,viewer,code})).status,409)
  assert.equal((await f.call('start',{url:'example.org'})).status,401)
  assert.equal((await f.call('login',{proof:viewer},'',host,true)).status,403)
  assert.equal((await f.call('login',{proof:viewer},'','https://demo.pages.dev',true)).status,200)
})
test('viewers cannot edit or recover a different session, even with its id',async()=>{
  const f=fixture();await f.setup()
  const a=await f.login(),b=await f.login()
  assert.notEqual(a,b)
  assert.equal((await f.call('settings',{config:standard},a)).status,403)
  assert.equal((await f.call('revoke',{},a)).status,403)
  const started=await f.call('start',{url:'example.org'},a)
  assert.equal(started.status,200)
  const {link}=await started.json()
  const sid=[...f.live][0]
  assert.ok(link.includes(sid))
  const second=await (await f.call('state',undefined,b)).json()
  assert.equal(second.deadline,null)
  assert.equal((await f.call('resume',{sid},b)).status,410)
  assert.equal((await f.call('stop',{sid},b)).status,200)
  assert.equal(f.live.size,1)
  assert.equal((await f.call('resume',{},a)).status,200)
  assert.equal((await f.call('start',{url:'example.org'},a)).status,409)
  const usage=await (await f.call('usage',{},b)).json()
  assert.deepEqual(usage,{used:6,count:1,limit:3})
  await f.call('logout',{},a)
  assert.equal(f.live.size,0)
  assert.equal((await f.call('resume',{},a)).status,401)
})
test('invalid Live View URL and failed navigation both clean up the acquired browser',async()=>{
  for(const bad of ['url','nav']){
    const f=fixture();await f.setup();const c=await f.login()
    if(bad==='url')f.br.getLiveView=async()=>({devtoolsFrontendUrl:'https://live.browser.run.example.org/ui/view?wss=other'})
    else f.br.devtools.newTarget=async()=>{throw Error('do-not-leak-target-url')}
    const r=await f.call('start',{url:'example.com'},c)
    assert.equal(r.status,502)
    assert.ok(!(await r.text()).includes('do-not-leak'))
    assert.equal(f.live.size,0)
    assert.equal(f.closed.length,1)
  }
})
test('alarm requests close and retries after transient failure',async()=>{
  const f=fixture();await f.setup();const c=await f.login()
  await f.call('start',{url:'https://example.org/'},c)
  assert.ok(f.storage.when>Date.now())
  const stop=f.br.closeSession
  f.br.closeSession=async()=>{throw Error('temporary')}
  f.db.exec('UPDATE live SET deadline=0')
  await f.site.alarm()
  assert.equal(f.live.size,1)
  assert.ok(f.storage.when>Date.now())
  f.br.closeSession=stop;f.db.exec('UPDATE live SET deadline=0')
  await f.site.alarm()
  assert.equal(f.live.size,0)
})
test('a logout during a slow acquisition also closes the new browser',async()=>{
  const f=fixture();await f.setup();const c=await f.login()
  const acquire=f.br.acquire, wait=Promise.withResolvers(),started=Promise.withResolvers()
  f.br.acquire=async opts=>{started.resolve();await wait.promise;return acquire(opts)}
  const start=f.call('start',{url:'example.org'},c)
  await started.promise
  await f.call('logout',{},c)
  wait.resolve()
  assert.equal((await start).status,410)
  assert.equal(f.live.size,0)
})
test('settings persist and password rotation revokes every role',async()=>{
  const f=fixture();await f.setup();const a=await f.login(admin),b=await f.login()
  const config={...standard,title:'壹',notice:'private'}
  assert.equal((await f.call('settings',{config},a)).status,200)
  const state=await (await f.call('state')).json()
  assert.equal(state.config.title,'壹');assert.equal(state.config.notice,undefined)
  const next=await digest('new viewer password')
  assert.equal((await f.call('passwords',{viewer:next,old:viewer},a)).status,403)
  assert.equal((await f.call('passwords',{viewer:next,old:admin},a)).status,200)
  for(const c of [a,b])assert.equal((await f.call('usage',{},c)).status,401)
  assert.equal((await f.call('login',{proof:viewer})).status,401)
  assert.ok(await f.login(next))
})
test('quick actions are isolated and throttled',async()=>{
  for(const op of ['read','shot']){
    const f=fixture();await f.setup();const c=await f.login()
    const r=await f.call(op,{url:'example.org'},c)
    assert.equal(r.status,200)
    assert.equal(r.headers.get('Content-Type'),op==='shot'?'image/jpeg':'application/json')
    assert.equal((await f.call(op,{url:'example.org'},c)).status,429)
    assert.equal(f.live.size,0)
  }
})
test('initialization stays locked without an explicit secret',async()=>{
  const f=fixture();delete f.env.SETUP_KEY
  assert.equal((await f.call('setup',{admin,viewer,code})).status,403)
  assert.equal((await (await f.call('state')).json()).ready,false)
})
test('repeated wrong passwords are throttled',async()=>{
  const f=fixture();await f.setup()
  for(let i=0;i<9;i++)assert.equal((await f.call('login',{proof:await digest('invalid')})).status,401)
  assert.equal((await f.call('login',{proof:viewer})).status,429)
})

import {leaseConfirmation,leaseHost,leasePlan,leaseRecord,leaseProof,LeaseManager} from '../dist/worker.js'
const day=86400000
function domainFixture(){
  const f=fixture()
  const e=f.env
  Object.assign(e,{LEASE_HOST:'tiny-test.sitey.my',LEASE_TARGET:'tiny-demo.pages.dev',LEASE_EXPIRY:new Date(Date.now()+day*31).toISOString(),
    LEASE_ACCOUNT:'7'.repeat(32),LEASE_KEY:'3'.repeat(64),LEASE_UNLOCK:crypto.randomUUID(),SITEY_ID:crypto.randomUUID(),SITEY_OWNER:crypto.randomUUID()})
  const manager=()=>new LeaseManager(f.site)
  return {...f,e,manager}
}
test('window boundaries, modes and missing labels',()=>{
  const t=Date.now()
  assert.equal(leasePlan('auto',t+day*7+1,t).renew,false)
  assert.equal(leasePlan('auto',t+day*7,t).renew,true)
  assert.equal(leasePlan('auto',t+day*3,t).rotate,true)
  assert.equal(leasePlan('auto',t+day*3+1,t).rotate,false)
  assert.equal(leasePlan('renew',t-1,t).renew,false)
  assert.equal(leasePlan('renew',t-1,t).rotate,false)
  assert.equal(leasePlan('rotate',t+day*7,t).rotate,true)
  assert.equal(leasePlan('watch',t+day,t).rotate,false)
  assert.equal(leasePlan('watch',t+day,t).renew,false)
  for(const v of ['1.1.1.1','x.sitey.my','sub.workers.dev','//bad.io','a.com@other.com','a.com/path','localhost','a.pages.dev','bad.com?q=1'])assert.throws(()=>leaseHost(v))
  assert.equal(leaseHost('MY.demo.org.'),'my.demo.org')
})
test('only a matching record and free single-name confirmation may proceed',()=>{
  const {e}=domainFixture()
  const record={type:'CNAME',subdomain:'tiny-test',domain:'sitey.my',value:e.LEASE_TARGET,resource_id:e.SITEY_ID,status:'active',expires_at:e.LEASE_EXPIRY}
  assert.equal(leaseRecord(record,e.LEASE_HOST,e.LEASE_TARGET,e.SITEY_ID),Date.parse(e.LEASE_EXPIRY))
  for(const p of [{status:'inactive'},{type:'A'},{value:'wrong.test'},{resource_id:'other'},{expires_at:'NaN'}])
    assert.equal(leaseRecord({...record,...p},e.LEASE_HOST,e.LEASE_TARGET,e.SITEY_ID),0)
  assert(leaseConfirmation('Renew tiny-test.sitey.my for one month?',e.LEASE_HOST))
  for(const x of ['Renew other.sitey.my?','Delete tiny-test.sitey.my?','Renew tiny-test.sitey.my for $3','Renew tiny-test.sitey.my and x.sitey.my?','Confirm?','Renew Pro tiny-test.sitey.my?'])
    assert(!leaseConfirmation(x,e.LEASE_HOST))
})
test('binding requires admin and operator code, cannot be resumed, logout closes it',async()=>{
  const f=domainFixture();await f.setup()
  const a=await f.login(admin),v=await f.login(),b={action:'start',unlock:f.e.LEASE_UNLOCK}
  assert.equal((await f.call('lease',b)).status,401)
  assert.equal((await f.call('lease',b,v)).status,403)
  assert.equal((await f.call('lease',{action:'start'},a)).status,403)
  assert.equal((await f.call('lease',b,a)).status,200)
  assert.equal((await f.call('resume',{},a)).status,410)
  const r=await (await f.call('lease',{action:'status'},a)).json()
  assert(r.pending&&!r.link)
  assert.equal(f.live.size,1)
  await f.call('logout',{},a);assert.equal(f.live.size,0)
  for(const item of [f.e.LEASE_UNLOCK,f.e.SITEY_ID,f.e.SITEY_OWNER,f.e.LEASE_KEY])
    assert(!JSON.stringify(r).includes(item))
})
test('vault filters identity provider state and stores no plaintext login session',async()=>{
  const f=domainFixture(),m=f.manager()
  const testCookie={domain:'sitey.my',value:crypto.randomUUID(),name:'site',secure:true,path:'/',expires:-1,httpOnly:true}
  await m.profile({cookies:async()=>[testCookie,{...testCookie,domain:'accounts.google.com'}, {...testCookie,domain:'.sitey.my'}, {...testCookie,httpOnly:false}]})
  m.save()
  assert(!JSON.stringify(f.manager().s).includes(testCookie.value))
  const p=await f.manager().secret('profile')
  assert.equal(p.length,1);assert.equal(p[0].value,testCookie.value)
  m.s.vault.cf=m.s.vault.profile
  await assert.rejects(m.secret('cf'))
  await m.command({action:'clear'},'k');assert.equal(await f.manager().secret('profile'),null)
})
test('cron is internal and cannot be triggered by a public request',async t=>{
  const f=domainFixture()
  let calls=0
  t.mock.method(globalThis,'fetch',async url=>{
    calls++
    if(url.startsWith('https://sitey.my/'))return Response.json({success:true,data:{subdomains:[{fqdn:f.e.LEASE_HOST,type:'CNAME',value:f.e.LEASE_TARGET,expires_at:f.e.LEASE_EXPIRY,resource_id:f.e.SITEY_ID,status:'active'}]}})
    return worker.fetch(new Request(url),f.e)
  })
  for(const path of ['https://nano.internal/renew',host+'/renew',host+'/api/renew']){
    const r=await worker.fetch(new Request(path),f.e);assert(r.status>=400)
  }
  assert.equal(calls,0)
  await worker.scheduled({},f.e)
  assert.equal(calls,2);assert(f.manager().s.cronAt)
  assert.equal(f.manager().s.status,'unbound')
  const go=await worker.fetch(new Request(host+'/go'),f.e)
  assert.equal(go.headers.get('location'),'https://'+f.e.LEASE_HOST+'/')
  const page=await worker.fetch(new Request(host+'/entry'),f.e)
  assert((await page.text()).includes(f.e.LEASE_HOST))
  assert.notEqual(await leaseProof(f.e,'h','n'),await leaseProof(f.e,'hh','n'))
})
test('auto only rotates after verification, reuses pending request and stops at the quota',async t=>{
  const f=domainFixture(),m=f.manager()
  m.s.expires=Date.now()+day;m.s.mode='auto'
  let requests=0,ready=false
  const records=[{type:'CNAME',value:f.e.LEASE_TARGET,fqdn:f.e.LEASE_HOST,resource_id:f.e.SITEY_ID,status:'active',expires_at:f.e.LEASE_EXPIRY}]
  m.listings=async()=>records
  m.pages=async()=>true
  m.verifyDomain=async()=>ready
  assert.equal(await m.rotate(),'cf')
  await m.store('cf',crypto.randomUUID())
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url,'https://sitey.my/api/v1/subdomains')
    assert.equal(options.headers.Authorization,'Bearer '+f.e.SITEY_OWNER)
    const r=JSON.parse(options.body)
    requests++
    records.push({...r,status:'active',resource_id:'new',expires_at:new Date(Date.now()+day*30).toISOString()})
    return Response.json({success:true,data:records.at(-1)})
  })
  assert.equal(await m.rotate(),'waiting')
  assert.equal(m.s.host,f.e.LEASE_HOST)
  const next=m.s.next.host
  assert.equal(await m.rotate(),'waiting')
  ready=true
  assert.equal(await m.rotate(),'rotated')
  assert.equal(m.s.host,next);assert.equal(requests,1)
  m.listings=async()=>[...records,{},{},{}]
  assert.equal(await m.rotate(),'quota');assert.equal(requests,1)
})
test('a marked paid or changed record cannot trigger a renewal, watch mode is read only',async()=>{
  const f=domainFixture(),m=f.manager()
  m.s.expires=Date.now()+day
  m.s.vault.profile='mock'
  m.health=async()=>true
  m.rotate=m.runWeb=async()=>{throw Error('unexpected')}
  m.lookup=async()=>{m.s.mismatch=true;return 'changed'}
  await m.tick();assert.equal(m.s.status,'changed');assert(!m.s.autoStatus)
  m.lookup=async()=>{m.s.mismatch=false;return 'ok'}
  m.s.mode='watch';await m.tick();assert.equal(m.s.status,'pause');assert(!m.s.autoStatus)
  m.s.clicked=Date.now();m.observe(m.s.expires+300);assert(m.s.clicked&&!m.s.lastSuccess)
  m.observe(m.s.expires+day*30);assert(!m.s.clicked&&m.s.lastSuccess)
})
test('retirement is opt-in and protects the imported name, changed records and fresh records',async t=>{
  const f=domainFixture(),m=f.manager(),s=m.s,now=Date.now()
  await m.store('cf',crypto.randomUUID())
  const item={host:'nano-0123456789ab.sitey.my',id:'auto',ownPages:true,retired:now-day*4,expires:now-day*3}
  Object.assign(s,{host:'nano-cafe01234567.sitey.my',id:'new',generated:true,primaryAt:now,retired:[item]})
  const actions=[]
  t.mock.method(globalThis,'fetch',async(u,opts)=>{
    assert.equal(opts.method,'DELETE')
    actions.push(u)
    return Response.json({success:true})
  })
  let found=true
  m.pages=async()=>{if(found){found=false;return 'active'}return 'absent'}
  const row={type:'CNAME',value:f.e.LEASE_TARGET,status:'active',fqdn:item.host,resource_id:item.id,expires_at:new Date(item.expires).toISOString()}
  const current={...row,fqdn:s.host,resource_id:s.id,expires_at:new Date(s.expires).toISOString()}
  m.listings=async()=>[row,current]
  await m.recycle();assert.equal(actions.length,0)
  s.cleanup=true
  for(const r of [{...item,host:f.e.LEASE_HOST},{...item,id:f.e.SITEY_ID},{...item,retired:now},{...item,ownPages:false}]){
    s.retired=[r];await m.recycle();assert.equal(actions.length,0)
  }
  s.retired=[item]
  m.listings=async()=>[{...row,value:'other.org'},current];await m.recycle();assert.equal(actions.length,0)
  m.listings=async()=>[row];await m.recycle();assert.equal(actions.length,0)
  m.listings=async()=>[{...row,status:'expired'},current];await m.recycle()
  assert.equal(s.retired.length,0)
  assert.equal(actions.length,2);assert(actions[0].endsWith('/domains/'+item.host))
  assert.equal(actions[1],'https://sitey.my/api/v1/subdomains/nano-0123456789ab/sitey.my')
})
test('signed discovery is bound to the request nonce and hostname',async()=>{
  const f=domainFixture()
  const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
  f.e.DIRECTORY_SIGNING_KEY=JSON.stringify(await crypto.subtle.exportKey('jwk',pair.privateKey))
  assert.equal((await worker.fetch(new Request(host+'/entry.json'),f.e)).status,400)
  const nonce='3'.repeat(32)
  const r=await worker.fetch(new Request(host+'/entry.json?nonce='+nonce),f.e)
  assert.equal(r.headers.get('Access-Control-Allow-Origin'),'*')
  const {payload,signature}=await r.json()
  const body=JSON.parse(payload)
  assert.equal(body.nonce,nonce);assert.equal(body.host,new URL(host).hostname)
  assert.equal(body.preferred,f.e.LEASE_TARGET)
  const valid=async text=>crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},pair.publicKey,Buffer.from(signature,'hex'),new TextEncoder().encode(text))
  assert(await valid(payload));assert(!await valid(payload.replace(nonce,'4'.repeat(32))))
})
test('signed-in renewal submits once, remains pending, then requires newer provider expiry',async()=>{
  const f=domainFixture(),m=f.manager(),s=m.s
  const cookie={name:'session',value:crypto.randomUUID(),domain:'sitey.my',path:'/',secure:true,httpOnly:true,expires:-1}
  let count=0,accepted=0,confirm
  s.expires=Date.now()+day
  const page={
    url:()=> 'https://sitey.my/dashboard', goto:async()=>{},reload:async()=>{},cookies:async()=>[cookie],
    setCookie:async v=>assert.equal(v.value,cookie.value),setDefaultTimeout:()=>{},waitForSelector:async()=>{},
    on:(name,fn)=>{assert.equal(name,'dialog');confirm=fn},
    async evaluate(_fn,arg){
      if(arg.inspect)return null
      if(!arg.tap)return {renew:true}
      count++
      await confirm({type:()=> 'confirm',message:()=> 'Renew '+s.host+' for a month?',accept:async()=>{accepted++},dismiss:async()=>assert.fail()})
      return {clicked:true}
    }
  }
  await m.profile(page)
  f.site.connectLeaseBrowser=async()=>({newPage:async()=>page,disconnect:async()=>{}})
  m.lookup=async()=> 'network'
  assert.equal(await m.runWeb(true),'confirming')
  assert.equal(await m.runWeb(true),'hold')
  assert.equal(accepted,1);assert.equal(count,1);assert(!s.lastSuccess)
  m.observe(s.expires+30*day)
  assert(s.lastSuccess&&!s.clicked);assert.equal(f.live.size,0)
})

test('scheduled rotation uses only the private service, switches after proof and reuses the pending alias',async t=>{
  const f=domainFixture(),m=f.manager(),s=m.s,e=f.e
  s.mode='rotate';s.expires=Date.now()+6*day
  const rows=[{fqdn:s.host,resource_id:s.id,expires_at:new Date(s.expires).toISOString(),type:'CNAME',status:'active',value:e.LEASE_TARGET}]
  const sentinel=crypto.randomUUID(),ops=[]
  let n=0,ready=false
  e.ROTATION={async fetch(url,{body}){
    assert.equal(url,'https://domain.internal/action')
    const {op,host}=JSON.parse(body)
    assert(!body.includes(e.SITEY_OWNER))
    if(op!=='info')assert.match(host,/^nano-[a-f0-9]{12}\.sitey\.my$/)
    ops.push(op)
    return Response.json({ok:true,offline:true,narrow:true,touched:Date.now(),managed:op==='attach'||ready,state:op==='read'?(ready?'active':'absent'):'pending',ignored:sentinel})
  }}
  t.mock.method(globalThis,'fetch',async(u,o)=>{
    if(u==='https://sitey.my/api/v1/subdomains'){
      assert.equal(o.headers.Authorization,'Bearer '+e.SITEY_OWNER)
      if(o.method==='GET')return Response.json({success:true,data:{subdomains:rows}})
      const input=JSON.parse(o.body)
      const current={...input,status:'active',resource_id:'issued',expires_at:new Date(Date.now()+30*day).toISOString()}
      rows.push(current);n++
      return Response.json({success:true,data:{resource_id:current.resource_id}})
    }
    const req=new URL(u),nonce=req.searchParams.get('nonce')
    assert.equal(req.pathname,'/healthz')
    return Response.json({app:'NanoWeb Workers',nonce,proof:await leaseProof(e,req.hostname,nonce)})
  })
  await m.tick(true)
  assert.equal(s.host,e.LEASE_HOST);assert.equal(s.autoStatus,'waiting');assert.equal(n,1)
  const pending=s.next.host
  assert(s.next.createdPages);assert(s.offline&&s.narrow&&s.gateReady&&s.cronAt)
  assert.equal(ops.filter(x=>x==='attach').length,1)
  await assert.rejects(m.pages('arbitrary.example',true))
  ready=true
  const follow=f.manager()
  await follow.tick(true)
  assert.equal(follow.s.host,pending);assert.equal(follow.s.autoStatus,'rotated')
  assert(follow.s.ownPages);assert.equal(follow.s.rotations,1);assert.equal(n,1)
  assert.equal(follow.s.previous.host,e.LEASE_HOST)
  assert(!JSON.stringify(follow.status('test')).includes(sentinel))
  assert(!JSON.stringify(follow.status('test')).includes(e.SITEY_OWNER))
  await follow.tick(true)
  assert.equal(n,1);assert.equal(follow.s.next,null)
})
test('offline authorization failure pauses reservation, and a failed proof cannot switch addresses',async()=>{
  const f=domainFixture(),m=f.manager(),s=m.s
  s.mode='rotate';s.expires=Date.now()+day
  f.e.ROTATION={fetch:async()=>Response.json({error:'grant'},{status:503})}
  m.lookup=async()=>'ok';m.health=async()=>true
  await m.tick(true)
  assert(!s.gateReady&&!s.next);assert.equal(s.gateError,'grant');assert.equal(s.autoStatus,'cfError')
  const next='nano-123456789abc.sitey.my'
  s.next={host:next,created:Date.now(),source:s.host,id:'pending'}
  f.e.ROTATION={fetch:async()=>Response.json({ok:true,offline:true,state:'active',managed:true})}
  m.listings=async()=>[{resource_id:'pending',fqdn:next,type:'CNAME',value:f.e.LEASE_TARGET,status:'active',expires_at:f.e.LEASE_EXPIRY}]
  m.health=async h=>h!==next
  await m.tick(true)
  assert.equal(s.autoStatus,'waiting');assert.equal(s.next.host,next)
  assert.equal(s.host,f.e.LEASE_HOST);assert.equal(s.rotations,0)
})
