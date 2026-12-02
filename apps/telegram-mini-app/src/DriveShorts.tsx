import {useEffect,useState} from 'react'
import {api} from './api'

type Job={id:string;state:string;platform:string;account:string;title:string;caption:string;error_code:string|null;external_url:string|null}
type Source={id:string;name:string;state:string;error_code:string|null;jobs:Job[]}
const platformNames:Record<string,string>={youtube:'YouTube Shorts',instagram:'Instagram Reels',facebook:'Facebook Reels'}
const statusNames:Record<string,string>={
  queued:'Menunggu transkrip',processing:'Diproses',ready:'Masuk antrean publikasi',failed:'Gagal',
  approved:'Menunggu upload',published:'Terbit',verifying:'Diverifikasi',needs_review:'Perlu diperiksa',rejected:'Dibatalkan',
}

export default function DriveShorts({token,project,channel}:{token:string;project:string;channel:string}){
  const [sources,setSources]=useState<Source[]>([])
  const [open,setOpen]=useState(false)
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [refresh,setRefresh]=useState(0)
  useEffect(()=>{
    if(!open)return
    const controller=new AbortController()
    let timer:number
    const load=async()=>{
      try{
        const rows=await api<Source[]>(`/projects/${project}/drive-shorts?channel_id=${channel}`,token,undefined,controller.signal)
        if(!controller.signal.aborted)setSources(rows)
      }catch(error){
        if(!controller.signal.aborted)setMessage(error instanceof Error?error.message:'Status video Drive belum tersedia.')
      }
      if(!controller.signal.aborted)timer=window.setTimeout(load,5000)
    }
    void load()
    return()=>{controller.abort();clearTimeout(timer)}
  },[token,project,channel,open,refresh])
  async function change(job:Job,external?:string){
    setBusy(true);setMessage('')
    try{
      const path='/publishing-jobs/'+job.id
      if(external)await api(path+'/reconcile',token,{external_post_id:external})
      else await api(path+'/decision',token,{decision:'rejected'})
      setRefresh(value=>value+1)
    }catch(error){setMessage(error instanceof Error?error.message:'Status publikasi gagal diperbarui.')}
    finally{setBusy(false)}
  }
  return <details className="block" onToggle={event=>{if(event.currentTarget===event.target)setOpen(event.currentTarget.open)}}>
    <summary>Video siap tayang dari Drive</summary>
    {message&&<p role="status">{message}</p>}
    {open&&!sources.length&&<p>Belum ada video terdeteksi untuk channel ini.</p>}
    {sources.map(source=><article className="publication" key={source.id}>
      <h3>{source.name}</h3>
      <p>{statusNames[source.state]??source.state}{source.error_code&&` · ${source.error_code}`}</p>
      {source.jobs.map(job=><div key={job.id}>
        <p>{platformNames[job.platform]??job.platform} · {job.account} · {statusNames[job.state]??job.state}
          {job.error_code&&` · ${job.error_code}`}</p>
        <details><summary>{job.title}</summary><p>{job.caption}</p></details>
        {job.external_url&&job.external_url.startsWith('https://')&&<a href={job.external_url} target="_blank" rel="noreferrer">Buka publikasi</a>}
        {job.state==='approved'&&<button type="button" className="secondary" disabled={busy} onClick={()=>void change(job)}>Batalkan upload</button>}
        {job.state==='needs_review'&&<form onSubmit={event=>{
          event.preventDefault()
          void change(job,String(new FormData(event.currentTarget).get('external')).trim())
        }}>
          <label>ID tayangan yang ditemukan di platform<input name="external" required maxLength={100} pattern="[A-Za-z0-9_\\-]+"/></label>
          <button disabled={busy}>Verifikasi tayangan</button>
        </form>}
      </div>)}
    </article>)}
  </details>
}
