import {useEffect,useState} from 'react'
import {api} from './api'

type ManualTask={slug:string;name:string;role:string;title:string;command:string;task_id:string|null;status:string|null;version:number|null}
const statusNames:Record<string,string>={assigned:'Ditugaskan',completed:'Selesai',cancelled:'Dibatalkan'}

export default function ManualTasks({token,project,channel}:{token:string;project:string;channel:string}){
  const [tasks,setTasks]=useState<ManualTask[]>([])
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const path=`/projects/${project}/channels/${channel}/manual-tasks`
  useEffect(()=>{
    const controller=new AbortController()
    void api<ManualTask[]>(path,token,undefined,controller.signal)
      .then(rows=>{if(!controller.signal.aborted)setTasks(rows)})
      .catch(error=>{if(!controller.signal.aborted)setMessage(error.message)})
    return()=>controller.abort()
  },[path,token])
  async function save(target:string,body:object,success:string){
    setBusy(true);setMessage('')
    try{
      setTasks((await api<{tasks:ManualTask[]}>(target,token,body)).tasks)
      setMessage(success)
    }catch(error){setMessage(error instanceof Error?error.message:'Tugas belum dapat disimpan.')}
    finally{setBusy(false)}
  }
  return <details className="block">
    <summary>Tugas tambahan per peran</summary>
    {message&&<p role="status">{message}</p>}
    {tasks.some(task=>!task.task_id)&&<button type="button" disabled={busy}
      onClick={()=>void save(path,{},'Delapan peran sudah memiliki tugas manual untuk channel ini.')}>Buat tugas untuk semua peran</button>}
    <ul className="credential-status">{tasks.map(task=><li key={task.slug}>
      <strong>{task.name} · {task.role}{task.slug==='gilang'?' & Pembuat Thumbnail':''}</strong>
      <p>{task.title}</p><p>{task.command}</p>
      <small>{task.status?statusNames[task.status]??task.status:'Belum ditugaskan'}</small>
      {task.status==='assigned'&&<button type="button" className="secondary" disabled={busy}
        onClick={()=>void save(path+'/'+task.task_id+'/complete',{version:task.version},'Tugas ditandai selesai.')}>Tandai selesai</button>}
    </li>)}</ul>
  </details>
}
