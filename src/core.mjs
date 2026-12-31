// User errors are the only errors exposed to the client. Browser Run errors
// can contain target URLs, so they must never be logged or echoed verbatim.
export class Problem extends Error {
  constructor(status,message) { super(message); this.status=status }
}
export function insist(condition,status,message) {
  if (!condition) throw new Problem(status,message)
}
export function address(value) {
  insist(typeof value==='string' && value.trim() && value.length<=2048 &&
    !/[\u0000-\u001f\\\s]/u.test(value.trim()),400,'请输入有效的公网网址')
  let url
  const input=value.trim()
  try { url=new URL(/^[a-z][a-z0-9+.-]*:/i.test(input)?input:'https://'+input) }
  catch { throw new Problem(400,'网址格式有误') }
  const h=url.hostname.toLowerCase().replace(/\.+$/,'')
  insist(['https:','http:'].includes(url.protocol) && !url.username && !url.password && !url.port &&
    h.length<=253 && h.includes('.') && h.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x)) &&
    !/(^|\.)(?:local|localhost|internal|home|lan|test|invalid|arpa|onion|example|corp|localdomain|[0-9]+)$/i.test(h),
    400,'仅支持标准端口的 HTTP(S) 公网域名，请移除凭据、IP 地址或特殊端口')
  url.hostname=h
  return url.href
}
export const standard={
  title:'NanoWeb', caption:'打开一个独立的云端浏览器，或只取回当前页面。', notice:'',
  links:[{name:'维基百科',url:'https://zh.wikipedia.org/'},{name:'YouTube',url:'https://www.youtube.com/'},{name:'GitHub',url:'https://github.com/'}],
  seconds:120
}
export function cleanSettings(b) {
  const field=(x,n,min=0)=>{
    insist(typeof x==='string' && x.trim().length>=min && x.length<=n,400,'文字长度不符合要求')
    return x.trim()
  }
  insist(b && Array.isArray(b.links) && b.links.length<=8 && [60,120,180,300].includes(b.seconds),400,'最多 8 个快捷入口，请选择有效的时限')
  return {title:field(b.title,34,1),caption:field(b.caption,100),notice:field(b.notice,200),
    links:b.links.map(l=>({name:field(l?.name,18,1),url:address(l?.url)})),seconds:b.seconds}
}
export const newKey=()=>crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','')
export async function digest(s) {
  const buf=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))
  return Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,'0')).join('')
}
export function equal(a,b) {
  if(typeof a!=='string' || typeof b!=='string' || a.length!==b.length) return false
  let diff=0
  for(let i=0;i<a.length;i++) diff|=a.charCodeAt(i)^b.charCodeAt(i)
  return diff===0
}
export async function verifier(proof) {
  insist(typeof proof==='string' && /^[0-9a-f]{64}$/.test(proof),400,'口令校验失败')
  return digest('nanoweb/1|'+proof)
}
export function mapFailure(e) {
  if(e instanceof Problem) return e
  if(e?.status===429 || /429|rate limit|quota|browser time/i.test(String(e)))
    return new Problem(429,'Cloudflare 使用额度或创建频率受限，请稍后再试或检查账户用量')
  return new Problem(502,'云端请求失败，请检查绑定、账户额度和目标站点')
}
export async function getLink(br,id,target) {
  const {devtoolsFrontendUrl}=await br.getLiveView(id,{mode:'full',targetId:target,expiresInMs:60000})
  const url=new URL(devtoolsFrontendUrl)
  insist(url.origin==='https://live.browser.run' && !url.username && !url.password &&
    url.pathname==='/ui/view' && url.searchParams.has('wss'),502,'Cloudflare 返回了无法验证的实时入口')
  return url.href
}
// NanoWeb site controls. Accept only switches. Never accept script, CSS, feeds,
// regular expressions or browser commands from a client.
const baseHosts = new Set(('doubleclick.net googlesyndication.com googleadservices.com adservice.google.com '+
  'googletagservices.com amazon-adsystem.com adsrvr.org adform.net adnxs.com adroll.com taboola.com '+
  'outbrain.com pubmatic.com scorecardresearch.com rubiconproject.com criteo.com criteo.net openx.net '+
  'ads-twitter.com adfox.ru advertising.com quantserve.com google-analytics.com analytics.google.com '+
  'hotjar.com clarity.ms bat.bing.com static.ads-twitter.com ads.linkedin.com cpro.baidu.com pos.baidu.com '+
  'hm.baidu.com tanx.com mmstat.com gdt.qq.com').split(' '))
const baseRules={deny:baseHosts,except:new Set(),updated:0}
const shieldDay=86400000
const cosmetic='.adsbygoogle,ins[data-ad-slot],iframe[src*="doubleclick.net/"],[id^="div-gpt-ad-"],.ad-banner,.ad-slot,.ad-container,[data-ad-unit],ytd-ad-slot-renderer,ytd-in-feed-ad-layout-renderer,ytd-promoted-sparkles-web-renderer'
const darkPage='html{background:#fff!important;filter:invert(1) hue-rotate(180deg)!important}img,video,canvas,iframe,svg image,[style*="background-image"]{filter:invert(1) hue-rotate(180deg)!important}'
const validHost=h=>h.length<=253&&/^(?:[a-z0-9-]{1,63}\.)+[a-z]{2,63}$/.test(h)
function compileRules(lines,updated){
  const deny=new Set(baseHosts),except=new Set()
  for(let h of lines){
    const allowed=h.startsWith('@@')
    if(allowed)h=h.slice(2)
    if(validHost(h))(allowed?except:deny).add(h)
  }
  return {deny,except,updated}
}
async function fetchDomains(name,mirror=false){
  const base=mirror?'https://easylist-downloads.adblockplus.org/':'https://easylist.to/easylist/'
  const res=await fetch(base+name+'.txt',{
    redirect:'manual',signal:AbortSignal.timeout(14000),headers:{Accept:'text/plain'}
  })
  if(!res.ok||!res.body)throw Error('HTTP-'+res.status)
  const r=res.body.getReader(),decoder=new TextDecoder()
  let size=0,txt=''
  for(;;){
    const {value,done}=await r.read()
    if(done)break
    if((size+=value.byteLength)>6000000){await r.cancel();throw Error('Oversize list')}
    txt+=decoder.decode(value,{stream:true})
  }
  txt+=decoder.decode()
  if(!/^\[Adblock Plus [\d.]+\]/.test(txt)||!txt.slice(0,800).toLowerCase().includes('! title: '+name))throw Error('Invalid list')
  const out=[]
  for(const m of txt.matchAll(/^(@@)?\|\|([a-z0-9.-]+)\^\r?$/gm)){
    if(validHost(m[2]))out.push((m[1]||'')+m[2])
    if(out.length>120000)throw Error('Too many domains')
  }
  if(out.length<500)throw Error('Incomplete list')
  return out
}
async function updateDomains(site){
  const get=name=>fetchDomains(name).catch(()=>fetchDomains(name,true))
  const [data,privacy]=await Promise.all([get('easylist'),get('easyprivacy')])
  for(const h of privacy)data.push(h)
  const packed=data.join('\n'),updated=Date.now()
  if(packed.length>3200000||data.length>180000)throw Error('List too large')
  const next=compileRules(data,updated)
  site.domainStatus='storage'
  site.ctx.storage.transactionSync(()=>{
    site.exec('DELETE FROM shield_domains')
    for(let offset=0;offset<packed.length;offset+=256000)
      site.exec('INSERT INTO shield_domains VALUES(?,?,?)',offset,updated,packed.slice(offset,offset+256000))
  })
  site.domainCache=next
  site.domainStatus='ok'
}
function currentDomains(site){
  if(!site?.ctx||!site.ctx.storage.transactionSync){
    if(site)site.domainStatus='storage'
    return baseRules
  }
  try{
    if(!site.domainCache){
      site.exec('CREATE TABLE IF NOT EXISTS shield_domains (part INTEGER PRIMARY KEY, updated INTEGER, data TEXT)')
      const rows=site.exec('SELECT updated,data FROM shield_domains ORDER BY part').toArray()
      site.domainCache=rows.length?compileRules(rows.map(r=>r.data).join('').split('\n'),rows[0].updated):baseRules
    }
    if(!site.updatingDomains&&Date.now()>(site.retryDomains||0)&&Date.now()-site.domainCache.updated>4*shieldDay){
      site.retryDomains=Date.now()+3600000
      site.domainStatus='updating'
      site.updatingDomains=updateDomains(site).catch(e=>{
        if(site.domainStatus==='storage')return
        const cause=String(e?.message||'')
        site.domainStatus=/^HTTP-[0-9]{3}$/.test(cause)?cause:
          /list|domain/i.test(cause)?'format':e?.name==='TimeoutError'?'timeout':'source'
      }).finally(()=>{site.updatingDomains=null})
      site.ctx.waitUntil?.(site.updatingDomains)
    }
    return site.domainCache
  }catch{site.domainStatus='storage';return site.domainCache||baseRules}
}
export async function shieldStatus(site){
  currentDomains(site)
  if(site.updatingDomains)await site.updatingDomains
  const rules=site.domainCache||baseRules
  return {count:rules.deny.size,updated:rules.updated,status:site.domainStatus||(rules.updated?'ok':'builtin')}
}
function shieldOptions(site,input,url){
  if(!input||typeof input!=='object'||Array.isArray(input))return null
  const ads=input.ads===true,pop=input.pop===true,save=input.save===true,dark=input.dark===true,pick=input.pick===true
  if(!ads&&!pop&&!save&&!dark&&!pick)return null
  const lists=ads&&input.auto!==false?currentDomains(site):baseRules
  return {ads,pop,save,dark,pick,lists,host:new URL(url).hostname,blocked:0}
}
function domainHit(lists,h){
  let hit=false
  for(;h.includes('.');h=h.slice(h.indexOf('.')+1)){
    if(lists.except.has(h))return false
    if(lists.deny.has(h))hit=true
  }
  return hit
}
function pageCSS(opt){
  return (opt.ads?cosmetic+'{display:none!important}':'')+(opt.dark?darkPage:'')
}
// Browser Run Quick Actions only accept small arrays of regular expressions.
// Include common networks and subscription entries specific to this site.
function quickShield(opt,image){
  const x={}
  if(!opt)return x
  if(opt.save)x.rejectResourceTypes=['image','media','font']
  if(opt.ads){
    const compact=new Set(baseHosts)
    let h=opt.host
    for(let depth=0;depth<4&&h.includes('.');depth++,h=h.slice(h.indexOf('.')+1)){
      for(const k of ['ads','ad','adserver','track','tracking','analytics','smetrics','stats','metrics','events','pixel','telemetry','beacon','marketing']){
        const domain=k+'.'+h
        if(opt.lists.deny.has(domain))compact.add(domain)
      }
    }
    const parts=[...compact].filter(host=>opt.host!==host&&!opt.host.endsWith('.'+host)&&!opt.lists.except.has(host)).map(h=>h.replaceAll('.','\\.'))
    if(parts.length)x.rejectRequestPattern=['^https?://(?:[a-z0-9-]+\\.)*(?:'+parts.join('|')+')(?::[0-9]+)?(?:/|$)']
    if(!image)x.addScriptTag=[{content:'document.querySelectorAll('+JSON.stringify(cosmetic)+').forEach(e=>e.remove())'}]
  }
  if(image&&(opt.ads||opt.dark))x.addStyleTag=[{content:pageCSS(opt)}]
  return x
}
function liveScript(opt){
  // The only dynamic part comprises the validated flags and our own stylesheet.
  const flags=JSON.stringify({pop:opt.pop,pick:opt.pick,css:pageCSS(opt)})
  return '(()=>{const flags='+flags+';'+String.raw`
    if(flags.pop){
      const open=window.open
      let activeUntil=0
      for(const event of ['pointerdown','keydown','click'])addEventListener(event,e=>{
        if(e.isTrusted)activeUntil=Date.now()+1200
      },true)
      window.open=function(...args){return Date.now()<activeUntil?Reflect.apply(open,window,args):null}
      addEventListener('click',e=>{
        if(!e.isTrusted&&Date.now()>activeUntil&&e.target?.closest?.('a[target],area[target]')){
          e.preventDefault();e.stopImmediatePropagation()
        }
      },true)
      window.navigation?.addEventListener('navigate',e=>{
        if(e.cancelable&&!e.userInitiated&&!e.hashChange&&e.navigationType!=='traverse'&&Date.now()>activeUntil){
          const dest=new URL(e.destination.url)
          if(/^https?:$/.test(dest.protocol)&&dest.hostname!==location.hostname)e.preventDefault()
        }
      })
    }
    if(window!==top)return
    addEventListener('DOMContentLoaded',()=>{
      if(flags.css){
        const style=document.createElement('style')
        style.textContent=flags.css
        ;(document.head||document.documentElement).append(style)
      }
      if(!flags.pick||!document.body)return
      const root=document.createElement('div')
      root.style.cssText='position:fixed;right:12px;bottom:14px;z-index:2147483647;display:block'
      const box=root.attachShadow({mode:'closed'}),history=[]
      const make=(title,fn)=>{
        const b=document.createElement('button')
        b.type='button';b.style.cssText='padding:7px 10px;font:14px/1.5 system-ui;border:1px solid #d9dee5;border-radius:4px;color:#174cdc;background:white;cursor:pointer'
        b.textContent=title;b.onclick=fn;box.append(b);return b
      }
      let armed=false,over
      const clear=()=>{if(over){over.el.style.outline=over.before;over=null}}
      function toggle(){clear();armed=!armed;pick.textContent=armed?'取消点选':'点选隐藏'}
      const pick=make('点选隐藏',toggle)
      const undo=make('撤销',()=>{
        const r=history.pop()
        if(r)r.el.style.setProperty('display',r.display,r.priority)
        undo.hidden=!history.length
      })
      undo.hidden=true
      const valid=e=>e.target&&e.target!==root&&e.target!==document.body&&e.target!==document.documentElement&&e.target.style
      addEventListener('pointermove',e=>{
        if(!armed)return
        clear()
        if(!valid(e))return
        over={el:e.target,before:e.target.style.outline};e.target.style.outline='2px solid #174cdc'
      },true)
      addEventListener('keydown',e=>{if(armed&&e.key==='Escape')toggle()},true)
      addEventListener('click',e=>{
        if(!armed||!e.isTrusted||!valid(e))return
        e.preventDefault();e.stopImmediatePropagation()
        const el=e.target
        history.push({el,display:el.style.display,priority:el.style.getPropertyPriority('display')})
        if(history.length>40)history.shift()
        el.style.setProperty('display','none','important');undo.hidden=false;toggle()
      },true)
      document.body.append(root)
    },{once:true})
  })()`
}
async function shieldTab(site,sid,url,opt){
  const browser=await site.connectLeaseBrowser(sid)
  try{
    const page=await browser.newPage()
    await page.evaluateOnNewDocument(liveScript(opt))
    const intercept=opt.ads||opt.save
    if(intercept){
      page.on('request',req=>{
        if(req.isInterceptResolutionHandled())return
        let block=false
        try{
          const resource=req.resourceType(),u=new URL(req.url()),h=u.hostname.replace(/\.+$/,'')
          const main=req.isNavigationRequest()&&req.frame()===page.mainFrame()
          block=!main&&((opt.save&&['image','media','font'].includes(resource))||
            (opt.ads&&h!==opt.host&&domainHit(opt.lists,h)))
        }catch{}
        if(block)opt.blocked++
        ;(block?req.abort('blockedbyclient'):req.continue()).catch(()=>{})
      })
      await page.setRequestInterception(true)
    }
    try{
      await page.goto(url,{waitUntil:'domcontentloaded',timeout:14000})
      if(intercept)await page.waitForNetworkIdle({idleTime:350,timeout:1700}).catch(()=>{})
    }finally{
      if(intercept)await page.setRequestInterception(false)
    }
    // Release the SDK connection before the user takes control in Live View.
    const id=page.target()._targetId
    insist(id,502,'无法连接防护标签页')
    return {id}
  }finally{await Promise.resolve(browser.disconnect()).catch(()=>{})}
}

export async function startBrowser(br,url,created,site,input) {
  const {sessionId}=await br.acquire({keepAlive:60000,recording:false})
  insist(sessionId,502,'云端会话创建失败')
  created(sessionId)
  const opt=shieldOptions(site,input,url)
  if(opt&&!site?.connectLeaseBrowser)throw new Problem(503,'实时防护需要使用完整的云端部署')
  const target=opt?await shieldTab(site,sessionId,url,opt):await br.devtools.newTarget(sessionId,url)
  insist(target?.id,502,'浏览器标签页未能创建')
  await br.devtools.activateTarget(sessionId,target.id)
  return {link:await getLink(br,sessionId,target.id),target:target.id,
    ...(opt?{shield:{blocked:opt.blocked,updated:opt.lists.updated}}:{})}
}
export async function quick(br,mode,url,site,input) {
  const image=mode==='shot'
  const resp=await br.quickAction(image?'screenshot':'markdown',{
    ...quickShield(shieldOptions(site,input,url),image),
    url, gotoOptions:{waitUntil:'domcontentloaded',timeout:14000},cacheTTL:0,
    ...(image?{viewport:{width:1280,height:850,deviceScaleFactor:1},
      screenshotOptions:{type:'jpeg',quality:82,fullPage:false}}:{})
  })
  if(!resp.ok) throw new Problem(resp.status===429?429:502,resp.status===429?'请求过快或额度不足，请稍后再试':'未能读取目标网页')
  if(image) {
    insist(resp.headers.get('content-type')?.startsWith('image/jpeg'),502,'云端没有返回 JPEG 图片')
    return new Response(resp.body,{headers:{'Content-Type':'image/jpeg'}})
  }
  const result=(await resp.json()).result
  insist(typeof result==='string',502,'无法提取页面正文')
  return Response.json({text:result.slice(0,160000),truncated:result.length>160000})
}
