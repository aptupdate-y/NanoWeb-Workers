import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { startBrowser,quick } from '../src/core.mjs'

const url='https://example.org/'
const options={ads:true,pop:true,save:true,dark:true,pick:true}
function cloud(){
  const log={actions:[],scripts:[],blocked:[],allowed:[]}
  const br={
    async acquire(){return {sessionId:'s'}},
    async getLiveView(){return {devtoolsFrontendUrl:'https://live.browser.run/ui/view?wss=test'}},
    devtools:{async newTarget(){return {id:'raw'}},async activateTarget(){}},
    async quickAction(mode,opts){
      log.actions.push(opts)
      if(mode==='markdown')return Response.json({result:'Article'})
      return new Response(new Uint8Array([255,216,255,217]),{headers:{'Content-Type':'image/jpeg'}})
    }
  }
  const page={
    async evaluateOnNewDocument(script){log.scripts.push(script)},
    on(name,fn){assert.equal(name,'request');this.intercept=fn},
    async setRequestInterception(v){log.intercept=v},
    mainFrame:()=>page, target:()=>({_targetId:'shielded'}),
    async waitForNetworkIdle(){},
    async goto(){
      for(const [host,type] of [
        ['example.org','document'],['ad.doubleclick.net','script'],['cdn.example.org','image'],
        ['doubleclick.net.example.org','script'],['notdoubleclick.net','script'],
        ['from-list.example.org','script'],['safe.from-list.example.org','script']
      ]){
        this.intercept({
          url:()=>'https://'+host+'/',resourceType:()=>type,frame:()=>page,
          isInterceptResolutionHandled:()=>false,isNavigationRequest:()=>type==='document',
          async abort(){log.blocked.push(host)},async continue(){log.allowed.push(host)}
        })
      }
    }
  }
  const site={async connectLeaseBrowser(sid){
    assert.equal(sid,'s')
    return {async newPage(){return page},disconnect(){log.disconnected=true}}
  }}
  return {br,site,log,page}
}

test('Quick Actions use bounded patterns and ignore caller script and CSS',async()=>{
  const {br,site,log}=cloud()
  const input={...options,script:'evil-123',css:'evil-123',domains:['evil-123.org']}
  await quick(br,'shot',url,site,input)
  await quick(br,'read',url,site,input)
  await quick(br,'shot',url,site,{ads:'yes',save:1})
  const [shot,read,bare]=log.actions
  assert(!JSON.stringify(log).includes('evil-123'))
  const pattern=new RegExp(shot.rejectRequestPattern[0])
  assert(pattern.test('https://ad.doubleclick.net/foo'))
  for(const allowed of ['https://notdoubleclick.net/','https://doubleclick.net.example.org/','https://example.org/?q=doubleclick.net/'])assert(!pattern.test(allowed))
  assert.match(shot.addStyleTag[0].content,/invert/)
  assert.deepEqual(read.rejectResourceTypes,['image','media','font'])
  assert(!read.addStyleTag&&read.addScriptTag&&!bare.rejectResourceTypes&&!bare.rejectRequestPattern)
})
test('Live View blocks before handoff and releases browser control on success or error',async()=>{
  const {site,br,log,page}=cloud()
  const {target,shield}=await startBrowser(br,url,()=>{},site,options)
  assert.equal(target,'shielded')
  assert.equal(shield.blocked,2)
  assert.deepEqual(log.blocked,['ad.doubleclick.net','cdn.example.org'])
  assert(log.disconnected&&!log.intercept)
  assert.match(log.scripts[0],/pointermove/)
  log.disconnected=false
  page.goto=async()=>{throw Error('navigation failed')}
  await assert.rejects(()=>startBrowser(br,url,()=>{},site,options))
  assert(log.disconnected&&!log.intercept)
  assert.equal((await startBrowser(br,url,()=>{},site,{})).target,'raw')
})
test('Only fixed feeds are read, exceptions win and a failed refresh retains the local copy',async t=>{
  const {site,br,log}=cloud()
  const db=new DatabaseSync(':memory:'),jobs=[]
  t.after(()=>db.close())
  site.ctx={waitUntil(task){jobs.push(task)},storage:{transactionSync(fn){fn()}}}
  site.exec=(sql,...args)=>{const rows=db.prepare(sql).all(...args);return {toArray:()=>rows}}
  const asked=[]
  t.mock.method(globalThis,'fetch',async source=>{
    asked.push(source)
    const name=source.split('/').pop().split('.')[0]
    const entries=Array.from({length:600},(_,i)=>'||ads'+i+'.example.org^')
    return new Response(['[Adblock Plus 2.0]','! Title: '+name,'||from-list.example.org^','@@||safe.from-list.example.org^',...entries].join('\n'))
  })
  await quick(br,'shot',url,site,{ads:true,auto:false})
  assert.equal(asked.length,0)
  await quick(br,'shot',url,site,options)
  await Promise.all(jobs)
  assert.deepEqual(asked,['https://easylist.to/easylist/easylist.txt','https://easylist.to/easylist/easyprivacy.txt'])
  const stamp=site.domainCache.updated
  assert(stamp>0)
  site.domainCache=null
  await startBrowser(br,url,()=>{},site,options)
  assert(log.blocked.includes('from-list.example.org')&&log.allowed.includes('safe.from-list.example.org'))
  assert.equal(asked.length,2)
  site.retryDomains=0
  site.domainCache.updated=1
  globalThis.fetch.mock.mockImplementation(async()=>new Response('<html>wrong format</html>'))
  await quick(br,'shot',url,site,options)
  await Promise.all(jobs)
  assert(site.domainCache.deny.has('from-list.example.org'))
  assert.equal(db.prepare('SELECT updated FROM shield_domains').get().updated,stamp)
})

test('workerd: rule downloads and SQLite cache work with the production compatibility date',{timeout:35000},async()=>{
  const code=crypto.randomUUID()
  const mf=new Miniflare(convertV4MiniflareOptions({cf:false,host:'127.0.0.1',workers:[
    {name:'backup',modules:true,scriptPath:'scripts/_worker.js',compatibilityDate:'2026-12-01',serviceBindings:{NANO:'nano'}},
    {name:'nano',modules:true,scriptPath:'dist/worker.js',compatibilityDate:'2026-12-01',bindings:{SETUP_KEY:code},
      durableObjects:{SITE:{className:'NanoSite',useSQLite:true}},
      outboundService:async req=>{
        const name=new URL(req.url).pathname.split('/').pop().split('.')[0]
        const rows=Array.from({length:600},(_,i)=>'||track'+i+'.'+name+'.example.org^')
        return new Response(['[Adblock Plus 2.0]','! Title: '+name,...rows].join('\n'))
      }}
  ]}))
  const origin='https://demo-nano.pages.dev'
  async function go(path,body,cookie='',o=origin){
    return mf.dispatchFetch(origin+path,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
      headers:{Origin:o,'Content-Type':'application/json',Cookie:cookie}})
  }
  try{
    await mf.ready
    const admin='a'.repeat(64),viewer='b'.repeat(64)
    assert.equal((await (await go('/healthz?nonce=bbb')).json()).nonce,'bbb')
    assert.equal((await go('/api/setup',{admin,viewer,code})).status,200)
    const r=await go('/api/login',{proof:viewer})
    assert.equal(r.status,200)
    const cookie=r.headers.get('set-cookie').split(';')[0]
    assert.equal((await (await go('/api/state',null,cookie)).json()).role,'viewer')
    assert.equal((await go('/api/filters',{})).status,401)
    const result=await (await go('/api/filters',{},cookie)).json()
    assert(result.count>=1200&&result.updated>0&&result.status==='ok')
    assert.deepEqual(result,await (await go('/api/filters',{},cookie)).json())
    assert.equal((await go('/api/logout',{},cookie)).status,200)
    assert.equal((await (await go('/api/state',null,cookie)).json()).role,null)
  }finally{await mf.dispose()}
})
