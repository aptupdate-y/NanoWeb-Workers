// Small, resumable Sitey + Pages setup. Never send a Cloudflare token to Sitey.
import {generateKeyPairSync,randomBytes} from 'node:crypto'
const api='https://sitey.my/api/v1/subdomains'
const label=/^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.sitey\.my$/
export function validateRecord(r,target,now=Date.now()){
  if(!label.test(r?.fqdn)||r.type!=='CNAME'||r.value?.replace(/\.$/,'')!==target||
    typeof r.owner_token!=='string'||!r.owner_token||typeof r.resource_id!=='string'||!r.resource_id||
    !(Date.parse(r.expires_at)>now))throw Error('Sitey 记录不完整、已到期或指向其他项目，未写入 Worker。')
  return r
}
export function makeSecrets(record,account,target){
  const r=validateRecord(record,target)
  const {privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
  return {LEASE_UNLOCK:randomBytes(24).toString('base64url'),LEASE_KEY:randomBytes(32).toString('hex'),
    LEASE_HOST:r.fqdn,LEASE_TARGET:target,LEASE_ACCOUNT:account,LEASE_EXPIRY:r.expires_at,
    SITEY_OWNER:r.owner_token,SITEY_ID:r.resource_id,
    DIRECTORY_SIGNING_KEY:JSON.stringify(privateKey.export({format:'jwk'}))}
}
export function renderDirectory(template,secrets,worker){
  const {kty,crv,x,y}=JSON.parse(secrets.DIRECTORY_SIGNING_KEY)
  if(!label.test(secrets.LEASE_HOST)||!/^nanoweb-[a-f0-9]{12}-edge\.pages\.dev$/.test(secrets.LEASE_TARGET)||
    !/^[a-z0-9.-]+$/.test(worker)||kty!=='EC'||crv!=='P-256'||![x,y].every(v=>/^[A-Za-z0-9_-]{43}$/.test(v)))
    throw Error('本地配置无效。')
  return template.replaceAll('~PUBLIC~',JSON.stringify({kty,crv,x,y}))
    .replaceAll('~MAIN~',secrets.LEASE_HOST).replaceAll('~BACKUP~',secrets.LEASE_TARGET).replaceAll('~CF~',worker)
}
export function domainClient(account,target,token,send=fetch){
  if(!/^[0-9a-f]{32}$/i.test(account)||!/^nanoweb-[a-f0-9]{12}-edge\.pages\.dev$/.test(target)||!token)
    throw Error('Cloudflare 账号或 Pages 项目无效。')
  const project=target.split('.')[0]
  const base='https://api.cloudflare.com/client/v4/accounts/'+account+'/pages/projects/'+project
  async function request(url,auth,body){
    const r=await send(url,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(25000),
      headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+auth}:{})},body:body?JSON.stringify(body):undefined})
    const b=await r.json().catch(()=>null)
    if(!r.ok||!b?.success)throw Error((url.startsWith(base)?'Cloudflare Pages':'Sitey')+' 请求失败（HTTP '+r.status+'）。请检查授权、网络和配额。')
    return b
  }
  return {
    async check(){
      const p=(await request(base,token)).result
      if(p?.name!==project||p.subdomain!==target)throw Error('Pages 地址与本项目不一致。')
      await request(base+'/domains',token)
    },
    async create(subdomain){
      if(!/^nano-[a-f0-9]{12}$/.test(subdomain))throw Error('临时名称不正确。')
      return (await request(api,null,{subdomain,domain:'sitey.my',type:'CNAME',value:target})).data
    },
    async attach(record){
      const r=validateRecord(record,target)
      let own
      for(let attempt=0;attempt<5;attempt++){
        const list=(await request(api,r.owner_token)).data?.subdomains
        own=list?.find(x=>x.resource_id===r.resource_id)
        if(own?.status!=='provisioning'||attempt===4)break
        await new Promise(done=>setTimeout(done,2500))
      }
      if(!own||own.status!=='active'||own.type!=='CNAME'||own.value?.replace(/\.$/,'')!==target||
        (own.fqdn||own.subdomain+'.'+own.domain)!==r.fqdn)throw Error('Sitey 尚未确认归属和指向。稍后在同一目录重试。')
      const domains=(await request(base+'/domains',token)).result
      if(!Array.isArray(domains))throw Error('无法读取 Pages 绑定。')
      const domain=domains.find(d=>d.name===r.fqdn)||(await request(base+'/domains',token,{name:r.fqdn})).result
      if(domain?.name!==r.fqdn)throw Error('绑定返回的域名不一致。')
      return domain.status==='active'
    }
  }
}
