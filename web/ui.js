'use strict'
const $=id=>document.getElementById(id)
const show=(id,v)=>{$(id).hidden=!v}
const put=(id,v)=>{$(id).textContent=v}
let state,mode='start',busy=false,preview,download,manualTimer,tick
function say(message='',error=false){
  const id=$('panel').open?'feedback':'status'
  put(id,message);show(id,!!message);$(id).classList.toggle('bad',error)
}
async function api(name,body) {
  const res=await fetch('/api/'+name,body===undefined?{}:{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json'}})
  if(res.ok && res.headers.get('Content-Type')?.startsWith('image/jpeg'))return res.blob()
  const obj=await res.json().catch(()=>({error:'网站未响应，请稍后重试'}))
  if(!res.ok){
    if((res.status===401&&state?.role)||res.status===410)await load()
    throw Error(obj.error||'请求失败')
  }
  return obj
}
function action(id,fn,form=false) {
  $(id).addEventListener(form?'submit':'click',async e=>{
    e.preventDefault()
    if(busy)return
    busy=true
    const button=form?e.submitter:$(id)
    if(button)button.disabled=true
    say()
    try {await fn()}catch(err){say(err.message||'操作失败',true)}
    finally{if(button)button.disabled=false;busy=false}
  })
}
async function proof(str) {
  if(!window.crypto?.subtle)throw Error('请使用 HTTPS 和支持 Web Crypto 的浏览器')
  const encoder=new TextEncoder()
  const key=await crypto.subtle.importKey('raw',encoder.encode(str),'PBKDF2',false,['deriveBits'])
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',iterations:600000,
    salt:encoder.encode('NanoWeb v1 '+state.salt)},key,256)
  return Array.from(new Uint8Array(bits),x=>x.toString(16).padStart(2,'0')).join('')
}
function resetResult(){
  if(download && download!==preview)URL.revokeObjectURL(download)
  if(preview)URL.revokeObjectURL(preview)
  download=null;show('outputTools',false);put('copied','')
  $('downloadResult').removeAttribute('href')
  preview=null;$('player').replaceChildren()
  show('result',false);show('shot',false);show('text',false)
  $('shot').removeAttribute('src');put('text','')
}
function forgetLink(){
  clearTimeout(manualTimer)
  show('manual',false);$('manual').removeAttribute('href')
}
function selectMode(m) {
  mode=m
  for(const b of document.querySelectorAll('[data-mode]'))b.setAttribute('aria-pressed',String(b.dataset.mode===m))
  put('tip',m==='start'?'新窗口会话限时 '+state.config.seconds/60+' 分钟，请勿分享实时链接。':m==='shot'?'截取桌面版首屏。':'提取正文，便于复制和阅读。')
  $('go').firstChild.nodeValue=({start:'打开 ',shot:'截图 ',read:'读取 '})[m]
}
function clock() {
  clearInterval(tick)
  show('session',!!state.deadline)
  if(!state.deadline)return
  function update(){
    const left=Math.ceil((state.deadline-Date.now())/1000)
    put('time',left>0?Math.floor(left/60)+':'+String(left%60).padStart(2,'0'):'已到时')
    if(left<=0){
      forgetLink();clearInterval(tick)
      const expired=state.deadline
      setTimeout(async()=>{
        if(!busy && state.deadline===expired){
          try{
            const r=await api('state')
            if(!r.deadline){show('session',false);state.deadline=null}
          }catch{}
        }
      },2500)
    }
  }
  tick=setInterval(update,1000);update()
}
async function load(){
  state=await api('state')
  const c=state.config
  document.title=c.title+' · 云端浏览器'
  put('host',location.host);put('title',c.title);put('caption',c.caption)
  show('caption',!!c.caption && c.caption!=='打开一个独立的云端浏览器，或只取回当前页面。')
  document.body.classList.toggle('initializing',!!state.setup)
  document.body.classList.toggle('signed',!!state.role)
  put('notice',c.notice||'');show('notice',!!c.notice)
  show('login',!state.role&&!state.setup);show('setup',state.setup&&state.ready)
  for(const id of ['desk','logout','usage'])show(id,!!state.role)
  show('admin',state.role==='admin')
  clock()
  show('missingKey',state.setup&&!state.ready)
  if(!state.role){
    protection.select('')
    $('panel').close();resetResult();forgetLink();show('video',false);$('url').value='';$('links').replaceChildren()
    if(state.ready)$(state.setup?'code':'pass').focus({preventScroll:true})
    return
  }
  $('links').replaceChildren(...c.links.map(l=>{
    const el=document.createElement('button')
    el.type='button';el.title=l.url;el.textContent=l.name
    const icons=$('icons').content.children
    el.prepend(icons[l.name==='YouTube'?0:2].cloneNode(true))
    el.onclick=()=>{$('url').value=l.url;checkVideo();$('url').focus()}
    return el
  }))
  selectMode(mode)
  if(state.role==='admin'&&location.hash==='#domains'&&!$('panel').open)await openPanel()
  if(!state.browser)say('管理界面可用，尚未绑定 Browser Run。',true)
}
action('retry',load)
function revealPasswords(){
  for(const id of ['firstViewer','firstAdmin'])$(id).type=$('showNew').checked?'text':'password'
}
$('showNew').onchange=revealPasswords
action('login',async()=>{
  await api('login',{proof:await proof($('pass').value)})
  $('login').reset();$('pass').type='password';$('show').setAttribute('aria-label','显示密码');await load()
},true)
action('setup',async()=>{
  const x=$('firstViewer').value,y=$('firstAdmin').value
  if(!x.trim()||!y.trim())throw Error('请勿将密码设置为全空格')
  if(x===y)throw Error('访问密码和管理密码必须不同')
  await api('setup',{code:$('code').value.trim(),viewer:await proof(x),admin:await proof(y)})
  $('setup').reset();revealPasswords();await load();say('初始化完成。请使用访问密码或管理密码登录。')
},true)
action('logout',async()=>{await api('logout',{});location.reload()})
action('usage',async()=>{
  const r=await api('usage',{})
  say('账户活跃会话 '+(r.count??'—')+' / '+(r.limit??'—')+'，'+(r.used!=null?'平台报告已用 '+Math.ceil(r.used)+' 秒。':'平台未返回累计用时。')+'')
})
for(const b of document.querySelectorAll('[data-mode]'))b.onclick=()=>selectMode(b.dataset.mode)
async function live(name,url) {
  forgetLink()
  const tab=window.open('about:blank','_blank')
  if(tab){tab.opener=null;tab.document.title='NanoWeb';tab.document.body.textContent='正在连接云端浏览器…'}
  try {
    say('正在连接云端浏览器…')
    const shield=name==='start'?protection.options(url):undefined, host=protection.host
    const info=await api(name,{url,shield})
    if(name==='start')protection.record(host,info.shield)
    state.deadline=info.deadline;clock()
    if(tab&&!tab.closed){tab.location.replace(info.link);say('实时窗口已打开。若无法连接，可结束会话后使用网页截图或纯文字。')}
    else {
      $('manual').href=info.link;show('manual',true)
      manualTimer=setTimeout(forgetLink,56000)
      say('浏览器阻止了弹窗，点击下方链接即可进入。')
    }
  } catch(e){tab?.close();throw e}
}
action('open',async()=>{
  const url=$('url').value.trim()
  if(!url)throw Error('请输入网址')
  if(mode==='start'){
    if(state.deadline)throw Error('已有云端会话，请重新打开或结束后再新建')
    return live('start',url)
  }
  const requested=mode
  say('云端正在打开网页…');resetResult()
  const shield=protection.options(url)
  const result=await api(requested,{url,shield})
  $('text').classList.toggle('sh-dark',shield.dark)
  if(requested==='shot'){
    preview=URL.createObjectURL(result);$('shot').src=preview;show('shot',true);put('resultTitle','网页截图')
  }else {
    put('text',result.text||'页面没有可提取的文字。');show('text',true)
    put('resultTitle',result.truncated?'纯文字 · 内容已截断':'纯文字')
  }
  download=preview||URL.createObjectURL(new Blob([result.text||''],{type:'text/markdown;charset=utf-8'}))
  $('downloadResult').href=download
  $('downloadResult').download='NanoWeb-'+new Date().toISOString().slice(0,10)+(preview?'.jpg':'.md')
  put('downloadResult',preview?'保存截图 ↓':'保存为 Markdown ↓')
  show('copyText',!preview&&!!result.text);show('outputTools',!!preview||!!result.text)
  say();show('result',true);$('result').scrollIntoView({block:'nearest'})
},true)
function videoId(value){
  try {
    const u=new URL(/^https?:\/\//i.test(value)?value:'https://'+value)
    if(u.username||u.password||u.port)return null
    const parts=u.pathname.split('/')
    let id
    if(u.hostname==='youtu.be')id=parts[1]
    if(['www.youtube.com','m.youtube.com','youtube.com','www.youtube-nocookie.com'].includes(u.hostname)){
      id=parts[1]==='watch'?u.searchParams.get('v'):['shorts','embed','live'].includes(parts[1])?parts[2]:null
    }
    return id && /^[a-zA-Z0-9_-]{11}$/.test(id)?id:null
  }catch{return null}
}
$('show').onclick=()=>{
  const p=$('pass')
  p.type=p.type==='password'?'text':'password'
  $('show').setAttribute('aria-label',p.type==='password'?'显示密码':'隐藏密码')
}
$('clear').onclick=()=>{$('url').value='';checkVideo();$('url').focus()}
function checkVideo(){protection.select($('url').value);show('clear',!!$('url').value);show('video',!!videoId($('url').value.trim()))}
$('url').addEventListener('input',checkVideo)
action('watch',()=>{
  const id=videoId($('url').value.trim())
  if(!id)throw Error('需要完整的 YouTube 视频网址')
  resetResult()
  const frame=document.createElement('iframe')
  frame.referrerPolicy='strict-origin-when-cross-origin'
  frame.title='YouTube 官方播放器'
  frame.allow='fullscreen; picture-in-picture; encrypted-media'
  frame.allowFullscreen=true
  frame.src='https://www.youtube-nocookie.com/embed/'+id
  $('player').append(frame);put('resultTitle','YouTube · 本机直连');show('result',true)
  $('result').scrollIntoView({block:'nearest'})
})
action('copyText',async()=>{
  try{await navigator.clipboard.writeText($('text').textContent);put('copied','已复制')}
  catch{
    const range=document.createRange()
    range.selectNodeContents($('text'))
    const selection=window.getSelection()
    selection.removeAllRanges();selection.addRange(range)
    put('copied','正文已选中，请手动复制')
  }
})
action('copyGo',async()=>{
  const u=new URL($('directory').href);u.pathname='/go'
  try{await navigator.clipboard.writeText(u.href);leaseNote('已复制自动跳转链接。')}
  catch{leaseNote('请手动复制 '+u.href)}
})
action('dismiss',resetResult)
action('resume',()=>live('resume'))
action('stop',async()=>{await api('stop',{});forgetLink();await load();say('关闭请求已提交。')})
async function openPanel(){
  const c=state.config
  $('siteTitle').value=c.title;$('tag').value=c.caption;$('note').value=c.notice
  $('shortcuts').value=c.links.map(l=>l.name+' '+l.url).join('\n')
  $('duration').value=c.seconds
  $('appearance').open=location.hash!=='#domains'
  $('panel').showModal();say()
  try {await domainAction('status')}catch(err){say(err.message,true)}
  if(location.hash==='#domains')$($('lease').hidden?'getDomains':'lease').open=true
}
action('admin',openPanel)
$('close').onclick=()=>$('panel').close()
$('panel').onclose=()=>{
  $('passwords').reset()
  $('owner').value='';$('serviceKey').value='';$('consent').checked=false;hideBindingLink()
}
action('settings',async()=>{
  const links=$('shortcuts').value.trim().split('\n').map(l=>l.trim()).filter(Boolean).map(line=>{
    const m=line.match(/^(.+?)\s+(\S+)$/)
    if(!m)throw Error('每行填写名称和网址，二者之间用空格隔开')
    return {name:m[1],url:m[2]}
  })
  await api('settings',{config:{title:$('siteTitle').value,caption:$('tag').value,notice:$('note').value,
    seconds:Number($('duration').value),links}})
  await load();$('panel').close();say('已保存首页和会话设置。')
},true)
action('passwords',async()=>{
  const a=$('newAdmin').value,v=$('newViewer').value
  if((a&&!a.trim())||(v&&!v.trim()))throw Error('请勿将密码设置为全空格')
  if(!a&&!v)throw Error('请填写至少一个新密码')
  await api('passwords',{old:await proof($('old').value),admin:a?await proof(a):null,viewer:v?await proof(v):null})
  location.reload()
},true)
action('revoke',async()=>{
  if(confirm('确定退出所有设备并请求关闭云端会话吗？')){await api('revoke',{});location.reload()}
})
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})

let bindTimer,gateAvailable=false,cleanupEnabled=false
function hideBindingLink(){
  clearTimeout(bindTimer)
  $('leaseLink').removeAttribute('href');show('leaseLink',false)
}
function timeCN(t){
  return t?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',year:'numeric',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(t):'暂无'
}
function leaseNote(t='',bad=false){
  put('leaseNote',t);show('leaseNote',!!t);$('leaseNote').classList.toggle('bad',bad)
}
function domainRender(info){
  show('getDomains',!info.enabled);show('lease',info.enabled)
  if(!info.enabled)return
  gateAvailable=info.cf||info.privateGate&&info.gateReady
  cleanupEnabled=info.cleanup
  put('chosen',info.preferred)
  put('target',info.target)
  $('directory').href='https://'+info.target+'/entry'
  put('leaseStatus',[info.status,info.rotation].filter(Boolean).join(' · '))
  $('leaseMode').value=info.mode;$('cleanup').checked=info.cleanup
  const fields=[['临时域名',info.host],[info.mode==='rotate'?'轮换窗口开启':'开放续期',timeCN(info.opens)],['到期时间',info.dateOnly?new Date(info.expires).toISOString().slice(0,10)+' (官网 UTC 日期，按当日零点保守处理)':timeCN(info.expires)],
    ['最近检查',timeCN(info.checked)],['定时运行',timeCN(info.cronAt)]]
  if(info.mode!=='rotate')fields.push(['上次续期',timeCN(info.lastSuccess)])
  if(info.privateGate&&!info.cf)fields.push(['轮换服务',!info.gateReady?'等待核实':info.offline?'Cloudflare 自动授权已就绪':'临时验证中'])
  if(info.refreshedAt)fields.push(['授权更新',timeCN(info.refreshedAt)])
  if(info.previous&&info.previous.expires>Date.now())fields.push(['上个入口',info.previous.host])
  if(info.next)fields.push(['待验证',info.next])
  fields.push(['自动轮换',info.total+' 次'],['时间均为','北京时间'])
  $('leaseInfo').replaceChildren(...fields.flatMap(([title,content])=>{
    const dt=document.createElement('dt'),dd=document.createElement('dd')
    dt.textContent=title;dd.textContent=content;return [dt,dd]
  }))
  const gate=info.cf?'Pages 专用令牌已保存':info.privateGate?
    (info.gateReady?(info.offline?'Cloudflare 内部轮换服务已授权':'Cloudflare 正在测试轮换授权'):'Cloudflare 轮换授权待确认'):'未配置 Pages 授权'
  put('tokenSummary',gate+' · Sitey '+(info.apiKey?'已使用账户密钥':'使用匿名管理凭据'))
  put('bound',info.saved?'Sitey 登录上次验证于 '+timeCN(info.webAt)+(info.loginExpiry?'，预计 '+timeCN(info.loginExpiry)+' 失效。':'。'):info.mode==='rotate'?'自动轮换无需 Google 登录。':'尚未保存 Sitey 登录。')
  show('forgetSitey',info.saved);show('bindBox',!!info.pending);show('openSitey',!info.pending)
  put('bindBy','请在 '+timeCN(info.pending)+' 前完成。')
  if(!info.pending){hideBindingLink();$('consent').checked=false}
  $('customList').replaceChildren(...info.custom.map(d=>{
    const row=document.createElement('div'),host=document.createElement('span'),btn=document.createElement('button')
    row.className='actions';host.textContent=d.host+' · '+(d.okAt?'可用':'待验证')
    btn.textContent='移除';btn.onclick=()=>{if(!busy)domainAction('remove',{host:d.host}).catch(()=>{})}
    row.append(host,btn);return row
  }))
  $('domainEvents').replaceChildren(...info.events.map(x=>{
    const li=document.createElement('li')
    li.textContent=timeCN(x.at)+'　'+x.message+' · '+x.host
    return li
  }))
}
async function domainAction(action,extra={}){
  leaseNote()
  const unlock=$('owner').value.trim()
  if(action!=='status'&&!unlock){$('owner').focus();leaseNote('请先填写域名管理码。',true);return}
  try{
    if(action!=='status')leaseNote('正在处理…')
    const info=await api('lease',{action,...(action==='status'?{}:{unlock}),...extra})
    domainRender(info)
    if(action!=='status')leaseNote(action==='check'?[info.status,info.rotation].filter(Boolean).join(' · '):
      action==='add'?info.events[0]?.message:'已更新。')
    return info
  }catch(err){leaseNote(err.message,true);throw err}
}
action('refreshLease',()=>domainAction('status'))
action('checkLease',()=>domainAction('check'))
action('setMode',()=>{
  const mode=$('leaseMode').value,cleanup=$('cleanup').checked
  if(mode==='rotate'&&!gateAvailable){leaseNote('请先在下方“轮换授权与到期日核对”中保存 Pages 编辑令牌。',true);return}
  if(cleanup&&!cleanupEnabled&&!confirm('确认自动归还程序创建且已换下、过期均超过 48 小时的旧域名？其他人可能重新注册这些名称。'))return
  return domainAction('mode',{mode,cleanup})
})
action('addDomain',async()=>{if(await domainAction('add',{host:$('customName').value.trim()}))$('customName').value=''})
action('setToken',async()=>{
  if(await domainAction('credential',{provider:$('provider').value,token:$('serviceKey').value.trim()}))$('serviceKey').value=''
})
action('dropToken',async()=>{
  if(confirm('从 NanoWeb 移除此项服务授权？'))await domainAction('credential',{provider:$('provider').value,remove:true})
})
action('openSitey',async()=>{
  if(!$('owner').value.trim())return domainAction('start')
  const tab=window.open('about:blank','_blank')
  if(tab){tab.opener=null;tab.document.body.textContent='正在建立独立的 Sitey 绑定窗口…'}
  try{
    const info=await domainAction('start')
    if(tab&&!tab.closed)tab.location.replace(info.link)
    else {
      $('leaseLink').href=info.link;show('leaseLink',true)
      bindTimer=setTimeout(hideBindingLink,56000)
    }
  }catch(e){tab?.close();throw e}
})
action('saveSitey',async()=>{
  if(!$('consent').checked){leaseNote('请先确认授权范围。',true);return}
  await domainAction('bind',{consent:true})
})
action('cancelSitey',()=>domainAction('cancel'))
action('forgetSitey',async()=>{
  if(confirm('清除已保存的 Sitey 登录并停止网页登录续期？'))await domainAction('clear')
})
// Per-origin preferences live in this browser. Never store a visited URL or cookies here.
function shieldMenu(){
  const button=document.createElement('button'), panel=$('shieldMenu')
  const icon='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="m12 2 8 3v6c0 5-3.7 8.7-8 11-4.3-2.3-8-6-8-11V5Z"/><path class="tick" d="m8.6 11.7 2.3 2.4 4.8-5"/></svg>'
  button.type='button';button.id='shield';button.className='icon';button.hidden=true
  button.title='站点防护';button.setAttribute('aria-label',button.title)
  button.setAttribute('aria-haspopup','dialog');button.innerHTML=icon
  $('clear').before(button)
  const buttons={}, memory=new Map()
  let host='', prefs={}, changed=()=>{}, opening=()=>{}
  const key=()=> 'nano.shield.1:'+host
  const defaults=()=>({ads:true,pop:true,save:false,dark:false,pick:false,auto:true})
  function save(){
    const data=JSON.stringify(prefs)
    memory.set(host,data)
    try{
      if(data===JSON.stringify(defaults()))localStorage.removeItem(key())
      else localStorage.setItem(key(),data)
    }catch{
      $('shWarning').textContent='设备存储不足。本次修改仅在当前标签页生效。'
      $('shWarning').hidden=false
    }
    render()
  }
  function render(){
    button.hidden=!host
    button.classList.toggle('sh-off',!prefs.ads)
    $('shieldHost').textContent=host
    for(const [k,node] of Object.entries(buttons))node.setAttribute('aria-checked',String(!!prefs[k]))
  }
  function select(h){
    const next=h.toLowerCase().replace(/\.+$/,'')
    if(host===next)return
    if(panel.open)panel.close()
    host=next;prefs=defaults()
    $('shWarning').hidden=true
    try{
      const data=JSON.parse(memory.get(host)??localStorage.getItem(key())??'{}')
      for(const k of ['ads','pop','save','dark','auto','pick'])if(typeof data[k]==='boolean')prefs[k]=data[k]
    }catch{}
    render()
  }
  function action(name,text,parent,fn){
    const item=document.createElement('button')
    item.type='button';item.textContent=text
    if(name)item.id=name
    item.onclick=fn;parent.append(item);return item
  }
  for(const [k,label,note] of [
    ['ads','广告与跟踪',''],['pop','阻止弹窗和自动跳转',''],
    ['save','极致省流','不加载图片、音视频和网页字体'],['dark','强制深色','']
  ]){
    const row=action('sh-'+k,'',$('shRows'),()=>{
      prefs[k]=!prefs[k];save();changed(k)
    })
    row.innerHTML='<span>'+label+(note?'<small>'+note+'</small>':'')+'</span><i aria-hidden="true"></i>'
    row.setAttribute('role','switch');buttons[k]=row
  }
  $('shReset').onclick=()=>{prefs=defaults();save();changed('reset')}
  $('shClose').onclick=()=>panel.close()
  panel.onclick=e=>{
    if(e.target!==panel)return
    const b=panel.getBoundingClientRect()
    if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)panel.close()
  }
  button.onclick=()=>{if(host){opening();panel.showModal()}}
  return {button,panel,select,save,action,get host(){return host},get prefs(){return prefs},
    onChange(fn){changed=fn},onOpen(fn){opening=fn}}
}

function cloudShield(){
  const ui=shieldMenu()
  let recent,stats,pending
  function select(value){
    let h=''
    try{
      const v=value.trim(),u=new URL(/^https?:\/\//i.test(v)?v:'https://'+v)
      if(!u.port&&!u.username&&!u.password&&u.hostname.includes('.'))h=u.hostname
    }catch{}
    ui.select(h)
  }
  const pick=ui.action('sh-pick','',$('shRows'),()=>{
    ui.prefs.pick=!ui.prefs.pick;ui.save();render()
  })
  pick.innerHTML='<span>点选隐藏工具<small>在实时窗口内点选和撤销，仅限当前页</small></span><i aria-hidden="true"></i>'
  pick.setAttribute('role','switch')
  const auto=ui.action('sh-auto','',$('shRows'),()=>{
    ui.prefs.auto=!ui.prefs.auto;ui.save();check()
  })
  auto.setAttribute('role','switch')
  auto.innerHTML='<span>自动更新规则<small>EasyList 和 EasyPrivacy 域名规则</small></span><i aria-hidden="true"></i>'
  function render(){
    const live=mode==='start'
    $('sh-pop').hidden=pick.hidden=!live
    auto.hidden=!ui.prefs.ads
    pick.setAttribute('aria-checked',String(ui.prefs.pick))
    auto.setAttribute('aria-checked',String(ui.prefs.auto))
    const item=live&&recent?.host===ui.host?recent:null
    const info=[]
    if(item)info.push('上次打开时拦截 '+item.blocked+' 次')
    if(ui.prefs.ads&&ui.prefs.auto){
      if(stats?.updated)info.push(stats.count.toLocaleString()+' 条域名规则 · '+new Date(stats.updated).toLocaleDateString('zh-CN'))
      if(!stats)info.push('检查订阅中…')
      else if(stats.status!=='ok')info.push(stats.updated?'更新失败，沿用上次规则':'暂用内置规则，稍后自动重试')
    }
    $('shDetails').textContent=info.join(' · ')
    $('shInfo').textContent=live?'新开窗口时过滤首个页面':mode==='read'?'下次提取正文时生效':'下次截图时生效'
  }
  function check(){
    render()
    if(!ui.prefs.ads||!ui.prefs.auto||pending||Date.now()<(stats?.next||0))return
    pending=api('filters',{}).then(data=>{stats={...data,next:Date.now()+300000}})
      .catch(()=>{stats={status:'unavailable',next:Date.now()+60000}})
      .finally(()=>{pending=null;if(ui.panel.open)render()})
  }
  ui.onChange(check);ui.onOpen(check)
  function options(value){
    select(value)
    const {ads,pop,save,dark,auto,pick}=ui.prefs
    return {ads,pop:mode==='start'&&pop,save,dark,auto,pick:mode==='start'&&pick}
  }
  function record(host,report){
    if(Number.isSafeInteger(report?.blocked))recent={host,blocked:report.blocked,updated:report.updated}
    else recent=null
  }
  return {select,options,record,get host(){return ui.host}}
}

const protection=cloudShield()
load().catch(e=>{say('连接失败，'+e.message,true);show('missingKey',true);$('missingKey').querySelector('h2').textContent='暂时无法连接';$('missingKey').querySelector('p').textContent='请确认 Worker 部署成功且绑定了 SITE，然后重试。'})
