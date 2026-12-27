import {resolve} from 'node:path'
import {randomBytes} from 'node:crypto'
import {root,read,json,exists,write,save,run,ask,authorize,validateProject,workerHost} from './account.mjs'
import {validateRecord,makeSecrets,renderDirectory,domainClient} from './provision.mjs'
process.chdir(root)
const cfg='.nano/wrangler.json', stateFile='.nano/project.json', source='.nano/sitey.json'
const dest='.nano/domain-secrets.json', pending='.nano/sitey-request.json'
async function setup(){
  if(!await exists(stateFile))throw Error('请先在本目录运行安装脚本，完成 Worker 和 Pages 部署。')
  const state=await json(stateFile)
  validateProject(state)
  const config=await json(cfg)
  if(!state.deployed||!state.pagesReady||config.name!==state.name||
     !config.triggers?.crons.includes('17 0,6,12,18 * * *'))throw Error('请在原目录执行 npm run deploy，确保 Pages 已部署。')
  const target=state.name+'-edge.pages.dev'
  const account=await authorize(state)
  const current=JSON.parse(await run(['secret','list','--config',cfg],root,true))
  if(!Array.isArray(current))throw Error('无法核对 Worker Secrets。')
  if(current.some(x=>x.name==='LEASE_KEY')){
    console.log('此项目已经启用域名模块，不会覆盖密钥。管理入口 https://'+target+'/#domains')
    return
  }
  const get=async()=>JSON.parse(await run(['auth','token','--json'],root,true)).token
  const client=domainClient(account,target,await get())
  await client.check()
  if(!await exists(source)){
    if(await exists(dest)||await exists(pending))
      throw Error('已有申请记录，请先核对 .nano/sitey-request.json 和原始 Sitey 回执，未重复申请。见 DOMAINS.md。')
    console.log('将通过 Sitey 申请 1 个免费随机子域名，CNAME 指向 '+target+'，并绑定本项目。')
    console.log('请先阅读 https://sitey.my/terms 。只有输入 YES 才会提交。')
    if(await ask('确认申请 > ')!=='YES'){console.log('已取消。');return}
    const name='nano-'+randomBytes(6).toString('hex')
    await save(pending,{name,target},true)
    const record=await client.create(name)
    await save(source,{data:record},true)
    if(record?.fqdn!==name+'.sitey.my')throw Error('返回地址不一致，请核对 .nano/sitey.json。')
  }
  const record=validateRecord((await json(source)).data,target)
  console.log('核对初始域名与 Pages 绑定…')
  const ready=await client.attach(record)
  if(!await exists(dest))await save(dest,makeSecrets(record,account,target),true)
  const secrets=await json(dest)
  if(secrets.LEASE_ACCOUNT!==account||secrets.LEASE_TARGET!==target||secrets.SITEY_ID!==record.resource_id||
     secrets.LEASE_HOST!==record.fqdn||secrets.SITEY_OWNER!==record.owner_token)throw Error('本地密钥与项目不匹配。')
  const official=workerHost(state.workerUrl,state.name)||target
  await write('.nano/latest.html',renderDirectory(await read('scripts/directory.html.in'),secrets,official))
  await run(['secret','bulk',resolve(dest),'--config',cfg],root,true)
  console.log('域名模块已启用。请将 .nano 目录保密。')
  console.log('初始入口 https://'+record.fqdn+'  '+(ready?'Pages 已激活':'正在验证，请等待证书就绪'))
  console.log('固定入口 https://'+target+'/entry')
  console.log('打开 https://'+target+'/#domains ，用管理密码登录。')
  console.log('在 .nano/domain-secrets.json 中复制 LEASE_UNLOCK 的值作为域名管理码。')
  console.log('如需自动轮换，请在后台保存独立 Pages 编辑令牌，选择“到期前 7 天轮换”，然后点“立即检查”。')
}
setup().catch(e=>{
  console.error(e instanceof SyntaxError?'无法解析项目配置，请查看 DOMAINS.md。':e.message)
  process.exitCode=1
})
