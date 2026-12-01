import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'

export type Platform='youtube'|'instagram'|'facebook'
type Input={platform:Platform; account:string; title:string; caption:string; bytes:Buffer; madeForKids?:boolean|null; syntheticMedia?:boolean|null}
type Verification={state:'published';url:string}|{state:'pending'|'failed'}
const id=z.string().regex(/^[A-Za-z0-9_-]{1,100}$/)
const videoId=z.string().regex(/^[A-Za-z0-9_-]{11}$/)
const digitalId=z.string().regex(/^\d{1,30}$/)
const graph='https://graph.facebook.com'
const google='https://www.googleapis.com'
const failure=()=>new Error('PLATFORM_REJECTED')

export class Platforms {
  constructor(private version:string,private request=fetch,private wait=delay){}
  private async send(url:URL|string,token:string,signal:AbortSignal,init:RequestInit={}){
    signal.throwIfAborted()
    const response=await this.request(url,{
      ...init,redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(90_000)]),
      headers:{Authorization:`Bearer ${token}`,...init.headers},
    })
    if(!response.ok)throw failure()
    return response
  }
  private async json(url:URL|string,token:string,signal:AbortSignal,init?:RequestInit){
    return (await this.send(url,token,signal,init)).json() as Promise<unknown>
  }
  private endpoint(path:string,params:Record<string,string>={}){
    return `${graph}/${this.version}/${path}?${new URLSearchParams(params)}`
  }
  private async upload(url:string,bytes:Buffer,token:string,signal:AbortSignal,meta=true){
    const target=new URL(url)
    const allowed=meta?target.origin==='https://rupload.facebook.com':
      target.origin===google&&target.pathname.startsWith('/upload/youtube/')
    if(!allowed||target.username||target.password)throw failure()
    const options:RequestInit=meta?{
      method:'POST',headers:{Authorization:`OAuth ${token}`,offset:'0',file_size:String(bytes.length),'Content-Type':'application/octet-stream'},
    }:{method:'PUT',headers:{'Content-Type':'video/mp4','Content-Length':String(bytes.length)}}
    const response=await this.send(target,token,signal,{...options,body:new Uint8Array(bytes)})
    if(meta){
      const result=z.object({success:z.literal(true)}).safeParse(await response.json())
      if(!result.success)throw failure()
      return null
    }
    return videoId.parse(z.object({id:videoId}).parse(await response.json()).id)
  }
  async publish(input:Input,token:string,signal:AbortSignal,authorize:()=>Promise<void>){
    if(input.platform==='youtube'){
      if(input.madeForKids==null||input.syntheticMedia==null)throw new Error('YOUTUBE_DECLARATION_REQUIRED')
      const account=z.object({items:z.array(z.object({id}))}).parse(await this.json(
        `${google}/youtube/v3/channels?part=id&mine=true`,token,signal))
      if(!account.items.some(channel=>channel.id===input.account))throw new Error('ACCOUNT_MISMATCH')
      await authorize()
      const start=await this.send(`${google}/upload/youtube/v3/videos?part=snippet,status&uploadType=resumable`,token,signal,{
        method:'POST',headers:{'Content-Type':'application/json','X-Upload-Content-Type':'video/mp4',
          'X-Upload-Content-Length':String(input.bytes.length)},
        body:JSON.stringify({snippet:{title:input.title,description:input.caption,categoryId:'22'},
          status:{privacyStatus:'public',selfDeclaredMadeForKids:input.madeForKids,containsSyntheticMedia:input.syntheticMedia}}),
      })
      const location=start.headers.get('location')
      if(!location)throw failure()
      await authorize()
      const remote=await this.upload(location,input.bytes,token,signal,false)
      if(!remote)throw failure()
      return remote
    }
    if(input.platform==='instagram'){
      await authorize()
      const start=z.object({id:digitalId,uri:z.url()}).parse(await this.json(this.endpoint(`${input.account}/media`),token,signal,{
        method:'POST',body:new URLSearchParams({media_type:'REELS',upload_type:'resumable',caption:input.caption}),
      }))
      await authorize()
      await this.upload(start.uri,input.bytes,token,signal)
      for(let attempt=0;attempt<12;attempt++){
        const state=z.object({status_code:z.string()}).parse(await this.json(this.endpoint(start.id,{fields:'status_code'}),token,signal))
        if(state.status_code==='FINISHED'){
          await authorize()
          return z.object({id:digitalId}).parse(await this.json(this.endpoint(`${input.account}/media_publish`),token,signal,{
            method:'POST',body:new URLSearchParams({creation_id:start.id}),
          })).id
        }
        if(state.status_code==='ERROR'||state.status_code==='EXPIRED')throw failure()
        await this.wait(5000,undefined,{signal})
      }
      throw new Error('PLATFORM_PROCESSING_TIMEOUT')
    }
    const page=z.object({id:digitalId}).parse(await this.json(this.endpoint('me',{fields:'id'}),token,signal))
    if(page.id!==input.account)throw new Error('ACCOUNT_MISMATCH')
    await authorize()
    const start=z.object({video_id:digitalId,upload_url:z.url()}).parse(await this.json(this.endpoint(`${input.account}/video_reels`),token,signal,{
      method:'POST',body:new URLSearchParams({upload_phase:'start'}),
    }))
    await authorize()
    await this.upload(start.upload_url,input.bytes,token,signal)
    await authorize()
    const done=z.object({success:z.literal(true)}).parse(await this.json(this.endpoint(`${input.account}/video_reels`),token,signal,{
      method:'POST',body:new URLSearchParams({upload_phase:'finish',video_id:start.video_id,video_state:'PUBLISHED',
        title:input.title,description:input.caption}),
    }))
    if(!done.success)throw failure()
    return start.video_id
  }
  async verify(platform:Platform,external:string,account:string,token:string,signal:AbortSignal):Promise<Verification>{
    if(platform==='youtube'){
      videoId.parse(external)
      const parsed=z.object({items:z.array(z.object({
        snippet:z.object({channelId:id}),status:z.object({uploadStatus:z.string(),privacyStatus:z.string()}),
      }))}).parse(await this.json(`${google}/youtube/v3/videos?part=snippet,status&id=${external}`,token,signal))
      const item=parsed.items[0]
      if(!item)return {state:'pending'}
      if(item.snippet.channelId!==account||['rejected','deleted','failed'].includes(item.status.uploadStatus))return {state:'failed'}
      return item.status.uploadStatus==='processed'&&item.status.privacyStatus==='public'
        ?{state:'published',url:`https://www.youtube.com/shorts/${external}`}:{state:'pending'}
    }
    digitalId.parse(external)
    if(platform==='instagram'){
      const item=z.object({id:digitalId,permalink:z.url().optional(),owner:z.object({id:digitalId})}).parse(
        await this.json(this.endpoint(external,{fields:'id,permalink,owner'}),token,signal))
      if(item.id!==external||item.owner.id!==account)return {state:'failed'}
      return item.permalink?.startsWith('https://www.instagram.com/')?{state:'published',url:item.permalink}:{state:'pending'}
    }
    const item=z.object({id:digitalId,permalink_url:z.string().optional(),from:z.object({id:digitalId}),
      status:z.object({video_status:z.string(),publishing_phase:z.object({publish_status:z.string().optional()}).optional()})}).parse(
      await this.json(this.endpoint(external,{fields:'id,permalink_url,from,status'}),token,signal))
    if(item.id!==external||item.from.id!==account||item.status.video_status==='error')return {state:'failed'}
    if(item.status.publishing_phase?.publish_status!=='published')return {state:'pending'}
    const url=new URL(item.permalink_url??`/reel/${external}`,'https://www.facebook.com')
    return url.origin==='https://www.facebook.com'?{state:'published',url:url.href}:{state:'failed'}
  }
}
