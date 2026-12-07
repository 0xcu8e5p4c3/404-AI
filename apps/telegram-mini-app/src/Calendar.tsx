import {useEffect,useState} from 'react'
import {api} from './api'
import ContentProduction from './ContentProduction'

export type ScheduleItem={id:string;title:string;brief:string;scheduled_date:string;scheduled_time:string|null;timezone:string;plan_id:string;plan_state:string}
export type RevisionTarget={id:string;title:string;kind:'item'|'proposal'}
type Entry={title:string;brief:string;date:string;time:string}
type Proposal={id:string;status:string;content_id:string|null;entries:Entry[]|null;review_reason:string|null}

function dateLabel(date:string){
  return new Intl.DateTimeFormat('id-ID',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'))
}

export default function Calendar({token,project,channel,channelName,timezone,onRevise}:{
  token:string;project:string;channel:string;channelName:string;timezone:string;onRevise:(item:RevisionTarget)=>void
}){
  const [start,setStart]=useState(()=>{
    const today=new Intl.DateTimeFormat('sv-SE',{timeZone:timezone}).format(new Date())
    const monday=new Date(today+'T12:00:00Z')
    monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7)
    return monday.toISOString().slice(0,10)
  })
  const [items,setItems]=useState<ScheduleItem[]>([])
  const [proposals,setProposals]=useState<Proposal[]>([])
  const [reload,setReload]=useState(0)
  const [production,setProduction]=useState<ScheduleItem>()
  const [manual,setManual]=useState(false)
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [loaded,setLoaded]=useState(false)
  useEffect(()=>{
    let active=true
    let timer:number|undefined
    setLoaded(false);setItems([]);setProposals([])
    const load=async()=>{
      try{
        const scope=`?channel_id=${encodeURIComponent(channel)}&from=${encodeURIComponent(start)}`
        const [confirmed,drafts]=await Promise.all([
          api<ScheduleItem[]>(`/projects/${project}/calendar`+scope,token),
          api<Proposal[]>(`/projects/${project}/calendar-proposals`+scope,token),
        ])
        if(active){setItems(confirmed);setProposals(drafts);setLoaded(true)}
      }catch(error){
        if(active){setMessage(error instanceof Error?error.message:'Kalender belum dapat dimuat.');setLoaded(true)}
      }finally{if(active)timer=window.setTimeout(load,5000)}
    }
    void load()
    return()=>{active=false;clearTimeout(timer)}
  },[token,project,channel,start,reload])
  async function action(path:string,body:object){
    setBusy(true);setMessage('')
    try{await api(path,token,body);setReload(value=>value+1)}
    catch(error){setMessage(error instanceof Error?error.message:'Permintaan gagal.')}
    finally{setBusy(false)}
  }

  async function generate(){
    setBusy(true);setMessage('')
    try{
      const roster=await api<{id:string;slug:string;assigned:boolean;enabled:boolean}[]>(`/employees?project_id=${project}`,token)
      const arya=roster.find(row=>row.slug==='arya'&&row.enabled)
      if(!arya)throw new Error('Arya belum tersedia.')
      if(!arya.assigned)await api(`/employees/${arya.id}/assignment`,token,{project_id:project,enabled:true})
      await api('/calendar-proposals/generate',token,{project_id:project,channel_id:channel,start_date:start})
      setReload(value=>value+1)
    }catch(error){setMessage(error instanceof Error?error.message:'Arya belum dapat membuat jadwal.')}
    finally{setBusy(false)}
  }

  const changeWeek=(days:number)=>{
    const next=new Date(start+'T12:00:00Z')
    next.setUTCDate(next.getUTCDate()+days)
    setStart(next.toISOString().slice(0,10));setMessage('');setManual(false)
  }
  if(production)return <ContentProduction token={token} project={project} channel={channel}
    item={production} onClose={()=>setProduction(undefined)}/>
  return <section className="calendar-view">
    <header className="calendar-toolbar">
      <div><h2>Kalender konten</h2><small>{channelName} · {timezone}</small></div>
      <div className="week-controls">
        <button className="secondary" aria-label="Minggu sebelumnya" onClick={()=>changeWeek(-7)}>‹</button>
        <label><span className="sr-only">Mulai minggu</span><input type="date" value={start} onChange={event=>{
          if(event.target.value){setStart(event.target.value);setMessage('');setManual(false)}
        }}/></label>
        <button className="secondary" aria-label="Minggu berikutnya" onClick={()=>changeWeek(7)}>›</button>
      </div>
    </header>
    {message&&<p role="alert" className="notice">{message}</p>}
    {!loaded&&<p>Memuat kalender…</p>}
    {loaded&&!items.length&&!proposals.length&&<div className="calendar-empty">
      <p>Belum ada rencana untuk minggu ini.</p>
      <button disabled={busy} onClick={()=>void generate()}>Minta jadwal ke Sasa</button>
    </div>}
    {loaded&&!items.length&&<div>
      <button type="button" className="secondary" onClick={()=>setManual(value=>!value)}>{manual?'Tutup jadwal manual':'Isi jadwal manual'}</button>
      {manual&&<form key={start} onSubmit={event=>{
        event.preventDefault()
        const fields=new FormData(event.currentTarget)
        const entries=Array.from({length:7},(_,index)=>({
          title:fields.get('title-'+index),brief:fields.get('brief-'+index),time:fields.get('time-'+index),
        }))
        void action('/content-plans',{project_id:project,channel_id:channel,start_date:start,items:entries})
      }}>
        {Array.from({length:7},(_,index)=>{
          const date=new Date(start+'T12:00:00Z')
          date.setUTCDate(date.getUTCDate()+index)
          return <fieldset key={index}><legend>{dateLabel(date.toISOString().slice(0,10))}</legend>
            <label>Judul<input name={'title-'+index} required maxLength={120}/></label>
            <label>Brief<textarea name={'brief-'+index} required maxLength={2000}/></label>
            <label>Jam lokal<input name={'time-'+index} type="time" required/></label>
          </fieldset>
        })}
        <button disabled={busy}>Simpan rencana manual</button>
      </form>}
    </div>}
    {proposals.map(proposal=><section className="schedule-proposal" key={proposal.id}>
      <header><strong>{proposal.content_id?'Usulan revisi Sasa':'Rencana dari Sasa'}</strong>
        <small>{proposal.entries?'Menunggu keputusan':proposal.status==='awaiting_approval'?'Tidak dapat digunakan':'Sedang disiapkan'}</small></header>
      {proposal.entries?.map(entry=><article className="schedule-row" key={entry.date}>
        <div className="schedule-date">{dateLabel(entry.date)}<strong>{entry.time}</strong></div>
        <div><h3>{entry.title}</h3><p>{entry.brief}</p></div>
      </article>)}
      {proposal.status==='awaiting_approval'&&!proposal.entries&&<p>{proposal.review_reason
        ? 'Pekerja belum bisa menyelesaikan rencana. Periksa konfigurasi dan kuota AI worker.'
        : 'Format jadwal dari AI tidak valid. Tolak usulan ini dan coba lagi.'}</p>}
      {proposal.status==='awaiting_approval'&&<div className="schedule-actions">
        {proposal.entries&&<button disabled={busy} onClick={()=>void action(`/calendar-proposals/${proposal.id}/decision`,{decision:'approved'})}>Setujui</button>}
        <button className="secondary" disabled={busy} onClick={()=>onRevise({id:proposal.id,title:proposal.entries?.[0]?.title??'Usulan kalender',kind:'proposal'})}>Chat Sasa</button>
        <button className="secondary" disabled={busy} onClick={()=>void action(`/calendar-proposals/${proposal.id}/decision`,{decision:'rejected'})}>Tolak</button>
      </div>}
    </section>)}
    <div className="schedule-list">
      {items.map(item=><article className="schedule-row" key={item.id}>
        <div className="schedule-date">{dateLabel(item.scheduled_date)}<strong>{item.scheduled_time?.slice(0,5)??'–'}</strong></div>
        <div><h3>{item.title}</h3><p>{item.brief}</p></div>
        {item.plan_state==='draft'?<button className="secondary" disabled={busy}
          onClick={()=>void action(`/content-plans/${item.plan_id}/approve`,{})}>Setujui rencana</button>:
          <div className="settings-actions">
            <button className="secondary" onClick={()=>onRevise({id:item.id,title:item.title,kind:'item'})}>Chat Sasa</button>
            <button onClick={()=>setProduction(item)}>Buka produksi</button>
          </div>}
      </article>)}
    </div>
  </section>
}
