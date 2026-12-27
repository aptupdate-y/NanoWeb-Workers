import {spawn} from 'node:child_process'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline/promises'
import {readFile,writeFile,access,rename} from 'node:fs/promises'
import {randomBytes} from 'node:crypto'

export const root=fileURLToPath(new URL('..',import.meta.url))
const cli=resolve(root,'node_modules/wrangler/bin/wrangler.js')
export const read=path=>readFile(path,'utf8')
export const json=async path=>JSON.parse((await read(path)).replace(/^\uFEFF/,''))
export const exists=path=>access(path).then(()=>true,()=>false)
export const write=(path,body)=>writeFile(path,body,{mode:0o600})
export async function save(path,value,once=false){
  const data=JSON.stringify(value,null,2)+'\n'
  if(once)return writeFile(path,data,{mode:0o600,flag:'wx'})
  const tmp=path+'.'+randomBytes(8).toString('hex')
  await writeFile(tmp,data,{mode:0o600,flag:'wx'})
  await rename(tmp,path)
}
const env={...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_HIDE_BANNER:'true',NO_COLOR:'1'}
export function run(args,cwd=root,silent=false){
  return new Promise((ok,fail)=>{
    const child=spawn(process.execPath,[cli,...args],{cwd,env,stdio:['inherit','pipe','pipe']})
    let out=''
    child.stdout.on('data',data=>{out+=data;if(!silent)process.stdout.write(data)})
    child.stderr.on('data',data=>{if(!silent)process.stderr.write(data)})
    child.on('error',fail)
    child.on('close',code=>code===0?ok(out):fail(Error('Wrangler '+args[0]+' 未成功，退出码 '+code)))
  })
}
export async function ask(question){
  if(!process.stdin.isTTY)throw Error('需要在交互式终端运行。')
  const rl=createInterface({input:process.stdin,output:process.stdout})
  try{return (await rl.question(question)).trim()}finally{rl.close()}
}
export function selectAccount(user,wanted){
  if(!user?.loggedIn)throw Error('尚未登录 Cloudflare。')
  const ids=user.accounts?.map(a=>a.id).filter(x=>/^[0-9a-f]{32}$/i.test(x))||[]
  if(wanted&&!ids.includes(wanted))throw Error('当前账号与项目不匹配。请切换 Cloudflare 账号后重试。')
  if(!ids.length)throw Error('无法列出 Cloudflare 账号，请检查账户读取权限。')
  return wanted||(ids.length===1?ids[0]:null)
}
export async function authorize(state,{pages=true,noLogin=false}={}){
  const who=async()=>JSON.parse(await run(['whoami','--json'],root,true))
  let u=await who().catch(()=>null)
  if(!u?.loggedIn){
    if(noLogin||process.env.CLOUDFLARE_API_TOKEN)throw Error('当前 Cloudflare 授权不可用，请核对登录状态。')
    console.log('按 Wrangler 提示打开 Cloudflare 官网，输入设备码并授权。请勿将设备码发给他人。')
    await run(['login','--device','--browser=false','--scopes','account:read','user:read','workers:write','workers_scripts:write',...(pages?['pages:write']:[])])
    u=await who()
  }
  if(state.account&&env.CLOUDFLARE_ACCOUNT_ID&&state.account!==env.CLOUDFLARE_ACCOUNT_ID)
    throw Error('环境变量与已保存的项目账号不一致，未做更改。')
  let account=selectAccount(u,state.account||env.CLOUDFLARE_ACCOUNT_ID)
  if(!account){
    u.accounts.forEach((a,i)=>console.log(i+1,a.name,'…'+a.id.slice(-6)))
    const index=Number(await ask('请选择要使用的 Cloudflare 账号序号 > '))-1
    if(!Number.isInteger(index)||!u.accounts[index])throw Error('账号序号无效。')
    account=selectAccount(u,u.accounts[index].id)
  }
  env.CLOUDFLARE_ACCOUNT_ID=account
  return account
}
export function validateProject(s){
  if(!/^nanoweb-[0-9a-f]{12}$/.test(s?.name))throw Error('本地项目配置不完整，请恢复 .nano 目录。')
}
export function workerHost(url,name){
  if(!url)return ''
  const u=new URL(url)
  const labels=u.hostname.split('.')
  if(u.origin!==url||u.protocol!=='https:'||u.port||labels.length!==4||labels[0]!==name||
     !/^[a-z0-9-]+$/.test(labels[1])||labels.slice(2).join('.')!=='workers.dev')
    throw Error('Worker 地址与本项目不匹配。')
  return u.hostname
}
