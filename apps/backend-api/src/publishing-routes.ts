import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { audit, projectForWrite, requireRow } from './core.js'
import { ApiError } from './database.js'
import { ownerHttp } from './owner-http.js'

const uuid=z.uuid()
const params=z.object({id:uuid})
const platform=z.enum(['youtube','instagram','facebook'])
const short=z.string().trim().min(1).max(100)
const publicationFields=`id,project_id,channel_id,account_id,render_job_id,artifact_id,drive_short_source_id,title,caption,scheduled_at,state,
  approved_at,external_post_id,external_url,error_code,youtube_made_for_kids,youtube_contains_synthetic_media,created_at,updated_at`
export async function publishingLog(client:pg.PoolClient,project:string,job:string,event:string){
  await client.query('insert into nexus.publishing_logs(project_id,job_id,event) values($1,$2,$3)',[project,job,event])
}
export async function approvedRender(client:pg.PoolClient,renderId:string){
  const {rows}=await client.query<{id:string;project_id:string;channel_id:string;content_id:string;state:string;technical:string;current_script:boolean}>(
    `select r.id,r.project_id,r.channel_id,r.content_id,r.state,r.result->'qc'->>'technical' technical,
      not exists(select 1 from nexus.content_items i where i.id=r.content_id)
      or exists(select 1 from nexus.content_items i join nexus.script_versions s on s.content_id=i.id
        where i.id=r.content_id and i.project_id=r.project_id and i.channel_id=r.channel_id
        and s.content_revision=i.revision and s.approved_at is not null and s.scene=r.manifest
        and s.version=(select max(version) from nexus.script_versions where content_id=i.id)) as current_script
     from nexus.render_jobs r where id=$1`,[renderId])
  const row=rows[0]
  if(!row)throw new ApiError(404,'NOT_FOUND','Render tidak ditemukan.')
  if(row.state!=='verified'||row.technical!=='passed'||!row.current_script){
    throw new ApiError(409,'QC_OR_REVISION_REQUIRED','Render perlu QC teknis dan naskah yang masih berlaku.')
  }
  return row
}

export function registerPublishing(app:FastifyInstance,pool:pg.Pool,ownerId:string){
  const http=ownerHttp(pool,ownerId)
  app.post('/api/v1/social-accounts',(request,reply)=>{
    const input=z.strictObject({project_id:uuid,channel_id:uuid,platform,label:short,
      external_account_id:z.string().regex(/^[A-Za-z0-9_-]{1,100}$/)}).parse(request.body)
    if(input.platform==='youtube'&&!/^UC[A-Za-z0-9_-]{22}$/.test(input.external_account_id)){
      throw new ApiError(400,'INVALID_ACCOUNT','Gunakan ID channel YouTube.')
    }
    if(input.platform!=='youtube'&&!/^\d{1,30}$/.test(input.external_account_id)){
      throw new ApiError(400,'INVALID_ACCOUNT','Gunakan ID akun profesional atau Page Meta.')
    }
    return http.write(request,reply,`social.account:${input.project_id}`,input,async(client,actor)=>{
      await projectForWrite(client,input.project_id)
      const row=await requireRow(client,`insert into nexus.social_accounts(project_id,channel_id,platform,external_account_id,label)
        values($1,$2,$3,$4,$5) returning *`,[input.project_id,input.channel_id,input.platform,input.external_account_id,input.label])
      await audit(client,actor,input.project_id,'publishing.account_created',row.id,request.id)
      return row
    })
  })
  app.get('/api/v1/projects/:id/social-accounts',request=>{
    const {id}=params.parse(request.params)
    return http.read(request,async client=>{
      await requireRow(client,'select id from nexus.projects where id=$1',[id])
      return (await client.query('select * from nexus.social_accounts where project_id=$1 order by label limit 100',[id])).rows
    })
  })
  app.post('/api/v1/render-jobs/:id/creative-qc',(request,reply)=>{
    const {id}=params.parse(request.params)
    const input=z.strictObject({passed:z.boolean(),note:z.string().trim().min(1).max(2000)}).parse(request.body)
    return http.write(request,reply,`qc.creative:${id}`,input,async(client,actor)=>{
      const row=await approvedRender(client,id)
      await projectForWrite(client,row.project_id)
      await approvedRender(client,id)
      const qc=await client.query(`insert into nexus.creative_qc(project_id,render_job_id,passed,note,reviewer_id)
        values($1,$2,$3,$4,$5) returning *`,[row.project_id,id,input.passed,input.note,actor])
      await audit(client,actor,row.project_id,input.passed?'qc.passed':'qc.failed',id,request.id)
      return qc.rows[0]
    })
  })
  app.post('/api/v1/publishing-jobs',(request,reply)=>{
    const input=z.strictObject({
      account_id:uuid,render_job_id:uuid,artifact_id:uuid,title:short,
      caption:z.string().trim().max(2200),scheduled_at:z.iso.datetime({offset:true}),
      youtube_made_for_kids:z.boolean().optional(),youtube_contains_synthetic_media:z.boolean().optional(),
    }).parse(request.body)
    return http.write(request,reply,`publishing.create:${input.account_id}`,input,async(client,actor)=>{
      const render=await approvedRender(client,input.render_job_id)
      await projectForWrite(client,render.project_id)
      await approvedRender(client,input.render_job_id)
      const video=await client.query(`select 1 from nexus.render_jobs r join nexus.creative_qc q on q.render_job_id=r.id
        join nexus.file_artifacts f on f.id=$2 and f.project_id=r.project_id and f.channel_id=r.channel_id
        where r.id=$1 and q.passed and f.verified_at is not null and f.category='FINAL' and f.mime_type='video/mp4'
          and r.result->'artifacts' @> jsonb_build_array(jsonb_build_object('id',$2::text))`,
        [render.id,input.artifact_id])
      if(!video.rowCount)throw new ApiError(409,'PUBLISH_QC_REQUIRED','Pilih MP4 resmi dari render dengan QC kreatif lulus.')
      const account=await client.query<{platform:string}>(
        'select platform from nexus.social_accounts where id=$1 and project_id=$2 and channel_id=$3',
        [input.account_id,render.project_id,render.channel_id])
      if(!account.rows[0])throw new ApiError(404,'NOT_FOUND','Akun publikasi tidak cocok untuk channel ini.')
      if(account.rows[0].platform==='youtube'&&(input.youtube_made_for_kids===undefined||input.youtube_contains_synthetic_media===undefined)){
        throw new ApiError(400,'YOUTUBE_DECLARATION_REQUIRED','Isi kedua deklarasi konten YouTube sebelum menyimpan.')
      }
      const row=await requireRow(client,
        `insert into nexus.publishing_jobs(project_id,channel_id,account_id,render_job_id,artifact_id,title,caption,scheduled_at,youtube_made_for_kids,youtube_contains_synthetic_media)
         values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning ${publicationFields}`,
        [render.project_id,render.channel_id,input.account_id,render.id,input.artifact_id,input.title,input.caption,input.scheduled_at,input.youtube_made_for_kids,input.youtube_contains_synthetic_media])
      await publishingLog(client,render.project_id,row.id,'publishing.draft')
      await audit(client,actor,render.project_id,'publishing.draft',row.id,request.id)
      return row
    })
  })
  app.post('/api/v1/publishing-jobs/:id/decision',(request,reply)=>{
    const {id}=params.parse(request.params)
    const input=z.strictObject({decision:z.enum(['approved','rejected'])}).parse(request.body)
    return http.write(request,reply,`publishing.decision:${id}`,input,async(client,actor)=>{
      const {rows}=await client.query<{project_id:string;render_job_id:string|null}>(
        'select project_id,render_job_id from nexus.publishing_jobs where id=$1',[id])
      if(!rows[0])throw new ApiError(404,'NOT_FOUND','Pekerjaan publikasi tidak ditemukan.')
      const job=rows[0]
      await projectForWrite(client,job.project_id)
      if(input.decision==='approved'&&job.render_job_id)await approvedRender(client,job.render_job_id)
      const updated=await client.query(`update nexus.publishing_jobs set state=$2,approved_by=$3,approved_at=now(),updated_at=now()
        where id=$1 and (state='draft' or (state='approved' and $2='rejected')) returning ${publicationFields}`,[id,input.decision,actor])
      if(!updated.rowCount)throw new ApiError(409,'PUBLISH_LOCKED','Pekerjaan sudah diputuskan atau sedang diproses.')
      await publishingLog(client,job.project_id,id,`publishing.${input.decision}`)
      await audit(client,actor,job.project_id,`publishing.${input.decision}`,id,request.id)
      return updated.rows[0]
    })
  })
  app.post('/api/v1/publishing-jobs/:id/reconcile',(request,reply)=>{
    const {id}=params.parse(request.params)
    const input=z.strictObject({external_post_id:z.string().regex(/^[A-Za-z0-9_-]{1,100}$/)}).parse(request.body)
    return http.write(request,reply,`publishing.reconcile:${id}`,input,async(client,actor)=>{
      const {rows}=await client.query<{project_id:string;platform:string}>(
        `select j.project_id,a.platform from nexus.publishing_jobs j join nexus.social_accounts a on a.id=j.account_id where j.id=$1`,[id])
      const job=rows[0]
      if(!job)throw new ApiError(404,'NOT_FOUND','Pekerjaan publikasi tidak ditemukan.')
      await projectForWrite(client,job.project_id)
      const valid=job.platform==='youtube'?/^[A-Za-z0-9_-]{11}$/.test(input.external_post_id):/^\d{1,30}$/.test(input.external_post_id)
      if(!valid)throw new ApiError(400,'INVALID_REMOTE_ID','ID publikasi tidak valid untuk platform.')
      const updated=await client.query(`update nexus.publishing_jobs set state='verifying',external_post_id=$2,verify_after=now(),
        verification_count=0,error_code=null,updated_at=now() where id=$1 and state='needs_review' and approved_at is not null
        returning ${publicationFields}`,[id,input.external_post_id])
      if(!updated.rowCount)throw new ApiError(409,'PUBLISH_LOCKED','Hanya publikasi ambigu dapat diverifikasi ulang.')
      await publishingLog(client,job.project_id,id,'publishing.reconcile_requested')
      await audit(client,actor,job.project_id,'publishing.reconcile_requested',id,request.id)
      return updated.rows[0]
    })
  })
  app.get('/api/v1/projects/:id/drive-shorts',request=>{
    const {id}=params.parse(request.params)
    const {channel_id}=z.object({channel_id:uuid}).parse(request.query)
    return http.read(request,async client=>{
      await requireRow(client,'select id from nexus.channels where project_id=$1 and id=$2',[id,channel_id])
      return (await client.query(`select s.id,s.name,s.state,s.error_code,
        coalesce((select json_agg(json_build_object('id',j.id,'state',j.state,'error_code',j.error_code,
          'external_url',j.external_url,'title',j.title,'caption',j.caption,'platform',a.platform,'account',a.label) order by a.label,j.id)
          from nexus.publishing_jobs j join nexus.social_accounts a on a.id=j.account_id
          where j.drive_short_source_id=s.id),'[]'::json) as jobs
        from nexus.drive_short_sources s where s.project_id=$1 and s.channel_id=$2
        order by s.created_at desc,s.id desc limit 30`,[id,channel_id])).rows
    })
  })
  app.get('/api/v1/projects/:id/publishing-jobs',request=>{
    const {id}=params.parse(request.params)
    return http.read(request,async client=>{
      await requireRow(client,'select id from nexus.projects where id=$1',[id])
      return (await client.query(`select ${publicationFields} from nexus.publishing_jobs where project_id=$1
        order by scheduled_at desc,id desc limit 100`,[id])).rows
    })
  })
  app.get('/api/v1/publishing-jobs/:id',request=>{
    const {id}=params.parse(request.params)
    return http.read(request,async client=>{
      const job=await requireRow(client,`select ${publicationFields} from nexus.publishing_jobs where id=$1`,[id])
      const {rows}=await client.query(
        'select event,created_at from nexus.publishing_logs where job_id=$1 order by created_at,id limit 100',[id])
      return {...job,history:rows}
    })
  })
}
