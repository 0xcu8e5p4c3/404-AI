import type {FastifyInstance} from 'fastify'
import type pg from 'pg'
import {z} from 'zod'
import {audit,projectForWrite,requireRow,taskEvent} from './core.js'
import {ApiError} from './database.js'
import {ownerHttp} from './owner-http.js'

const templates=[
  {slug:'muse',title:'Koordinasi & arah produksi',command:'Terima perintah pemilik, tentukan Track A atau Track B, isolasi konteks tiap agent, dan pantau pipeline hingga laporan akhir.'},
  {slug:'arya',title:'Rencana produksi & jadwal',command:'Pecah pekerjaan menjadi tahapan produksi, susun urutan pipeline, prioritas, dan Definition of Done.'},
  {slug:'danu',title:'Riset tren & data pasar',command:'Riset kata kunci, tren konten, data produk TikTok Affiliate, komisi, kompetitor, dan buat ranking produk.'},
  {slug:'baskara',title:'Analisis bisnis & risiko',command:'Evaluasi margin, harga, komisi, risiko promosi, dan kepatuhan klaim produk affiliate.'},
  {slug:'rangga',title:'Naskah 5 variasi cerita Track A',command:'Buat 5 cerita berbeda berdurasi 30-60 detik lengkap dengan narasi, voice-over, karakter, dan konflik.'},
  {slug:'kael',title:'Hook 3 detik & copywriting affiliate',command:'Susun hook 3 detik pertama, naskah promosi persuasif, dan CTA yang jelas tanpa klaim menyesatkan.'},
  {slug:'nara',title:'Konsep visual & storyboard',command:'Buat konsep visual, desain karakter 2D/3D, komposisi kamera, pencahayaan, storyboard, dan prompt gambar.'},
  {slug:'bayu',title:'Pemetaan Remotion Props JSON',command:'Terjemahkan storyboard menjadi Remotion Props JSON tervalidasi untuk template statis tanpa menulis kode React dari nol.'},
  {slug:'tantra',title:'Render MP4, TTS & thumbnail',command:'Jalankan TTS, proses aset, render Remotion CLI 1080x1920 30fps, validasi MP4, dan hasilkan thumbnail.'},
  {slug:'gading',title:'SEO, judul, caption & hashtag',command:'Buat judul, deskripsi, caption, dan hashtag teroptimasi untuk YouTube Shorts, Reels, dan TikTok dalam format TXT.'},
  {slug:'darma',title:'Quality Control & keputusan',command:'Periksa kesesuaian video, audio, subtitle, durasi, thumbnail, metadata, dan klaim produk; putuskan LULUS atau REVISI.'},
  {slug:'surya',title:'Upload Google Drive & notifikasi',command:'Buat folder Track A/Track B di Google Drive, unggah seluruh aset, verifikasi upload, dan kirim laporan ke Telegram.'},
]

const scope=z.object({id:z.uuid(),channel:z.uuid()})

async function list(client:pg.PoolClient,project:string,channel:string){
  const {rows}=await client.query<{employee_id:string;slug:string;name:string;role:string;
    task_id:string|null;status:string|null;version:number|null;description:string|null}>(`
    select e.id employee_id,e.slug,e.name,e.role,t.id task_id,t.status,t.version,t.description
    from nexus.employees e left join nexus.tasks t on t.manual_employee_id=e.id and t.project_id=$1 and t.channel_id=$2
    where e.slug=any($3::text[])`,[project,channel,templates.map(template=>template.slug)])
  return templates.map(template=>{
    const row=rows.find(entry=>entry.slug===template.slug)
    if(!row)throw new ApiError(409,'ROLE_NOT_FOUND','Katalog peran belum lengkap.')
    return {...template,...row,command:row.description??template.command}
  })
}

export function registerManualTasks(app:FastifyInstance,pool:pg.Pool,ownerId:string){
  const http=ownerHttp(pool,ownerId)
  const path='/api/v1/projects/:id/channels/:channel/manual-tasks'
  const checkChannel=(client:pg.PoolClient,project:string,channel:string)=>
    requireRow(client,'select id from nexus.channels where project_id=$1 and id=$2',[project,channel])
  app.get(path,request=>{
    const {id,channel}=scope.parse(request.params)
    return http.read(request,async client=>{
      await checkChannel(client,id,channel)
      return list(client,id,channel)
    })
  })
  app.post(path,(request,reply)=>{
    const {id,channel}=scope.parse(request.params)
    const input=z.strictObject({}).parse(request.body)
    return http.write(request,reply,`manual_tasks.create:${id}:${channel}`,input,async(client,actor)=>{
      await projectForWrite(client,id)
      await checkChannel(client,id,channel)
      for(const task of await list(client,id,channel)){
        if(task.task_id)continue
        const saved=await requireRow(client,`insert into nexus.tasks(project_id,channel_id,title,description,status,manual_employee_id)
          values($1,$2,$3,$4,'assigned',$5) returning *`,[id,channel,task.title,task.command,task.employee_id])
        await taskEvent(client,actor,saved,'task.created')
        await audit(client,actor,id,'task.manual_assigned',saved.id,request.id)
      }
      return {tasks:await list(client,id,channel)}
    })
  })
  app.post(path+'/:task/complete',(request,reply)=>{
    const {id,channel,task}=scope.extend({task:z.uuid()}).parse(request.params)
    const {version}=z.strictObject({version:z.number().int().positive()}).parse(request.body)
    return http.write(request,reply,`manual_tasks.complete:${task}`,{version},async(client,actor)=>{
      await projectForWrite(client,id)
      const {rows}=await client.query<Awaited<ReturnType<typeof requireRow>>>(`
        update nexus.tasks set status='completed',version=version+1,updated_at=now()
        where id=$1 and project_id=$2 and channel_id=$3 and version=$4
          and manual_employee_id is not null and status='assigned' returning *`,[task,id,channel,version])
      const saved=rows[0]
      if(!saved)throw new ApiError(409,'INVALID_TRANSITION','Status atau versi tugas sudah berubah.')
      await taskEvent(client,actor,saved,'task.completed')
      await audit(client,actor,id,'task.manual_completed',task,request.id)
      return {tasks:await list(client,id,channel)}
    },200)
  })
}
