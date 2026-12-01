import {existsSync,readdirSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import type {FastifyInstance} from 'fastify'
import {ApiError} from './database.js'

const contentTypes:Readonly<Record<string,string>>={
  js:'text/javascript; charset=utf-8',
  css:'text/css; charset=utf-8',
}

export function registerOfficeStatic(app:FastifyInstance){
  const root=resolve('dist/office')
  const index=join(root,'index.html')
  if(!existsSync(index))return
  const assets=new Map(readdirSync(join(root,'assets'),{withFileTypes:true})
    .filter(item=>item.isFile()&&/^[A-Za-z0-9_-]+\.(js|css)$/.test(item.name))
    .map(item=>[item.name,{path:join(root,'assets',item.name),type:contentTypes[item.name.split('.').at(-1)!]}]))
  app.get('/',(_,reply)=>reply.redirect('/office/'))
  app.get('/office',(_,reply)=>reply.redirect('/office/'))
  app.get('/office/',async(_,reply)=>reply.type('text/html; charset=utf-8')
    .header('Cache-Control','no-cache')
    .header('X-Content-Type-Options','nosniff')
    .header('Referrer-Policy','no-referrer')
    .header('Content-Security-Policy',"default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; connect-src 'self' wss:; img-src 'self' data: blob:; worker-src 'self' blob:; base-uri 'none'; object-src 'none'")
    .send(await readFile(index)))
  app.get<{Params:{name:string}}>('/office/assets/:name',async(request,reply)=>{
    const asset=assets.get(request.params.name)
    if(!asset)throw new ApiError(404,'NOT_FOUND','Berkas aplikasi tidak ditemukan.')
    return reply.type(asset.type).header('X-Content-Type-Options','nosniff')
      .header('Cache-Control','public,max-age=31536000,immutable').send(await readFile(asset.path))
  })
}
