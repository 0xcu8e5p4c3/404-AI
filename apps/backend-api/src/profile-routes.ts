import type {FastifyInstance} from 'fastify'
import type pg from 'pg'
import {z} from 'zod'
import {ApiError,transaction} from './database.js'
import {envelope,ownerHttp} from './owner-http.js'
import {providerName,readOpenRouterModel,saveSecret} from './profile-secrets.js'

export function githubMarkdown(input:string){
  const url=URL.parse(input)
  if(!url||url.origin!=='https://github.com'||url.username||url.password||url.search||url.hash){
    throw new ApiError(400,'INVALID_GITHUB_LINK','Gunakan tautan file Markdown dari github.com.')
  }
  const parts=url.pathname.split('/').slice(1)
  const [owner,repo,kind,ref,...path]=parts
  if(kind!=='blob'||!owner||!repo||!ref||!path.length||
    !/^[A-Za-z0-9-]+$/.test(owner)||!/^[A-Za-z0-9_.-]+$/.test(repo)||
    !/^[A-Za-z0-9_.-]+$/.test(ref)||path.some(part=>!part||!/^[A-Za-z0-9_.%~-]+$/.test(part))||
    !/\.md$/i.test(path.at(-1)!)){
    throw new ApiError(400,'INVALID_GITHUB_LINK','Pilih file .md dengan nama branch sederhana atau commit SHA.')
  }
  let decoded:string[]
  try{decoded=path.map(part=>decodeURIComponent(part))}catch{
    throw new ApiError(400,'INVALID_GITHUB_LINK','Path file GitHub tidak valid.')
  }
  if(decoded.some(part=>part==='.'||part==='..'||/[\/\\\p{Cc}]/u.test(part))){
    throw new ApiError(400,'INVALID_GITHUB_LINK','Path file GitHub tidak valid.')
  }
  const endpoint=new URL(`https://api.github.com/repos/${owner}/${repo}/contents/${decoded.map(encodeURIComponent).join('/')}`)
  endpoint.searchParams.set('ref',ref)
  return {endpoint,name:decoded.at(-1)!.replace(/\.md$/i,'')}
}
const contents=z.object({type:z.literal('file'),encoding:z.literal('base64'),content:z.string(),size:z.number().int().min(1).max(20_000)})

export function registerProfile(app:FastifyInstance,pool:pg.Pool,ownerId:string,key?:string,requestGitHub=fetch){
  const http=ownerHttp(pool,ownerId)
  async function modelOperation<T>(operation:()=>Promise<T>){
    try{return await operation()}
    catch(error){
      const {code}=error as {code?:string}
      if(code==='42P01'||code==='42703'){
        throw new ApiError(503,'OPENROUTER_MODEL_MIGRATION_REQUIRED','Penyimpanan model belum siap. Terapkan migrasi 015 pada database server.')
      }
      if(code==='55P03'||code==='57014'){
        throw new ApiError(503,'OPENROUTER_MODEL_BUSY','Database sedang sibuk. Coba lagi.')
      }
      throw error
    }
  }
  app.get('/api/v1/profile',async(request,reply)=>{
    reply.header('Cache-Control','no-store')
    return http.read(request,async (client,actor)=>{
      const {rows}=await client.query("select provider,updated_at from nexus.profile_credentials where provider <> 'github' order by provider")
      const {rows:[schema]}=await client.query<{available:boolean}>(
        "select to_regclass('nexus.profile_openrouter_settings') is not null as available")
      return {telegram_id:ownerId,storage_enabled:Boolean(key),credentials:rows,
        openrouter_model:schema.available?(await readOpenRouterModel(client,actor)??null):null}
    })
  })
  app.get('/api/v1/profile/openrouter-model',async(request,reply)=>{
    reply.header('Cache-Control','no-store')
    return modelOperation(()=>http.read(request,async(client,actor)=>({model:await readOpenRouterModel(client,actor)??null})))
  })
  app.post('/api/v1/profile/openrouter-model',async(request,reply)=>{
    const actor=await http.actor(request)
    const {model}=z.strictObject({
      model:z.string().trim().max(200).regex(/^[a-z0-9_.-]+\/[a-z0-9_.-]+(?::[a-z0-9_.-]+)*$/i).nullable(),
    }).parse(request.body)
    reply.header('Cache-Control','no-store')
    await modelOperation(()=>transaction(pool,async client=>{
      await client.query("set local lock_timeout='2s'")
      if(model===null){
        await client.query('delete from nexus.profile_openrouter_settings where user_id=$1',[actor])
      }else{
        await client.query(`insert into nexus.profile_openrouter_settings(user_id,model) values($1,$2)
          on conflict(user_id) do update set model=excluded.model`,[actor,model])
      }
    },actor))
    return envelope(request,{model})
  })
  app.post('/api/v1/profile/credentials/:provider',async(request,reply)=>{
    const actor=await http.actor(request)
    const {provider}=z.object({provider:providerName.exclude(['github'])}).parse(request.params)
    const input=z.discriminatedUnion('action',[
      z.strictObject({action:z.literal('save'),api_key:z.string().trim().min(8).max(2048).regex(/^[\x21-\x7e]+$/)}),
      z.strictObject({action:z.literal('remove')}),
    ]).parse(request.body)
    reply.header('Cache-Control','no-store')
    if(input.action==='save'&&!key)throw new ApiError(503,'PROFILE_STORAGE_DISABLED','Atur PROFILE_ENCRYPTION_KEY di backend.')
    await transaction(pool,async client=>{
      if(input.action==='remove'){
        await client.query('delete from nexus.profile_credentials where user_id=$1 and provider=$2',[actor,provider])
        return
      }
      const encrypted=saveSecret(input.api_key,Buffer.from(key!,'hex'),actor,provider)
      await client.query(`insert into nexus.profile_credentials(user_id,provider,ciphertext) values($1,$2,$3)
        on conflict(user_id,provider) do update set ciphertext=excluded.ciphertext,updated_at=now()`,[actor,provider,encrypted])
    },actor)
    return envelope(request,{provider,configured:input.action==='save'})
  })
  app.post('/api/v1/skills/github-preview',{config:{rateLimit:{max:15,timeWindow:'1 minute'}}},async(request,reply)=>{
    await http.actor(request)
    const {link}=z.strictObject({link:z.string().trim().max(600)}).parse(request.body)
    const {endpoint,name}=githubMarkdown(link)
    let response:Response
    try{
      response=await requestGitHub(endpoint,{redirect:'error',signal:AbortSignal.timeout(8000),headers:{
        Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',
      }})
    }catch{throw new ApiError(502,'GITHUB_UNAVAILABLE','GitHub belum dapat dihubungi.')}
    if(!response.ok)throw new ApiError(422,'GITHUB_SKILL_UNAVAILABLE','File tidak dapat dibaca. Periksa tautan dan pastikan repositori dapat diakses publik.')
    const size=Number(response.headers.get('content-length'))
    if(size>36_000)throw new ApiError(422,'SKILL_TOO_LARGE','Berkas skill terlalu besar.')
    const reader=response.body?.getReader()
    if(!reader)throw new ApiError(422,'INVALID_SKILL','Respons GitHub kosong.')
    const chunks:Uint8Array[]=[]
    let bytes=0
    try{
      for(;;){
        const {done,value}=await reader.read()
        if(done)break
        bytes+=value.length
        if(bytes>36_000)throw new ApiError(422,'SKILL_TOO_LARGE','Berkas skill terlalu besar.')
        chunks.push(value)
      }
    }finally{await reader.cancel().catch(()=>{})}
    let instructions:string
    try{
      const result=contents.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      instructions=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(result.content,'base64')).trim()
    }catch{throw new ApiError(422,'INVALID_SKILL','GitHub harus mengembalikan file Markdown UTF-8.')}
    if(!instructions||instructions.length>5000||instructions.includes('\0')){
      throw new ApiError(422,'INVALID_SKILL','Skill harus berupa teks dengan panjang 1–5000 karakter.')
    }
    reply.header('Cache-Control','no-store')
    return envelope(request,{name,instructions})
  })
}
