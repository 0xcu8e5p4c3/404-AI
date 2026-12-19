export type Resource = Record<string,unknown> & {id:string}
export type AgentStatus = 'ONLINE' | 'THINKING' | 'WORKING' | 'REVIEWING' | 'RENDERING' | 'IDLE' | 'ERROR'
export type Employee = {
  id:string;slug:string;name:string;role:string;status:string;task_id:string|null;task_title:string|null;
  desk_slot:number|null;has_api_key:boolean;base_url?:string|null;model?:string|null;agent_status?:AgentStatus;
  enabled?:boolean;assigned?:boolean;permissions?:string[]
}
export type Snapshot = {project:{id:string;name:string;paused_at:string|null};employees:Employee[];
  renders:{id:string;state:string;progress:number}[];activity:{id:string;event_type:string;created_at:string}[]}
declare global {
  interface Window {Telegram?: {WebApp?:{initData:string;ready():void;expand():void}}}
}
export async function api<T>(path:string, token?:string, body?:unknown, signal?:AbortSignal):Promise<T>{
  const res=await fetch('/api/v1'+path,{signal,method:body===undefined?'GET':'POST',
    headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{
      'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID(),
    })},body:body===undefined?undefined:JSON.stringify(body)})
  let payload
  try{payload=await res.json()}
  catch{
    signal?.throwIfAborted()
    throw new Error(res.ok?'Respons server tidak valid.':`Server mengembalikan HTTP ${res.status}.`)
  }
  if(!res.ok)throw new Error(payload.error?.message??'Permintaan gagal.')
  return payload.data
}

/** Helper PATCH/DELETE — pola sama seperti api(). */
export async function apiWithMethod<T>(
  path:string, token:string|undefined, method:'PATCH'|'DELETE', body?:unknown,
):Promise<T>{
  const res=await fetch('/api/v1'+path,{method,
    headers:{...(token?{Authorization:'Bearer '+token}:{}),
      // Backend mewajibkan Idempotency-Key untuk semua write, termasuk
      // DELETE tanpa body — tanpa header ini hapus pekerja selalu gagal.
      'Idempotency-Key':crypto.randomUUID(),
      ...(body===undefined?{}:{'Content-Type':'application/json'}),
    },body:body===undefined?undefined:JSON.stringify(body)})
  let payload
  try{payload=await res.json()}
  catch{throw new Error(res.ok?'Respons server tidak valid.':`Server mengembalikan HTTP ${res.status}.`)}
  if(!res.ok)throw new Error(payload.error?.message??'Permintaan gagal.')
  return payload.data
}
