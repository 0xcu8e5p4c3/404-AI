import { createHash,randomUUID } from 'node:crypto'
import type pg from 'pg'
import { ApiError,transaction } from '../../apps/backend-api/src/database.js'
import { approvedRender,publishingLog } from '../../apps/backend-api/src/publishing-routes.js'
import type { GoogleDrive } from '../../apps/backend-api/src/google-drive.js'
import type { Platform,Platforms } from './platforms.js'

type Job={id:string;project_id:string;render_job_id:string|null;drive_short_source_id:string|null;title:string;caption:string;state:string;
  external_post_id:string|null;verification_count:number;platform:Platform;external_account_id:string;
  youtube_made_for_kids:boolean|null;youtube_contains_synthetic_media:boolean|null;drive_id:string;size_bytes:number;sha256:string}

export class PublishingEngine{
  constructor(private pool:pg.Pool,private actor:string,private platforms:Platforms,
    private drive:()=>Promise<GoogleDrive>,private token:(platform:Platform,account:string)=>string|undefined){}

  async once(signal:AbortSignal){
    const claim=randomUUID()
    const job=await transaction(this.pool,async client=>{
      const {rows}=await client.query<Job>(`select j.*,a.platform,a.external_account_id,
        coalesce(f.drive_id,s.drive_id) drive_id,coalesce(f.size_bytes,s.size_bytes) size_bytes,coalesce(f.sha256,s.sha256) sha256
        from nexus.publishing_jobs j join nexus.projects p on p.id=j.project_id
        join nexus.social_accounts a on a.id=j.account_id left join nexus.file_artifacts f on f.id=j.artifact_id
        left join nexus.drive_short_sources s on s.id=j.drive_short_source_id and s.state='ready'
        where ((j.state='approved' and j.scheduled_at<=now() and p.paused_at is null and p.archived_at is null) or
          (j.state='verifying' and j.verify_after<=now()) or
          (j.state='processing' and j.lease_expires_at<=now()))
        order by j.scheduled_at,j.id limit 1 for update of j skip locked`)
      const current=rows[0]
      if(!current)return null
      if(current.state==='processing'){
        const next=current.external_post_id?'verifying':'needs_review'
        await client.query(`update nexus.publishing_jobs set state=$2,verify_after=now(),claim_token=null,
          lease_expires_at=null,error_code='INTERRUPTED_PUBLICATION',updated_at=now() where id=$1`,[current.id,next])
        await publishingLog(client,current.project_id,current.id,`publishing.${next}`)
        return null
      }
      await client.query(`update nexus.publishing_jobs set state='processing',claim_token=$2,
        lease_expires_at=now()+interval '20 minutes',updated_at=now() where id=$1`,[current.id,claim])
      await publishingLog(client,current.project_id,current.id,'publishing.claimed')
      return current
    },this.actor)
    if(!job)return false

    let remote=job.external_post_id
    let state='needs_review'
    let error:string|null=null
    let externalUrl:string|null=null
    const authorize=async()=>{
      signal.throwIfAborted()
      await transaction(this.pool,async client=>{
        const check=await client.query(`select 1 from nexus.publishing_jobs j join nexus.projects p on p.id=j.project_id
          where j.id=$1 and j.claim_token=$2 and j.state='processing' and j.lease_expires_at>now()
          and p.archived_at is null and p.paused_at is null`,[job.id,claim])
        if(!check.rowCount)throw new ApiError(409,'PUBLISH_NOT_ACTIVE','Pekerjaan publikasi tidak aktif.')
        if(job.render_job_id)await approvedRender(client,job.render_job_id)
        else if(!job.drive_short_source_id||!job.sha256)throw new ApiError(409,'DRIVE_SHORT_NOT_READY','Video Drive belum siap.')
      },this.actor)
    }
    try{
      const token=this.token(job.platform,job.external_account_id)
      if(!token)throw new ApiError(409,'ACCOUNT_TOKEN_REQUIRED','Token akun belum dikonfigurasi.')
      if(!remote){
        if(job.state!=='approved')throw new ApiError(409,'PUBLISH_REFERENCE_REQUIRED','ID publikasi belum tersedia.')
        await authorize()
        if(!job.drive_id||job.size_bytes>256*1024*1024)throw new ApiError(400,'INVALID_MEDIA','File final tidak dapat dikirim.')
        const media=await (await this.drive()).download(job.drive_id,job.size_bytes,signal)
        if(media.length!==job.size_bytes||createHash('sha256').update(media).digest('hex')!==job.sha256){
          throw new ApiError(400,'MEDIA_CHECKSUM_FAILED','File final tidak sesuai checksum.')
        }
        remote=await this.platforms.publish({platform:job.platform,account:job.external_account_id,title:job.title,
          caption:job.caption,bytes:media,madeForKids:job.youtube_made_for_kids,syntheticMedia:job.youtube_contains_synthetic_media},token,signal,authorize)
        await transaction(this.pool,client=>client.query(
          'update nexus.publishing_jobs set external_post_id=$3 where id=$1 and claim_token=$2',[job.id,claim,remote]),this.actor)
      }
      const check=await this.platforms.verify(job.platform,remote,job.external_account_id,token,signal)
      if(check.state==='published'){state='published';externalUrl=check.url}
      else if(check.state==='pending'&&job.verification_count<15)state='verifying'
      else if(check.state==='failed'){state='failed';error='PLATFORM_VERIFICATION_FAILED'}
      else error='PLATFORM_VERIFICATION_TIMEOUT'
    }catch(issue){
      error=issue instanceof ApiError?issue.code:'PLATFORM_STATUS_UNCERTAIN'
      if(remote&&job.verification_count<15&&error!=='ACCOUNT_TOKEN_REQUIRED')state='verifying'
    }
    await transaction(this.pool,async client=>{
      const fixed=await client.query(`update nexus.publishing_jobs set state=$3,external_post_id=$4,external_url=$5,
        error_code=$6,claim_token=null,lease_expires_at=null,verify_after=now()+interval '1 minute',
        verification_count=verification_count+1,updated_at=now() where id=$1 and claim_token=$2`,
        [job.id,claim,state,remote,externalUrl,error])
      if(!fixed.rowCount)return
      await publishingLog(client,job.project_id,job.id,`publishing.${state}`)
      if(state!=='verifying')await client.query('insert into nexus.notifications(project_id,resource_id,event_type) values($1,$2,$3)',
        [job.project_id,job.id,`publishing.${state}`])
    },this.actor)
    return true
  }
}
