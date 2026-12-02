import {useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react'
import {createRoot} from 'react-dom/client'
import {api,type Resource,type Snapshot} from './api'
import OfficeMap from './OfficeMap'
import Chat from './Chat'
import { Profile, Skills } from './Profile'
import './style.css'

const workPanels=['Kalender','Produksi','Tim','Aset','Publikasi','Laporan'] as const
type Panel = 'Chat' | 'Kantor' | 'Skill' | 'Profil' | typeof workPanels[number]
const nav=[{label:'Kantor',panel:'Kantor',icon:'◫'},{label:'Chat',panel:'Chat',icon:'◌'},{label:'Pekerjaan',panel:'Kalender',icon:'◷'},
  {label:'Skill',panel:'Skill',icon:'◇'}] as const
const statusLabel:Record<string,string>={idle:'Siap',working:'Bekerja',rendering:'Merender',thinking:'Dalam antrean',waiting_approval:'Menunggu review',offline:'Nonaktif'}
const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jakarta'}).format(new Date())
type FormValues=Record<string,string>
function Form({label,send,children}:{label:string;send:(values:FormValues)=>Promise<void>;children:ReactNode}){
  const [working,setWorking]=useState(false)
  const [message,setMessage]=useState('')
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault()
    setWorking(true)
    setMessage('')
    try{await send(Object.fromEntries([...new FormData(event.currentTarget)].map(([k,v])=>[k,String(v)])));setMessage('Tersimpan.')}
    catch(error){setMessage(error instanceof Error?error.message:'Permintaan gagal.')}
    finally{setWorking(false)}
  }
  return <form onSubmit={submit}>{children}<button disabled={working}>{working?'Memproses…':label}</button>{message&&<p role="status" className="notice">{message}</p>}</form>
}
function Field({name,label,type='text',value}:{name:string;label:string;type?:string;value?:string}){
  return <label>{label}<input required name={name} type={type} defaultValue={value}/></label>
}
function Block({title,children}:{title:string;children:ReactNode}){
  return <section className="block"><h2>{title}</h2>{children}</section>
}
function json(value:string){try{return JSON.parse(value) as unknown}catch{throw new Error('Format JSON tidak valid.')}}
function Opening(){
  return <div className="opening" role="status" aria-label="Memuat 404 AI">
    <div className="opening-mark" aria-hidden="true">
      <span className="opening-corner"/><strong>404</strong><span className="opening-ai">AI</span>
    </div>
    <div className="opening-progress" aria-hidden="true"><span/></div>
  </div>
}

function App(){
  const [token,setToken]=useState('')
  const [opening,setOpening]=useState(true)
  const [projects,setProjects]=useState<Resource[]>([])
  const [project,setProject]=useState('')
  const [channels,setChannels]=useState<Resource[]>([])
  const [channel,setChannel]=useState('')
  const [panel,setPanel]=useState<Panel>('Kantor')
  const [office,setOffice]=useState<Snapshot>()
  const [worker,setWorker]=useState('')
  const [error,setError]=useState('')
  const [result,setResult]=useState<unknown>(null)
  const [calendar,setCalendar]=useState<Resource[]>([])
  const [publications,setPublications]=useState<Resource[]>([])
  const [accounts,setAccounts]=useState<Resource[]>([])
  const [projectReport,setReport]=useState<Record<string,unknown>>()
  const [dateFrom,setDate]=useState(date)
  const [connection,setConnection]=useState('Memuat')
  const [reload,setReload]=useState(0)
  const [motion,setMotion]=useState(()=>!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [profileOpen,setProfileOpen]=useState(false)
  const [expanded,setExpanded]=useState(false)
  const stage=useRef<HTMLDivElement>(null)
  const native=useRef(false)
  useEffect(()=>{
    if(!expanded)return
    const close=()=>{if(document.fullscreenElement===stage.current)native.current=true
      else if(native.current){native.current=false;setExpanded(false)}}
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!document.fullscreenElement)setExpanded(false)}
    const previous=document.body.style.overflow
    document.body.style.overflow='hidden'
    document.addEventListener('fullscreenchange',close)
    document.addEventListener('keydown',escape)
    return()=>{native.current=false;document.body.style.overflow=previous
      document.removeEventListener('fullscreenchange',close);document.removeEventListener('keydown',escape)}
  },[expanded])
  async function toggleExpanded(){
    setExpanded(!expanded)
    if(expanded&&document.fullscreenElement===stage.current)await document.exitFullscreen().catch(()=>{})
    if(!expanded&&stage.current?.requestFullscreen)await stage.current.requestFullscreen().catch(()=>{})
  }
  const profileMenu=useRef<HTMLDivElement>(null)
  const profileTrigger=useRef<HTMLButtonElement>(null)
  useEffect(()=>{
    if(!profileOpen)return
    const close=(event:PointerEvent)=>{if(!profileMenu.current?.contains(event.target as Node))setProfileOpen(false)}
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){setProfileOpen(false);profileTrigger.current?.focus()}}
    document.addEventListener('pointerdown',close)
    document.addEventListener('keydown',escape)
    return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',escape)}
  },[profileOpen])
  const refresh=()=>setReload(n=>n+1)
  useEffect(()=>{
    const web=window.Telegram?.WebApp
    web?.ready()
    web?.expand()
    const controller=new AbortController()
    let active=true
    let timer:number|undefined
    const start=performance.now()
    const duration=window.matchMedia('(prefers-reduced-motion: reduce)').matches?0:720
    const finish=()=>{
      if(active)timer=window.setTimeout(()=>setOpening(false),Math.max(0,duration-(performance.now()-start)))
    }
    if(!web?.initData)finish()
    else void api<{access_token:string}>('/auth/telegram',undefined,{init_data:web.initData},
      AbortSignal.any([controller.signal,AbortSignal.timeout(20_000)]))
      .then(data=>{if(active)setToken(data.access_token)})
      .catch(problem=>{
        if(active)setError(problem?.name==='TimeoutError'
          ? 'Koneksi terlalu lama. Buka kembali Mini App untuk mencoba lagi.'
          : problem instanceof Error?problem.message:'Login Telegram gagal.')
      }).finally(finish)
    return()=>{active=false;controller.abort();clearTimeout(timer)}
  },[])
  useEffect(()=>{
    if(!token)return
    let current=true
    void api<{items:Resource[]}>('/projects',token).then(data=>{
      if(current){setProjects(data.items);setProject(old=>old||data.items[0]?.id||'')}
    }).catch(problem=>{if(current)setError(problem.message)})
    return()=>{current=false}
  },[token,reload])
  useEffect(()=>{
    setChannels([]);setChannel('');setWorker('');setOffice(undefined)
    setCalendar([]);setPublications([]);setAccounts([]);setReport(undefined)
    if(!token||!project)return
    let current=true
    void api<{items:Resource[]}>(`/projects/${project}/channels`,token).then(data=>{
      if(current){setChannels(data.items);setChannel(old=>data.items.some(item=>item.id===old)?old:data.items[0]?.id||'')}
    }).catch(problem=>{if(current)setError(problem.message)})
    return()=>{current=false}
  },[token,project,reload])
  useEffect(()=>{
    if(!token||!project||panel!=='Kantor')return
    let active=true
    let socket:WebSocket|undefined
    let retry=0
    let socketTimeout=0
    let polling=false
    const poll=async()=>{
      if(polling)return
      polling=true
      try{const data=await api<Snapshot>(`/projects/${project}/office`,token);if(active)setOffice(data)}
      catch(problem){if(active)setError(problem instanceof Error?problem.message:'Permintaan gagal.')}
      finally{polling=false}
    }
    function connect(){
      if(!active)return
      socket=new WebSocket(`${location.protocol==='https:'?'wss:':'ws:'}//${location.host}/api/v1/projects/${project}/events`)
      socket.onopen=()=>socket?.send(token)
      socket.onmessage=event=>{
        if(!active)return
        try{const data=JSON.parse(event.data);if(data.type==='office.snapshot'){setOffice(data.data);setConnection('Terhubung')}}catch{}
      }
      socket.onclose=()=>{
        if(!active)return
        setConnection('Memuat berkala')
        retry=window.setTimeout(connect,8000)
      }
      socket.onerror=()=>socket?.close()
      socketTimeout=window.setTimeout(()=>{if(socket?.readyState===WebSocket.CONNECTING)socket.close()},6500)
    }
    void poll()
    connect()
    const pulse=window.setInterval(()=>{if(socket?.readyState!==WebSocket.OPEN)void poll()},5000)
    return()=>{active=false;clearInterval(pulse);clearTimeout(retry);clearTimeout(socketTimeout);socket?.close()}
  },[token,project,panel])
  useEffect(()=>{
    if(!project||!token)return
    let current=true
    const handle=(problem:Error)=>{if(current)setError(problem.message)}
    if(panel==='Kalender'&&channel)void api<Resource[]>(`/projects/${project}/calendar?channel_id=${channel}&from=${dateFrom}`,token)
      .then(value=>{if(current)setCalendar(value)}).catch(handle)
    if(panel==='Publikasi'){
      void api<Resource[]>(`/projects/${project}/publishing-jobs`,token).then(value=>{if(current)setPublications(value)}).catch(handle)
      void api<Resource[]>(`/projects/${project}/social-accounts`,token).then(value=>{if(current)setAccounts(value)}).catch(handle)
    }
    if(panel==='Laporan')void api<Record<string,unknown>>(`/projects/${project}/reports`,token)
      .then(value=>{if(current)setReport(value)}).catch(handle)
    return()=>{current=false}
  },[token,project,channel,panel,dateFrom,reload])
  const selected=office?.employees.find(item=>item.id===worker)
  const submit=async(path:string,body?:unknown)=>{setResult(await api(path,token,body))}
  const scope={project_id:project,channel_id:channel}

  if(opening)return <Opening/>

  return <div className="shell">
    <header className="app-bar">
      <button className="brand" type="button" onClick={()=>setPanel('Kantor')} aria-label="404 AI">
        <span className="mark">404</span><span>404 AI</span>
      </button>
      {token&&<nav aria-label="Navigasi">{nav.map(item=><button key={item.label}
        className={(panel===item.panel||(item.label==='Pekerjaan'&&workPanels.some(tab=>tab===panel)))?'chosen':''}
        onClick={()=>{setPanel(item.panel);setResult(null);setError('')}}>
        <span aria-hidden="true">{item.icon}</span>{item.label}</button>)}</nav>}
      {token&&<div className="profile-menu" ref={profileMenu}>
        <button type="button" ref={profileTrigger} className="avatar-button" aria-label="Menu profil"
          aria-expanded={profileOpen} aria-controls="profile-actions" onClick={()=>setProfileOpen(value=>!value)}>
          <span aria-hidden="true" className="avatar-person"/>
        </button>
        {profileOpen&&<div className="profile-popover" id="profile-actions">
          <strong>Owner</strong>
          <button type="button" onClick={()=>{setPanel('Profil');setResult(null);setError('');setProfileOpen(false);profileTrigger.current?.focus()}}>
            Profil dan API key
          </button>
        </div>}
      </div>}
    </header>
    <main>
      <header className="top"><h1>{token?panel==='Kantor'?'Kantor virtual':panel:'Kantor produksi Anda'}</h1>
        {token&&<label className="selector">Project<select value={project} onChange={event=>setProject(event.target.value)}>
          <option value="">Pilih project</option>{projects.map(item=><option key={item.id} value={item.id}>{String(item.name)}</option>)}
        </select></label>}
      </header>
      {error&&<p className="error" role="alert">{error}</p>}
      {!token?<section className="welcome"><span className="mark">404</span>
        <p>Buka Mini App dari bot Telegram 404 AI untuk masuk sebagai Owner.</p></section>:<>
        {panel==='Profil'&&<Profile token={token}/>}
        {panel==='Chat'&&project&&<Chat key={project} token={token} project={project}/>}
        {panel==='Skill'&&project&&<Skills key={project} token={token} project={project}/>}
        {project&&workPanels.some(item=>item===panel)&&<label className="selector panel-choice">Bagian pekerjaan
          <select value={panel} onChange={event=>{setPanel(event.target.value as Panel);setResult(null);setError('')}}>
            {workPanels.map(item=><option key={item}>{item}</option>)}
          </select></label>}
        {!project&&<Block title="Buat project"><Form label="Buat project" send={async values=>{await api('/projects',token,values);refresh()}}>
          <Field name="name" label="Nama project"/></Form></Block>}
        {project&&<>
          {panel==='Kantor'&&<>
          <section className="office-console" aria-label="Kantor dan aktivitas tim">
            <div ref={stage} className={expanded?"office-stage is-expanded":"office-stage"}>
              <div className="office-toolbar">
                <h2>Denah kantor</h2>
                <div className="office-tools">
                <button type="button" className="secondary motion-toggle" aria-pressed={motion}
                  onClick={()=>setMotion(value=>!value)}>{motion?'Jeda animasi':'Nyalakan animasi'}</button>
                  <button type="button" className="secondary motion-toggle" aria-pressed={expanded}
                    onClick={()=>void toggleExpanded()}>{expanded?'Tutup layar penuh':'Layar penuh'}</button>
                </div>
              </div>
              <OfficeMap key={project} employees={office?.employees??[]} onChoose={setWorker} motion={motion}/>
            </div>
            <aside className="office-live">
              <div className="activity-heading"><h2>Aktivitas tim</h2><span className="connection">{connection}</span></div>
              {office?.project.paused_at&&<p>Pekerjaan project dijeda.</p>}
              <div className="employee-feed">
                {office?.employees.map(item=><button key={item.id} className={worker===item.id?'selected':''} onClick={()=>setWorker(item.id)}>
                  <span aria-hidden="true" className={`employee-avatar ${item.slug}`}>{item.name.slice(0,1)}</span>
                  <span className="employee-copy"><strong>{item.name}</strong><small><span className={`dot ${item.status}`}/>
                    {statusLabel[item.status]??item.status}</small>{item.task_title&&<span>{item.task_title}</span>}</span>
                </button>)}
              </div>
              {!!office?.activity.length&&<div className="office-events"><h3>Peristiwa terbaru</h3>
                {office.activity.slice(0,5).map(event=><small key={event.id}>{event.event_type} · {new Date(event.created_at).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'})}</small>)}
              </div>}
            </aside>
          </section>
          {selected&&<Block title={selected.name}><p>{selected.role} · {statusLabel[selected.status]??selected.status}</p>
            {selected.task_title&&<p>Task aktif · {selected.task_title}</p>}
            <button onClick={()=>setPanel('Tim')}>Buka Tim</button>
          </Block>}
          {office?.renders.length? <Block title="Render aktif">{office.renders.map(item=><div className="progress" key={item.id}><span>{item.id.slice(0,8)} · {item.state}</span>
            <progress value={item.progress} max={100}/><span>{item.progress}%</span></div>)}</Block>:null}
          </>}
          {(['Kalender','Produksi','Aset','Publikasi'] as Panel[]).includes(panel)&&<label className="selector panel-choice">Channel<select value={channel} onChange={event=>setChannel(event.target.value)}>
            <option value="">Pilih channel</option>{channels.map(item=><option key={item.id} value={item.id}>{String(item.name)}</option>)}
          </select></label>}
          {panel==='Kalender'&&<><Block title="Kalender tujuh hari"><label>Tanggal awal<input type="date" value={dateFrom} onChange={e=>setDate(e.target.value)}/></label>
            <div className="calendar">{calendar.map(item=><article key={item.id}><small>{String(item.scheduled_date).slice(0,10)}</small>
              <h3>{String(item.title)}</h3><p>{String(item.brief)}</p><code>{item.id}</code></article>)}</div></Block>
            <Block title="Rencana dan persetujuan">
              <Form label="Minta draft Sasa" send={values=>submit('/content-plans/generate',{...scope,start_date:dateFrom,brief:values.brief})}>
                <Field name="brief" label="Arahan kalender"/></Form>
              <Form label="Impor draft yang disetujui" send={async values=>{await submit('/content-plans',{...scope,start_date:dateFrom,source_run_id:values.id});refresh()}}>
                <Field name="id" label="ID run Sasa"/></Form>
              <Form label="Simpan tujuh ide" send={async values=>{await submit('/content-plans',{...scope,start_date:dateFrom,items:json(values.items)});refresh()}}>
                <label>Tujuh ide dalam format JSON<textarea required name="items" rows={4} placeholder='[{"title":"Judul","brief":"Arahan konten"}]'/></label>
              </Form>
              <Form label="Setujui rencana" send={async values=>{await submit(`/content-plans/${values.id}/approve`,{});refresh()}}>
                <Field name="id" label="ID rencana"/></Form>
            </Block></>}
          {panel==='Produksi'&&<><Block title="Naskah dan storyboard">
            <Form label="Minta draft Fajar" send={values=>submit(`/content/${values.id}/scripts/generate`,{voice_id:values.voice})}>
              <Field name="id" label="ID konten"/><Field name="voice" label="Voice ID"/></Form>
            <Form label="Impor draft yang disetujui" send={values=>submit(`/content/${values.id}/scripts`,{source_run_id:values.run})}>
              <Field name="id" label="ID konten"/><Field name="run" label="ID run Fajar"/></Form>
            <Form label="Simpan versi naskah" send={values=>submit(`/content/${values.id}/scripts`,
            {content_revision:Number(values.revision),script:values.script,scene:json(values.scene)})}>
            <Field name="id" label="ID konten"/><Field name="revision" label="Revisi konten" type="number" value="1"/>
            <label>Naskah<textarea name="script" required/></label><label>Scene JSON<textarea name="scene" required/></label></Form>
            <Form label="Setujui versi" send={values=>submit(`/content/${values.id}/scripts/${values.version}/approve`,{})}>
              <Field name="id" label="ID konten"/><Field name="version" label="Versi naskah" type="number" value="1"/>
            </Form></Block>
            <Block title="Render"><Form label="Antrekan render" send={values=>submit('/render-jobs',{...scope,content_id:values.id,
              scene:json(values.scene),script_approved:true})}><Field name="id" label="ID konten"/>
              <label>Snapshot Scene JSON yang telah disetujui<textarea required name="scene"/></label></Form>
            <Form label="Periksa render" send={values=>submit('/render-jobs/'+values.id)}><Field name="id" label="ID render"/></Form>
            <Form label="Simpan QC kreatif" send={values=>submit(`/render-jobs/${values.id}/creative-qc`,{passed:values.passed==='true',note:values.note})}>
              <Field name="id" label="ID render"/><label>Putusan<select name="passed"><option value="true">Lulus</option><option value="false">Gagal</option></select></label>
              <Field name="note" label="Catatan QC"/></Form></Block></>}
          {panel==='Aset'&&<Block title="Cari aset"><Form label="Cari atau ajukan aset" send={values=>submit('/assets/match',{...scope,category:values.category,
            style:values.style,context:values.context,tags:values.tags.split(',').map(s=>s.trim()).filter(Boolean)})}>
            <label>Kategori<select name="category">{['BACKGROUNDS','CHARACTERS','PROPS','ILLUSTRATIONS'].map(item=><option key={item}>{item}</option>)}</select></label>
            <Field name="style" label="Gaya"/><Field name="context" label="Konteks"/><Field name="tags" label="Tag dipisahkan koma"/></Form></Block>}
          {panel==='Tim'&&<><Block title="Pekerja">
            <button onClick={()=>void submit(`/employees?project_id=${project}`).catch(problem=>setError(problem.message))}>Lihat daftar pekerja</button>
            <Form label="Aktifkan penugasan" send={values=>submit(`/employees/${values.id}/assignment`,{project_id:project,enabled:true})}>
              <Field name="id" label="ID pekerja" value={worker}/></Form>
            </Block>
            <Block title="Percakapan dan persetujuan">
            <Form label="Buat percakapan" send={values=>submit('/conversations',{project_id:project,employee_id:values.id,title:values.title})}>
              <Field name="id" label="ID pekerja" value={worker}/><Field name="title" label="Judul"/></Form>
            <Form label="Kirim tugas" send={values=>submit(`/conversations/${values.id}/messages`,{task_id:values.task,text:values.text})}>
              <Field name="id" label="ID percakapan"/><Field name="task" label="ID task"/><label>Pesan<textarea required name="text"/></label></Form>
            <Form label="Lihat hasil pekerja" send={values=>submit('/employee-runs/'+values.id)}><Field name="id" label="ID run"/></Form>
            <Form label="Simpan putusan" send={values=>submit(`/approvals/${values.id}/decision`,{decision:values.decision,...(values.manual_output?{manual_output:values.manual_output}:{})})}>
              <Field name="id" label="ID persetujuan"/><label>Putusan<select name="decision"><option value="approved">Setujui</option><option value="rejected">Tolak</option></select></label><label>Output manual jika tidak ada draft<textarea name="manual_output"/></label>
            </Form></Block><Block title="Rapat"><Form label="Simpan ringkasan dan buat task" send={values=>submit(`/projects/${project}/meetings`,
              {title:values.title,summary:values.summary,create_task:true})}><Field name="title" label="Judul rapat"/>
              <label>Ringkasan<textarea name="summary" required/></label></Form></Block></>}
          {panel==='Publikasi'&&<><Block title="Antrean publikasi">
            {publications.map(item=><article key={item.id} className="publication"><div><strong>{String(item.title)}</strong><small>{String(item.state)}</small></div>
              {(item.state==='draft'||item.state==='approved')&&<div>{item.state==='draft'&&<button onClick={()=>{
                if(confirm('Setujui pengiriman ke kanal yang terdaftar pada waktu yang dijadwalkan?'))void api(`/publishing-jobs/${item.id}/decision`,token,{decision:'approved'}).then(refresh).catch(e=>setError(e.message))
              }}>Setujui</button>}<button className="secondary" onClick={()=>void api(`/publishing-jobs/${item.id}/decision`,token,{decision:'rejected'}).then(refresh).catch(e=>setError(e.message))}>Tolak</button></div>}</article>)}
            {!publications.length&&<p>Belum ada draft publikasi.</p>}</Block>
            <Block title="Akun dan jadwal">
              <Form label="Daftarkan akun" send={async values=>{await submit('/social-accounts',{...scope,label:values.label,
                platform:values.platform,external_account_id:values.external_account_id});refresh()}}>
                <Field name="label" label="Nama akun"/><label>Platform<select name="platform"><option value="youtube">YouTube</option><option value="instagram">Instagram</option><option value="facebook">Facebook</option></select></label>
                <Field name="external_account_id" label="ID akun platform"/></Form>
              <Form label="Buat draft publikasi" send={async values=>{await submit('/publishing-jobs',{account_id:values.account_id,
                render_job_id:values.render_job_id,artifact_id:values.artifact_id,title:values.title,
                caption:values.caption,scheduled_at:new Date(values.scheduled_at).toISOString(),
                ...(values.youtube_made_for_kids?{youtube_made_for_kids:values.youtube_made_for_kids==='true'}:{}),
                ...(values.youtube_contains_synthetic_media?{youtube_contains_synthetic_media:values.youtube_contains_synthetic_media==='true'}:{})});refresh()}}>
                <label>Akun<select required name="account_id">{accounts.filter(item=>item.channel_id===channel).map(item=><option key={item.id} value={item.id}>{String(item.label)}</option>)}</select></label>
                <Field name="render_job_id" label="ID render"/><Field name="artifact_id" label="ID MP4"/>
                <label>Konten untuk anak-anak (YouTube)<select name="youtube_made_for_kids"><option value="">Pilih jika YouTube</option><option value="false">Tidak</option><option value="true">Ya</option></select></label>
                <label>Media sintetis yang wajib diungkapkan (YouTube)<select name="youtube_contains_synthetic_media"><option value="">Pilih jika YouTube</option><option value="false">Tidak</option><option value="true">Ya</option></select></label>
                <Field name="title" label="Judul"/><Field name="caption" label="Caption"/><Field name="scheduled_at" label="Waktu lokal perangkat" type="datetime-local"/>
              </Form>
            </Block></>}
          {panel==='Laporan'&&<Block title="Tujuh hari terakhir"><dl className="report">
            {Object.entries({tasks:'Task',renders:'Render lulus QC teknis',publications:'Publikasi terverifikasi',ai_calls:'Panggilan AI',input_tokens:'Token input',
              output_tokens:'Token output',voice_characters:'Karakter voice'}).map(([key,label])=><div key={key}><dt>{label}</dt><dd>{String(projectReport?.[key]??'—')}</dd></div>)}
            </dl><button onClick={()=>void submit(`/projects/${project}/activity`).catch(e=>setError(e.message))}>Lihat audit</button></Block>}
          {panel==='Profil'&&<details className="block"><summary>Kontrol project</summary><Form label="Simpan kontrol" send={async values=>{await submit(`/projects/${project}/control`,values);refresh()}}>
            <label>Tindakan<select name="action"><option value="pause">Jeda project</option><option value="resume">Lanjutkan project</option></select></label></Form>
            <Form label="Buat channel" send={async values=>{await submit(`/projects/${project}/channels`,values);refresh()}}><Field name="name" label="Nama channel"/></Form>
            <Form label="Buat project" send={async values=>{await submit('/projects',values);refresh()}}><Field name="name" label="Nama project"/></Form>
            <button className="secondary" onClick={()=>{if(confirm('Jeda semua project aktif?'))void submit('/operations/stop-all',{}).then(refresh).catch(e=>setError(e.message))}}>Jeda semua project</button>
          </details>}
        </>}
        {result!==null&&<Block title="Hasil permintaan"><pre>{JSON.stringify(result,null,2)}</pre></Block>}
      </>}
    </main>
  </div>
}
createRoot(document.getElementById('root')!).render(<App/>)
