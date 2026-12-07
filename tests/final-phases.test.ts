import {MuseProvider} from '../workers/ai-worker/provider.js'
import {readProfileSecret} from '../apps/backend-api/src/profile-secrets.js'
import assert from 'node:assert/strict'
import {createHash,createHmac,randomUUID} from 'node:crypto'
import {once} from 'node:events'
import test from 'node:test'
import {buildApp} from '../apps/backend-api/src/app.js'
import {createPool,transaction} from '../apps/backend-api/src/database.js'
import {GoogleDrive} from '../apps/backend-api/src/google-drive.js'
import {Platforms} from '../workers/publishing-worker/platforms.js'
import {EmployeeEngine} from '../workers/ai-worker/engine.js'
import {DriveShortEngine,museModel} from '../workers/drive-short-worker/engine.js'
import {PublishingEngine} from '../workers/publishing-worker/engine.js'

const dbUrl=process.env.TEST_DATABASE_URL
test('calendar approvals, Telegram/WebSocket ownership, and safe publishing reconciliation', {skip:!dbUrl},async t=>{
  const pool=createPool(dbUrl!)
  const botToken='fixture:final-telegram-token'
  const secret='fixture_telegram_webhook_secret'
  const ownerId=String(BigInt(Date.now())*1000n+BigInt(process.pid%1000))
  const calendarAutomation={token:'fixture_calendar_token_32_chars_safe',projectId:'',channelId:''}
  const profileKey='1'.repeat(64)
  const app=buildApp(pool,{botToken,ownerId,profileKey,calendarAutomation,githubFetch:async(url,options)=>{
    assert.equal(String(url),'https://api.github.com/repos/owner/repo/contents/SKILL.md?ref=main')
    assert.equal(new Headers(options?.headers).get('authorization'),null)
    const instructions='Gunakan bahasa Indonesia yang jelas.'
    return Response.json({type:'file',encoding:'base64',size:Buffer.byteLength(instructions),
      content:Buffer.from(instructions).toString('base64')})
  },workflowToken:'fixture_workflow_token_32_chars_safe',telegram:{secret,miniAppUrl:'https://example.test/office/'}})
  t.after(async()=>{await app.close();await pool.end()})
  const data=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),query_id:randomUUID(),user:JSON.stringify({id:Number(ownerId)})})
  data.sort()
  const key=createHmac('sha256','WebAppData').update(botToken).digest()
  data.set('hash',createHmac('sha256',key).update([...data].map(([k,v])=>`${k}=${v}`).join('\n')).digest('hex'))
  const login=await app.inject({method:'POST',url:'/api/v1/auth/telegram',payload:{init_data:data.toString()}})
  assert.equal(login.statusCode,200,login.body)
  const token=login.json().data.access_token
  const bearer={authorization:'Bearer '+token}
  async function request(url:string,payload?:object,expected=payload===undefined?200:201){
    const res=await app.inject({url,method:payload===undefined?'GET':'POST',payload,headers:{...bearer,'idempotency-key':randomUUID()}})
    assert.equal(res.statusCode,expected,res.body)
    return res.json().data
  }
  const project=(await request('/api/v1/projects',{name:'Final Phase'})).id
  const channel=(await request(`/api/v1/projects/${project}/channels`,{name:'Nusantara'})).id
  const manualPath=`/api/v1/projects/${project}/channels/${channel}/manual-tasks`
  const templates=await request(manualPath)
  assert.equal(templates.length,12)
  assert(templates.every((task:{task_id:string|null})=>task.task_id===null))
  const {tasks:assigned}=await request(manualPath,{})
  assert.equal(assigned.length,12)
  assert(assigned.every((task:{status:string})=>task.status==='assigned'))
  assert.match(assigned.find((task:{slug:string})=>task.slug==='tantra').title,/Render MP4, TTS & thumbnail/)
  const darmaTask=assigned.find((task:{slug:string})=>task.slug==='darma')
  const {tasks:completed}=await request(manualPath+'/'+darmaTask.task_id+'/complete',{version:darmaTask.version},200)
  assert.equal(completed.find((task:{slug:string})=>task.slug==='darma').status,'completed')
  assert.deepEqual((await request(manualPath,{})).tasks,completed)
  Object.assign(calendarAutomation,{projectId:project,channelId:channel})
  const prefix=`/api/v1/projects/${project}`
  const plan={project_id:project,channel_id:channel,start_date:'2026-12-01',
    items:Array.from({length:7},(_,i)=>({title:`Ide ${i+1}`,brief:`Arahan ${i+1}`,time:'17:30'}))}
  const calendar=await request('/api/v1/content-plans',plan)
  assert.equal(calendar.items.length,7)
  assert.equal(calendar.items[0].scheduled_time,'17:30:00')
  const content=calendar.items[0].id
  const siblings=calendar.items.slice(1).map((item:{id:string;revision:number})=>[item.id,item.revision])
  const draft={content_revision:1,script:'Halo Nusantara',scene:{schemaVersion:1,scriptVersion:'local',voiceId:'fixture',watermark:'NEXUS',
    scenes:[{id:'opening',durationFrames:900,narration:'Halo Nusantara',background:'#224466'}]}}
  const contentPath='/api/v1/content/'+content
  await request(contentPath+'/scripts',draft,409)
  await request('/api/v1/content-plans/'+calendar.id+'/approve',{})
  const script=await request(contentPath+'/scripts',draft)
  const renderPayload={project_id:project,channel_id:channel,content_id:content,script_approved:true,scene:script.scene}
  await request('/api/v1/render-jobs',renderPayload,409)
  await request(contentPath+'/scripts/1/approve',{})
  const render=await request('/api/v1/render-jobs',renderPayload)
  await request(contentPath+'/revise',{title:'Ide pertama baru',brief:'Arahan revisi',revision:1})
  const updated=await request(prefix+`/calendar?channel_id=${channel}&from=2026-12-01`)
  assert.deepEqual(updated.slice(1).map((item:{id:string;revision:number})=>[item.id,item.revision]),siblings)
  await request('/api/v1/render-jobs',renderPayload,409)
  const next=await request(contentPath+'/scripts',{...draft,content_revision:2})
  await request(contentPath+'/scripts/2/approve',{})
  const verifiedRender=await request('/api/v1/render-jobs',{...renderPayload,scene:next.scene})
  await request('/api/v1/render-jobs/'+render.id+'/creative-qc',{passed:true,note:'Bukan versi terbaru'},409)

  const web=await app.inject('/office/')
  assert.equal(web.statusCode,200,web.body)
  assert.match(web.body,/404 AI/)
  assert.equal((await app.inject(prefix+'/office')).statusCode,401)
  const socket=await app.injectWS(prefix+'/events')
  const response=once(socket,'message')
  socket.send(token)
  const [message]=await response
  assert.equal(JSON.parse(String(message)).data.project.id,project)
  socket.terminate()

  const update={update_id:Math.floor(Date.now()/1000)*1000+process.pid%1000,message:{
    from:{id:Number(ownerId)},chat:{id:Number(ownerId),type:'private'},text:'/status'}}
  const webhook='/api/v1/webhooks/telegram'
  assert.equal((await app.inject({method:'POST',url:webhook,payload:update})).statusCode,401)
  const telegram=()=>app.inject({method:'POST',url:webhook,payload:update,headers:{'x-telegram-bot-api-secret-token':secret}})
  const bot=await telegram()
  assert.equal(bot.statusCode,200,bot.body)
  assert.match(bot.json().text,/Final Phase/)
  assert.deepEqual((await telegram()).json(),{ok:true})

  const {rows}=await pool.query<{id:string}>('select id from nexus.users where telegram_id=$1',[ownerId])
  const actor=rows[0].id
  await request('/api/v1/profile/credentials/github',{action:'save',api_key:'fixture-github-key'},400)
  const profile=await request('/api/v1/profile')
  await request('/api/v1/skills/github-preview',{link:'https://example.org/owner/repo/blob/main/SKILL.md'},400)
  const importedSkill=await request('/api/v1/skills/github-preview',{
    link:'https://github.com/owner/repo/blob/main/SKILL.md',
  },200)
  assert.equal(importedSkill.instructions,'Gunakan bahasa Indonesia yang jelas.')
  assert.equal((profile as Record<string,unknown>).openrouter_model,undefined)
  // Key Muse per peran: Muse (Orchestrator) memakai api_key_muse_01,
  // bukan key bersama. Tidak ada lagi profile credential 'muse'.
  const museKey = 'fixture-api-key-muse-01'
  await request('/api/v1/profile/credentials/api_key_muse_01', { action: 'save', api_key: museKey }, 200)
  assert.equal(await readProfileSecret(pool, actor, 'api_key_muse_01', profileKey), museKey)
  await request('/api/v1/profile/credentials/api_key_muse_01', { action: 'remove' }, 200)
  assert.equal(await readProfileSecret(pool, actor, 'api_key_muse_01', profileKey), undefined)
  await request('/api/v1/profile/credentials/api_key_muse_01', { action: 'save', api_key: museKey }, 200)
  assert.equal(await readProfileSecret(pool, actor, 'api_key_muse_01', profileKey), museKey)
  async function officeWorker(slug:string){
    const snapshot=await request(prefix+'/office')
    return snapshot.employees.find((employee:{slug:string})=>employee.slug===slug)
  }
  assert.equal((await officeWorker('tantra')).status,'offline')
  await transaction(pool,client=>client.query(
    `update nexus.render_jobs set state='running',progress=58,lease_expires_at=now()+interval '1 minute' where id=$1`,
    [render.id]),actor)
  assert.equal((await officeWorker('tantra')).status,'rendering')
  assert.equal((await officeWorker('tantra')).task_title,'Render video · 58%')
  await transaction(pool,client=>client.query(
    "update nexus.render_jobs set lease_expires_at=now()-interval '1 second' where id=$1",[render.id]),actor)
  assert.equal((await officeWorker('tantra')).status,'offline')
  const roster=await request('/api/v1/employees?project_id='+project)
  for(const slug of ['arya','rangga']){
    const employee=roster.find((it:{slug:string})=>it.slug===slug)
    await request(`/api/v1/employees/${employee.id}/assignment`,{project_id:project,enabled:true})
  }
  const arya=roster.find((it:{slug:string})=>it.slug==='arya')
  const linkedSkill=await request('/api/v1/skills',{project_id:project,...importedSkill})
  await request('/api/v1/employees/'+arya.id+'/skills',{project_id:project,skill_id:linkedSkill.id,version:1})
  const chat=await request('/api/v1/conversations',{project_id:project,employee_id:arya.id,title:'Chat fixture'})
  const chatRun=await request('/api/v1/conversations/'+chat.id+'/messages',{mode:'chat',text:'Jawab satu kata: halo'})
  await request('/api/v1/conversations/'+chat.id+'/messages',{mode:'chat',text:'Pesan berikut'},409)
  let chatCalls=0
  const muse=new MuseProvider('muse-spark-1.3','fixture-key',async(raw,options)=>{
    chatCalls++
    assert.equal(String(raw),'https://api.meta.ai/v1/chat/completions')
    const payload=JSON.parse(String(options?.body))
    assert.match(payload.messages[0].content,/Majelis AI/)
    assert.equal(payload.messages.at(-1).content,'Jawab satu kata: halo')
    return Response.json({choices:[{finish_reason:'stop',message:{content:'Halo'}}],usage:{prompt_tokens:20,completion_tokens:1}})
  })
  const chatWorker=new EmployeeEngine(pool,actor,{daily:3,monthly:3},muse)
  assert.equal(await chatWorker.processOne(new AbortController().signal),true)
  const finish=await request('/api/v1/employee-runs/'+chatRun.id)
  assert.equal(finish.status,'completed')
  assert.equal(finish.approval,null)
  assert.equal((await request('/api/v1/conversations/'+chat.id)).messages.at(-1).body,'Halo')
  assert.equal(chatCalls,1)
  const nextWeek={project_id:project,channel_id:channel,start_date:'2026-12-08'}
  const weeklyDraft=await request('/api/v1/content-plans/generate',{...nextWeek,brief:'Buat tujuh judul baru'})
  assert.equal((await officeWorker('arya')).status,'thinking')
  const draftWorker=new EmployeeEngine(pool,actor,{daily:3,monthly:3},{
    name:'fixture',model:'fixture',
    async draft(input){
      if(input.employee.name==='Arya')assert.equal(input.skills[0].instructions,importedSkill.instructions)
      if(input.employee.name==='Arya')return {text:JSON.stringify(
        Array.from({length:7},(_,i)=>({title:`Minggu kedua ${i+1}`,brief:'Draf kedua'}))),inputTokens:30,outputTokens:20}
      return {text:JSON.stringify({script:'Draft Rangga',scene:draft.scene}),inputTokens:30,outputTokens:20}
    },
  })
  const localSignal=new AbortController().signal
  await request('/api/v1/content-plans',{...nextWeek,source_run_id:weeklyDraft.id},409)
  assert.equal(await draftWorker.processOne(localSignal),true)
  assert.equal((await officeWorker('arya')).status,'waiting_approval')
  const reviewed=await request('/api/v1/employee-runs/'+weeklyDraft.id)
  const list=await app.inject({method:'POST',url:webhook,
    headers:{'x-telegram-bot-api-secret-token':secret},
    payload:{...update,update_id:update.update_id+1,message:{...update.message,text:'/approvals'}}})
  assert.equal(list.statusCode,200,list.body)
  const approve=list.json().reply_markup.inline_keyboard[0][0].callback_data
  assert.equal(approve,'ea:a:'+reviewed.approval.id)
  const approved=await app.inject({method:'POST',url:webhook,headers:{'x-telegram-bot-api-secret-token':secret},
    payload:{update_id:update.update_id+2,callback_query:{id:'fixture',from:update.message.from,
      message:{chat:update.message.chat},data:approve}}})
  assert.equal(approved.statusCode,200,approved.body)
  assert.equal(approved.json().text,'Draft disetujui.')
  assert.equal((await officeWorker('arya')).status,'idle')
  const imported=await request('/api/v1/content-plans',{...nextWeek,source_run_id:weeklyDraft.id})
  assert.equal(imported.items.length,7)
  await request('/api/v1/content-plans/'+imported.id+'/approve',{})
  const nextContent='/api/v1/content/'+imported.items[0].id
  const scriptDraft=await request(nextContent+'/scripts/generate',{voice_id:'fixture'})
  assert.equal(await draftWorker.processOne(localSignal),true)
  const scriptReview=await request('/api/v1/employee-runs/'+scriptDraft.id)
  await request(nextContent+'/scripts',{source_run_id:scriptDraft.id},409)
  assert.ok(scriptReview.approval.id)
  const sourcedScript=await request(nextContent+'/scripts',{source_run_id:scriptDraft.id,approve_draft:true})
  assert.equal(sourcedScript.script,'Draft Rangga')
  assert.equal((await request(nextContent+'/scripts',{source_run_id:scriptDraft.id})).version,sourcedScript.version)
  const start='2026-12-20'
  const scope={project_id:project,channel_id:channel,start_date:start}
  const seven=Array.from({length:7},(_,i)=>({date:`2026-12-${20+i}`,time:'09:30',title:`Topik jadwal ${i+1}`,brief:'Ringkasan'}))
  let answer:unknown=seven
  const scheduler=new EmployeeEngine(pool,actor,{daily:20,monthly:20},{
    name:'muse',model:'muse-spark-1.3',
    async draft(){return {text:JSON.stringify(answer),inputTokens:10,outputTokens:10}},
  })
  const proposal=await request('/api/v1/calendar-proposals/generate',scope)
  await scheduler.processOne(new AbortController().signal)
  const proposalFeed=prefix+`/calendar-proposals?channel_id=${channel}&from=${start}`
  const calendarFeed=prefix+`/calendar?channel_id=${channel}&from=${start}`
  assert.equal((await request(proposalFeed))[0].entries.length,7)
  assert.equal((await request(calendarFeed)).length,0)
  const pendingDecision=await request('/api/v1/employee-runs/'+proposal.id)
  await request('/api/v1/approvals/'+pendingDecision.approval.id+'/decision',{decision:'approved'},409)
  const replaced=await request('/api/v1/calendar-proposals/'+proposal.id+'/revise',{message:'Ubah jam pembuka ke jam sebelas.'})
  answer=[{...seven[0],time:'11:00'},...seven.slice(1)]
  await scheduler.processOne(new AbortController().signal)
  assert.deepEqual((await request(proposalFeed)).map((row:{id:string})=>row.id),[replaced.id])
  await request('/api/v1/calendar-proposals/'+replaced.id+'/decision',{decision:'approved'})
  const confirmed=await request(calendarFeed)
  assert.equal(confirmed[0].scheduled_time,'11:00:00')
  const target=confirmed[0]
  const revision=await request('/api/v1/content/'+target.id+'/schedule-request',{message:'Pindahkan ke tanggal 27 dan ganti topik.'})
  answer={date:'2026-12-27',time:'12:45',title:'Ide pengganti',brief:'Ringkasan baru'}
  await scheduler.processOne(new AbortController().signal)
  assert.equal((await request(calendarFeed))[0].title,target.title)
  await request('/api/v1/calendar-proposals/'+revision.id+'/decision',{decision:'approved'})
  assert.equal((await request(calendarFeed)).length,6)
  assert.equal((await request(prefix+`/calendar?channel_id=${channel}&from=2026-12-27`))[0].title,'Ide pengganti')
  const log=await request(prefix+'/conversation-log')
  assert(log.some((message:{sender:string;worker_name:string;body:string})=>
    message.sender==='owner'&&message.worker_name==='Arya'&&message.body==='Pindahkan ke tanggal 27 dan ganti topik.'))
  assert(log.some((message:{sender:string;body:string})=>message.sender==='employee'&&message.body.includes('Ide pengganti')))
  const automated=(date:string,secret=calendarAutomation.token)=>app.inject({method:'POST',
    url:'/api/v1/internal/workflows/WF-003/runs',headers:{authorization:'Bearer '+secret},
    payload:{start_date:date}})
  assert.equal((await automated('2026-12-28','wrong')).statusCode,401)
  assert.equal((await automated('2026-12-29')).statusCode,400)
  await request(prefix+'/control',{action:'pause'},200)
  assert.equal((await automated('2026-12-28')).json().data.status,'skipped_paused')
  await request(prefix+'/control',{action:'resume'},200)
  const automatedRuns=await Promise.all([automated('2026-12-28'),automated('2026-12-28')])
  assert.equal(automatedRuns[0].statusCode,200,automatedRuns[0].body)
  assert.equal(automatedRuns[1].statusCode,200,automatedRuns[1].body)
  assert.equal(automatedRuns[0].json().data.status,'queued')
  assert.equal(automatedRuns[0].json().data.id,automatedRuns[1].json().data.id)
  assert.equal((await request(prefix+`/calendar?channel_id=${channel}&from=2026-12-28`)).length,0)
  const bytes=Buffer.from('fixture mp4 bytes')
  const digest=createHash('sha256').update(bytes).digest('hex')
  const media=await transaction(pool,async client=>{
    const created=await client.query<{id:string}>(`insert into nexus.file_artifacts
      (actor_id,project_id,channel_id,idempotency_key,fingerprint,name,mime_type,size_bytes,sha256,category,content_id,drive_id,verified_at)
      values($1,$2,$3,$4,'fixture','final.mp4','video/mp4',$5,$6,'FINAL',$7,$8,now()) returning id`,
      [actor,project,channel,randomUUID(),bytes.length,digest,content,randomUUID()])
    const file=created.rows[0].id
    await client.query("update nexus.render_jobs set state='verified',result=$2 where id=$1",
      [verifiedRender.id,{artifacts:[{id:file}],qc:{technical:'passed'}}])
    return file
  },actor)
  const external='UC'+ 'A'.repeat(22)
  const account=await request('/api/v1/social-accounts',{project_id:project,channel_id:channel,platform:'youtube',
    external_account_id:external,label:'Fixture Channel'})
  const jobInput={account_id:account.id,render_job_id:verifiedRender.id,artifact_id:media,title:'Video pertama',
    caption:'Caption fixture',youtube_made_for_kids:false,youtube_contains_synthetic_media:false,scheduled_at:'2026-11-01T09:00:00+07:00'}
  await request('/api/v1/publishing-jobs',jobInput,409)
  await request('/api/v1/render-jobs/'+verifiedRender.id+'/creative-qc',{passed:true,note:'Lulus tinjauan fixture'})
  const publish=await request('/api/v1/publishing-jobs',jobInput)
  assert.equal(publish.state,'draft')

  let upload=0
  let checks=0
  const remote='Abcd1234_ef'
  const platforms=new Platforms('v24.0',async (target,opts)=>{
    const url=new URL(String(target))
    if(url.pathname.endsWith('/channels'))return Response.json({items:[{id:external}]})
    if(opts?.method==='POST')return new Response(null,{headers:{location:'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=test'}})
    if(opts?.method==='PUT'){upload++;throw new Error('Connection closed after upload')}
    checks++
    return Response.json({items:[{snippet:{channelId:external},status:{uploadStatus:'processed',privacyStatus:'public'}}]})
  })
  const adapter=new GoogleDrive('fixture', async()=>new Response(new Uint8Array(bytes)))
  const engine=new PublishingEngine(pool,actor,platforms,async()=>adapter,()=> 'fixture-token')
  const signal=new AbortController().signal
  assert.equal(await engine.once(signal),false)
  await request('/api/v1/publishing-jobs/'+publish.id+'/decision',{decision:'approved'})
  await request(prefix+'/control',{action:'pause'},200)
  assert.equal(await engine.once(signal),false)
  await request(prefix+'/control',{action:'resume'},200)
  assert.equal(await engine.once(signal),true)
  assert.equal((await request('/api/v1/publishing-jobs/'+publish.id)).state,'needs_review')
  assert.equal(await engine.once(signal),false)
  assert.equal(upload,1)
  await request('/api/v1/publishing-jobs/'+publish.id+'/reconcile',{external_post_id:remote})
  assert.equal(await engine.once(signal),true)
  assert.equal(upload,1)
  assert.equal(checks,1)
  assert.equal((await request('/api/v1/publishing-jobs/'+publish.id)).state,'published')
  const report=await request(prefix+'/reports')
  assert.equal(report.publications,1)
  const workflow=()=>app.inject({method:'POST',url:'/api/v1/internal/workflows/WF-015/runs',
    headers:{authorization:'Bearer fixture_workflow_token_32_chars_safe'},payload:{project_id:project}})
  const weekly=await workflow()
  assert.equal(weekly.statusCode,200,weekly.body)
  assert.equal((await workflow()).json().data.id,weekly.json().data.id)
  const gading=roster.find((employee:{slug:string})=>employee.slug==='gading')
  assert.equal(gading.enabled,true)
  await request('/api/v1/employees/'+gading.id+'/assignment',{project_id:project,enabled:true})
  const caption=await request(contentPath+'/caption/generate',{platform:'facebook'})
  const captionWorker=new EmployeeEngine(pool,actor,{daily:30,monthly:30},{
    name:'muse',model:'muse-spark-1.3',draft:async input=>{
      assert.equal(input.employee.name,'Gading')
      assert.match(input.text,/Halo Nusantara/)
      return {text:'Caption uji untuk Facebook Reels',inputTokens:10,outputTokens:9}
    },
  })
  for(let attempt=0;attempt<20;attempt++){
    const result=await request('/api/v1/employee-runs/'+caption.id)
    if(result.status==='awaiting_approval')break
    assert.equal(await captionWorker.processOne(signal),true)
  }
  const production=await request(contentPath+'/versions')
  const captionDraft=production.drafts.find((entry:{id:string})=>entry.id===caption.id)
  assert.equal(captionDraft.output,'Caption uji untuk Facebook Reels')
  assert.equal(captionDraft.script_version,next.version)
  assert.equal(captionDraft.platform,'facebook')
  assert.equal(production.renders.find((entry:{id:string})=>entry.id===verifiedRender.id).passed,true)

  const mp4=Buffer.from('ready-to-upload MP4 fixture')
  const file={id:'ready-drive-file',name:'Siap tayang.mp4',mimeType:'video/mp4',
    size:String(mp4.length),md5Checksum:createHash('md5').update(mp4).digest('hex')}
  let pageRequests=0
  const inbox=new GoogleDrive('drive-fixture',async target=>{
    const url=new URL(String(target))
    if(url.searchParams.get('alt')==='media')return new Response(new Uint8Array(mp4))
    assert.equal(url.searchParams.get('q'),"'inbox' in parents and trashed = false and mimeType = 'video/mp4'")
    pageRequests++
    return Response.json(url.searchParams.get('pageToken')?{files:[file]}:{nextPageToken:'next',files:[]})
  })
  assert.equal(museModel.safeParse('openrouter/free').success,false)
  assert.equal(museModel.safeParse('gemini-2.5-flash').success,false)
  assert.equal(museModel.safeParse('muse-spark-1.3').success,true)
  assert.equal(museModel.safeParse('muse-1.0').success,true)
  const ready=new DriveShortEngine(pool,actor,{project,channel,folder:'inbox',accounts:[account.id],
    youtube:{madeForKids:false,syntheticMedia:false}},async()=>inbox,{
    transcribe:async video=>{assert.deepEqual(video,mp4);return 'Transkrip video sudah siap.'},
    // Drive Shorts memakai key Gading (API_KEY_MUSE_09) — lihat
    // workers/drive-short-worker/main.ts. Key fixture di bawah ini
    // mewakili key Gading, bukan key bersama.
    provider:async()=>new MuseProvider('muse-spark-1.3','fixture-gading-key-09',async (_target,options)=>{
      const query=JSON.parse(String(options?.body))
      assert.equal(query.model,'muse-spark-1.3')
      assert.match(JSON.stringify(query.messages),/Transkrip video sudah siap/)
      return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({
        title:'Video dari Drive',caption:'Caption dari transkrip video.',
      })}}],usage:{prompt_tokens:15,completion_tokens:10}})
    }),
  })
  await ready.scan(signal)
  await ready.scan(signal)
  assert.equal(pageRequests,4)
  const statuses=()=>request(prefix+'/drive-shorts?channel_id='+channel)
  assert.equal((await statuses()).length,1)
  assert.equal(await ready.once(signal),true)
  assert.equal(await ready.once(signal),false)
  const source=(await statuses())[0]
  assert.equal(source.state,'ready')
  assert.equal(source.jobs.length,1)
  const direct=await request('/api/v1/publishing-jobs/'+source.jobs[0].id)
  assert.equal(direct.render_job_id,null)
  assert.equal(direct.artifact_id,null)
  assert.equal(direct.state,'approved')
  assert.equal(direct.caption,'Caption dari transkrip video.')
  let directUploads=0
  const directPlatforms=new Platforms('v24.0',async (target,options)=>{
    const url=new URL(String(target))
    if(url.pathname.endsWith('/channels'))return Response.json({items:[{id:external}]})
    if(options?.method==='POST')return new Response(null,{headers:{location:'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=direct'}})
    if(options?.method==='PUT'){
      directUploads++
      assert.deepEqual(options.body,new Uint8Array(mp4))
      return Response.json({id:'Direct12345'})
    }
    return Response.json({items:[{snippet:{channelId:external},status:{uploadStatus:'processed',privacyStatus:'public'}}]})
  })
  const publisher=new PublishingEngine(pool,actor,directPlatforms,async()=>inbox,()=> 'fixture-token')
  assert.equal(await publisher.once(signal),true)
  assert.equal(await publisher.once(signal),false)
  assert.equal(directUploads,1)
  assert.equal((await statuses())[0].jobs[0].state,'published')

})

test('Meta Reels adapters prepare, upload, publish once, and verify ownership',async()=>{
  const writes:string[]=[]
  const adapter=new Platforms('v24.0',async (raw,options)=>{
    const target=new URL(String(raw))
    const body=options?.body
    const params=body instanceof URLSearchParams?body:new URLSearchParams()
    const method=options?.method??'GET'
    if(target.host==='rupload.facebook.com'){
      assert.equal(new Headers(options?.headers).get('Authorization'),'OAuth fixture')
      assert.equal(new Headers(options?.headers).get('file_size'),'5')
      writes.push('upload:'+target.pathname)
      return Response.json({success:true})
    }
    const route=target.pathname.replace('/v24.0/','')
    if(route==='12/media')return Response.json({id:'21',uri:'https://rupload.facebook.com/ig-api-upload/21'})
    if(route==='21')return Response.json({status_code:'FINISHED'})
    if(route==='12/media_publish'){
      assert.equal(method,'POST')
      assert.equal(params.get('creation_id'),'21')
      writes.push('instagram:publish')
      return Response.json({id:'31'})
    }
    if(route==='31')return Response.json({id:'31',owner:{id:'12'},permalink:'https://www.instagram.com/reel/demo'})
    if(route==='me')return Response.json({id:'44'})
    if(route==='44/video_reels'&&params.get('upload_phase')==='start'){
      return Response.json({video_id:'54',upload_url:'https://rupload.facebook.com/video-upload/v24.0/54'})
    }
    if(route==='44/video_reels'&&params.get('upload_phase')==='finish'){
      assert.equal(params.get('video_id'),'54')
      assert.equal(params.get('video_state'),'PUBLISHED')
      writes.push('facebook:publish')
      return Response.json({success:true})
    }
    if(route==='54')return Response.json({id:'54',from:{id:'44'},status:{video_status:'ready',publishing_phase:{publish_status:'published'}},permalink_url:'/reel/54'})
    throw new Error('Unexpected fixture route')
  })
  const signal=new AbortController().signal
  const fixture={title:'Test',caption:'Klip fixture',bytes:Buffer.from('12345')}
  const ig=await adapter.publish({...fixture,platform:'instagram',account:'12'},'fixture',signal,async()=>{})
  assert.equal((await adapter.verify('instagram',ig,'12','fixture',signal)).state,'published')
  assert.equal((await adapter.verify('instagram',ig,'99','fixture',signal)).state,'failed')
  const fb=await adapter.publish({...fixture,platform:'facebook',account:'44'},'fixture',signal,async()=>{})
  assert.equal((await adapter.verify('facebook',fb,'44','fixture',signal)).state,'published')
  assert.deepEqual(writes,['upload:/ig-api-upload/21','instagram:publish','upload:/video-upload/v24.0/54','facebook:publish'])
})
