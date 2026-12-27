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
export async function startBrowser(br,url,created) {
  const {sessionId}=await br.acquire({keepAlive:60000,recording:false})
  insist(sessionId,502,'云端会话创建失败')
  created(sessionId)
  const target=await br.devtools.newTarget(sessionId,url)
  insist(target?.id,502,'浏览器标签页未能创建')
  await br.devtools.activateTarget(sessionId,target.id)
  return {link:await getLink(br,sessionId,target.id),target:target.id}
}
export async function quick(br,mode,url) {
  const image=mode==='shot'
  const resp=await br.quickAction(image?'screenshot':'markdown',{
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
