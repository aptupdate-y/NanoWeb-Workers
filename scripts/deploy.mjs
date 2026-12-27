import {randomBytes} from 'node:crypto'
import {mkdir,copyFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {read,json,write,save,exists,run,authorize,validateProject,workerHost} from './account.mjs'
import './build.mjs'

const flags=new Set(process.argv.slice(2))
const pages=!flags.has('--worker-only'),dry=flags.has('--dry-run')
const stateFile='.nano/project.json'
const urlsIn=text=>text.match(/https:\/\/[a-z0-9.-]+/gi)||[]
const pgDir=resolve('.out/entry')
async function health(origin){
  for(let n=0;n<3;n++){
    const nonce=randomBytes(10).toString('hex')
    try{
      const r=await fetch(origin+'/healthz?nonce='+nonce,{redirect:'error',signal:AbortSignal.timeout(6000)})
      const b=await r.json()
      if(r.ok&&b.nonce===nonce&&b.app==='NanoWeb Workers')return true
    }catch{}
    if(n<2)await new Promise(f=>setTimeout(f,1600))
  }
  return false
}
async function check(urls){
  const list=[...new Set(urls)].filter(u=>/^https:\/\/[a-z0-9.-]+$/.test(u))
  await write('.nano/check.html',(await read('scripts/check.html')).replace('></textarea>','>'+list.join('\n')+'</textarea>'))
  const good=await Promise.all(list.map(health))
  for(const [i,url] of list.entries())console.log(good[i]?'[可以访问]':'[等待生效或检查网络]',url)
  console.log('用浏览器打开 .nano/check.html 可重测网址。实时窗口需要单独验证。')
  if(!good.some(Boolean))console.log('未能从本机验证可用入口。请先在 Cloudflare 控制台查看部署和域名状态。')
}
async function deploy(){
  for(const f of flags)if(!['--worker-only','--dry-run','--no-login','--preview'].includes(f))throw Error('不支持的参数 '+f)
  if(!pages&&flags.has('--preview'))throw Error('--preview 需要 Pages 入口')
  await mkdir('.out',{recursive:true,mode:0o700})
  const existing=!dry&&await exists(stateFile)
  const state=existing?await json(stateFile):{name:'nanoweb-'+randomBytes(6).toString('hex')}
  validateProject(state)
  if(state.internalRotation)throw Error('检测到自定义服务绑定。请先保留原来的 Worker 配置，停止自动覆盖。')
  const cfg=await json('wrangler.jsonc')
  delete cfg.$schema
  delete cfg.build
  cfg.name=state.name;cfg.main='../src/cloud.mjs'
  if(pages||state.pagesCreated)cfg.triggers={crons:['17 0,6,12,18 * * *']}
  const config=dry?'.out/wrangler.json':'.nano/wrangler.json'
  if(!dry)await mkdir('.nano',{recursive:true,mode:0o700})
  await save(config,cfg)
  const cmd=['deploy','--config',config]
  console.log('1/4  正在检查 Worker 与绑定配置…')
  await run([...cmd,'--dry-run','--outdir',resolve('.out/worker')])
  const edge=state.name+'-edge'
  if(pages){
    const pg=await json('scripts/wrangler.example.json')
    pg.name=edge;pg.services[0].service=state.name
    await mkdir(resolve(pgDir,'build'),{recursive:true})
    await copyFile('scripts/_worker.js',resolve(pgDir,'build/_worker.js'))
    await write(resolve(pgDir,'build/index.html'),'<!doctype html><title>NanoWeb</title>Check the NANO service binding.')
    await save(resolve(pgDir,'wrangler.json'),pg)
    await run(['pages','functions','build','--build-output-directory','build','--outfile','../pages.js'],pgDir)
  }
  if(dry){console.log('预检通过。未登录、未发布，也未生成密钥。');return}
  console.log('2/4  正在核对 Cloudflare 授权…')
  state.account=await authorize(state,{pages,noLogin:flags.has('--no-login')})
  await save(stateFile,state)
  const secret='.nano/bootstrap.json'
  if(!state.deployed){
    if(!await exists(secret))await save(secret,{SETUP_KEY:randomBytes(24).toString('base64url')},true)
    cmd.push('--secrets-file',resolve(secret))
  }
  console.log('3/4  发布 '+state.name+'…')
  const result=await run(cmd)
  state.deployed=true
  const main=urlsIn(result).find(u=>{try{return !!workerHost(u,state.name)}catch{return false}})
  if(main)state.workerUrl=main
  await save(stateFile,state)
  const urls=state.workerUrl?[state.workerUrl]:[]
  let issue
  if(pages)try{
    if(!state.pagesCreated){
      const projects=JSON.parse(await run(['pages','project','list','--json'],pgDir,true))
      const found=Array.isArray(projects)&&projects.some(p=>p.name===edge||p['Project Name']===edge)
      if(!found){
        state.pagesIntent=true;await save(stateFile,state)
        await run(['pages','project','create',edge,'--production-branch','main'],pgDir)
      }
      else if(!state.pagesIntent)throw Error('同名 Pages 项目已存在，未覆盖。')
      delete state.pagesIntent;state.pagesCreated=true;await save(stateFile,state)
    }
    const upload=branch=>run(['pages','deploy','build','--project-name',edge,'--branch',branch,'--commit-dirty=true'],pgDir)
    await upload('main')
    state.pagesReady=true;await save(stateFile,state)
    urls.unshift('https://'+edge+'.pages.dev')
    if(flags.has('--preview'))urls.push(...urlsIn(await upload('preview')).filter(u=>u.endsWith('.'+edge+'.pages.dev')))
  }catch(err){issue=err;console.error('Pages 尚未完成。Worker 已发布，可在原目录重试。')}
  console.log('4/4  检查入口…')
  await check(urls)
  if(await exists(secret))console.log('首次打开首页时，请从 .nano/bootstrap.json 复制 SETUP_KEY 的值，不带引号。')
  console.log('请保留 .nano 目录用于升级，切勿上传或分享。')
  if(issue)throw issue
}
deploy().catch(e=>{console.error(e.message);process.exitCode=1})
