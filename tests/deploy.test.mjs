import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {selectAccount,workerHost,validateProject} from '../scripts/account.mjs'
import {validateRecord,makeSecrets,renderDirectory,domainClient} from '../scripts/provision.mjs'
const name='nanoweb-12420abcdef1',target=name+'-edge.pages.dev',a='5'.repeat(32),b='3'.repeat(32)
const worker=name+'.demo.workers.dev'
const r={fqdn:'nano-123456abcdef.sitey.my',value:target,status:'active',type:'CNAME',resource_id:'generated',owner_token:crypto.randomUUID(),expires_at:new Date(Date.now()+86400000*30).toISOString()}
test('empty CLI login, multiple accounts, project mismatch and URLs are handled explicitly',()=>{
  const u={loggedIn:true,accounts:[{id:a}]}
  assert.throws(()=>selectAccount({loggedIn:false}))
  assert.equal(selectAccount(u),a)
  assert.throws(()=>selectAccount(u,b))
  u.accounts.push({id:b});assert.equal(selectAccount(u),null);assert.equal(selectAccount(u,b),b)
  validateProject({name});assert.throws(()=>validateProject({name:'nanoweb-../'}))
  assert.equal(workerHost('https://'+worker,name),worker)
  for(const v of [worker,'https://'+worker+'/p','https://demo.'+worker,'https://'+worker+'.org','http://'+worker])assert.throws(()=>workerHost(v,name))
})
test('first deployment can build from a checkout and has no shared setup secret',async()=>{
  const config=JSON.parse(await readFile('wrangler.jsonc','utf8'))
  assert.equal(config.build.command,'node scripts/build.mjs')
  assert.equal(config.browser.binding,'BROWSER')
  assert(!config.vars&&!config.account_id&&!config.services)
  assert.match(await readFile('.dev.vars.example','utf8'),/^SETUP_KEY=$/m)
  const html=await readFile('web/index.html','utf8'),js=await readFile('web/ui.js','utf8')
  for(const id of js.matchAll(/(?:\$|show|put|action)\('([a-zA-Z]+)'/g))assert.ok(html.includes('id="'+id[1]+'"'),id[1])
})
test('domain setup creates a signed discovery page with only public values',async()=>{
  const s=makeSecrets(r,a,target)
  const body=renderDirectory(await readFile('scripts/directory.html.in','utf8'),s,worker)
  for(const value of [s.SITEY_OWNER,s.LEASE_KEY,s.LEASE_UNLOCK,JSON.parse(s.DIRECTORY_SIGNING_KEY).d,'~MAIN~','~PUBLIC~'])assert(!body.includes(value))
  for(const value of [r.fqdn,target,worker,JSON.parse(s.DIRECTORY_SIGNING_KEY).x])assert(body.includes(value))
  for(const patch of [{value:'wrong.example.org'},{type:'A'},{expires_at:'bad'},{owner_token:''},{fqdn:'demo.example.com'}])
    assert.throws(()=>validateRecord({...r,...patch},target))
})
test('Sitey and Pages are isolated, setup rechecks ownership, then reuses existing Pages binding',async()=>{
  let posts=0,created=false,changed=false
  const token=crypto.randomUUID()
  const client=domainClient(a,target,token,async(url,options)=>{
    assert.equal(options.redirect,'error')
    const auth=options.headers.Authorization,method=options.method
    let result,data
    if(url.startsWith('https://sitey.my/')){
      if(method==='POST'){
        assert(!auth);data=r
        assert.deepEqual(JSON.parse(options.body),{subdomain:r.fqdn.split('.')[0],domain:'sitey.my',type:'CNAME',value:target})
      }else{
        assert.equal(auth,'Bearer '+r.owner_token)
        data={subdomains:[changed?{...r,resource_id:'other'}:r]}
      }
    }else{
      assert.equal(auth,'Bearer '+token);assert(url.startsWith('https://api.cloudflare.com/client/v4/accounts/'+a+'/pages/projects/'+name+'-edge'))
      if(!url.endsWith('/domains'))result={name:name+'-edge',subdomain:target}
      else if(method==='GET')result=created?[{name:r.fqdn,status:'active'}]:[]
      else{posts++;created=true;assert.deepEqual(JSON.parse(options.body),{name:r.fqdn});result={name:r.fqdn,status:'pending'}}
    }
    return Response.json({success:true,data,result})
  })
  await client.check()
  const record=await client.create(r.fqdn.split('.')[0])
  assert.equal(await client.attach(record),false)
  assert.equal(await client.attach(record),true)
  changed=true;await assert.rejects(client.attach(record));assert.equal(posts,1)
})
