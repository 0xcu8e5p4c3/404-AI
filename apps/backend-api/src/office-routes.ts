import { timingSafeEqual } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { getActor } from './auth.js'
import { audit, projectForWrite, requireRow, taskEvent } from './core.js'
import { decideEmployeeApproval } from './employee-routes.js'
import { ApiError, transaction } from './database.js'
import { ownerHttp } from './owner-http.js'
import { MAJELIS_AGENT_BY_SLUG, MAJELIS_AGENTS, type AgentStatus } from '../../../packages/agents/src/index.js'

const majelisSlugs = MAJELIS_AGENTS.map(agent => agent.slug)
function toAgentStatus(raw: string): AgentStatus {
  switch (raw) {
    case 'rendering': return 'RENDERING'
    case 'thinking': return 'THINKING'
    case 'working': return 'WORKING'
    case 'waiting_approval': return 'REVIEWING'
    case 'offline': return 'IDLE'
    case 'failed': return 'ERROR'
    default: return 'ONLINE'
  }
}

const uuid=z.uuid()
const params=z.object({id:uuid})
const ownerUpdate=z.object({
  update_id:z.number().int().nonnegative(),
  message:z.object({from:z.object({id:z.number().int()}),chat:z.object({id:z.number().int(),type:z.string()}),
    text:z.string().max(2048)}).optional(),
  callback_query:z.object({id:z.string().min(1).max(100),from:z.object({id:z.number().int()}),
    message:z.object({chat:z.object({id:z.number().int(),type:z.string()})}),data:z.string().max(64)}).optional(),
})
export type TelegramSettings={secret:string; miniAppUrl?:string}

async function snapshot(pool:pg.Pool,actor:string,project:string){
  return transaction(pool,async client=>{
    const current=await requireRow(client,'select id,name,paused_at from nexus.projects where id=$1',[project])
    const employees=await client.query<{
      id:string;slug:string;name:string;role:string;display_name:string|null;display_description:string|null
      default_name:string;default_role:string;status:string;task_id:string|null;task_title:string|null
    }>(
      `select e.id,e.slug,coalesce(e.display_name,e.name) name,coalesce(e.display_description,e.role) role,
        e.display_name,e.display_description,e.name default_name,e.role default_role,
        case when e.slug='tantra' and render.id is not null then 'rendering'
        when not e.enabled or not coalesce(a.enabled,false) then 'offline'
        when run.status='queued' or (run.status='running' and run.lease_expires_at<=now()) then 'thinking'
        when run.status='running' then 'working'
        when run.status='awaiting_approval' then 'waiting_approval' else 'idle' end status,
        run.task_id,coalesce(case when render.id is not null then 'Render video · '||render.progress||'%' end,run.title) task_title
       from nexus.employees e left join nexus.employee_assignments a on a.employee_id=e.id and a.project_id=$1
       left join lateral (
        select r.status,r.lease_expires_at,r.task_id,t.title from nexus.employee_runs r join nexus.tasks t on t.id=r.task_id
        where r.employee_id=e.id and r.project_id=$1 and r.status in ('queued','running','awaiting_approval')
        order by case r.status when 'running' then 0 when 'awaiting_approval' then 1 else 2 end,r.created_at limit 1
       ) run on true
       left join lateral (
        select id,progress from nexus.render_jobs
        where e.slug='tantra' and project_id=$1 and state='running' and lease_expires_at>now()
        order by updated_at desc,id limit 1
       ) render on true
       where e.slug = any($2::text[])
       order by array_position($2::text[], e.slug)`,[project,majelisSlugs])
    const enrichedEmployees = employees.rows.map(row => {
      const meta = MAJELIS_AGENT_BY_SLUG.get(row.slug)
      return {
        ...row,
        agent_type: meta?.type ?? 'llm',
        agent_status: toAgentStatus(row.status),
        tracks: meta?.tracks ?? ['SHARED'],
        output_contract: meta?.outputContract ?? 'JSON',
        sort_order: meta?.sortOrder ?? 99,
      }
    })
    const renders=await client.query(
      `select id,
        case when state='running' and lease_expires_at<=now() then 'queued' else state end state,
        case when state='running' and lease_expires_at<=now() then 0 else progress end progress
       from nexus.render_jobs where project_id=$1 and state in ('queued','running') order by created_at limit 20`,[project])
    const activity=await client.query(
      'select id,event_type,resource_id,created_at from nexus.notifications where project_id=$1 order by created_at desc limit 15',[project])
    return {project:current,employees:enrichedEmployees,renders:renders.rows,activity:activity.rows}
  },actor)
}

export function registerOffice(app:FastifyInstance,pool:pg.Pool,ownerId:string,settings?:TelegramSettings){
  const http=ownerHttp(pool,ownerId)
  app.get('/api/v1/projects/:id/office',async request=>{
    const {id}=params.parse(request.params)
    const actor=await http.actor(request)
    return {success:true,data:await snapshot(pool,actor,id),meta:{request_id:request.id},error:null}
  })
  app.get('/api/v1/projects/:id/events',{websocket:true},(socket,request)=>{
    const parsed=params.safeParse(request.params)
    if(!parsed.success){socket.close(1008);return}
    let bearer:string|undefined
    let busy=false
    let last=''
    const send=async()=>{
      if(!bearer||busy||socket.readyState!==1)return
      busy=true
      try{
        const actor=await getActor(pool,bearer,ownerId)
        const data=JSON.stringify({type:'office.snapshot',data:await snapshot(pool,actor,parsed.data.id)})
        if(data!==last && socket.bufferedAmount<128*1024){socket.send(data);last=data}
      }catch{socket.close(1008)}
      finally{busy=false}
    }
    const deadline=setTimeout(()=>socket.close(1008),5000)
    const tick=setInterval(()=>void send(),4000)
    socket.on('message',value=>{
      if(bearer||value.toString().length>128){socket.close(1008);return}
      const token=/^[A-Za-z0-9_-]{43}$/.exec(value.toString())?.[0]
      if(!token){socket.close(1008);return}
      bearer='Bearer '+token
      clearTimeout(deadline)
      void send()
    })
    socket.on('close',()=>{clearTimeout(deadline);clearInterval(tick)})
    socket.on('error',()=>socket.close())
  })
  app.post('/api/v1/projects/:id/control',(request,reply)=>{
    const {id}=params.parse(request.params)
    const input=z.strictObject({action:z.enum(['pause','resume'])}).parse(request.body)
    return http.write(request,reply,`project.control:${id}`,input,async(client,actor)=>{
      await projectForWrite(client,id)
      const {rows}=await client.query(
        `update nexus.projects set paused_at=case when $2='pause' then now() else null end,updated_at=now()
        where id=$1 returning id,paused_at`,[id,input.action])
      await audit(client,actor,id,`project.${input.action}`,id,request.id)
      return rows[0]
    },200)
  })
  app.post('/api/v1/projects/:id/meetings',(request,reply)=>{
    const {id}=params.parse(request.params)
    const input=z.strictObject({title:z.string().trim().min(1).max(120),summary:z.string().trim().min(1).max(6000),
      create_task:z.boolean().default(false)}).parse(request.body)
    return http.write(request,reply,`meeting.create:${id}`,input,async(client,actor)=>{
      await projectForWrite(client,id)
      let taskId:string|undefined
      if(input.create_task){
        const task=await requireRow(client,'insert into nexus.tasks(project_id,title,description) values($1,$2,$3) returning *',
          [id,input.title,input.summary.slice(0,4000)])
        await taskEvent(client,actor,task,'task.created')
        taskId=task.id
      }
      const meeting=await requireRow(client,
        'insert into nexus.team_meetings(project_id,title,summary,task_id) values($1,$2,$3,$4) returning *',
        [id,input.title,input.summary,taskId])
      await audit(client,actor,id,'meeting.recorded',meeting.id,request.id)
      return meeting
    })
  })
  app.get('/api/v1/projects/:id/meetings',request=>{
    const {id}=params.parse(request.params)
    return http.read(request,async client=>{
      await requireRow(client,'select id from nexus.projects where id=$1',[id])
      return (await client.query('select * from nexus.team_meetings where project_id=$1 order by created_at desc limit 50',[id])).rows
    })
  })

  app.post('/api/v1/webhooks/telegram',async(request,reply)=>{
    const header=request.headers['x-telegram-bot-api-secret-token']
    const sent=Buffer.from(typeof header==='string'?header:'')
    const expected=Buffer.from(settings?.secret??'')
    if(!expected.length||sent.length!==expected.length||!timingSafeEqual(sent,expected))return reply.code(401).send({ok:false})
    const event=ownerUpdate.safeParse(request.body)
    if(!event.success)return {ok:true}
    const {message,callback_query:callback}=event.data
    const incoming=callback?{from:callback.from,chat:callback.message.chat}:message
    if(!incoming||incoming.chat.type!=='private'||String(incoming.from.id)!==ownerId||String(incoming.chat.id)!==ownerId)return {ok:true}
    const {rows}=await pool.query<{id:string}>('select id from nexus.users where telegram_id=$1',[ownerId])
    const actor=rows[0]?.id
    let keys:{text:string;callback_data:string}[][]|undefined
    const result=await transaction(pool,async client=>{
      const claim=await client.query('insert into nexus.telegram_updates(update_id) values($1) on conflict do nothing',[event.data.update_id])
      if(!claim.rowCount)return null
      await client.query("delete from nexus.telegram_updates where processed_at<now()-interval '7 days'")
      if(callback){
        const match=/^ea:([ar]):(.{36})$/.exec(callback.data)
        const target=uuid.safeParse(match?.[2])
        if(!actor||!match||!target.success)return 'Persetujuan tidak valid.'
        const decision=match[1]==='a'?'approved':'rejected'
        await decideEmployeeApproval(client,actor,target.data,{decision,reason:'Putusan melalui Telegram'},request.id)
        return decision==='approved'?'Draft disetujui.':'Draft ditolak.'
      }
      const [command,argument]=message!.text.trim().split(/\s+/,2)
      if(command==='/approvals'&&actor){
        const result=await client.query<{id:string;title:string;output:string|null}>(`select a.id,t.title,r.output
          from nexus.approval_requests a join nexus.employee_runs r on r.id=a.run_id join nexus.tasks t on t.id=r.task_id
          where a.state='pending' and r.owner_id=$1 and coalesce(r.input->>'purpose','') not in ('schedule_item','schedule_week') order by a.created_at limit 5`,[actor])
        if(!result.rows.length)return 'Tidak ada draft yang menunggu persetujuan.'
        const first=result.rows[0]
        if(first.output && first.output.length<=3000){
          keys=[[{text:'Setujui draft',callback_data:'ea:a:'+first.id},{text:'Tolak draft',callback_data:'ea:r:'+first.id}]]
        }
        return first.title+'\n\n'+(keys?first.output:'Buka Mini App untuk membaca draft lengkap atau memberi output manual.')
      }
      if(command==='/notifikasi'&&actor){
        const feed=await client.query<{event_type:string;resource_id:string}>(`select event_type,resource_id from nexus.notifications
          order by created_at desc limit 12`)
        return feed.rows.map(item=>item.event_type+' · '+item.resource_id).join('\n')||'Belum ada notifikasi.'
      }
      if(command==='/status'&&actor){
        const result=await client.query<{name:string;paused:boolean;active:string}>(
          `select p.name,(p.paused_at is not null) paused,
           (select count(*) from nexus.tasks t where t.project_id=p.id and t.status in ('queued','in_progress','awaiting_approval')) active
           from nexus.projects p where p.archived_at is null order by p.created_at desc limit 12`)
        return result.rows.map(p=>`${p.name} · ${p.paused?'jeda':'aktif'} · ${p.active} task`).join('\n')||'Belum ada project.'
      }
      if((command==='/pause'||command==='/resume')&&actor){
        const target=uuid.safeParse(argument)
        if(!target.success)return 'Sertakan ID project yang valid.'
        const project=await client.query('select id from nexus.projects where id=$1 and archived_at is null for update',[target.data])
        if(!project.rowCount)return 'Project tidak ditemukan.'
        await client.query(`update nexus.projects set paused_at=case when $2='/pause' then now() else null end,updated_at=now()
          where id=$1`,[target.data,command])
        await audit(client,actor,target.data,command==='/pause'?'project.pause':'project.resume',target.data,request.id)
        return command==='/pause'?'Project dijeda.':'Project dilanjutkan.'
      }
      return '404 AI\n/status · daftar project\n/approvals · review draft\n/notifikasi · aktivitas terbaru\n/pause <id> · jeda kerja baru\n/resume <id> · lanjutkan project'
    },actor).catch(error=>{
      if(callback&&error instanceof ApiError)return error.message
      throw error
    })
    if(callback)return {method:'answerCallbackQuery',callback_query_id:callback.id,text:result?.slice(0,190)??'Sudah diproses.'}
    if(result===null)return {ok:true}
    const keyboard=[...(keys??[]),...(settings?.miniAppUrl?[[{text:'Buka kantor',web_app:{url:settings.miniAppUrl}}]]:[])]
    return {method:'sendMessage',chat_id:incoming.chat.id,text:result,
      ...(keyboard.length?{reply_markup:{inline_keyboard:keyboard}}:{})}
  })
}
