import {useEffect,useRef,useState,type FormEvent} from 'react'
import {api} from './api'

type Worker={id:string;slug:string;name:string;assigned:boolean;enabled:boolean}
type Message={id:string;sender:string;body:string;created_at:string;worker_name:string;slug:string;purpose:string|null}
type Target={id:string;title:string;kind:'item'|'proposal'}
const failure:Record<string,string>={
  NO_PROVIDER:'Isi model dan API key OpenRouter, lalu jalankan AI worker.',
  USAGE_LIMIT:'Batas panggilan AI tercapai atau masih 0.',
  PROVIDER_UNAVAILABLE:'Provider gagal menjawab. Periksa API key, model, atau saldo.',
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

export default function Chat({token,project,revision,onClearRevision}:{token:string;project:string;revision?:Target;onClearRevision:()=>void}){
  const [workers,setWorkers]=useState<Worker[]>([])
  const [selected,setSelected]=useState('')
  const [threads,setThreads]=useState<Record<string,string>>({})
  const [run,setRun]=useState('')
  const [text,setText]=useState('')
  const [messages,setMessages]=useState<Message[]>([])
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const [filter,setFilter]=useState('all')
  const feed=useRef<HTMLDivElement>(null)
  const followLatest=useRef(true)
  const worker=revision?workers.find(row=>row.slug==='sasa'):workers.find(row=>row.id===selected)
  useEffect(()=>{
    let active=true
    void api<Worker[]>('/employees?project_id='+project,token).then(rows=>{
      if(!active)return
      const enabled=rows.filter(row=>row.enabled)
      setWorkers(enabled);setSelected(enabled.find(row=>row.assigned)?.id??enabled[0]?.id??'')
    }).catch(error=>{if(active)setNotice(error.message)})
    return()=>{active=false}
  },[project,token])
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
            setNotice(status.review_reason?failure[status.review_reason]??'Pekerja belum bisa menyelesaikan permintaan.':'')
            return
          }
        }
      }catch(error){if(active)setNotice(error instanceof Error?error.message:'Log belum dapat dimuat.')}
      if(active)timer=window.setTimeout(poll,run?2200:4500)
    }
    void poll()
    return()=>{active=false;clearTimeout(timer)}
  },[project,token,run])
  const visible=messages.filter(message=>filter==='all'||message.slug===filter)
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
          project_id:project,employee_id:worker.id,title:'Percakapan '+worker.name,
        })).id
        setThreads(rows=>({...rows,[worker.id]:id}))
        next=await api('/conversations/'+id+'/messages',token,{mode:'chat',text:message})
        if(filter!=='all'&&filter!==worker.slug)setFilter('all')
      }
      followLatest.current=true;setText('');setRun(next.id)
    }catch(error){setNotice(error instanceof Error?error.message:'Pesan belum terkirim.')}
    finally{setBusy(false)}
  }
  return <section className="chat-log" aria-label="Percakapan tim">
    <header className="log-heading">
      <div><h2>Percakapan tim</h2><small>Pesan dan tanggapan pekerja</small></div>
      <label><span className="sr-only">Filter log</span><select value={filter} onChange={event=>{followLatest.current=true;setFilter(event.target.value)}}>
        <option value="all">Semua pekerja</option>
        {workers.map(row=><option key={row.id} value={row.slug}>{row.name}</option>)}
      </select></label>
    </header>
    <div className="chat-timeline" role="log" aria-label="Log percakapan" ref={feed} onScroll={event=>{
      const node=event.currentTarget
      followLatest.current=node.scrollHeight-node.scrollTop-node.clientHeight<100
    }}>
      {!visible.length&&<p className="log-empty">Belum ada pesan.</p>}
      {visible.map(message=><article key={message.id} className="log-entry">
        <span className="log-avatar" aria-hidden="true">{(message.sender==='owner'?'Anda':message.worker_name).slice(0,1)}</span>
        <div><header><strong>{message.sender==='owner'?'Anda':message.worker_name}</strong>
          {message.sender==='owner'&&<small>ke {message.worker_name}</small>}
          <time dateTime={message.created_at}>{new Date(message.created_at).toLocaleString('id-ID',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</time>
        </header><p>{displayBody(message)}</p></div>
      </article>)}
      {run&&<p className="log-status">Menunggu jawaban pekerja…</p>}
    </div>
    <form className="log-composer" onSubmit={send}>
      {revision?<div className="revision-context"><span>Revisi bersama Sasa · {revision.title}</span>
        <button type="button" className="secondary" disabled={busy} onClick={onClearRevision}>Batal</button></div>:
        <label>Kirim ke<select value={selected} disabled={busy||!!run} onChange={event=>setSelected(event.target.value)}>
          {!workers.length&&<option value="">Belum ada pekerja</option>}
          {workers.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
        </select></label>}
      <div className="message-input">
        <textarea aria-label="Pesan" rows={2} maxLength={revision?3000:5000} value={text} required
          placeholder={revision?'Tulis perubahan tanggal, jam, atau ide…':'Tulis pesan…'} onChange={event=>setText(event.target.value)}/>
        <button disabled={!worker||busy||!!run||!text.trim()}>Kirim</button>
      </div>
      {notice&&<p role="status" className="notice">{notice}</p>}
    </form>
  </section>
}
