import {useEffect,useRef,useState,type FormEvent} from 'react'
import {api,type Resource} from './api'

const providers={
  gemini:'Gemini API (Prioritas)',
  openrouter:'OpenRouter (Fallback)',
  anthropic:'Claude (Anthropic Fallback)',
  elevenlabs:'ElevenLabs (TTS)',
  drive:'Google Drive',
  api_key_muse_01:'API_KEY_MUSE_01 — Muse (Orchestrator)',
  api_key_muse_02:'API_KEY_MUSE_02 — Arya (Planner)',
  api_key_muse_03:'API_KEY_MUSE_03 — Danu (Analyst)',
  api_key_muse_04:'API_KEY_MUSE_04 — Baskara (Strategist)',
  api_key_muse_05:'API_KEY_MUSE_05 — Rangga (Scriptwriter)',
  api_key_muse_06:'API_KEY_MUSE_06 — Kael (Copywriter)',
  api_key_muse_07:'API_KEY_MUSE_07 — Nara (Creative Dir.)',
  api_key_muse_08:'API_KEY_MUSE_08 — Bayu (Remotion Mapper)',
  api_key_muse_09:'API_KEY_MUSE_09 — Gading (SEO)',
  api_key_muse_10:'API_KEY_MUSE_10 — Darma (QC)',
} as const
type Provider=keyof typeof providers
type KeyProvider=Exclude<Provider,'drive'>
type ProfileData={telegram_id:string;storage_enabled:boolean;openrouter_model:string|null;credentials:{provider:KeyProvider}[]}

export function Profile({token}:{token:string}){
  const [data,setData]=useState<ProfileData>()
  const [provider,setProvider]=useState<Provider>('openrouter')
  const [key,setKey]=useState('')
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const refresh=()=>profileApi<ProfileData>('/profile',token).then(setData)
  useEffect(()=>{
    let active=true
    void profileApi<ProfileData>('/profile',token).then(value=>{if(active)setData(value)})
      .catch(error=>{if(active)setMessage('Profil belum dapat dimuat. '+error.message)})
    return()=>{active=false}
  },[token])
  async function change(action:'save'|'remove'){
    if(provider==='drive')return
    setBusy(true);setMessage('')
    try{
      await profileApi('/profile/credentials/'+provider,token,action==='save'?{action,api_key:key}:{action})
      setKey('')
      await refresh()
      setMessage(action==='save'?'Kunci tersimpan.':'Kunci dihapus dari profil.')
    }catch(error){setMessage(error instanceof Error?error.message:'Permintaan gagal.')}
    finally{setBusy(false)}
  }
  return <section className="block"><h2>Profil Owner</h2>
    {data&&<p>ID Telegram · {data.telegram_id}</p>}
    <label>Layanan<select disabled={busy} value={provider} onChange={event=>{
      setProvider(event.target.value as Provider);setKey('');setMessage('')
    }}>
      {Object.entries(providers).map(([id,label])=><option key={id} value={id}>{label}</option>)}
    </select></label>
    {provider==='drive'?<DriveConnection token={token}/>:<>
      {data&&<p>{data.credentials.some(item=>item.provider===provider)?'Kunci tersimpan.':'Kunci belum tersimpan.'}</p>}
      {data&&!data.storage_enabled&&<p>Aktifkan penyimpanan kunci dengan mengisi PROFILE_ENCRYPTION_KEY di backend.</p>}
      <form onSubmit={event=>{event.preventDefault();void change('save')}}>
        <label>API key<input type="password" autoComplete="off" required minLength={8} maxLength={2048}
          value={key} onChange={event=>setKey(event.target.value)}/></label>
        <div className="settings-actions">
          <button disabled={busy||!data?.storage_enabled}>Simpan kunci</button>
          {data?.credentials.some(item=>item.provider===provider)&&<button type="button" className="secondary" disabled={busy}
            onClick={()=>void change('remove')}>Hapus kunci tersimpan</button>}
        </div>
      </form>
      {provider==='openrouter'&&<OpenRouterModel token={token}/>}
    </>}
    {message&&<p role="status" className="notice">{message}</p>}
  </section>
}

async function profileApi<T>(path:string,token:string,body?:unknown){
  try{
    return await api<T>(path,token,body,AbortSignal.timeout(25_000))
  }catch(error){
    if(error instanceof Error&&error.name==='TimeoutError'){
      throw new Error('Server terlalu lama merespons. Perbarui status atau coba lagi.')
    }
    throw error
  }
}

function OpenRouterModel({token}:{token:string}){
  const [saved,setSaved]=useState<string|null>()
  const [draft,setDraft]=useState<string>()
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const requestVersion=useRef(0)
  useEffect(()=>{
    const version=++requestVersion.current
    void profileApi<{model:string|null}>('/profile/openrouter-model',token).then(result=>{
      if(version===requestVersion.current)setSaved(result.model)
    }).catch(error=>{
      if(version===requestVersion.current)setMessage(error instanceof Error?error.message:'Model belum dapat dimuat.')
    })
    return()=>{requestVersion.current++}
  },[token])
  async function save(event:FormEvent){
    event.preventDefault()
    if(draft===undefined)return
    requestVersion.current++
    setBusy(true);setMessage('')
    try{
      const result=await profileApi<{model:string|null}>('/profile/openrouter-model',token,{model:draft.trim()||null})
      setSaved(result.model)
      setDraft(undefined)
      setMessage(result.model?'Model OpenRouter tersimpan.':'Model OpenRouter kembali ke konfigurasi server.')
    }catch(error){setMessage(error instanceof Error?error.message:'Model gagal disimpan.')}
    finally{setBusy(false)}
  }

  return <form onSubmit={save}>
    <label>Model OpenRouter<input autoComplete="off" spellCheck={false} maxLength={200}
      placeholder="openrouter/auto" value={draft??saved??''}
      onChange={event=>setDraft(event.target.value)} disabled={busy}/></label>
    <p>Kosongkan kolom untuk memakai model dari konfigurasi server.</p>
    <button disabled={busy||draft===undefined}>{busy?'Menyimpan…':'Simpan model'}</button>
    {message&&<p role="status" className="notice">{message}</p>}
  </form>
}

type DriveStatus={enabled:boolean;connected:boolean;profile_enabled:boolean;client_id:string|null;redirect_uri:string|null}
function DriveConnection({token}:{token:string}){
  const [status,setStatus]=useState<DriveStatus>()
  const [clientId,setClientId]=useState<string>()
  const [clientSecret,setClientSecret]=useState('')
  const [message,setMessage]=useState('')
  const [url,setUrl]=useState('')
  const [busy,setBusy]=useState(false)
  const statusRequest=useRef(0)
  async function refresh(){
    const request=++statusRequest.current
    try{
      const current=await profileApi<DriveStatus>('/integrations/google-drive',token)
      if(request!==statusRequest.current)return
      setStatus(current)
      setMessage('')
    }catch(error){
      if(request===statusRequest.current)setMessage(error instanceof Error?error.message:'Status Drive belum tersedia.')
    }
  }
  useEffect(()=>{
    void refresh()
    return()=>{statusRequest.current++}
  },[token])
  async function connect(){
    setBusy(true);setMessage('');setUrl('')
    try{
      const result=await profileApi<{authorization_url:string}>('/integrations/google-drive/authorize',token,{})
      setUrl(result.authorization_url)
    }catch(error){setMessage(error instanceof Error?error.message:'Koneksi Drive gagal.')}
    finally{setBusy(false)}
  }
  async function save(event:FormEvent){
    event.preventDefault()
    statusRequest.current++
    setBusy(true);setMessage('');setUrl('')
    try{
      const saved=await profileApi<DriveStatus>('/integrations/google-drive/client',token,{
        client_id:clientId??status?.client_id??'',client_secret:clientSecret,
      })
      setStatus(saved)
      setClientId(undefined)
      setClientSecret('')
      setMessage(saved.connected?'Kredensial tersimpan.':'Kredensial tersimpan. Hubungkan akun Google Drive.')
    }catch(error){setMessage(error instanceof Error?error.message:'Kredensial Drive gagal disimpan.')}
    finally{setBusy(false)}
  }
  return <div>
    {status&&<p>{!status.profile_enabled?'Atur DRIVE_REDIRECT_URI dan DRIVE_ENCRYPTION_KEY di server untuk menyimpan kredensial.':
      status.connected?'Akun terhubung.':status.enabled?'Akun belum terhubung.':'Simpan kredensial OAuth Google Drive untuk menghubungkan akun.'}</p>}
    {status?.redirect_uri&&<label>Callback OAuth Google<input readOnly value={status.redirect_uri}/></label>}
    <form onSubmit={save}>
      <label>Client ID<input required minLength={8} maxLength={240} autoComplete="off" spellCheck={false}
        disabled={busy||status?.profile_enabled===false} value={clientId??status?.client_id??''}
        onChange={event=>setClientId(event.target.value)}/></label>
      <label>Client Secret<input type="password" required minLength={8} maxLength={512} autoComplete="off"
        disabled={busy||status?.profile_enabled===false} value={clientSecret}
        onChange={event=>setClientSecret(event.target.value)}
        placeholder={status?.client_id?'Tersimpan. Masukkan secret untuk menyimpan perubahan.':undefined}/></label>
      <button disabled={busy||status?.profile_enabled===false}>{busy?'Memproses…':'Simpan kredensial Drive'}</button>
    </form>
    <div className="settings-actions">
      {status?.enabled&&<button type="button" disabled={busy} onClick={()=>void connect()}>{status.connected?'Hubungkan ulang':'Hubungkan Google Drive'}</button>}
      <button type="button" className="secondary" disabled={busy} onClick={()=>void refresh()}>Perbarui status</button>
    </div>
    {url&&<p><a href={url} target="_blank" rel="noreferrer">Lanjutkan persetujuan di Google</a></p>}
    <details className="block" style={{marginTop:12}}>
      <summary>Struktur Folder Majelis AI (Surya)</summary>
      <pre>{`Majelis AI/
├── Track A - AI Animation/
│   └── YYYY/MM-DD/
│       └── Video_01 .. Video_05/
│           ├── video.mp4
│           ├── thumbnail.png
│           ├── caption.txt
│           └── metadata.json
└── Track B - TikTok Affiliate/
    └── YYYY/MM-DD/
        └── Product_Name/
            ├── video.mp4
            ├── thumbnail.png
            ├── caption.txt
            ├── product_research.json
            ├── script.txt
            └── metadata.json`}</pre>
    </details>
    {message&&<p role="status">{message}</p>}
  </div>
}

type Worker={id:string;name:string;assigned:boolean}
export function Skills({token,project}:{token:string;project:string}){
  const [link,setLink]=useState('')
  const [name,setName]=useState('')
  const [instructions,setInstructions]=useState('')
  const [workers,setWorkers]=useState<Worker[]>([])
  const [worker,setWorker]=useState('')
  const [saved,setSaved]=useState<{id:string;version:number}|null>(null)
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  useEffect(()=>{
    let active=true
    void api<Worker[]>('/employees?project_id='+project,token).then(data=>{if(active)setWorkers(data.filter(item=>item.assigned))})
      .catch(error=>{if(active)setMessage(error.message)})
    return()=>{active=false}
  },[token,project])
  async function run(action:()=>Promise<void>){
    setBusy(true);setMessage('')
    try{await action()}catch(error){setMessage(error instanceof Error?error.message:'Permintaan gagal.')}
    finally{setBusy(false)}
  }
  function preview(event:FormEvent){
    event.preventDefault()
    void run(async()=>{
      const data=await api<{name:string;instructions:string}>('/skills/github-preview',token,{link})
      setSaved(null);setName(data.name);setInstructions(data.instructions)
    })
  }
  async function save(){
    const skill=saved??await api<Resource&{version:number}>('/skills',token,{project_id:project,name,instructions})
    setSaved(skill)
    if(worker){
      await api('/employees/'+worker+'/skills',token,{project_id:project,skill_id:skill.id,version:skill.version})
    }
    setMessage(worker?'Skill tersimpan dan ditugaskan.':'Skill tersimpan.')
  }
  return <section className="block"><h2>Skill</h2>
    <form onSubmit={preview}>
      <label>Tautan file Markdown GitHub<input type="url" required value={link} onChange={event=>setLink(event.target.value)}
        placeholder="https://github.com/owner/repo/blob/main/SKILL.md"/></label>
      <button disabled={busy}>Ambil dari GitHub</button>
    </form>
    <form onSubmit={event=>{event.preventDefault();void run(save)}}>
      <label>Nama skill<input required maxLength={120} value={name} disabled={!!saved} onChange={event=>setName(event.target.value)}/></label>
      <label>Instruksi<textarea rows={8} required maxLength={5000} disabled={!!saved}
        value={instructions} onChange={event=>setInstructions(event.target.value)}/></label>
      <label>Tugaskan ke pekerja<select value={worker} onChange={event=>setWorker(event.target.value)}>
        <option value="">Simpan tanpa penugasan</option>
        {workers.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <button disabled={busy||Boolean(saved&&!worker)}>{saved?'Tugaskan skill':worker?'Simpan dan tugaskan':'Simpan skill'}</button>
    </form>
    {message&&<p role="status" className="notice">{message}</p>}
  </section>
}
