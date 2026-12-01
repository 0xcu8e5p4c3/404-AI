import {timingSafeEqual} from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { audit,requireRow } from './core.js'
import {ApiError,transaction} from './database.js'
import { ownerHttp } from './owner-http.js'

export function registerOperations(app:FastifyInstance,pool:pg.Pool,ownerId:string,workflowToken?:string){
  const http=ownerHttp(pool,ownerId)
  app.post('/api/v1/internal/workflows/WF-015/runs',async(request,reply)=>{
    const secret=Buffer.from(workflowToken??'')
    const supplied=Buffer.from(request.headers.authorization??'')
    const expected=Buffer.from('Bearer '+secret.toString())
    if(!secret.length||supplied.length!==expected.length||!timingSafeEqual(supplied,expected)){
      throw new ApiError(401,'UNAUTHORIZED','Credential workflow tidak valid.')
    }
    const {project_id}=z.strictObject({project_id:z.uuid()}).parse(request.body)
    const actor=(await pool.query<{id:string}>('select id from nexus.users where telegram_id=$1',[ownerId])).rows[0]?.id
    if(!actor)throw new ApiError(409,'OWNER_REQUIRED','Owner belum login.')
    const result=await transaction(pool,async client=>{
      await requireRow(client,'select id from nexus.projects where id=$1 and archived_at is null',[project_id])
      const output=await client.query(`with period as (
        select date_trunc('week',now(),'Asia/Jakarta') - interval '7 days' start_at,
               date_trunc('week',now(),'Asia/Jakarta') end_at
        ) select (start_at at time zone 'Asia/Jakarta')::date local_date,
        (select count(*)::int from nexus.task_events where project_id=$1 and event_type='task.created' and created_at>=start_at and created_at<end_at) tasks_created,
        (select count(*)::int from nexus.render_jobs where project_id=$1 and state='verified' and updated_at>=start_at and updated_at<end_at) renders_verified,
        (select count(*)::int from nexus.publishing_jobs where project_id=$1 and state='published' and updated_at>=start_at and updated_at<end_at) publications_verified
        from period`,[project_id])
      const row=output.rows[0]
      await client.query(`insert into nexus.workflow_runs(project_id,workflow_id,period_start,output)
        values($1,'WF-015',$2,$3) on conflict do nothing`,[project_id,row.local_date,row])
      return requireRow(client,`select * from nexus.workflow_runs where project_id=$1 and workflow_id='WF-015'
        and period_start=$2`,[project_id,row.local_date])
    },actor)
    return reply.send({success:true,data:result,error:null})
  })
  app.get('/api/v1/projects/:id/reports',request=>{
    const {id}=z.object({id:z.uuid()}).parse(request.params)
    const {days}=z.object({days:z.enum(['1','7','30']).default('7')}).parse(request.query)
    return http.read(request,async client=>{
      await requireRow(client,'select id from nexus.projects where id=$1',[id])
      const {rows}=await client.query(`select
        (select count(*)::int from nexus.tasks where project_id=$1 and updated_at>=now()-$2*interval '1 day') tasks,
        (select count(*)::int from nexus.render_jobs where project_id=$1 and state='verified' and updated_at>=now()-$2*interval '1 day') renders,
        (select count(*)::int from nexus.publishing_jobs where project_id=$1 and state='published' and updated_at>=now()-$2*interval '1 day') publications,
        (select count(*)::int from nexus.ai_usage where project_id=$1 and created_at>=now()-$2*interval '1 day') ai_calls,
        (select coalesce(sum(input_tokens),0)::text from nexus.ai_usage where project_id=$1 and created_at>=now()-$2*interval '1 day') input_tokens,
        (select coalesce(sum(output_tokens),0)::text from nexus.ai_usage where project_id=$1 and created_at>=now()-$2*interval '1 day') output_tokens,
        (select coalesce(sum(characters),0)::text from nexus.voice_usage where project_id=$1 and created_at>=now()-$2*interval '1 day') voice_characters`,[id,Number(days)])
      return {days:Number(days),...rows[0]}
    })
  })
  app.post('/api/v1/operations/stop-all',(request,reply)=>http.write(request,reply,'operations.stop_all',{},
    async(client,actor)=>{
      const {rows}=await client.query<{id:string}>(`update nexus.projects set paused_at=now(),updated_at=now()
        where archived_at is null and paused_at is null and nexus.has_project(id,true) returning id`)
      for(const row of rows)await audit(client,actor,row.id,'operations.stop_all',row.id,request.id)
      return {paused_projects:rows.length}
    },200))
  app.get('/api/v1/projects/:id/activity',request=>{
    const {id}=z.object({id:z.uuid()}).parse(request.params)
    return http.read(request,async client=>{
      await requireRow(client,'select id from nexus.projects where id=$1',[id])
      return (await client.query(`select id,action,resource_id,created_at from nexus.audit_logs
        where project_id=$1 order by created_at desc,id desc limit 100`,[id])).rows
    })
  })
}
