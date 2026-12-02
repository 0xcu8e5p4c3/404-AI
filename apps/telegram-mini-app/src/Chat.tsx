import {useEffect,useState,type FormEvent} from 'react'
import {api} from './api'

type Worker={id:string;name:string;assigned:boolean;enabled:boolean}
type Message={id:string;sender:string;body:string}
const failures:Record<string,string>={
  NO_PROVIDER:'Isi model dan API key OpenRouter, lalu jalankan AI worker.',
  USAGE_LIMIT:'Batas panggilan AI tercapai atau masih 0.',
  PROVIDER_UNAVAILABLE:'OpenRouter gagal menjawab. Periksa key, model, atau saldo.',
}

export default function Chat({token,project}:{token:string;project:string}){
  const [workers,setWorkers]=useState<Worker[]>([])
  const [selected,setSelected]=useState('')
  const [thread,setThread]=useState('')
  const [run,setRun]=useState('')
  const [text,setText]=useState('')
  const [messages,setMessages]=useState<Message[]>([])
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const worker=workers.find(row=>row.id===selected)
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
    if(!run||!thread)return
    let active=true
    let timer:number|undefined
    const poll=async()=>{
      try{
        const result=await api<{status:string;review_reason:string|null}>('/employee-runs/'+run,token)
        if(!active)return
        if(['queued','running'].includes(result.status)){
          timer=window.setTimeout(poll,2400)
          return
        }
        const data=await api<{messages:Message[]}>('/conversations/'+thread,token)
        if(!active)return
        setMessages(data.messages);setRun('')
        setNotice(result.review_reason?failures[result.review_reason]??'Percakapan tidak selesai.':'')
      }catch(error){
        if(active){setNotice(error instanceof Error?error.message:'Gagal memuat jawaban.');timer=window.setTimeout(poll,5000)}
      }
    }
    void poll()
    return()=>{active=false;clearTimeout(timer)}
  },[run,thread,token])
  async function activate(){
    if(!worker)return
    setBusy(true);setNotice('')
    try{
      await api('/employees/'+worker.id+'/assignment',token,{project_id:project,enabled:true})
      setWorkers(rows=>rows.map(row=>row.id===worker.id?{...row,assigned:true}:row))
    }catch(error){setNotice(error instanceof Error?error.message:'Pekerja belum bisa diaktifkan.')}
    finally{setBusy(false)}
  }
  async function send(event:FormEvent){
    event.preventDefault()
    const message=text.trim()
    if(!message||!worker?.assigned||busy||run)return
    setBusy(true);setNotice('')
    try{
      const id=thread||(await api<{id:string}>('/conversations',token,{
        project_id:project,employee_id:worker.id,title:'Percakapan '+worker.name,
      })).id
      setThread(id)
      const next=await api<{id:string}>('/conversations/'+id+'/messages',token,{mode:'chat',text:message})
      setMessages(rows=>[...rows,{id:next.id,sender:'owner',body:message}])
      setText('');setRun(next.id)
    }catch(error){setNotice(error instanceof Error?error.message:'Pesan belum terkirim.')}
    finally{setBusy(false)}
  }
  return <section className="block chat">
    <div className="chat-heading"><h2>Percakapan</h2><label>Pekerja
      <select value={selected} disabled={busy||!!run} onChange={event=>{
        setSelected(event.target.value);setThread('');setMessages([]);setNotice('')
      }}>
        {!workers.length&&<option value="">Belum ada pekerja</option>}
        {workers.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}
      </select></label></div>
    {worker&&!worker.assigned&&<button type="button" disabled={busy} onClick={()=>void activate()}>Aktifkan {worker.name}</button>}
    <div className="chat-thread" aria-live="polite">
      {messages.map(message=><article key={message.id} className={message.sender==='owner'?'chat-owner':''}>
        <small>{message.sender==='owner'?'Anda':worker?.name}</small><p>{message.body}</p></article>)}
      {run&&<p>Menunggu jawaban dari OpenRouter…</p>}
    </div>
    <form onSubmit={send}>
      <label>Pesan<textarea rows={2} maxLength={5000} value={text} required onChange={event=>setText(event.target.value)}/></label>
      <button disabled={!worker?.assigned||busy||!!run||!text.trim()}>Kirim</button>
    </form>
    {notice&&<p role="status" className="notice">{notice}</p>}
  </section>
}
