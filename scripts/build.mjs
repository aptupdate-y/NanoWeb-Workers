import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('..',import.meta.url)))
const read = async path=>readFile(path,'utf8')
const files = {'/entry.html':['entry.html','text/html'], '/':['index.html','text/html'], '/ui.css':['ui.css','text/css'], '/ui.js':['ui.js','text/javascript'], '/mark.svg':['mark.svg','image/svg+xml']}
const assets = {}
for (const [path,[name,mime]] of Object.entries(files)) assets[path]=[await read('web/'+name),mime]
await mkdir('dist',{recursive:true})
const bundle='const assets='+JSON.stringify(assets)+';\n'+await read('src/core.mjs')+'\n'+await read('src/lease.mjs')+'\n'+ (await read('src/worker.mjs')).replace(/^import .* from '.\/core.mjs'\n/m,'')
await writeFile('dist/worker.js',bundle)
console.log('NanoWeb Workers  ·  '+Buffer.byteLength(bundle)+' bytes / dist/worker.js')
