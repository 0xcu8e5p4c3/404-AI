import {useEffect,useState,type FormEvent} from 'react'
import {api} from './api'
import type {ScheduleItem} from './Calendar'

const platforms={youtube:'YouTube',instagram:'Instagram Reels',facebook:'Facebook Reels'} as const
type Platform=keyof typeof platforms
type Script={source_run_id:string|null;version:number;content_revision:number;script:string;scene:{scriptVersion:string};approved_at:string|null}
type Draft={id:string;status:string;purpose:string;platform:Platform|null;script_version:number|null;output:string|null;review_reason:string|null;approval_id:string|null}
type Artifact={id:string;category:string;drive_id:string|null;web_view_link:string|null}
type Render={id:string;state:string;progress:number;error_code:string|null;script_version:string;passed:boolean|null;note:string|null;
  result:{artifacts:Artifact[]}|null}
type Account={id:string;label:string;platform:Platform}
type Publication={id:string;account_id:string;render_job_id:string;title:string;caption:string;state:string;scheduled_at:string;
  error_code:string|null;external_url:string|null}
type Production={content:{revision:number};scripts:Script[];drafts:Draft[];renders:Render[];accounts:Account[];publications:Publication[]}

export default function ContentProduction({token,project,channel,item,onClose}:{
  token:string;project:string;channel:string;item:ScheduleItem;onClose:()=>void
}){
  const [data,setData]=useState<Production>()
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [loadError,setLoadError]=useState('')
  const [voice,setVoice]=useState('')
  const [accountId,setAccountId]=useState('')
  const [caption,setCaption]=useState('')
  const path='/content/'+item.id
  async function load(signal?:AbortSignal){
    const production=await api<Production>(path+'/versions',token,undefined,signal)
    if(signal?.aborted)return
    setData(production)
    setLoadError('')
  }
  useEffect(()=>{
    const controller=new AbortController()
    let timer:number
    const poll=async()=>{
      try{await load(controller.signal)}
      catch(error){if(!controller.signal.aborted)setLoadError(error instanceof Error?error.message:'Produksi belum dapat dimuat.')}
      if(!controller.signal.aborted)timer=window.setTimeout(poll,5000)
    }
    void poll()
    return()=>{controller.abort();clearTimeout(timer)}
  },[token,project,channel,item.id])
  async function run(work:()=>Promise<unknown>,success:string){
    setBusy(true);setMessage('')
    try{
      await work()
      setMessage(success)
      await load()
    }catch(error){setMessage(error instanceof Error?error.message:'Permintaan gagal.')}
    finally{setBusy(false)}
  }
  async function assign(slug:string){
    const roster=await api<{id:string;slug:string;enabled:boolean;assigned:boolean}[]>(`/employees?project_id=${project}`,token)
    const worker=roster.find(entry=>entry.slug===slug&&entry.enabled)
    if(!worker)throw new Error('Pekerja belum tersedia.')
    if(!worker.assigned)await api(`/employees/${worker.id}/assignment`,token,{project_id:project,enabled:true})
  }
  function submit(event:FormEvent<HTMLFormElement>,work:(fields:FormData)=>Promise<unknown>,success:string){
    event.preventDefault()
    const fields=new FormData(event.currentTarget,event.nativeEvent instanceof SubmitEvent?event.nativeEvent.submitter:null)
    void run(()=>work(fields),success)
  }
  const latest=data?.scripts[0]
  const script=latest?.content_revision===data?.content.revision?latest:undefined
  const accounts=data?.accounts??[]
  const account=accounts.find(entry=>entry.id===accountId)
  const drafts=data?.drafts??[]
  const scriptDraft=drafts.find(draft=>draft.purpose==='script'&&draft.status!=='cancelled')
  const captionDraft=account&&drafts.find(draft=>draft.purpose==='caption'&&draft.platform===account.platform&&draft.script_version===script?.version&&draft.status!=='cancelled')
  const renders=data?.renders.filter(render=>render.script_version===script?.scene.scriptVersion)??[]
  const readyRenders=renders.filter(render=>render.passed&&render.result?.artifacts.some(file=>file.category==='FINAL'))
  const isPending=(draft:Draft|undefined)=>draft?.status==='queued'||draft?.status==='running'
  const decide=(draft:Draft,decision:'approved'|'rejected')=>api('/approvals/'+draft.approval_id+'/decision',token,{decision})

  return <section className="block">
    <button type="button" className="secondary" onClick={onClose}>Kembali ke kalender</button>
    <h2>{item.title}</h2><p>{item.brief}</p>
    {message&&<p role="status" className="notice">{message}</p>}
    {loadError&&<p role="alert">{loadError}</p>}
    {!data?<p>Memuat produksi…</p>:<fieldset className="production-controls" disabled={busy}>
      <legend>Produksi konten</legend>
      <h3>Naskah dan storyboard</h3>
      <form onSubmit={event=>submit(event,async()=>{
        await assign('rangga')
        await api(path+'/scripts/generate',token,{voice_id:voice})
      },'Draft Rangga masuk antrean.')}>
        <label>ID suara ElevenLabs<input value={voice} onChange={event=>setVoice(event.target.value)}
          required maxLength={80} pattern="[A-Za-z0-9_\\-]+"/></label>
        <button disabled={isPending(scriptDraft)||!!scriptDraft?.approval_id}>Minta draft ke Rangga</button>
      </form>
      {scriptDraft&&<details open={scriptDraft.status==='awaiting_approval'}>
        <summary>Draft Rangga · {scriptDraft.status}</summary>
        {scriptDraft.output&&<textarea readOnly rows={5} value={scriptDraft.output} aria-label="Draft Rangga"/>}
        {scriptDraft.review_reason&&<p>{scriptDraft.review_reason}</p>}
        {scriptDraft.approval_id&&<button type="button" className="secondary"
          onClick={()=>void run(()=>decide(scriptDraft,'rejected'),'Draft ditolak.')}>Tolak draft</button>}
        {scriptDraft.output&&!data.scripts.some(entry=>entry.source_run_id===scriptDraft.id)&&
          (scriptDraft.approval_id||scriptDraft.status==='completed')&&<button type="button"
          onClick={()=>void run(()=>api(path+'/scripts',token,{source_run_id:scriptDraft.id,approve_draft:true}),
            'Versi naskah tersimpan untuk persetujuan.')}>Simpan sebagai versi naskah</button>}
      </details>}
      <details><summary>Tulis naskah manual</summary>
        <form onSubmit={event=>submit(event,async fields=>{
          const narration=String(fields.get('script')).trim()
          const scenes=narration.split(/\n+/).map(text=>text.trim()).filter(Boolean)
          if(!scenes.length||scenes.length>24||scenes.some(text=>text.length>1500))throw new Error('Gunakan maksimal 24 adegan dan 1500 karakter per adegan.')
          const frames=Math.max(900,scenes.length*60)
          await api(path+'/scripts',token,{content_revision:data.content.revision,script:narration,scene:{
            schemaVersion:1,scriptVersion:'draft',voiceId:String(fields.get('voice')),watermark:'404 AI',
            scenes:scenes.map((text,index)=>({id:'scene-'+(index+1),narration:text,background:'#243151',
              durationFrames:Math.floor(frames/scenes.length)+(index<frames%scenes.length?1:0)})),
          }})
        },'Naskah manual tersimpan.')}>
          <label>ID suara ElevenLabs<input name="voice" required maxLength={80}/></label>
          <label>Narasi, satu adegan per baris<textarea name="script" required maxLength={12000} rows={5}/></label>
          <button>Simpan naskah manual</button>
        </form>
      </details>
      {script&&<>
        <p>Versi {script.version} · {script.approved_at?'Disetujui':'Menunggu persetujuan'}</p>
        <textarea readOnly rows={5} value={script.script} aria-label="Naskah tersimpan"/>
        <details><summary>Storyboard versi {script.version}</summary>
          <form key={script.version} onSubmit={event=>submit(event,async fields=>{
            let scene:unknown
            try{scene=JSON.parse(String(fields.get('scene')))}
            catch{throw new Error('Storyboard harus berupa JSON yang valid.')}
            await api(path+'/scripts',token,{content_revision:data.content.revision,script:fields.get('script'),scene})
          },'Revisi naskah dan storyboard tersimpan.')}>
            <label>Revisi naskah<textarea name="script" rows={4} required maxLength={12000} defaultValue={script.script}/></label>
            <label>Storyboard JSON<textarea name="scene" rows={8} required defaultValue={JSON.stringify(script.scene,null,2)}/></label>
            <button>Simpan sebagai versi baru</button>
          </form>
        </details>
        {!script.approved_at&&<button type="button" onClick={()=>void run(
          ()=>api(path+`/scripts/${script.version}/approve`,token,{}),'Naskah disetujui.')}>Setujui naskah</button>}
      </>}
      <h3>Video dan review</h3>
      {script?.approved_at&&<button type="button" disabled={renders.some(render=>['queued','running'].includes(render.state))}
        onClick={()=>void run(()=>api('/render-jobs',token,{project_id:project,channel_id:channel,content_id:item.id,
          scene:script.scene,script_approved:true}),'Video masuk antrean render.')}>Buat video</button>}
      {renders.map(render=><article key={render.id}>
        <p>Render · {render.state} · {render.progress}% {render.error_code??''}</p>
        {render.result?.artifacts.map(file=>{
          const link=file.web_view_link&&/^https:\/\/drive\.google\.com\//.test(file.web_view_link)?file.web_view_link:
            file.drive_id?`https://drive.google.com/file/d/${encodeURIComponent(file.drive_id)}/view`:null
          return link&&<p key={file.id}><a href={link} target="_blank" rel="noreferrer">Buka {file.category} di Drive</a></p>
        })}
        {render.passed!==null&&<p>{render.passed?'Review lulus':'Perlu revisi'} · {render.note}</p>}
        {render.state==='verified'&&render.passed===null&&<form onSubmit={event=>submit(event,
          fields=>api(`/render-jobs/${render.id}/creative-qc`,token,{passed:fields.get('decision')==='pass',note:fields.get('note')}),
          'Keputusan review tersimpan.')}>
          <label>Catatan review · visual, suara, subtitle, dan kesesuaian naskah<textarea name="note" required maxLength={2000}/></label>
          <button name="decision" value="pass">Lulus review</button>
          <button name="decision" value="revise" className="secondary">Perlu revisi</button>
        </form>}
      </article>)}
      <h3>Caption dan publikasi</h3>
      <details><summary>Tambah akun tujuan</summary>
        <form onSubmit={event=>submit(event,fields=>api('/social-accounts',token,{project_id:project,channel_id:channel,
          platform:fields.get('platform'),label:fields.get('label'),external_account_id:fields.get('external')}),'Akun tujuan tersimpan.')}>
          <label>Platform<select name="platform">{Object.entries(platforms).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
          <label>Nama akun<input name="label" required maxLength={100}/></label>
          <label>ID akun platform<input name="external" required maxLength={100}/></label>
          <button>Tambah akun</button>
        </form>
      </details>
      <label>Akun publikasi<select value={accountId} onChange={event=>{setAccountId(event.target.value);setCaption('')}}>
        <option value="">Pilih akun</option>
        {accounts.map(entry=><option key={entry.id} value={entry.id}>{entry.label} · {platforms[entry.platform]}</option>)}
      </select></label>
      {account&&script?.approved_at&&<button type="button" disabled={isPending(captionDraft)||!!captionDraft?.approval_id}
        onClick={()=>void run(async()=>{await assign('gading');await api(path+'/caption/generate',token,{platform:account.platform})},
          'Draft Gading masuk antrean.')}>Minta caption ke Gading</button>}
      {captionDraft&&<details open={captionDraft.status==='awaiting_approval'}>
        <summary>Draft Gading · {captionDraft.status}</summary>
        {captionDraft.review_reason&&<p>{captionDraft.review_reason}</p>}
        {captionDraft.output&&<textarea readOnly rows={4} value={captionDraft.output} aria-label="Draft caption"/>}
        {captionDraft.output&&captionDraft.output.length>2200&&<p>Caption melebihi 2200 karakter. Tolak draft atau isi caption manual.</p>}
        {captionDraft.approval_id&&<button type="button" className="secondary"
          onClick={()=>void run(()=>decide(captionDraft,'rejected'),'Draft ditolak.')}>Tolak caption</button>}
        {captionDraft.output&&captionDraft.output.length<=2200&&<button type="button" onClick={()=>void run(async()=>{
          if(captionDraft.approval_id)await decide(captionDraft,'approved')
          setCaption(captionDraft.output!)
        },'Caption dapat diedit sebelum publikasi.')}>Pakai caption</button>}
      </details>}
      {account&&<form key={account.id} onSubmit={event=>submit(event,async fields=>{
        const render=readyRenders.find(entry=>entry.id===fields.get('render'))
        const artifact=render?.result?.artifacts.find(file=>file.category==='FINAL')
        if(!render||!artifact)throw new Error('Pilih video yang lolos review.')
        const scheduledAt=String(fields.get('schedule')).trim()
        if(!Number.isFinite(Date.parse(scheduledAt))||Date.parse(scheduledAt)<=Date.now()){
          throw new Error('Pilih waktu publikasi yang akan datang dan sertakan offset zona waktu.')
        }
        await api('/publishing-jobs',token,{account_id:account.id,render_job_id:render.id,artifact_id:artifact.id,
          title:fields.get('title'),caption,scheduled_at:scheduledAt,
          ...(account.platform==='youtube'?{youtube_made_for_kids:fields.get('kids')==='yes',
            youtube_contains_synthetic_media:fields.get('synthetic')==='yes'}:{})})
      },'Draft publikasi tersimpan untuk persetujuan.')}>
        <label>Judul publikasi<input name="title" required maxLength={100} defaultValue={item.title.slice(0,100)}/></label>
        <label>Caption<textarea value={caption} onChange={event=>setCaption(event.target.value)} maxLength={2200} rows={4}/></label>
        <label>Jadwal dengan zona waktu<input name="schedule" required placeholder={`${item.scheduled_date}T17:00:00+07:00`}/></label>
        <label>Video yang lolos review<select name="render" required><option value="">Pilih video</option>
          {readyRenders.map(render=><option value={render.id} key={render.id}>{render.id.slice(0,8)}</option>)}
        </select></label>
        {account.platform==='youtube'&&<>
          <label>Dibuat untuk anak-anak?<select name="kids" required defaultValue=""><option value="">Pilih deklarasi</option><option value="yes">Ya</option><option value="no">Tidak</option></select></label>
          <label>Mengandung media sintetis yang perlu dideklarasikan?<select name="synthetic" required defaultValue=""><option value="">Pilih deklarasi</option><option value="yes">Ya</option><option value="no">Tidak</option></select></label>
        </>}
        <button disabled={!readyRenders.length}>Simpan draft publikasi</button>
      </form>}
      {data.publications.map(job=><article key={job.id}>
        <h4>{job.title}</h4>
        <p>{accounts.find(entry=>entry.id===job.account_id)?.label} · {job.state} · {new Date(job.scheduled_at).toLocaleString('id-ID',{timeZone:item.timezone})} {item.timezone}</p>
        <p>{job.caption}</p>
        {job.error_code&&<p>{job.error_code}</p>}
        {job.external_url&&/^https:\/\//.test(job.external_url)&&<a href={job.external_url} target="_blank" rel="noreferrer">Buka publikasi</a>}
        {(['approved','rejected'] as const).filter(decision=>job.state==='draft'||(job.state==='approved'&&decision==='rejected')).map(decision=><button key={decision} type="button"
          className={decision==='rejected'?'secondary':undefined}
          onClick={()=>void run(()=>api(`/publishing-jobs/${job.id}/decision`,token,{decision}),
            decision==='approved'?'Publikasi disetujui.':'Publikasi ditolak.')}>
          {decision==='approved'?'Setujui publikasi':job.state==='approved'?'Batalkan persetujuan':'Tolak publikasi'}</button>)}
      </article>)}
    </fieldset>}
  </section>
}
