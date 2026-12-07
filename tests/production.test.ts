import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import test from 'node:test'
import { buildApp } from '../apps/backend-api/src/app.js'
import { createPool, transaction } from '../apps/backend-api/src/database.js'
import { RenderQueue } from '../apps/backend-api/src/render-queue.js'
import { EmployeeEngine } from '../workers/ai-worker/engine.js'

const dbUrl = process.env.TEST_DATABASE_URL
test('render leases fence stale workers, assets are pinned, and employee drafts require Owner approval', {
  skip: !dbUrl,
}, async t => {
  const pool = createPool(dbUrl!)
  const botToken = 'fixture:phase3-6-telegram-token'
  const ownerId = String(BigInt(Date.now()) * 1000n + BigInt(process.pid % 1000))
  const app = buildApp(pool,{botToken,ownerId})
  t.after(async () => { await app.close(); await pool.end() })
  const proof = new URLSearchParams({
    auth_date:String(Math.floor(Date.now()/1000)), query_id:randomUUID(), user:JSON.stringify({id:Number(ownerId)}),
  })
  proof.sort()
  const secret = createHmac('sha256','WebAppData').update(botToken).digest()
  proof.set('hash',createHmac('sha256',secret).update([...proof].map(([k,v])=>`${k}=${v}`).join('\n')).digest('hex'))
  const login = await app.inject({method:'POST',url:'/api/v1/auth/telegram',payload:{init_data:proof.toString()}})
  assert.equal(login.statusCode,200,login.body)
  const headers = { authorization:`Bearer ${login.json().data.access_token}` }
  const post = async (url: string,payload: object,expected=201) => {
    const response = await app.inject({method:'POST',url,payload,headers:{...headers,'idempotency-key':randomUUID()}})
    assert.equal(response.statusCode,expected,response.body)
    return response.json()
  }
  const get = async (url: string) => {
    const response = await app.inject({url,headers})
    assert.equal(response.statusCode,200,response.body)
    return response.json().data
  }
  const project = (await post('/api/v1/projects',{name:'Produksi'})).data.id
  const channel = (await post(`/api/v1/projects/${project}/channels`,{name:'Shorts'})).data.id
  const other = (await post(`/api/v1/projects/${project}/channels`,{name:'Other'})).data.id
  const {rows} = await pool.query<{id:string}>('select id from nexus.users where telegram_id=$1',[ownerId])
  const actor = rows[0].id
  const hash = 'a'.repeat(64)
  const artifact = await transaction(pool,async client => {
    const result = await client.query<{id:string}>(
      `insert into nexus.file_artifacts(actor_id,project_id,channel_id,idempotency_key,fingerprint,name,mime_type,size_bytes,sha256,category,verified_at)
       values($1,$2,$3,$4,'fixture','background.png','image/png',100,$5,'BACKGROUNDS',now()) returning id`,
      [actor,project,channel,randomUUID(),hash])
    return result.rows[0].id
  },actor)
  const filter = {
    project_id:project,channel_id:channel,category:'BACKGROUNDS',style:'modern',context:'kamar pagi',tags:['kamar'],
  }
  const asset = (await post('/api/v1/assets',{
    ...filter,name:'Kamar',artifact_id:artifact,width:1080,height:1920,source:{license:'fixture'},
  })).data
  assert.equal((await post('/api/v1/assets/match',filter)).data.candidate.asset_id,asset.id)
  assert.equal((await post('/api/v1/assets/match',{...filter,context:'jalan malam'})).data.decision,'generate_no_candidate')
  assert.equal((await post('/api/v1/assets/match',{...filter,channel_id:other})).data.decision,'generate_no_candidate')
  const scene = {
    schemaVersion:1,scriptVersion:'script-v1',voiceId:'fixture',watermark:'NEXUS',
    scenes:[{id:'one',durationFrames:900,narration:'Halo Nusantara',
      background:{assetId:asset.id,version:1,artifactId:artifact,sha256:hash}}],
  }
  const payload = {project_id:project,channel_id:channel,content_id:randomUUID(),scene,script_approved:true}
  await post('/api/v1/render-jobs',{...payload,channel_id:other},400)
  const queued = (await post('/api/v1/render-jobs',payload)).data
  const queue = new RenderQueue(pool,actor)
  const claims = await Promise.all([queue.claim('fixture-1'),queue.claim('fixture-2')])
  assert.equal(claims.filter(Boolean).length,1)
  const first = claims.find(job=>job!==null)!
  assert.equal(first.id,queued.id)
  await queue.heartbeat(first,40)
  await queue.heartbeat(first,10)
  assert.equal((await get('/api/v1/render-jobs/'+first.id)).progress,40)
  await transaction(pool,client=>client.query(
    "update nexus.render_jobs set lease_expires_at=now()-interval '1 second' where id=$1",[first.id]),actor)
  const second = (await queue.claim('fixture-3'))!
  await assert.rejects(queue.settle(first,{artifacts:[],qc:{}}),{code:'LEASE_LOST'})
  await queue.settle(second,{artifacts:[artifact],qc:{technical:'passed'}})
  const rendered = await get('/api/v1/render-jobs/'+first.id)
  assert.equal(rendered.state,'verified')
  assert.deepEqual(rendered.attempts.map((item:{state:string})=>item.state),['expired','verified'])
  const roster = await get('/api/v1/employees?project_id='+project)
  const rangga = roster.find((employee:{slug:string})=>employee.slug==='rangga').id
  await post('/api/v1/employees/'+rangga+'/assignment',{project_id:project,enabled:true})
  const skill = (await post('/api/v1/skills',{project_id:project,name:'Brief',instructions:'Buat tiga poin.'})).data
  const version = (await post('/api/v1/skills/'+skill.id+'/versions',{instructions:'Buat empat poin.'})).data
  assert.equal(version.version,2)
  await post('/api/v1/employees/'+rangga+'/skills',{project_id:project,skill_id:skill.id,version:2})
  const conversation = (await post('/api/v1/conversations',{project_id:project,employee_id:rangga,title:'Brief'})).data.id
  async function dispatch(title:string) {
    const task = (await post('/api/v1/tasks',{project_id:project,title})).data
    const run = (await post(`/api/v1/conversations/${conversation}/messages`,{task_id:task.id,text:title})).data
    return {task:task.id,run:run.id}
  }
  const firstDraft = await dispatch('Draft judul')
  let calls = 0
  const engine = new EmployeeEngine(pool,actor,{daily:1,monthly:1},{
    name:'fixture',model:'fixture',
    async draft(input) {
      calls++
      assert.equal(input.skills[0].instructions,'Buat empat poin.')
      return {text:'Judul usulan',inputTokens:20,outputTokens:5}
    },
  })
  const worked = await Promise.all([engine.processOne(new AbortController().signal),engine.processOne(new AbortController().signal)])
  assert.equal(worked.filter(Boolean).length,1)
  const draft = await get('/api/v1/employee-runs/'+firstDraft.run)
  assert.equal(draft.status,'awaiting_approval')
  assert.equal(draft.output,'Judul usulan')
  await post('/api/v1/approvals/'+draft.approval.id+'/decision',{decision:'approved'})
  assert.equal((await get('/api/v1/tasks/'+firstDraft.task)).status,'completed')
  const blocked = await dispatch('Draft berikutnya')
  await engine.processOne(new AbortController().signal)
  const pending = await get('/api/v1/employee-runs/'+blocked.run)
  assert.equal(pending.review_reason,'USAGE_LIMIT')
  assert.equal(calls,1)
  await post('/api/v1/approvals/'+pending.approval.id+'/decision',{decision:'approved'},400)
  await post('/api/v1/approvals/'+pending.approval.id+'/decision',{decision:'approved',manual_output:'Jawaban manual'})
  assert.equal((await get('/api/v1/employee-runs/'+blocked.run)).output,'Jawaban manual')
})
