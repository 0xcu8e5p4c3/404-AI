export type Resource = Record<string,unknown> & {id:string}
export type AgentStatus = 'ONLINE' | 'THINKING' | 'WORKING' | 'REVIEWING' | 'RENDERING' | 'IDLE' | 'ERROR'
export type Employee = {
  id:string;slug:string;name:string;role:string;status:string;task_id:string|null;task_title:string|null;
  display_name?:string|null;display_description?:string|null;default_name?:string;default_role?:string;
  agent_type?:'llm'|'deterministic';agent_status?:AgentStatus;tracks?:string[];output_contract?:string;sort_order?:number
}
export type AgentCatalogItem = {
  id:number;slug:string;name:string;role:string;type:'llm'|'deterministic';
  api_key_env:string|null;credential_provider:string|null;tracks:string[];
  output_contract:string;persona:string;responsibilities:string[];sort_order:number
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

/** Helper PATCH/DELETE untuk endpoint Phase 6 (jadwal) — pola sama seperti api(). */
export async function apiWithMethod<T>(
  path:string, token:string|undefined, method:'PATCH'|'DELETE', body?:unknown,
):Promise<T>{
  const res=await fetch('/api/v1'+path,{method,
    headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{
      'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID(),
    })},body:body===undefined?undefined:JSON.stringify(body)})
  let payload
  try{payload=await res.json()}
  catch{throw new Error(res.ok?'Respons server tidak valid.':`Server mengembalikan HTTP ${res.status}.`)}
  if(!res.ok)throw new Error(payload.error?.message??'Permintaan gagal.')
  return payload.data
}
