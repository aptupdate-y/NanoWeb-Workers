import {Miniflare,convertV4MiniflareOptions} from 'miniflare'
import {strict as assert} from 'node:assert'
import test from 'node:test'
test('workerd: Pages -> service binding -> SQLite Durable Object',{timeout:35000},async()=>{
  const code=crypto.randomUUID()
  const mf=new Miniflare(convertV4MiniflareOptions({cf:false,host:'127.0.0.1',workers:[
    {name:'backup',modules:true,scriptPath:'scripts/_worker.js',compatibilityDate:'2026-12-01',serviceBindings:{NANO:'nano'}},
    {name:'nano',modules:true,scriptPath:'dist/worker.js',compatibilityDate:'2026-12-01',bindings:{SETUP_KEY:code},durableObjects:{SITE:{className:'NanoSite',useSQLite:true}}}
  ]}))
  const origin='https://demo-nano.pages.dev'
  async function go(path,body,cookie='',o=origin){
    return mf.dispatchFetch(origin+path,{method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
      headers:{Origin:o,'Content-Type':'application/json',Cookie:cookie}})
  }
  try{
    await mf.ready
    const admin='a'.repeat(64),viewer='b'.repeat(64)
    assert.equal((await (await go('/healthz?nonce=bbb')).json()).nonce,'bbb')
    assert.equal((await go('/api/setup',{admin,viewer,code})).status,200)
    const r=await go('/api/login',{proof:viewer})
    assert.equal(r.status,200)
    const cookie=r.headers.get('set-cookie').split(';')[0]
    assert.equal((await (await go('/api/state',null,cookie)).json()).role,'viewer')
    assert.equal((await go('/api/logout',{},cookie,'https://bad.example.org')).status,403)
    assert.equal((await go('/api/logout',{},cookie)).status,200)
    assert.equal((await (await go('/api/state',null,cookie)).json()).role,null)
  }finally{await mf.dispose()}
})
