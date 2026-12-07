import {useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react'
import {createRoot} from 'react-dom/client'
import {api,type Resource,type Snapshot} from './api'
import OfficeMap from './OfficeMap'
import Chat from './Chat'
import AgentsPanel from './AgentsPanel'
import MemoryPanel from './MemoryPanel'
import TrackAPanel from './TrackAPanel'
import TrackBPanel from './TrackBPanel'
import ProductionQueuePanel from './ProductionQueuePanel'
import SkillsPanel from './SkillsPanel'
import './style.majelis-phase6.css'
import ManualTasks from './ManualTasks'
import DriveShorts from './DriveShorts'
import Calendar, {type RevisionTarget} from './Calendar'
import { Profile, Skills } from './Profile'
import './style.css'

type Panel = 'Dashboard' | '404 AI Chat' | 'AI Agents' | 'Track A' | 'Track B' | 'Pekerjaan' | 'Production Queue' | 'Skill' | 'Skill Animasi' | 'Memory' | 'Profil'
const nav=[
  {label:'Dashboard',panel:'Dashboard',icon:'◫'},
  {label:'404 AI Chat',panel:'404 AI Chat',icon:'◌'},
  {label:'AI Agents',panel:'AI Agents',icon:'◈'},
  {label:'Track A',panel:'Track A',icon:'▤'},
  {label:'Track B',panel:'Track B',icon:'▥'},
  {label:'Pekerjaan',panel:'Pekerjaan',icon:'◷'},
  {label:'Production Queue',panel:'Production Queue',icon:'▦'},
  {label:'Skill Animasi',panel:'Skill Animasi',icon:'✦'},
  {label:'Skill',panel:'Skill',icon:'◇'},
] as const

const statusLabel:Record<string,string>={
  idle:'ONLINE',
  working:'WORKING',
  rendering:'RENDERING',
  thinking:'THINKING',
  waiting_approval:'REVIEWING',
  offline:'IDLE',
  failed:'ERROR',
}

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
function Opening(){
  return <div className="opening" role="status" aria-label="Memuat 404 AI">
    <div className="opening-mark" aria-hidden="true">
      <span className="opening-corner"/><strong>404</strong><span className="opening-ai">AI</span>
    </div>
    <div className="opening-progress" aria-hidden="true"><span/></div>
  </div>
}

function TrackOverview({
  track,
  onOpenChat,
  onOpenWork,
}:{
  track:'A'|'B';
  onOpenChat:()=>void;
  onOpenWork:()=>void;
}){
  const isA=track==='A'
  const pipeline=isA
    ? ['Topic Input','Muse','Arya','Danu','Rangga','Nara','Bayu','Tantra','Gading','Darma','Surya','Google Drive','Telegram']
    : ['Kriteria Produk','Muse','Danu','Baskara','Product Selection','Kael','Nara','Bayu','Tantra','Gading','Darma','Surya','Google Drive','Telegram']
  return <section className="track-overview">
    <Block title={isA?'Track A — AI Animation Content Factory':'Track B — TikTok Affiliate Content Factory'}>
      <p>
        {isA
          ? 'Produksi 5 video animasi vertikal berbeda setiap hari (9:16, 1080×1920, 30 FPS, 30–60 detik) untuk YouTube Shorts, Facebook Reels, dan Instagram Reels.'
          : 'Riset produk TikTok Affiliate, analisis kelayakan & komisi, pemilihan produk, lalu produksi video promosi lengkap dengan hook 3 detik, CTA, dan metadata.'}
      </p>
      <div className="track-meta">
        <div><small>Koordinator</small><strong>Muse</strong></div>
        <div><small>Folder Google Drive</small><strong>{isA?'Majelis AI / Track A - AI Animation / YYYY/MM-DD':'Majelis AI / Track B - TikTok Affiliate / YYYY/MM-DD'}</strong></div>
        <div><small>Status Implementasi</small><strong>{isA?'Phase 3 (Pipeline)':'Phase 5 (Pipeline)'}</strong></div>
      </div>
      <h3>Alur Pipeline</h3>
      <div className="track-pipeline" aria-label={`Pipeline Track ${track}`}>
        {pipeline.map((step,idx)=><span key={step} className="pipeline-step">
          <span className="mono-tag">{step}</span>
          {idx<pipeline.length-1&&<span className="pipeline-arrow" aria-hidden="true">→</span>}
        </span>)}
      </div>
      <div className="settings-actions">
        <button type="button" onClick={onOpenChat}>Instruksikan Muse (Chat)</button>
        <button type="button" className="secondary" onClick={onOpenWork}>Buka Antrean & Pekerjaan</button>
      </div>
    </Block>
  </section>
}

function App(){
  const [token,setToken]=useState('')
  const [opening,setOpening]=useState(true)
  const [projects,setProjects]=useState<Resource[]>([])
  const [project,setProject]=useState('')
  const [channels,setChannels]=useState<Resource[]>([])
  const [channel,setChannel]=useState('')
  const [panel,setPanel]=useState<Panel>('Dashboard')
  const [office,setOffice]=useState<Snapshot>()
  const [worker,setWorker]=useState('')
  const [chatAgentSlug,setChatAgentSlug]=useState<string|undefined>()
  const [error,setError]=useState('')
  const [result,setResult]=useState<unknown>(null)
  const [revisionTarget,setRevisionTarget]=useState<RevisionTarget>()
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
    setRevisionTarget(undefined)
    if(!token||!project)return
    let current=true
    void api<{items:Resource[]}>(`/projects/${project}/channels`,token).then(data=>{
      if(current){setChannels(data.items);setChannel(old=>data.items.some(item=>item.id===old)?old:data.items[0]?.id||'')}
    }).catch(problem=>{if(current)setError(problem.message)})
    return()=>{current=false}
  },[token,project,reload])
  useEffect(()=>{
    if(!token||!project||!['Dashboard','404 AI Chat','AI Agents'].includes(panel))return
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
  const selected=office?.employees.find(item=>item.id===worker)
  const submit=async(path:string,body?:unknown)=>{setResult(await api(path,token,body))}
  const activeChannel=channels.find(item=>item.id===channel)

  if(opening)return <Opening/>

  return <div className="shell">
    <header className="app-bar">
      <span className="brand-wordmark" aria-label="404 AI">404<span>AI</span></span>
      {token&&<div className="profile-menu" ref={profileMenu}>
        <button type="button" ref={profileTrigger} className="avatar-button" aria-label="Menu profil & pengaturan"
          aria-expanded={profileOpen} aria-controls="profile-actions" onClick={()=>setProfileOpen(value=>!value)}>
          <span aria-hidden="true" className="avatar-person"/>
        </button>
        {profileOpen&&<div className="profile-popover" id="profile-actions">
          <strong>Owner · 404 AI</strong>
          <button type="button" onClick={()=>{setPanel('Memory');setResult(null);setError('');setProfileOpen(false);profileTrigger.current?.focus()}}>
            Memory (Core & Room)
          </button>
          <button type="button" onClick={()=>{setPanel('Profil');setResult(null);setError('');setProfileOpen(false);profileTrigger.current?.focus()}}>
            API Settings & Profil
          </button>
        </div>}
      </div>}
    </header>
    <main>
      <header className="top">
        <div>
          <p>Autonomous Multi-Agent Content Production House</p>
          <h1>{token?panel==='Dashboard'?'Virtual Office · 12 Agents':panel:'404 AI'}</h1>
        </div>
        {token&&<label className="selector">Project<select value={project} onChange={event=>setProject(event.target.value)}>
          <option value="">Pilih project</option>{projects.map(item=><option key={item.id} value={item.id}>{String(item.name)}</option>)}
        </select></label>}
      </header>
      {error&&<p className="error" role="alert">{error}</p>}
      {!token?<section className="welcome"><span className="mark">404 AI</span>
        <p>Buka Mini App dari bot Telegram 404 AI untuk masuk sebagai Owner dan mengelola 12 AI Agent.</p></section>:<>
        {panel==='Profil'&&<Profile token={token}/>}
        {panel==='Memory'&&project&&<MemoryPanel key={project} token={token} project={project}/>}
        {panel==='404 AI Chat'&&project&&<Chat key={project} token={token} project={project}
          liveEmployees={office?.employees??[]} initialAgentSlug={chatAgentSlug}
          revision={revisionTarget} onClearRevision={()=>setRevisionTarget(undefined)}/>}
        {panel==='AI Agents'&&project&&<AgentsPanel key={project} token={token} project={project}
          liveEmployees={office?.employees??[]}
          onChatAgent={slug=>{setChatAgentSlug(slug);setRevisionTarget(undefined);setPanel('404 AI Chat')}}/>}
        {panel==='Track A'&&(project?<TrackAPanel key={project} token={token} project={project}
          onOpenChat={()=>{setChatAgentSlug('muse');setPanel('404 AI Chat')}}
          onOpenWork={()=>setPanel('Pekerjaan')}/>:<TrackOverview track="A"
          onOpenChat={()=>{setChatAgentSlug('muse');setPanel('404 AI Chat')}}
          onOpenWork={()=>setPanel('Pekerjaan')}/>)}
        {panel==='Track B'&&(project?<TrackBPanel key={project} token={token} project={project}
          onOpenChat={()=>{setChatAgentSlug('muse');setPanel('404 AI Chat')}}
          onOpenWork={()=>setPanel('Pekerjaan')}/>:<TrackOverview track="B"
          onOpenChat={()=>{setChatAgentSlug('muse');setPanel('404 AI Chat')}}
          onOpenWork={()=>setPanel('Pekerjaan')}/>)}
        {panel==='Skill'&&project&&<Skills key={project} token={token} project={project}/>}
        {panel==='Skill Animasi'&&project&&<SkillsPanel key={project} token={token} project={project}/>}
        {!project&&<Block title="Buat project"><Form label="Buat project" send={async values=>{await api('/projects',token,values);refresh()}}>
          <Field name="name" label="Nama project"/></Form></Block>}
        {project&&<>
          {panel==='Dashboard'&&<>
          <section className="office-console" aria-label="Virtual Office 12 AI Agents">
            <div ref={stage} className={expanded?"office-stage is-expanded":"office-stage"}>
              <div className="office-toolbar">
                <h2>Denah Produksi 404 AI</h2>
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
              <div className="activity-heading"><h2>12 AI Agents</h2><span className="connection">{connection}</span></div>
              {office?.project.paused_at&&<p>Pekerjaan project dijeda.</p>}
              <div className="employee-feed">
                {office?.employees.map(item=>{
                  const status=item.agent_status??statusLabel[item.status]??item.status
                  return <button key={item.id} className={worker===item.id?'selected':''} onClick={()=>setWorker(item.id)}>
                    <span aria-hidden="true" className={`employee-avatar ${item.slug}`}>{item.name.slice(0,1)}</span>
                    <span className="employee-copy">
                      <strong>{item.name}</strong>
                      <small>{item.role}</small>
                      <small><span className={`dot ${item.status}`}/>{status}</small>
                      {item.task_title&&<span>{item.task_title}</span>}
                    </span>
                  </button>
                })}
              </div>
              {!!office?.activity.length&&<div className="office-events"><h3>Peristiwa terbaru</h3>
                {office.activity.slice(0,5).map(event=><small key={event.id}>{event.event_type} · {new Date(event.created_at).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'})}</small>)}
              </div>}
            </aside>
          </section>
          {selected&&<Block title={`${selected.name} — ${selected.role}`}>
            <p>Status: {selected.agent_status??statusLabel[selected.status]??selected.status} · Tipe: {selected.agent_type==='deterministic'?'Deterministic (Non-LLM)':'LLM Agent'}</p>
            {selected.task_title&&<p>Task aktif · {selected.task_title}</p>}
            {selected.agent_type!=='deterministic'&&<button onClick={()=>{setChatAgentSlug(selected.slug);setRevisionTarget(undefined);setPanel('404 AI Chat')}}>Buka 404 AI Chat</button>}
          </Block>}
          {office?.renders.length? <Block title="Render aktif (Tantra)">{office.renders.map(item=><div className="progress" key={item.id}><span>{item.id.slice(0,8)} · {item.state}</span>
            <progress value={item.progress} max={100}/><span>{item.progress}%</span></div>)}</Block>:null}
          </>}
          {panel==='Pekerjaan'&&<>
            <label className="selector panel-choice">Channel<select value={channel} onChange={event=>setChannel(event.target.value)}>
              <option value="">Pilih channel</option>{channels.map(item=><option key={item.id} value={item.id}>{String(item.name)}</option>)}
            </select></label>
            {channel&&<ManualTasks key={`manual-${channel}`} token={token} project={project} channel={channel}/>}
            {channel&&<DriveShorts key={channel} token={token} project={project} channel={channel}/>}
            {channel?<Calendar key={channel} token={token} project={project} channel={channel}
              channelName={String(activeChannel?.name??'')} timezone={String(activeChannel?.timezone??'Asia/Jakarta')}
              onRevise={item=>{setRevisionTarget(item);setPanel('404 AI Chat');setError('')}}/>:<p>Buat channel melalui Profil untuk membuat kalender.</p>}
          </>}
          {panel==='Production Queue'&&project&&<ProductionQueuePanel key={project} token={token} project={project}/>}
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
    {token&&<nav className="bottom-nav" aria-label="Navigasi">{nav.map(item=><button key={item.label}
      className={panel===item.panel?'chosen':''} aria-current={panel===item.panel?'page':undefined}
      onClick={()=>{setPanel(item.panel);setRevisionTarget(undefined);setResult(null);setError('')}}>
      <span aria-hidden="true">{item.icon}</span>{item.label}</button>)}</nav>}
  </div>
}
createRoot(document.getElementById('root')!).render(<App/>)
