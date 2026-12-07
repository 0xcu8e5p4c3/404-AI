import {timingSafeEqual} from 'node:crypto'
import {decideEmployeeApproval} from './employee-routes.js'
import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { sceneSchema } from '../../../video/scene.js'
import { audit, idempotent, projectForWrite, requireRow, taskEvent } from './core.js'
import { ApiError, transaction } from './database.js'
import { ownerHttp } from './owner-http.js'

function dayOffset(date:string,offset:number){
  const value=new Date(date+'T00:00:00Z')
  value.setUTCDate(value.getUTCDate()+offset)
  return value.toISOString().slice(0,10)
}

const idParam = z.object({id:z.uuid()})
const item = z.strictObject({title:z.string().trim().min(1).max(120),brief:z.string().trim().min(1).max(2000)})
const scope=z.strictObject({project_id:z.uuid(),channel_id:z.uuid(),start_date:z.iso.date()})
const seven=z.array(item.extend({time:z.iso.time({precision:-1}).optional()})).length(7).refine(items=>
  new Set(items.map(it=>it.title.normalize('NFKC').toLocaleLowerCase('id-ID'))).size===7,
  {message:'Judul dalam kalender harus unik'})
const plan=z.union([scope.extend({items:seven}),scope.extend({source_run_id:z.uuid()})])
const script = z.strictObject({
  content_revision:z.number().int().positive(),script:z.string().trim().min(1).max(12000),scene:sceneSchema,
})
type Content = {id:string;project_id:string;channel_id:string;revision:number;plan_state:string}

export type CalendarAutomation={token:string;projectId:string;channelId:string}

export function registerContent(app: FastifyInstance,pool: pg.Pool,ownerId: string,automation?:CalendarAutomation) {
  const http = ownerHttp(pool,ownerId)
  app.post('/api/v1/content-plans',(request,reply)=>{
    const input=plan.parse(request.body)
    return http.write(request,reply,`calendar.create:${input.project_id}`,input,async(client,actor)=>{
      await projectForWrite(client,input.project_id)
      await requireRow(client,'select id from nexus.channels where project_id=$1 and id=$2',[input.project_id,input.channel_id])
      let entries
      if('items' in input)entries=input.items
      else{
        const approved=await client.query<{output:string}>(
          `select output from nexus.employee_runs where id=$1 and project_id=$2 and owner_id=$3 and status='completed'
           and input->>'purpose'='calendar' and input->>'channelId'=$4 and input->>'startDate'=$5`,
          [input.source_run_id,input.project_id,actor,input.channel_id,input.start_date])
        if(!approved.rows[0]?.output)throw new ApiError(409,'DRAFT_NOT_APPROVED','Setujui draft Arya untuk jadwal ini.')
        try{entries=seven.parse(JSON.parse(approved.rows[0].output))}
        catch{throw new ApiError(422,'INVALID_DRAFT','Salin dan rapikan draft menjadi tujuh objek title dan brief.')}
      }
      const duplicate=await client.query(
        `select 1 from nexus.content_items where channel_id=$1 and lower(title)=any($2::text[])
         and scheduled_date between $3::date-30 and $3::date+36 limit 1`,
        [input.channel_id,entries.map(it=>it.title.toLowerCase()),input.start_date],
      )
      if(duplicate.rowCount)throw new ApiError(409,'DUPLICATE_TOPIC','Judul sudah ada pada kalender channel yang berdekatan.')
      const stored=await requireRow(client,
        'insert into nexus.content_plans(project_id,channel_id,start_date) values($1,$2,$3) returning *',
        [input.project_id,input.channel_id,input.start_date])
      const items=[]
      for(const [day,entry] of entries.entries()){
        const content=await requireRow(client,
          `insert into nexus.content_items(project_id,channel_id,plan_id,scheduled_date,title,brief,scheduled_time)
           values($1,$2,$3,$4::date+$5::int,$6,$7,$8) returning *`,
          [input.project_id,input.channel_id,stored.id,input.start_date,day,entry.title,entry.brief,entry.time??null])
        await client.query('insert into nexus.content_versions(project_id,content_id,revision,title,brief,scheduled_date,scheduled_time) values($1,$2,1,$3,$4,$5,$6)',
          [input.project_id,content.id,entry.title,entry.brief,dayOffset(input.start_date,day),entry.time??null])
        items.push(content)
      }
      await audit(client,actor,input.project_id,'content.plan_created',stored.id,request.id)
      return {...stored,items}
    })
  })
  async function queueDraft(
    client:pg.PoolClient,actor:string,project:string,channel:string,slug:'arya'|'rangga'|'gading',title:string,
    text:string,context:Record<string,string|number|undefined>,ownerMessage=text,
  ){
    const {rows}=await client.query<{id:string;name:string;role:string}>(
      `select e.id,e.name,e.role from nexus.employees e join nexus.employee_assignments a on a.employee_id=e.id
        where a.project_id=$1 and e.slug=$2 and e.enabled and a.enabled and 'draft'=any(a.permissions)`,[project,slug])
    const employee=rows[0]
    if(!employee)throw new ApiError(409,'EMPLOYEE_DISABLED','Aktifkan penugasan pekerja untuk project ini.')
    const task=await requireRow(client,`insert into nexus.tasks(project_id,channel_id,title,status)
      values($1,$2,$3,'queued') returning *`,[project,channel,title])
    const conversation=await requireRow(client,`insert into nexus.conversations(project_id,employee_id,user_id,title)
      values($1,$2,$3,$4) returning id`,[project,employee.id,actor,title])
    const skills=await client.query(
      `select v.skill_id,v.version,v.instructions from nexus.skill_assignments a
       join nexus.skill_versions v on v.project_id=a.project_id and v.skill_id=a.skill_id and v.version=a.version
       where a.project_id=$1 and a.employee_id=$2 order by v.skill_id limit 5`,[project,employee.id])
    await client.query(
      "insert into nexus.messages(project_id,conversation_id,user_id,sender,body) values($1,$2,$3,'owner',$4)",
      [project,conversation.id,actor,ownerMessage])
    const run=await requireRow(client,`insert into nexus.employee_runs(project_id,task_id,employee_id,conversation_id,owner_id,input)
      values($1,$2,$3,$4,$5,$6) returning id,status,task_id,conversation_id`,
      [project,task.id,employee.id,conversation.id,actor,{employee,text,skills:skills.rows,history:[],...context}])
    await taskEvent(client,actor,task,'task.dispatched')
    return run
  }
  app.post('/api/v1/content-plans/generate',(request,reply)=>{
    const input=scope.extend({brief:z.string().trim().min(1).max(3000)}).parse(request.body)
    return http.write(request,reply,`calendar.generate:${input.project_id}`,input,async(client,actor)=>{
      await projectForWrite(client,input.project_id)
      await requireRow(client,'select id from nexus.channels where id=$1 and project_id=$2',[input.channel_id,input.project_id])
      const ideas=await client.query<{title:string}>(
        'select title from nexus.content_items where project_id=$1 and channel_id=$2 order by scheduled_date desc limit 25',
        [input.project_id,input.channel_id])
      const text=`Buat kalender tujuh hari mulai ${input.start_date}. Kembalikan hanya array JSON tujuh objek {"title":"...","brief":"..."}. Arahan: ${input.brief}. Hindari judul yang sudah dipakai: ${JSON.stringify(ideas.rows.map(it=>it.title))}.`
      const run=await queueDraft(client,actor,input.project_id,input.channel_id,'arya','Draft kalender tujuh hari',text,
        {purpose:'calendar',channelId:input.channel_id,startDate:input.start_date})
      await audit(client,actor,input.project_id,'content.plan_dispatched',run.id,request.id)
      return run
    })
  })
  const scheduled=item.extend({date:z.iso.date(),time:z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)})
  type Entry=z.infer<typeof scheduled>
  function parseProposal(raw:string|null,purpose:string,startDate:string):Entry[]|null{
    if(!raw)return null
    try{
      const json=JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''))
      if(purpose==='schedule_item')return [scheduled.parse(json)]
      const list=z.array(scheduled).length(7).parse(json).sort((a,b)=>a.date.localeCompare(b.date))
      return list.every((entry,index)=>entry.date===dayOffset(startDate,index))&&
        new Set(list.map(entry=>entry.title.toLowerCase())).size===7?list:null
    }catch{return null}
  }
  app.get('/api/v1/projects/:id/calendar-proposals',request=>{
    const {id}=idParam.parse(request.params)
    const {channel_id,from}=z.object({channel_id:z.uuid(),from:z.iso.date()}).parse(request.query)
    return http.read(request,async(client,actor)=>{
      await requireRow(client,'select id from nexus.channels where id=$1 and project_id=$2',[channel_id,id])
      const {rows}=await client.query<{id:string;status:string;purpose:string;start_date:string;content_id:string|null;output:string|null;review_reason:string|null}>(
        `select r.id,r.status,r.input->>'purpose' purpose,r.input->>'startDate' start_date,
          r.input->>'contentId' content_id,r.output,r.review_reason
         from nexus.employee_runs r join nexus.conversations c on c.id=r.conversation_id and c.user_id=$4
         left join nexus.content_items i on i.id::text=r.input->>'contentId'
         where r.project_id=$1 and r.input->>'channelId'=$2 and r.owner_id=$4
         and ((r.input->>'purpose'='schedule_week' and r.input->>'startDate'=$3)
           or (r.input->>'purpose'='schedule_item' and i.scheduled_date between $3::date and $3::date+6))
         and r.status not in ('completed','cancelled')
         order by r.created_at desc limit 20`,[id,channel_id,from,actor])
      return rows.map(({output,...row})=>({...row,entries:row.status==='awaiting_approval'?parseProposal(output,row.purpose,row.start_date):null}))
    })
  })
  async function generateWeekly(client:pg.PoolClient,actor:string,input:z.infer<typeof scope>,automated=false){
      if(!automated)await projectForWrite(client,input.project_id)
      const channel=await client.query<{name:string;timezone:string}>(
        'select name,timezone from nexus.channels where id=$1 and project_id=$2',[input.channel_id,input.project_id])
      if(!channel.rows[0])throw new ApiError(404,'NOT_FOUND','Channel tidak ditemukan.')
      const exists=await client.query(
        `select 1 from nexus.content_items where channel_id=$1 and scheduled_date between $2::date and $2::date+6`,
        [input.channel_id,input.start_date])
      if(exists.rowCount){
        if(automated)return {status:'already_scheduled'}
        throw new ApiError(409,'CALENDAR_EXISTS','Gunakan Chat Sasa untuk mengubah jadwal yang sudah ada.')
      }
      const prior=await client.query(
        `select 1 from nexus.employee_runs where project_id=$1 and input->>'channelId'=$2 and input->>'startDate'=$3
         and input->>'purpose'='schedule_week' and status in ('queued','running','awaiting_approval')`,
        [input.project_id,input.channel_id,input.start_date])
      if(prior.rowCount){
        if(automated)return {status:'already_proposed'}
        throw new ApiError(409,'PROPOSAL_PENDING','Sudah ada usulan aktif untuk minggu ini.')
      }
      const ideas=await client.query<{title:string}>(
        'select title from nexus.content_items where channel_id=$1 order by scheduled_date desc limit 25',[input.channel_id])
      const message='Tolong siapkan kalender konten untuk tujuh hari mulai '+input.start_date+'.'
      const text=`${message} Channel: ${channel.rows[0].name}. Zona waktu ${channel.rows[0].timezone}. Tentukan ide, ringkasan, dan jam lokal. Hindari judul ${JSON.stringify(ideas.rows.map(row=>row.title))}. Jawab hanya array JSON berisi tujuh objek {"date":"YYYY-MM-DD","time":"HH:mm","title":"...","brief":"..."}, satu per tanggal dari ${input.start_date} sampai ${dayOffset(input.start_date,6)}.`
      return queueDraft(client,actor,input.project_id,input.channel_id,'arya','Kalender bersama Arya',text,
        {purpose:'schedule_week',channelId:input.channel_id,startDate:input.start_date},message)
  }
  app.post('/api/v1/calendar-proposals/generate',(request,reply)=>{
    const input=scope.parse(request.body)
    return http.write(request,reply,`calendar.propose:${input.project_id}`,input,
      (client,actor)=>generateWeekly(client,actor,input))
  })
  app.post('/api/v1/internal/workflows/WF-003/runs',async(request)=>{
    const supplied=Buffer.from(request.headers.authorization??'')
    const expected=Buffer.from('Bearer '+(automation?.token??''))
    if(!automation||supplied.length!==expected.length||!timingSafeEqual(supplied,expected)){
      throw new ApiError(401,'UNAUTHORIZED','Token workflow kalender tidak valid.')
    }
    const {start_date}=z.strictObject({start_date:z.iso.date()}).parse(request.body)
    if(new Date(start_date+'T00:00:00Z').getUTCDay()!==1){
      throw new ApiError(400,'INVALID_WEEK','Tanggal workflow harus hari Senin.')
    }
    const actor=(await pool.query<{id:string}>('select id from nexus.users where telegram_id=$1',[ownerId])).rows[0]?.id
    if(!actor)throw new ApiError(409,'OWNER_REQUIRED','Owner belum login.')
    const input={project_id:automation.projectId,channel_id:automation.channelId,start_date}
    const data=await transaction(pool,async client=>{
      // Pausing the project must not consume this week's workflow key.
      await projectForWrite(client,input.project_id)
      const state=await client.query('select 1 from nexus.projects where id=$1 and paused_at is null',[input.project_id])
      if(!state.rowCount)return {status:'skipped_paused'}
      return idempotent(client,actor,`calendar.workflow:${input.project_id}:${input.channel_id}`,start_date,input,
        ()=>generateWeekly(client,actor,input,true))
    },actor)
    return {success:true,data,error:null}
  })
  app.post('/api/v1/content/:id/schedule-request',(request,reply)=>{
    const {id}=idParam.parse(request.params)
    const input=z.strictObject({message:z.string().trim().min(1).max(3000)}).parse(request.body)
    return http.write(request,reply,`calendar.request:${id}`,input,async(client,actor)=>{
      const previous=await content(client,id)
      await projectForWrite(client,previous.project_id)
      const {rows}=await client.query<{revision:number;date:string;time:string|null;title:string;brief:string;timezone:string}>(
        `select i.revision,i.scheduled_date::text date,to_char(i.scheduled_time,'HH24:MI') time,i.title,i.brief,c.timezone
         from nexus.content_items i join nexus.channels c on c.id=i.channel_id where i.id=$1`,[id])
      const current=rows[0]
      const pending=await client.query(
        `select 1 from nexus.employee_runs where project_id=$1 and input->>'contentId'=$2
         and input->>'purpose'='schedule_item' and status in ('queued','running','awaiting_approval')`,[previous.project_id,id])
      if(pending.rowCount)throw new ApiError(409,'PROPOSAL_PENDING','Putuskan usulan sebelumnya dahulu.')
      const conflicts=await client.query<{date:string}>(
        `select scheduled_date::text date from nexus.content_items
         where channel_id=$1 and id<>$2 and scheduled_date between $3::date-60 and $3::date+60 order by scheduled_date`,
        [previous.channel_id,id,current.date])
      const text=`Revisi tepat satu jadwal konten. Jadwal saat ini: ${JSON.stringify(current)}. Permintaan Owner: ${input.message}. Hindari tanggal yang sudah terisi: ${JSON.stringify(conflicts.rows.map(row=>row.date))}. Jawab hanya objek JSON {"date":"YYYY-MM-DD","time":"HH:mm","title":"...","brief":"..."}. Pertahankan bagian yang tidak diminta berubah.`
      return queueDraft(client,actor,previous.project_id,previous.channel_id,'arya','Revisi: '+current.title.slice(0,100),text,
        {purpose:'schedule_item',channelId:previous.channel_id,startDate:current.date,contentId:id,revision:current.revision},input.message)
    })
  })
  app.post('/api/v1/calendar-proposals/:id/revise',(request,reply)=>{
    const {id}=idParam.parse(request.params)
    const input=z.strictObject({message:z.string().trim().min(1).max(3000)}).parse(request.body)
    return http.write(request,reply,`calendar.revise_proposal:${id}`,input,async(client,actor)=>{
      const {rows}=await client.query<{project_id:string;approval_id:string;output:string|null;
        context:{purpose:string;channelId:string;startDate:string;contentId?:string;revision?:number;text:string}}>(
        `select r.project_id,a.id approval_id,r.output,r.input context from nexus.employee_runs r
         join nexus.approval_requests a on a.run_id=r.id where r.id=$1 and r.owner_id=$2
         and r.status='awaiting_approval' and a.state='pending' and r.input->>'purpose' in ('schedule_week','schedule_item')`,
        [id,actor])
      const row=rows[0]
      if(!row)throw new ApiError(404,'NOT_FOUND','Usulan tidak lagi menunggu review.')
      await projectForWrite(client,row.project_id)
      const {text:brief,purpose,channelId,startDate,contentId,revision}=row.context
      const baseline=brief.split('\nUsulan sebelumnya:')[0]
      const text=`${baseline}\nUsulan sebelumnya: ${row.output??'belum tersedia'}. Perubahan dari Owner: ${input.message}. Terapkan perubahan ini dan pertahankan bentuk JSON yang diminta.`
      await decideEmployeeApproval(client,actor,row.approval_id,{decision:'rejected',reason:'Owner meminta revisi'},request.id,true)
      return queueDraft(client,actor,row.project_id,channelId,'arya','Revisi usulan kalender',text,
        {purpose,channelId,startDate,contentId,revision},input.message)
    })
  })
  app.post('/api/v1/calendar-proposals/:id/decision',(request,reply)=>{
    const {id}=idParam.parse(request.params)
    const input=z.strictObject({decision:z.enum(['approved','rejected'])}).parse(request.body)
    return http.write(request,reply,`calendar.decision:${id}`,input,async(client,actor)=>{
      const {rows}=await client.query<{project_id:string;approval_id:string;purpose:string;channel_id:string;start_date:string;content_id:string|null;revision:string|null;output:string|null}>(
        `select r.project_id,a.id approval_id,r.input->>'purpose' purpose,r.input->>'channelId' channel_id,
         r.input->>'startDate' start_date,r.input->>'contentId' content_id,r.input->>'revision' revision,r.output
         from nexus.employee_runs r join nexus.approval_requests a on a.run_id=r.id
         where r.id=$1 and r.owner_id=$2 and r.status='awaiting_approval' and a.state='pending'
         and r.input->>'purpose' in ('schedule_week','schedule_item')`,[id,actor])
      const row=rows[0]
      if(!row)throw new ApiError(404,'NOT_FOUND','Usulan kalender tidak tersedia.')
      await projectForWrite(client,row.project_id)
      if(input.decision==='approved'){
        const entries=parseProposal(row.output,row.purpose,row.start_date)
        if(!entries)throw new ApiError(422,'INVALID_PROPOSAL','Format jadwal dari AI tidak valid.')
        const similar=await client.query(
          `select 1 from nexus.content_items where channel_id=$1
           and ($2::uuid is null or id<>$2) and lower(title)=any($3::text[])
           and scheduled_date between $4::date-30 and $5::date+30 limit 1`,
          [row.channel_id,row.content_id,entries.map(entry=>entry.title.toLowerCase()),entries[0].date,entries.at(-1)!.date])
        if(similar.rowCount)throw new ApiError(409,'DUPLICATE_TOPIC','Judul sudah dipakai. Minta Sasa mengubah ide tersebut.')

        if(row.purpose==='schedule_week'){
          const stored=await requireRow(client,
            "insert into nexus.content_plans(project_id,channel_id,start_date,state) values($1,$2,$3,'approved') returning id",
            [row.project_id,row.channel_id,row.start_date])
          for(const entry of entries){
            const created=await requireRow(client,`insert into nexus.content_items
              (project_id,channel_id,plan_id,scheduled_date,scheduled_time,title,brief)
              values($1,$2,$3,$4,$5,$6,$7) returning id`,[row.project_id,row.channel_id,stored.id,entry.date,entry.time,entry.title,entry.brief])
            await client.query(`insert into nexus.content_versions(project_id,content_id,revision,title,brief,scheduled_date,scheduled_time)
              values($1,$2,1,$3,$4,$5,$6)`,[row.project_id,created.id,entry.title,entry.brief,entry.date,entry.time])
          }
        }else{
          const entry=entries[0]
          const updated=await client.query<{revision:number}>(`update nexus.content_items
            set title=$2,brief=$3,scheduled_date=$4,scheduled_time=$5,revision=revision+1
            where id=$1 and project_id=$6 and channel_id=$7 and revision=$8 returning revision`,
            [row.content_id,entry.title,entry.brief,entry.date,entry.time,row.project_id,row.channel_id,Number(row.revision)])
          if(!updated.rowCount)throw new ApiError(409,'STALE_REVISION','Jadwal berubah. Minta usulan baru dari Sasa.')
          await client.query(`insert into nexus.content_versions(project_id,content_id,revision,title,brief,scheduled_date,scheduled_time)
            values($1,$2,$3,$4,$5,$6,$7)`,[row.project_id,row.content_id,updated.rows[0].revision,entry.title,entry.brief,entry.date,entry.time])
        }
      }
      await decideEmployeeApproval(client,actor,row.approval_id,{decision:input.decision,reason:'Putusan kalender'},request.id,true)
      return {id,state:input.decision}
    })
  })
  app.get('/api/v1/projects/:id/calendar',request=>{
    const {id}=idParam.parse(request.params)
    const {channel_id,from}=z.object({channel_id:z.uuid(),from:z.iso.date()}).parse(request.query)
    return http.read(request,async client=>{
      await requireRow(client,'select id from nexus.channels where project_id=$1 and id=$2',[id,channel_id])
      return (await client.query(`select i.*,i.scheduled_date::text as scheduled_date,c.timezone,p.state as plan_state from nexus.content_items i
        join nexus.content_plans p on p.id=i.plan_id join nexus.channels c on c.id=i.channel_id where i.project_id=$1 and i.channel_id=$2
        and i.scheduled_date between $3::date and $3::date+6 order by i.scheduled_date`,[id,channel_id,from])).rows
    })
  })
  app.post('/api/v1/content-plans/:id/approve',(request,reply)=>{
    const {id}=idParam.parse(request.params)
    return http.write(request,reply,`calendar.approve:${id}`,{},async(client,actor)=>{
      const row=await requireRow(client,'select id,project_id from nexus.content_plans where id=$1',[id])
      await projectForWrite(client,row.project_id)
      const updated=await client.query(
        "update nexus.content_plans set state='approved' where id=$1 and state='draft' returning *",[id])
      if(!updated.rowCount)throw new ApiError(409,'PLAN_ALREADY_APPROVED','Kalender sudah disetujui.')
      await audit(client,actor,row.project_id,'content.plan_approved',id,request.id)
      return updated.rows[0]
    })
  })
  async function content(client:pg.PoolClient,id:string){
    const {rows}=await client.query<Content>(
      `select i.*,p.state plan_state from nexus.content_items i join nexus.content_plans p on p.id=i.plan_id where i.id=$1`,[id])
    if(!rows[0])throw new ApiError(404,'NOT_FOUND','Konten tidak ditemukan.')
    return rows[0]
  }
  app.get('/api/v1/content/:id/versions',request=>{
    const {id}=idParam.parse(request.params)
    return http.read(request,async (client,nexusActor)=>{
      const detail=await content(client,id)
      return {content:detail,
        revisions:(await client.query('select * from nexus.content_versions where content_id=$1 order by revision desc limit 50',[id])).rows,
        drafts:(await client.query(`select r.id,r.status,r.output,r.review_reason,r.input->>'purpose' as purpose,
          r.input->>'platform' as platform,(r.input->>'scriptVersion')::int as script_version,a.id as approval_id
          from nexus.employee_runs r left join nexus.approval_requests a on a.run_id=r.id and a.state='pending'
          where r.project_id=$1 and r.owner_id=$2 and r.input->>'contentId'=$3 and r.input->>'revision'=$4
            and r.input->>'purpose' in ('script','caption')
          order by r.created_at desc,r.id desc limit 20`,[detail.project_id,nexusActor,id,String(detail.revision)])).rows,
        renders:(await client.query(`select r.id,r.state,r.progress,r.result,r.error_code,
          r.manifest->>'scriptVersion' as script_version,q.passed,q.note
          from nexus.render_jobs r left join nexus.creative_qc q on q.render_job_id=r.id
          where r.project_id=$1 and r.channel_id=$2 and r.content_id=$3
          order by r.created_at desc,r.id desc limit 20`,[detail.project_id,detail.channel_id,id])).rows,
        accounts:(await client.query(`select id,label,platform from nexus.social_accounts
          where project_id=$1 and channel_id=$2 order by label,id limit 100`,[detail.project_id,detail.channel_id])).rows,
        publications:(await client.query(`select p.id,p.account_id,p.render_job_id,p.title,p.caption,p.state,
          p.scheduled_at,p.error_code,p.external_url
          from nexus.publishing_jobs p join nexus.render_jobs r on r.project_id=p.project_id and r.id=p.render_job_id
          where p.project_id=$1 and p.channel_id=$2 and r.content_id=$3
          order by p.scheduled_at desc,p.id desc limit 100`,[detail.project_id,detail.channel_id,id])).rows,
        scripts:(await client.query('select * from nexus.script_versions where content_id=$1 order by version desc limit 50',[id])).rows}
    })
  })
  app.post('/api/v1/content/:id/revise',(request,reply)=>{
    const {id}=idParam.parse(request.params)
    const input=item.extend({revision:z.number().int().positive()}).parse(request.body)
    return http.write(request,reply,`content.revise:${id}`,input,async(client,actor)=>{
      const previous=await content(client,id)
      await projectForWrite(client,previous.project_id)
      const duplicate=await client.query(
        `select 1 from nexus.content_items where id<>$1 and channel_id=$2 and lower(title)=lower($3)
          and scheduled_date between (select scheduled_date-30 from nexus.content_items where id=$1)
          and (select scheduled_date+30 from nexus.content_items where id=$1) limit 1`,
        [id,previous.channel_id,input.title])
      if(duplicate.rowCount)throw new ApiError(409,'DUPLICATE_TOPIC','Judul sudah ada pada kalender channel yang berdekatan.')
      const updated=await client.query(
        `update nexus.content_items set title=$2,brief=$3,revision=revision+1
         where id=$1 and revision=$4 returning *`,[id,input.title,input.brief,input.revision])
      if(!updated.rowCount)throw new ApiError(409,'STALE_REVISION','Versi item kalender telah berubah.')
      await client.query('insert into nexus.content_versions(project_id,content_id,revision,title,brief) values($1,$2,$3,$4,$5)',
        [previous.project_id,id,input.revision+1,input.title,input.brief])
      await audit(client,actor,previous.project_id,'content.revised',id,request.id)
      return updated.rows[0]
    })
  })
  app.post('/api/v1/content/:id/caption/generate',(request,reply)=>{
    const {id}=idParam.parse(request.params)
    const {platform}=z.strictObject({platform:z.enum(['youtube','instagram','facebook'])}).parse(request.body)
    return http.write(request,reply,`content.caption.generate:${id}`,{platform},async(client,actor)=>{
      const previous=await content(client,id)
      await projectForWrite(client,previous.project_id)
      const current=await content(client,id)
      const {rows}=await client.query<{script:string;approved_at:string|null;content_revision:number;version:number}>(
        'select script,approved_at,content_revision,version from nexus.script_versions where content_id=$1 order by version desc limit 1',[id])
      const latest=rows[0]
      if(!latest?.approved_at||latest.content_revision!==current.revision||current.plan_state!=='approved'){
        throw new ApiError(409,'SCRIPT_APPROVAL_REQUIRED','Setujui naskah terbaru sebelum membuat caption.')
      }
      const text=`Buat caption Bahasa Indonesia untuk ${platform} dari naskah ini. Jawab hanya dengan teks caption, maksimal 2200 karakter. Hindari klaim yang tidak ada di naskah. Naskah: ${JSON.stringify(latest.script)}`
      return queueDraft(client,actor,current.project_id,current.channel_id,'gading','Draft caption',text,
        {purpose:'caption',contentId:id,revision:current.revision,platform,scriptVersion:latest.version},'Buat draft caption untuk '+platform)
    })
  })
  app.post('/api/v1/content/:id/scripts/generate',(request,reply)=>{
    const {id}=idParam.parse(request.params)
    const input=z.strictObject({voice_id:z.string().regex(/^[A-Za-z0-9_-]{1,80}$/)}).parse(request.body)
    return http.write(request,reply,`content.script.generate:${id}`,input,async(client,actor)=>{
      const previous=await content(client,id)
      await projectForWrite(client,previous.project_id)
      const current=await content(client,id)
      if(current.plan_state!=='approved')throw new ApiError(409,'CONTENT_NOT_READY','Setujui kalender terlebih dahulu.')
      const detail=await client.query<{title:string;brief:string}>('select title,brief from nexus.content_items where id=$1',[id])
      const story=detail.rows[0]
      const text=`Tulis naskah, hook, CTA, dan storyboard 30–60 detik. Kembalikan JSON {"script":"...", "scene":{"schemaVersion":1,"scriptVersion":"draft","voiceId":${JSON.stringify(input.voice_id)},"watermark":"Majelis AI","scenes":[{"id":"pembuka","durationFrames":900,"narration":"...","background":"#243151"}]}}. Pakai 900–1800 frame total. Judul: ${story.title}. Brief: ${story.brief}.`
      const run=await queueDraft(client,actor,current.project_id,current.channel_id,'rangga','Draft naskah dan storyboard',text,
        {purpose:'script',contentId:id,revision:current.revision})
      await audit(client,actor,current.project_id,'content.script_dispatched',run.id,request.id)
      return run
    })
  })
  app.post('/api/v1/content/:id/scripts',(request,reply)=>{
    const {id}=idParam.parse(request.params)
    const input=z.union([script,z.strictObject({source_run_id:z.uuid(),approve_draft:z.literal(true).optional()})]).parse(request.body)
    return http.write(request,reply,`content.script:${id}`,input,async(client,actor)=>{
      const previous=await content(client,id)
      await projectForWrite(client,previous.project_id)
      const current=await content(client,id)
      let draft
      if('source_run_id' in input){
        const result=await client.query<{output:string|null;approval_id:string|null;status:string}>(
          `select r.output,r.status,a.id approval_id from nexus.employee_runs r
           left join nexus.approval_requests a on a.run_id=r.id and a.state='pending'
           where r.id=$1 and r.project_id=$2 and r.owner_id=$3
           and r.input->>'purpose'='script' and r.input->>'contentId'=$4 and r.input->>'revision'=$5`,
          [input.source_run_id,current.project_id,actor,id,String(current.revision)])
        const run=result.rows[0]
        const pendingApproval=input.approve_draft&&run?.status==='awaiting_approval'?run.approval_id:null
        if(!run?.output||(run.status!=='completed'&&!pendingApproval)){
          throw new ApiError(409,'DRAFT_NOT_APPROVED','Setujui draft Rangga untuk revisi ini.')
        }
        const existing=await client.query('select * from nexus.script_versions where content_id=$1 and source_run_id=$2',
          [id,input.source_run_id])
        if(existing.rows[0])return existing.rows[0]
        try{draft=script.parse({...JSON.parse(run.output),content_revision:current.revision})}
        catch{throw new ApiError(422,'INVALID_DRAFT','Rapikan naskah dan Scene JSON sebelum menyimpan.')}
        if(pendingApproval)await decideEmployeeApproval(client,actor,pendingApproval,{decision:'approved',reason:''},request.id)
      }else draft=input
      if(current.revision!==draft.content_revision || current.plan_state!=='approved'){
        throw new ApiError(409,'CONTENT_NOT_READY','Setujui kalender dan gunakan revisi konten terkini.')
      }
      const {rows}=await client.query<{version:number}>(
        'select coalesce(max(version),0)+1 version from nexus.script_versions where content_id=$1',[id])
      const version=rows[0].version
      const result=await client.query(
        `insert into nexus.script_versions(project_id,content_id,version,content_revision,script,scene,source_run_id)
         values($1,$2,$3,$4,$5,$6,$7) returning *`,
        [current.project_id,id,version,current.revision,draft.script,{...draft.scene,scriptVersion:`content:${id}:v${version}`},
          'source_run_id' in input?input.source_run_id:null])
      await audit(client,actor,current.project_id,'content.script_updated',id,request.id)
      return result.rows[0]
    })
  })
  app.post('/api/v1/content/:id/scripts/:version/approve',(request,reply)=>{
    const {id,version}=idParam.extend({version:z.coerce.number().int().positive()}).parse(request.params)
    return http.write(request,reply,`content.script.approve:${id}:${version}`,{},async(client,actor)=>{
      const previous=await content(client,id)
      await projectForWrite(client,previous.project_id)
      const current=await content(client,id)
      const result=await client.query(
        `update nexus.script_versions set approved_at=now(),approved_by=$4 where content_id=$1 and version=$2
         and content_revision=$3 and approved_at is null
         and version=(select max(version) from nexus.script_versions where content_id=$1) returning *`,
        [id,version,current.revision,actor])
      if(!result.rowCount)throw new ApiError(409,'SCRIPT_NOT_APPROVABLE','Tahap approval memerlukan versi draft terbaru.')
      await audit(client,actor,current.project_id,'content.script_approved',id,request.id)
      return result.rows[0]
    })
  })
}
