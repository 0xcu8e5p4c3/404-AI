import {useEffect,useRef,useState,type FormEvent} from 'react'
import {api,type Employee} from './api'

type Worker={id:string;slug:string;name:string;role?:string;type?:'llm'|'deterministic';assigned:boolean;enabled:boolean}
type Message={id:string;sender:string;body:string;created_at:string;worker_name:string;slug:string;purpose:string|null}
type Target={id:string;title:string;kind:'item'|'proposal'}

const channels=[
  {id:'all',name:'#majelis-umum',desc:'Koordinasi utama bersama Muse & tim'},
  {id:'track-a',name:'#track-a-animation',desc:'AI Animation Content Factory (5 video/hari)'},
  {id:'track-b',name:'#track-b-affiliate',desc:'TikTok Affiliate Content Factory'},
  {id:'qc-darma',name:'#qc-darma',desc:'Quality Control & approval deliverable'},
] as const

const failure:Record<string,string>={
  NO_PROVIDER:'Isi API key Muse untuk agent ini di Pengaturan (API_KEY_MUSE_01..10, satu key per peran), lalu jalankan AI worker.',
  USAGE_LIMIT:'Batas panggilan AI tercapai atau masih 0.',
  PROVIDER_UNAVAILABLE:'Provider gagal menjawab. Periksa API key, model, atau saldo.',
}

const statusLabel:Record<string,string>={
  idle:'ONLINE',
  working:'WORKING',
  rendering:'RENDERING',
  thinking:'THINKING',
  waiting_approval:'REVIEWING',
  offline:'IDLE',
  failed:'ERROR',
}

function displayBody(message:Message){
  if(message.sender==='owner'||!['schedule_item','schedule_week'].includes(message.purpose??''))return message.body
  try{
    const json=JSON.parse(message.body.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''))
    const entries=Array.isArray(json)?json:[json]
    if(!entries.length||entries.some(item=>!item||typeof item.title!=='string'||typeof item.date!=='string'||
      typeof item.time!=='string'||typeof item.brief!=='string'))return message.body
    return entries.map(item=>`${item.date} · ${item.time} · ${item.title}\n${item.brief}`).join('\n\n')
  }catch{return message.body}
}

export default function Chat({
  token,
  project,
  liveEmployees=[],
  initialAgentSlug,
  revision,
  onClearRevision,
}:{
  token:string;
  project:string;
  liveEmployees?:Employee[];
  initialAgentSlug?:string;
  revision?:Target;
  onClearRevision:()=>void;
}){
  const [workers,setWorkers]=useState<Worker[]>([])
  const [selected,setSelected]=useState('')
  const [threads,setThreads]=useState<Record<string,string>>({})
  const [run,setRun]=useState('')
  const [text,setText]=useState('')
  const [messages,setMessages]=useState<Message[]>([])
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const [room,setRoom]=useState<string>('all')
  const [filter,setFilter]=useState('all')
  const feed=useRef<HTMLDivElement>(null)
  const followLatest=useRef(true)

  const llmWorkers=workers.filter(row=>row.type!=='deterministic')
  const worker=revision
    ? llmWorkers.find(row=>row.slug==='arya') ?? llmWorkers[0]
    : llmWorkers.find(row=>row.id===selected) ?? llmWorkers.find(row=>row.slug==='muse') ?? llmWorkers[0]

  useEffect(()=>{
    let active=true
    void api<Worker[]>('/employees?project_id='+project,token).then(rows=>{
      if(!active)return
      const enabled=rows.filter(row=>row.enabled)
      setWorkers(enabled)
      const preferred=initialAgentSlug
        ? enabled.find(row=>row.slug===initialAgentSlug&&row.type!=='deterministic')
        : enabled.find(row=>row.slug==='muse') ?? enabled.find(row=>row.assigned&&row.type!=='deterministic') ?? enabled[0]
      if(preferred)setSelected(preferred.id)
    }).catch(error=>{if(active)setNotice(error.message)})
    return()=>{active=false}
  },[project,token,initialAgentSlug])

  useEffect(()=>{
    let active=true
    let timer:number|undefined
    const poll=async()=>{
      try{
        const log=await api<Message[]>('/projects/'+project+'/conversation-log',token)
        if(!active)return
        setMessages(log)
        if(run){
          const status=await api<{status:string;review_reason:string|null}>('/employee-runs/'+run,token)
          if(!active)return
          if(!['queued','running'].includes(status.status)){
            setRun('')
            setNotice(status.review_reason?failure[status.review_reason]??'Agent belum bisa menyelesaikan permintaan.':'')
            return
          }
        }
      }catch(error){if(active)setNotice(error instanceof Error?error.message:'Log belum dapat dimuat.')}
      if(active)timer=window.setTimeout(poll,run?2200:4500)
    }
    void poll()
    return()=>{active=false;clearTimeout(timer)}
  },[project,token,run])

  const roomSlugs:Record<string,string[]|null>={
    all:null,
    'track-a':['muse','arya','danu','rangga','nara','bayu','tantra','gading','darma','surya'],
    'track-b':['muse','danu','baskara','kael','nara','bayu','tantra','gading','darma','surya'],
    'qc-darma':['darma','muse'],
  }

  const visible=messages.filter(message=>{
    if(filter!=='all'&&message.slug!==filter)return false
    const allowed=roomSlugs[room]
    if(allowed&&!allowed.includes(message.slug))return false
    return true
  })

  const last=visible.at(-1)?.id
  useEffect(()=>{
    const node=feed.current
    if(node&&followLatest.current)node.scrollTop=node.scrollHeight
  },[last])

  async function activate(id:string){
    await api('/employees/'+id+'/assignment',token,{project_id:project,enabled:true})
    setWorkers(rows=>rows.map(row=>row.id===id?{...row,assigned:true}:row))
  }

  async function send(event:FormEvent){
    event.preventDefault()
    const message=text.trim()
    if(!message||!worker||busy||run)return
    setBusy(true);setNotice('')
    try{
      if(!worker.assigned)await activate(worker.id)
      let next:{id:string}
      if(revision){
        const path=revision.kind==='item'?'/content/'+revision.id+'/schedule-request':'/calendar-proposals/'+revision.id+'/revise'
        next=await api(path,token,{message})
        setFilter('all')
        onClearRevision()
      }else{
        const id=threads[worker.id]||(await api<{id:string}>('/conversations',token,{
          project_id:project,employee_id:worker.id,title:'Majelis · '+worker.name,
        })).id
        setThreads(rows=>({...rows,[worker.id]:id}))
        next=await api('/conversations/'+id+'/messages',token,{mode:'chat',text:message})
        if(filter!=='all'&&filter!==worker.slug)setFilter('all')
      }
      followLatest.current=true;setText('');setRun(next.id)
    }catch(error){setNotice(error instanceof Error?error.message:'Pesan belum terkirim.')}
    finally{setBusy(false)}
  }

  const activeChannel=channels.find(c=>c.id===room)??channels[0]

  return (
    <section className="chatroom-3col" aria-label="404 AI Chat 3-Kolom">
      <aside className="chat-sidebar-left" aria-label="Kanal & Pekerjaan">
        <div className="sidebar-head">
          <h2>Kanal 404 AI</h2>
        </div>
        <div className="channel-list">
          {channels.map(ch=>(
            <button
              key={ch.id}
              type="button"
              className={room===ch.id?'channel-item selected':'channel-item'}
              onClick={()=>{followLatest.current=true;setRoom(ch.id)}}
            >
              <strong>{ch.name}</strong>
              <small>{ch.desc}</small>
            </button>
          ))}
        </div>
        <div className="sidebar-section">
          <h3>Filter Agent</h3>
          <select value={filter} onChange={event=>{followLatest.current=true;setFilter(event.target.value)}}>
            <option value="all">Semua 12 Agent</option>
            {workers.map(row=><option key={row.id} value={row.slug}>{row.name}</option>)}
          </select>
        </div>
      </aside>

      <div className="chat-main">
        <header className="log-heading">
          <div>
            <h2>{activeChannel.name}</h2>
            <small>{activeChannel.desc}</small>
          </div>
          {worker&&<span className="mono-badge">Target: {worker.name}</span>}
        </header>

        <div className="chat-timeline" role="log" aria-label="Log percakapan" ref={feed} onScroll={event=>{
          const node=event.currentTarget
          followLatest.current=node.scrollHeight-node.scrollTop-node.clientHeight<100
        }}>
          {!visible.length&&<p className="log-empty">Belum ada pesan di kanal {activeChannel.name}. Mulai instruksi melalui Muse.</p>}
          {visible.map(message=>(
            <article key={message.id} className="log-entry">
              <span className="log-avatar" aria-hidden="true">{(message.sender==='owner'?'Owner':message.worker_name).slice(0,1)}</span>
              <div>
                <header>
                  <strong>{message.sender==='owner'?'Owner':message.worker_name}</strong>
                  {message.sender==='owner'&&<small>ke {message.worker_name}</small>}
                  <time>{new Date(message.created_at).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'})}</time>
                </header>
                <p>{displayBody(message)}</p>
              </div>
            </article>
          ))}
        </div>

        <form className="log-composer" onSubmit={send}>
          {revision?(
            <div className="revision-context">
              <span>Revisi {revision.title} bersama Arya</span>
              <button type="button" className="secondary" onClick={onClearRevision}>Batal</button>
            </div>
          ):(
            <label>
              <span>Kirim ke Agent (LLM)</span>
              <select value={worker?.id??''} onChange={event=>setSelected(event.target.value)} disabled={busy||!!run}>
                {llmWorkers.map(row=>(
                  <option key={row.id} value={row.id}>{row.name} — {row.role}</option>
                ))}
              </select>
            </label>
          )}
          <div className="message-input">
            <textarea
              rows={2}
              value={text}
              onChange={event=>setText(event.target.value)}
              disabled={busy||!!run||!worker}
              placeholder={worker?`Tulis perintah untuk ${worker.name}…`:'Memuat daftar agent…'}
              aria-label="Pesan"
            />
            <button disabled={busy||!!run||!worker||!text.trim()}>{run?'Memproses…':'Kirim'}</button>
          </div>
          {run&&<small className="log-status">{worker?.name} sedang memproses…</small>}
          {notice&&<p className="error" role="alert">{notice}</p>}
        </form>
      </div>

      <aside className="chat-sidebar-right" aria-label="12 Agent Status">
        <div className="sidebar-head">
          <h2>12 Agent ({workers.length})</h2>
        </div>
        <div className="agent-status-list">
          {workers.map(row=>{
            const live=liveEmployees.find(e=>e.slug===row.slug)
            const status=live?.agent_status??statusLabel[live?.status??'idle']??(row.assigned?'ONLINE':'IDLE')
            const isDeterministic=row.type==='deterministic'
            const isSelected=worker?.id===row.id
            return (
              <button
                key={row.id}
                type="button"
                className={isSelected?'agent-status-item selected':'agent-status-item'}
                disabled={isDeterministic}
                title={isDeterministic?`${row.name} adalah Deterministic Engineer (non-LLM)`:`Chat dengan ${row.name}`}
                onClick={()=>{
                  if(!isDeterministic)setSelected(row.id)
                }}
              >
                <span className="employee-avatar" aria-hidden="true">{row.name.slice(0,1)}</span>
                <span className="agent-status-copy">
                  <strong>{row.name}</strong>
                  <small>{row.role}</small>
                </span>
                <span className="mono-tag">{status}</span>
              </button>
            )
          })}
        </div>
      </aside>
    </section>
  )
}
