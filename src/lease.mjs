// One manager runs in the existing singleton SQLite Durable Object. No bearer
// credential, browser identifier or upstream response is returned in status.
const leaseDay=86400000, leaseStart='https://sitey.my/dashboard'
const leaseApi='https://sitey.my/api/v1/subdomains'
const leaseCodec=new TextEncoder()
const leaseWait=ms=>new Promise(done=>setTimeout(done,ms))
const leaseURL=x=>'https://'+x
const siteyName=x=>/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.sitey\.my$/.test(x)
const leaseHex=b=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,'0')).join('')
const leaseBytes=s=>new Uint8Array(s.match(/../g).map(x=>parseInt(x,16)))
export function leaseHost(value) {
  const h=String(value||'').trim().toLowerCase().replace(/\.$/,'')
  insist(/^[a-z0-9.-]+$/.test(h)&&address(h)===leaseURL(h)+'/'&&
    !/(^|\.)(sitey\.my|pages\.dev|workers\.dev|cloudflare\.com)$/.test(h),400,'请填自己控制的完整域名，不含协议、端口或路径')
  return h
}
export function leasePlan(mode,expires,now=Date.now()){
  const left=expires-now
  return {due:left>0&&left<=7*leaseDay,expired:left<=0,
    renew:['auto','renew'].includes(mode)&&left>0&&left<=7*leaseDay,
    rotate:mode==='rotate'&&left<=7*leaseDay||mode==='auto'&&left<=3*leaseDay}
}
export function leaseRecord(row,host,target,id) {
  const actual=row?.fqdn||[row?.subdomain,row?.domain].join('.')
  const expiry=Date.parse(row?.expires_at)
  return actual===host&&row?.type==='CNAME'&&row.value?.replace(/\.$/,'')===target&&
    row.status==='active'&&(!id||row.resource_id===id)&&Number.isFinite(expiry)?expiry:0
}
export async function leaseProof(env,host,nonce){
  const key=await crypto.subtle.importKey('raw',leaseBytes(env.LEASE_KEY),{name:'HMAC',hash:'SHA-256'},false,['sign'])
  return leaseHex(await crypto.subtle.sign('HMAC',key,leaseCodec.encode('NanoWeb host v1\n'+host+'\n'+nonce)))
}
async function leaseVault(env,field,value,decrypt=false) {
  const key=await crypto.subtle.importKey('raw',leaseBytes(env.LEASE_KEY),'AES-GCM',false,['encrypt','decrypt'])
  const iv=decrypt?leaseBytes(value.iv):crypto.getRandomValues(new Uint8Array(12))
  const opts={name:'AES-GCM',iv,additionalData:leaseCodec.encode(env.LEASE_TARGET+'|'+field)}
  if(decrypt)return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt(opts,key,leaseBytes(value.body))))
  return {iv:leaseHex(iv),body:leaseHex(await crypto.subtle.encrypt(opts,key,leaseCodec.encode(JSON.stringify(value))))}
}
function leaseErrorCode(e) {
  const t=String(e)
  for(const pattern of [/cache/i,/abort|timeout/i,/not a function/i,/not implemented/i,/unsupported/i,/disconnect/i,/not found/i,/invalid session/i,/internal error/i,/websocket/i,/refused/i,/certificate/i,/protocol error/i,/network connection lost/i,/fetch failed/i,/redirect/i,/closed/i,/quota/i,/forbidden/i,/loop/i,/too many/i,/limit/i,/invalid url/i,/recursive/i,/not allowed/i,/exception/i,/socket/i,/cannot read properties/i]){
    if(pattern.test(t))return pattern.source
  }
  return e instanceof TypeError?'type':e instanceof SyntaxError?'json':'other'
}
async function leaseHttp(url,bearer,body,method=body?'POST':'GET'){
  const headers={Accept:'application/json','Cache-Control':'no-store'}
  if(bearer)headers.Authorization='Bearer '+bearer
  if(body)headers['Content-Type']='application/json'
  const r=await fetch(url,{method,headers,body:body?JSON.stringify(body):undefined,
    redirect:'manual',signal:AbortSignal.timeout(12000)})
  const json=await r.json().catch(()=>({}))
  return {ok:r.ok&&json.success!==false,status:r.status,json}
}
function leaseEnabled(env) {
  return !!(env.LEASE_KEY?.length===64 && env.LEASE_UNLOCK?.length>=24 &&
    /^[a-z0-9-]+\.pages\.dev$/.test(env.LEASE_TARGET)&&siteyName(env.LEASE_HOST)&&
    env.SITEY_OWNER&&env.SITEY_ID&&Date.parse(env.LEASE_EXPIRY)&&/^[a-f0-9]{32}$/i.test(env.LEASE_ACCOUNT))
}
const leaseMessage={
  recycled:'已回收过期的程序托管地址',recycleFailed:'过期地址未回收，保留记录待复查',ready:'尚未检查',ok:'当前地址有效',unbound:'原地址有效，尚未绑定 Sitey 登录',expired:'原地址已到期，暂停推荐',
  login:'Sitey 登录已失效，请重新绑定',claimed:'请核对 Sitey 账号的域名授权',changed:'原域名归属、状态或指向不符，已暂停操作',
  network:'暂时无法读取 Sitey，保留上次结果',bound:'已验证 Sitey 授权',window:'已进入续期窗口，等待授权',
  human:'需要在 Sitey 官网确认',confirming:'已提交续期，正在复核到期日',renewed:'已核实到期日延后',browser:'本次浏览器检查未完成，将重试',
  standby:'备用地址可用',cf:'轮换需要 Pages 编辑令牌',cfError:'Pages 接口不可用，请检查授权或额度',
  waiting:'等待域名验证及 HTTPS 证书',rotated:'新地址已通过 HTTPS 验证',quota:'Sitey 名额已满，停止申请',
  missing:'Sitey 未返回该地址，需核对认领状态或填写 Sitey API 密钥',pending:'正在核验新地址',
  records:'未能核实域名记录，暂停申请',siteError:'Sitey 拒绝或暂时无法受理申请',check:'自动检查完成',
  custom:'自定义域名已通过验证',customPending:'自定义域名等待 Pages 绑定、CNAME 或 HTTPS',
  disabled:'已撤销保存的 Sitey 登录',auth:'已更新服务授权',mode:'已保存入口策略',pause:'仅监测，不续期或申请新地址',
  error:'检查未完成，稍后自动重试',stale:'最近未能确认域名有效，已暂停推荐',removed:'已从推荐列表移除，不改动 DNS',
  hold:'上次提交尚未核实，请在 Sitey 确认',saved:'已完成绑定，按计划检查登录状态',cancelled:'已关闭绑定窗口'
}
function leaseInitial(e){
  return {host:e.LEASE_HOST,id:e.SITEY_ID,expires:Date.parse(e.LEASE_EXPIRY),mode:'auto',
    status:'ready',autoStatus:null,custom:[],vault:{},events:[],checked:0,webAt:0,primaryAt:0,rotations:0}
}
function leaseEvent(s,code,host=s.host) {
  s.events.unshift({at:Date.now(),code,host})
  if(s.events.length>12)s.events.length=12
}
function leasePreferred(s,e,now=Date.now()){
  const recent=t=>t&&t>now-2*leaseDay
  const custom=s.custom.find(d=>recent(d.okAt))
  if(custom)return custom.host
  if(s.expires>now&&recent(s.primaryAt)&&!s.mismatch)return s.host
  return e.LEASE_TARGET
}
export class LeaseManager {
  constructor(site) {
    this.site=site;this.e=site.env
    this.s=JSON.parse(site.one('SELECT state FROM leases WHERE id=1')?.state||'null')||leaseInitial(this.e)
  }
  save(){this.site.exec('INSERT OR REPLACE INTO leases VALUES(1,?)',JSON.stringify(this.s))}
  async store(name,v){
    if(v)this.s.vault[name]=await leaseVault(this.e,name,v)
    else delete this.s.vault[name]
  }
  async secret(name){const v=this.s.vault[name];return v?leaseVault(this.e,name,v,true):null}
  status(key){
    const s=this.s, pending=this.site.one('SELECT deadline FROM binding WHERE owner=?',key)
    return {enabled:true,cleanup:!!s.cleanup,dateOnly:!!s.dateOnly,issued:s.retired?.length||0,diagnostic:s.diag,host:s.host,expires:s.expires,opens:s.expires-7*leaseDay,
      status:leaseMessage[s.status],rotation:leaseMessage[s.autoStatus]||'',checked:s.checked,mode:s.mode,
      webAt:s.webAt,cronAt:s.cronAt||0,lastSuccess:s.lastSuccess||0,verified:s.primaryAt,
      saved:!!s.vault.profile,apiKey:!!s.vault.api,cf:!!s.vault.cf,privateGate:!!this.e.ROTATION,gateReady:!!s.gateReady,offline:!!s.offline,narrow:!!s.narrow,gateError:s.gateError||'',refreshedAt:s.refreshedAt||0,previous:s.previous||null,loginExpiry:s.loginExpiry||null,
      pending:pending?.deadline||null,preferred:leasePreferred(s,this.e),target:this.e.LEASE_TARGET,
      next:s.next?.host||null,total:s.rotations,
      custom:s.custom.map(({host,okAt})=>({host,okAt})),
      events:s.events.slice(0,6).map(x=>({at:x.at,host:x.host,message:leaseMessage[x.code]}))}
  }
  async health(host){
    const nonce=newKey()
    try {
      const a=await leaseHttp(leaseURL(host)+'/healthz?nonce='+nonce+'&attest=1')
      if(this.s.diag)this.s.diag.probe=a.status
      return a.ok&&a.json.nonce===nonce&&a.json.app==='NanoWeb Workers'&&
        equal(await leaseProof(this.e,host,nonce),String(a.json.proof||''))
    } catch(e){if(this.s.diag)this.s.diag.probeError=leaseErrorCode(e);return false}
  }
  async listings(key){
    const a=await leaseHttp(leaseApi,key)
    if(this.s.diag)this.s.diag.list=a.status
    if(a.ok&&Array.isArray(a.json.data?.subdomains))return a.json.data.subdomains
    if([401,403].includes(a.status))return null
    throw new Error('sitey read failed')
  }
  async bridge(op,host=''){
    const s=this.s
    const res=await this.e.ROTATION.fetch('https://domain.internal/action',{method:'POST',body:JSON.stringify({op,host})})
    const result=await res.json()
    if(!res.ok||result.ok!==true){
      s.gateReady=false;s.gateError=['grant','provider','unavailable','invalid'].includes(result.error)?result.error:'unavailable'
      throw new Problem(502,'专用授权暂不可用，请检查 Pages 授权状态')
    }
    if(op==='info'){
      s.gateReady=true;s.gateError='';s.narrow=!!result.narrow;s.gateAt=Date.now();s.offline=!!result.offline;s.refreshedAt=result.touched||0
    }
    if(host===s.next?.host&&result.managed){s.next.createdPages=true;this.save()}
    return result.state||'ok'
  }
  async pages(host='',create=false,token=null) {
    if(!token&&!this.s.vault.cf&&this.e.ROTATION){
      if(!host)return this.bridge('info')
      insist(this.s.next?.host===host||this.s.retired?.some(x=>x.host===host),403,'仅处理本项目托管的轮换域名')
      return this.bridge(create?'attach':'read',host)
    }
    const k=token||await this.secret('cf')
    if(!k)return null
    const project=this.e.LEASE_TARGET.split('.')[0]
    const u='https://api.cloudflare.com/client/v4/accounts/'+this.e.LEASE_ACCOUNT+'/pages/projects/'+project+'/domains'
    const a=await leaseHttp(u+(host&&!create?'/'+encodeURIComponent(host):''),k,create?{name:host}:null)
    if(!a.ok&&a.status===404&&!create&&host)return 'absent'
    if(!a.ok||!a.json.success)throw new Problem(502,'Pages 授权或操作失败，请核对令牌、项目和配额')
    if(!host)return Array.isArray(a.json.result)
    insist(a.json.result?.name===host,502,'Pages 返回的域名不一致')
    return a.json.result.status
  }
  async verifyDomain(host,attach=true){
    if(this.s.vault.cf||this.e.ROTATION&&host===this.s.next?.host) {
      let r=await this.pages(host)
      if(r==='absent'&&attach){
        r=await this.pages(host,true)
        if(this.s.vault.cf&&this.s.next?.host===host){this.s.next.createdPages=true;this.save()}
      }
      const n=this.s.next
      if(n?.host===host&&!this.s.vault.cf&&this.e.ROTATION&&n.createdPages&&r!=='active'&&
        Date.now()-n.created>120000&&Date.now()-(n.retried||0)>3600000&&(n.retries||0)<4){
        n.retried=Date.now();n.retries=(n.retries||0)+1;this.save()
        r=await this.bridge('retry',host)
      }
      if(r!=='active')return false
    }
    return await this.health(host)
  }
  async refreshCustom(){
    for(const d of this.s.custom){
      try {
        if(await this.verifyDomain(d.host,false))d.okAt=Date.now()
        else d.okAt=0
      }catch{d.okAt=0}
    }
  }
  observe(expiry,dateOnly=false) {
    const s=this.s
    if(expiry>s.expires+leaseDay) {
      s.lastSuccess=Date.now();s.clicked=0;s.status='renewed'
      leaseEvent(s,'renewed')
    }
    s.expires=expiry;s.dateOnly=dateOnly;s.mismatch=false;s.observed=Date.now()
  }
  async lookup(){
    const s=this.s
    const key=await this.secret('api')
    let list=key?await this.listings(key):null
    let row=list?.find(r=>(r.fqdn||r.subdomain+'.'+r.domain)===s.host)
    if(!row){
      list=await this.listings(this.e.SITEY_OWNER)
      row=list?.find(r=>(r.fqdn||r.subdomain+'.'+r.domain)===s.host)
    }
    if(!row)return 'missing'
    const expiry=leaseRecord(row,s.host,this.e.LEASE_TARGET,s.id)
    if(!expiry&&row.status==='expired'&&s.expires<=Date.now()){
      const at=leaseRecord({...row,status:'active'},s.host,this.e.LEASE_TARGET,s.id)
      if(at&&at<=Date.now()){s.mismatch=false;return 'expired'}
    }
    if(!expiry){s.mismatch=true;s.primaryAt=0;return 'changed'}
    this.observe(expiry)
    return 'ok'
  }
  // Only an explicit, operator-initiated, isolated Browser Run can be bound.
  // A scheduled browser is never attached to NanoWeb Live View.
  async begin(key){
    const site=this.site,br=this.e.BROWSER
    await site.clearBindings(false)
    insist(!site.one('SELECT owner FROM binding'),409,'已有绑定窗口，请先完成或关闭它')
    site.throttle('sitey-start',2,300000)
    const {sessionId:sid}=await br.acquire({keepAlive:180000,recording:false})
    insist(sid,502,'绑定窗口未建立')
    try{
      const deadline=Math.min(site.auth(key)?.expires||0,Date.now()+240000)
      insist(deadline>Date.now()+20000,403,'请重新登录管理后台')
      site.exec('INSERT INTO binding VALUES(?,?,?)',key,sid,deadline)
      await site.schedule()
      const tab=await br.devtools.newTarget(sid,leaseStart)
      await br.devtools.activateTarget(sid,tab.id)
      const link=await getLink(br,sid,tab.id)
      insist(site.auth(key)&&site.one('SELECT sid FROM binding WHERE owner=?',key)?.sid===sid,403,'会话已关闭')
      return {...this.status(key),link}
    }catch(e){await site.endBinding(key);throw e}
  }
  async profile(page) {
    // Restrict the persisted session to the first-party, secure HttpOnly
    // session on Sitey. Never collect identity provider or subdomain state.
    const values=(await page.cookies(leaseStart,leaseApi)).filter(x=>x.domain==='sitey.my'&&
      x.httpOnly&&x.secure&&!x.partitionKey&&(x.expires<0||x.expires*1000>Date.now())&&
      !/^(?:__cf|cf_|_ga)/i.test(x.name)).map(x=>{
      const v={name:x.name,value:x.value,url:leaseStart,path:x.path,httpOnly:true,secure:true}
      if(x.sameSite)v.sameSite=x.sameSite
      if(x.expires>0)v.expires=x.expires
      return v
    })
    insist(values.length&&JSON.stringify(values).length<16000,409,'Sitey 没有提供可保存的专用登录状态。可使用轮换模式。')
    await this.store('profile',values)
    this.s.loginExpiry=Math.min(...values.map(v=>v.expires*1000||Infinity))
    if(!Number.isFinite(this.s.loginExpiry))this.s.loginExpiry=null
    this.s.webAt=Date.now()
  }
  async bind(key) {
    try{return await this.bindWindow(key)}
    catch(e){if(e instanceof Problem)throw e;throw new Problem(502,'绑定检查失败，'+leaseErrorCode(e))}
  }
  async bindWindow(key) {
    const site=this.site,row=site.one('SELECT * FROM binding WHERE owner=?',key)
    insist(row&&row.deadline>Date.now(),409,'请先打开绑定窗口，在 Sitey 登录并认领该域名')
    const browser=await site.connectLeaseBrowser(row.sid).catch(e=>{throw new Problem(502,'连接绑定窗口失败，'+leaseErrorCode(e))})
    try{
      const page=(await browser.pages().catch(e=>{throw new Problem(502,'读取绑定标签失败，'+leaseErrorCode(e))})).find(p=>isLeaseDashboard(p.url()))
      insist(page,409,'未找到 Sitey 的 My page，请登录并回到地址列表')
      const info=await readLeaseRow(page,this.s.host,this.e.LEASE_TARGET)
      insist(info,409,'没有找到当前域名及其 CNAME，请先在 My page 认领并检查指向')
      insist(site.auth(key)&&site.one('SELECT sid FROM binding WHERE owner=?',key)?.sid===row.sid,403,'绑定窗口已关闭')
      await this.profile(page)
      this.s.status='saved';this.s.webError=false
      leaseEvent(this.s,'saved');this.save()
    }finally{await Promise.resolve(browser.disconnect()).catch(()=>{})}
    await site.endBinding(key)
  }
  async readVisibleExpiry(page) {
    const s=this.s
    if(!await readLeaseRow(page,s.host,this.e.LEASE_TARGET,false,true))return false
    await page.waitForSelector('.sh-exp .when',{visible:true,timeout:2300}).catch(()=>{})
    const day=await page.evaluate(host=>{
      if(location.origin!=='https://sitey.my'||!/^\/dashboard\/?$/.test(location.pathname))return null
      const open=Array.from(document.querySelectorAll('.sh-exp .when')).filter(x=>x.getClientRects().length)
      if(open.length!==1)return null
      let el=open[0]
      for(let i=0;el&&i<6&&el!==document.body;i++,el=el.parentElement) {
        if(el.querySelector('#dash-list'))break
        const names=(el.innerText||'').toLowerCase().match(/[a-z0-9-]+\.sitey\.my/g)||[]
        if(names.includes(host)&&names.every(x=>x===host))
          return open[0].innerText.match(/\d{4}-\d\d-\d\d/)?.[0]||null
      }
      return null
    },s.host)
    if(!day)return false
    const at=Date.parse(day+'T00:00:00Z')
    if(!Number.isFinite(at)||at>s.expires+33*leaseDay||at<s.expires-leaseDay)return false
    if(new Date(s.expires).toISOString().slice(0,10)!==day)this.observe(at,true)
    return true
  }
  async runWeb(canRenew){
    const site=this.site,s=this.s,br=this.e.BROWSER
    const profile=await this.secret('profile')
    if(!profile)return 'unbound'
    if(s.loginExpiry&&s.loginExpiry<=Date.now()){s.webError=true;return 'login'}
    const {sessionId:sid}=await br.acquire({keepAlive:60000,recording:false})
    let browser
    try{
      browser=await site.connectLeaseBrowser(sid)
      const page=await browser.newPage()
      page.setDefaultTimeout(6500)
      await page.setCookie(...profile)
      await page.goto(leaseStart,{waitUntil:'domcontentloaded',timeout:14000})
      await page.waitForSelector('#dash-list .dash-row',{timeout:5500}).catch(()=>{})
      if(!isLeaseDashboard(page.url())){s.webError=true;return 'login'}
      const row=await readLeaseRow(page,s.host,this.e.LEASE_TARGET)
      if(!row)return 'claimed'
      await this.profile(page);s.webError=false
      if(!canRenew||s.clicked||!row.renew){
        const before=s.expires
        await this.readVisibleExpiry(page)
        if(s.expires>before+leaseDay)return 'renewed'
        if(s.clicked)return 'hold'
        return canRenew?'human':'bound'
      }
      // A failed request can still have succeeded upstream. Commit the
      // one-shot intent first. Never click twice for an unverified expiry.
      s.clicked=Date.now();this.save()
      await site.ctx.storage.sync?.()
      let approved=false,refused=false
      page.on('dialog',async dlg=>{
        const ok=!approved&&isLeaseDashboard(page.url())&&dlg.type()==='confirm'&&
          leaseConfirmation(dlg.message(),s.host)
        if(ok){approved=true;await dlg.accept().catch(()=>{})}
        else {refused=true;await dlg.dismiss().catch(()=>{})}
      })
      const tapped=await readLeaseRow(page,s.host,this.e.LEASE_TARGET,true)
      if(!tapped?.clicked){s.clicked=0;return 'human'}
      await leaseWait(1800)
      if(refused||!approved){if(refused)s.clicked=0;return 'human'}
      const before=s.expires
      await this.lookup().catch(()=>{})
      if(s.expires>before+leaseDay)return 'renewed'
      await page.reload({waitUntil:'domcontentloaded',timeout:10000})
      await page.waitForSelector('#dash-list .dash-row',{timeout:4500}).catch(()=>{})
      if(isLeaseDashboard(page.url()))await this.readVisibleExpiry(page)
      return s.expires>before+leaseDay?'renewed':'confirming'
    }finally{
      if(browser)await Promise.resolve(browser.disconnect()).catch(()=>{})
      await br.closeSession(sid).catch(()=>{})
    }
  }
  // Rotation keeps a single pending name. A retry resumes the same Pages
  // validation. Recycling is separately opt-in and never touches imported names.
  async rotate(){
    const s=this.s,e=this.e
    if(!s.vault.cf&&!e.ROTATION)return 'cf'
    const token=await this.secret('api')||e.SITEY_OWNER
    await this.pages()
    let rows
    try{rows=await this.listings(token)}catch{return 'records'}
    if(!rows)return 'records'
    if(!s.next) {
      if(!rows.some(r=>leaseRecord(r,s.host,e.LEASE_TARGET,s.id))&&s.expires>Date.now())return 'records'
      if(rows.length>=5)return 'quota'
      s.next={host:'nano-'+newKey().slice(0,12)+'.sitey.my',created:Date.now(),tries:0,source:s.host}
      this.save();await this.site.ctx.storage.sync?.()
    }
    const n=s.next
    let record=rows.find(r=>(r.fqdn||r.subdomain+'.'+r.domain)===n.host)
    if(!record){
      if(n.id)return 'records'
      if(rows.length>=5)return 'quota'
      // Never change names on a transient error. Recheck the owner's entire
      // list before retrying the same idempotent name, at most twice per day.
      if(n.attempt&&Date.now()-n.attempt<(n.tries>=3?12:6)*3600000-60000)return 'siteError'
      n.tries++;n.attempt=Date.now();this.save()
      let a
      try{
        a=await leaseHttp(leaseApi,token,{subdomain:n.host.split('.')[0],domain:'sitey.my',type:'CNAME',value:e.LEASE_TARGET})
      }catch{return 'siteError'}
      if(!a.ok)return a.json?.error?.code==='RESOURCE_LIMIT_REACHED'?'quota':'siteError'
      record=a.json.data
      if(record?.owner_token&&record.owner_token!==token)return 'records'
      const expected=record?.resource_id
      const latest=await this.listings(token).catch(()=>null)
      record=latest?.find(r=>leaseRecord(r,n.host,e.LEASE_TARGET,expected))
      if(!record)return 'pending'
    }
    const expiry=leaseRecord(record,n.host,e.LEASE_TARGET,n.id)
    if(!expiry||!record.resource_id||expiry<Date.now()+leaseDay)return 'records'
    n.id=record.resource_id;n.expires=expiry;this.save()
    if(!await this.verifyDomain(n.host))return 'waiting'
    // Do not drop a renewal that was confirmed while provisioning.
    if(s.mode==='auto'&&s.expires>Date.now()+3*leaseDay)return 'standby'
    s.previous={host:s.host,expires:s.expires}
    if(s.generated){
      s.retired??=[]
      s.retired.push({host:s.host,id:s.id,expires:s.expires,ownPages:s.ownPages,retired:Date.now()})
    }
    s.ownPages=!!n.createdPages;s.generated=true
    s.host=n.host;s.id=n.id;s.expires=n.expires;s.mismatch=false;s.dateOnly=false
    s.lastSuccess=0;s.clicked=0;s.rotations++;s.primaryAt=Date.now();s.observed=Date.now()
    s.next=null;s.pilot=false;s.status='ok'
    leaseEvent(s,'rotated')
    return 'rotated'
  }
  async recycle(){
    const s=this.s
    if(!s.cleanup||(!s.vault.cf&&!this.e.ROTATION)||!s.generated||!s.primaryAt||s.expires<=Date.now()||s.mismatch||
      Date.now()-s.primaryAt>3600000||
      !['auto','rotate'].includes(s.mode))return
    const row=s.retired?.find(r=>r.ownPages&&/^nano-[a-f0-9]{12}\.sitey\.my$/.test(r.host)&&
      r.host!==this.e.LEASE_HOST&&r.host!==s.host&&r.id!==s.id&&r.id!==this.e.SITEY_ID&&
      Math.max(r.retired,r.expires)<Date.now()-2*leaseDay)
    if(!row)return
    const token=await this.secret('api')||this.e.SITEY_OWNER
    const eligible=async()=>{
      const list=await this.listings(token)
      if(!list?.some(r=>leaseRecord(r,s.host,this.e.LEASE_TARGET,s.id)>Date.now()))return false
      const match=list.find(r=>r.resource_id===row.id)
      if(!match||!['active','expired'].includes(match.status))return false
      const expiry=leaseRecord({...match,status:'active'},row.host,this.e.LEASE_TARGET,row.id)
      return expiry>0&&expiry<Date.now()-2*leaseDay&&Math.abs(expiry-row.expires)<leaseDay
    }
    if(!await eligible())return
    const url='https://api.cloudflare.com/client/v4/accounts/'+this.e.LEASE_ACCOUNT+'/pages/projects/'+
      this.e.LEASE_TARGET.split('.')[0]+'/domains/'+row.host
    const cf=await this.secret('cf')
    if(await this.pages(row.host)!=='absent'){
      if(cf){
        const detached=await leaseHttp(url,cf,null,'DELETE')
        if(!detached.ok||!detached.json.success)throw Error('detach')
      }else if(await this.bridge('detach',row.host)!=='absent')throw Error('detach')
    }
    if(await this.pages(row.host)!=='absent'||!await eligible())throw Error('verify')
    const drop=await leaseHttp(leaseApi+'/'+row.host.split('.')[0]+'/sitey.my',token,null,'DELETE')
    if(!drop.ok||!drop.json.success)throw Error('release')
    s.retired=s.retired.filter(r=>r!==row);leaseEvent(s,'recycled',row.host)
  }
  async tick(cron=false,verifySession=false) {
    const s=this.s,now=Date.now()
    if(cron)s.cronAt=now
    s.diag={};let result='network'
    try{result=await this.lookup()}catch(e){s.diag.listError=leaseErrorCode(e)}
    const plan=leasePlan(s.mode,s.expires,now)
    let state=result
    if(!s.mismatch&&!plan.expired&&await this.health(s.host))s.primaryAt=now
    else s.primaryAt=0
    if(s.mismatch)state='changed'
    else if(plan.expired)state='expired'
    else if(s.mode==='watch')state='pause'
    else if(s.vault.profile&&s.mode!=='rotate'&&(verifySession||
      !s.webError&&(now-s.webAt>=2*leaseDay||plan.renew&&now-s.webAt>=5*3600000))){
      try{state=await this.runWeb(plan.renew)}catch{state=s.clicked?'hold':'browser'}
    }else if(s.webError)state='login'
    else if(!s.vault.profile&&result==='ok'&&s.mode!=='rotate')state=plan.due?'window':'unbound'
    else if(s.clicked)state='hold'
    if(s.lastSuccess&&now-s.lastSuccess<leaseDay&&s.expires>now+7*leaseDay)state='renewed'
    s.status=state
    await this.refreshCustom()
    if(this.e.ROTATION&&!s.vault.cf&&['auto','rotate'].includes(s.mode)&&
      (!s.gateReady||verifySession||now-(s.gateAt||0)>20*3600000)){
      try{await this.bridge('info')}catch{s.gateReady=false}
    }
    if(s.custom.some(x=>x.okAt))s.autoStatus='custom'
    else if(!s.mismatch&&(leasePlan(s.mode,s.expires).rotate||s.mode==='rotate'&&s.pilot&&s.next)) {
      try{s.autoStatus=await this.rotate()}catch{s.autoStatus='cfError'}
    }else s.autoStatus=this.e.ROTATION&&!s.vault.cf&&!s.gateReady&&['auto','rotate'].includes(s.mode)?'cfError':null
    if(cron&&result==='ok')try{await this.recycle()}catch{leaseEvent(s,'recycleFailed')}
    s.checked=Date.now()
    leaseEvent(s,s.autoStatus||s.status)
    this.save()
  }
  async command(b,key){
    const s=this.s,site=this.site
    switch(b.action) {
      case 'start':return this.begin(key)
      case 'cancel':await site.endBinding(key);break
      case 'bind':insist(b.consent===true,400,'请确认同意授权');await this.bind(key);break
      case 'clear':
        await site.endBinding(key)
        await this.store('profile',null);s.loginExpiry=null;s.webAt=0;s.webError=false;s.status='disabled'
        leaseEvent(s,'disabled');break
      case 'commission':{
        insist(this.e.ROTATION&&s.mode==='rotate'&&!s.rotations&&!s.custom.length&&s.host===this.e.LEASE_HOST,409,'已完成首次轮换或策略不适用')
        site.throttle('sitey-commission',4,60000)
        insist(await this.lookup()==='ok',409,'无法核实原域名')
        await this.bridge('info')
        s.pilot=true
        try{s.autoStatus=await this.rotate()}catch{s.autoStatus='cfError'}
        s.checked=Date.now();leaseEvent(s,s.autoStatus)
        break
      }
      case 'check':
        site.throttle('sitey-check',2,60000);await this.tick(false,true);break
      case 'mode':
        insist(['auto','watch','rotate','renew'].includes(b.mode),400,'无效的入口策略')
        s.mode=b.mode;s.cleanup=b.cleanup===true;s.autoStatus=null;leaseEvent(s,'mode');break
      case 'credential':{
        site.throttle('sitey-token',6,60000)
        const token=String(b.token||'').trim()
        insist(['cf','api'].includes(b.provider)&&(!token||/^[A-Za-z0-9._-]{20,650}$/.test(token)),400,'令牌格式不正确')
        if(token){
          if(b.provider==='cf')insist(await this.pages('',false,token),400,'未能访问 Pages 项目')
          else {
            const rows=await this.listings(token)
            insist(rows?.some(r=>leaseRecord(r,s.host,this.e.LEASE_TARGET,s.id)),400,'该 Sitey API 密钥无法核实当前域名')
          }
        }else insist(b.remove===true,400,'请输入授权令牌')
        await this.store(b.provider,token);leaseEvent(s,'auth');break
      }
      case 'add':{
        const host=leaseHost(b.host)
        const d=s.custom.find(x=>x.host===host)||{host,okAt:0}
        insist(s.custom.length<3||s.custom.includes(d),400,'最多保留三个自定义入口')
        d.okAt=await this.verifyDomain(host)?Date.now():0
        s.custom=[d,...s.custom.filter(x=>x.host!==host)]
        leaseEvent(s,d.okAt?'custom':'customPending',host);break
      }
      case 'remove':{
        const host=leaseHost(b.host)
        s.custom=s.custom.filter(x=>x.host!==host)
        leaseEvent(s,'removed',host);break
      }
      default:throw new Problem(400,'未知域名操作')
    }
    this.save();return this.status(key)
  }
}
function isLeaseDashboard(url) {
  if(!URL.canParse(url))return false
  const u=new URL(url)
  return u.origin==='https://sitey.my'&&/^\/dashboard\/?$/.test(u.pathname)
}
export function leaseConfirmation(message,host) {
  const t=message.toLowerCase()
  const names=t.match(/[a-z0-9.-]+\.sitey\.my/g)||[]
  return names.length===1&&names[0]===host&&/\brenew\b|갱신|연장|续期/.test(t)&&
    !/\b(?:pay|pro|purchase|charge|upgrade|usdt|price|delete|remove|cost)\b|[$€£¥]|유료|결제|삭제|支付|付费|删除/.test(t)
}
async function readLeaseRow(page,host,target,tap=false,inspect=false) {
  return page.evaluate(({host,target,tap,inspect})=>{
    if(location.origin!=='https://sitey.my'||!/^\/dashboard\/?$/.test(location.pathname))return null
    const matches=Array.from(document.querySelectorAll('#dash-list li.dash-row[data-key]')).filter(x=>x.dataset.key===host)
    if(matches.length!==1)return null
    const row=matches[0]
    if(row.querySelector('.to')?.getAttribute('title')?.replace(/\.$/,'')!==target ||
      row.querySelector('a.out')?.href!=='https://'+host+'/')return null
    if(inspect){
      const opener=row.querySelector('button.edit[data-edit]')
      if(!opener)return null
      opener.click()
      return {inspecting:true}
    }
    const buttons=Array.from(row.querySelectorAll('button.renew[data-renew]')).filter(x=>
      !x.disabled&&x.getClientRects().length&&/^(renew|갱신|연장|续期)$/i.test(x.textContent.trim()))
    if(tap&&buttons.length===1){buttons[0].click();return {clicked:true}}
    return {renew:buttons.length===1}
  },{host,target,tap,inspect})
}
