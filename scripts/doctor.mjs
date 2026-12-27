import {root,json,exists,validateProject,workerHost} from './account.mjs'
import {randomBytes} from 'node:crypto'
process.chdir(root)
let errors=0
function result(ok,label){console.log(ok?'[通过]':'[检查]',label);if(!ok)errors++}
async function verify(){
  const [major,minor]=process.versions.node.split('.').map(Number)
  result(major>=24||major===22&&minor>=19,'Node.js '+process.versions.node+'，推荐 24 LTS')
  result(await exists('node_modules/wrangler/bin/wrangler.js'),'本地 Wrangler，缺少请运行 npm ci')
  const cfg=await json('wrangler.jsonc')
  result(cfg.browser?.binding==='BROWSER'&&cfg.durable_objects?.bindings?.some(x=>x.name==='SITE'&&x.class_name==='NanoSite')&&
    cfg.migrations?.some(x=>x.new_sqlite_classes?.includes('NanoSite')),'BROWSER、SITE 与 SQLite 迁移')
  if(!await exists('.nano/project.json')){
    console.log('未发现本地部署记录。网页按钮部署的项目请在 Cloudflare 控制台查看。');return
  }
  const state=await json('.nano/project.json')
  validateProject(state)
  const hosts=[workerHost(state.workerUrl,state.name),state.pagesReady?state.name+'-edge.pages.dev':''].filter(Boolean)
  result(hosts.length>0,'本地入口记录')
  for(const host of hosts){
    const nonce=randomBytes(12).toString('hex')
    try{
      const r=await fetch('https://'+host+'/healthz?nonce='+nonce,{redirect:'error',signal:AbortSignal.timeout(8000)})
      const b=await r.json()
      result(r.ok&&b.app==='NanoWeb Workers'&&b.nonce===nonce,host)
    }catch{result(false,host+' 未响应，请检查 DNS、HTTPS 或更换网络复测')}
  }
  console.log('自检不登录、不消费实时浏览额度。')
}
verify().catch(()=>{result(false,'配置文件无法读取或内容不匹配，请检查安装目录。')}).finally(()=>{if(errors)process.exitCode=1})
