import {execFile} from 'node:child_process'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {InvalidShort} from './engine.js'

const command=promisify(execFile)
type Stream={codec_type:string;codec_name?:string;width?:number;height?:number;side_data_list?:{rotation?:number}[]}
export async function transcribeShort(video:Buffer,whisper:string,model:string,signal:AbortSignal){
  const directory=await mkdtemp(join(tmpdir(),'404-drive-short-'))
  try{
    const input=join(directory,'video.mp4')
    const audio=join(directory,'audio.wav')
    const output=join(directory,'transcript')
    await writeFile(input,video,{mode:0o600,signal})
    const {stdout}=await command('ffprobe',['-v','error','-show_format','-show_streams','-of','json',input],{signal})
      .catch(error=>{
        if(signal.aborted||error.code==='ENOENT')throw error
        throw new InvalidShort('INVALID_MP4')
      })
    const probe=JSON.parse(stdout) as {format:{duration?:string;format_name?:string};streams:Stream[]}
    const picture=probe.streams.find(stream=>stream.codec_type==='video')
    const sound=probe.streams.find(stream=>stream.codec_type==='audio')
    const rotation=picture?.side_data_list?.find(entry=>entry.rotation!==undefined)?.rotation??0
    const width=Number(Math.abs(rotation)%180===90?picture?.height:picture?.width)
    const height=Number(Math.abs(rotation)%180===90?picture?.width:picture?.height)
    const duration=Number(probe.format.duration)
    if(!probe.format.format_name?.split(',').includes('mp4')||picture?.codec_name!=='h264'||
      !Number.isFinite(width*height)||width<1||height<width||width>2160||height>3840||
      !Number.isFinite(duration)||duration<3||duration>180){
      throw new InvalidShort('UNSUPPORTED_SHORT_VIDEO')
    }
    if(!sound)throw new InvalidShort('NO_AUDIO')
    if(sound.codec_name!=='aac')throw new InvalidShort('UNSUPPORTED_SHORT_AUDIO')
    await command('ffmpeg',['-nostdin','-v','error','-i',input,'-map','0:a:0','-vn','-ac','1','-ar','16000',
      '-c:a','pcm_s16le',audio],{signal})
    await command(whisper,['-m',model,'-f',audio,'-l','auto','-otxt','-of',output,'-np'],{signal,maxBuffer:2*1024*1024})
    return await readFile(output+'.txt',{encoding:'utf8',signal})
  }finally{await rm(directory,{recursive:true,force:true})}
}
