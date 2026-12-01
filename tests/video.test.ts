import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { sceneSchema } from '../video/scene.js'
import { produce } from '../workers/local-render-worker/produce.js'
import { subtitles, subtitleFiles } from '../workers/local-render-worker/voice.js'

test('subtitle files follow audio alignment and keep at most two lines', () => {
  const characters = [...'Halo, selamat datang di NEXUS. Ini contoh subtitle Indonesia.']
  const cues = subtitles({ characters, character_start_times_seconds: characters.map((_, i) => i * 0.05),
    character_end_times_seconds: characters.map((_, i) => i * 0.05 + 0.04) }, 1)
  assert.equal(cues[0].start,1)
  assert(cues.every(cue => cue.text.split('\n').length <= 2))
  const files = subtitleFiles(cues)
  assert.match(files.srt,/00:00:01,000/)
  assert.match(files.ass,/Dialogue: 0,0:00:01.00/)
})

test('Remotion and FFmpeg produce and verify a 30-second 1080x1920 clip', {
  skip: process.env.NEXUS_TEST_RENDER !== '1', timeout: 900_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(),'nexus-video-test-'))
  try {
    await mkdir(join(dir,'public'))
    const source = join(dir,'fixture.mp3')
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=400:duration=3',source])
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=tomato:s=170x240','-frames:v','1',
      '-threads','1',join(dir,'public','character.png')])
    const ref = {assetId:'f04e15ec-e250-4187-be39-446b280560a9',version:1,
      artifactId:'c98aa2c5-8861-40ff-9fc4-21d4ba1c38cd',sha256:'a'.repeat(64)}
    const document = sceneSchema.parse({
      schemaVersion:1,scriptVersion:'fixture-v1',voiceId:'fixture',watermark:'NEXUS',
      scenes:[
        {id:'opening',durationFrames:450,narration:'Halo Nusantara',background:'#243151',camera:'slow_zoom',
          character:{media:ref,x:0.35,y:0.35,width:0.3,animation:'talking'}},
        {id:'ending',durationFrames:450,narration:'Sampai jumpa',background:'#46564e',transition:'slide'},
      ],
    })
    const signal = AbortSignal.timeout(880_000)
    const audio = await readFile(source)
    const result = await produce({
      document, root:dir, assets:{[ref.artifactId]:'character.png'}, elevenKey:'fixture', model:'fixture',
      signal, notify:()=>{}, authorize:async()=>{}, voice:async (_voice,text)=>{
        const characters = [...text]
        return {audio,alignment:{characters,character_start_times_seconds:characters.map((_,i)=>i*0.1),
          character_end_times_seconds:characters.map((_,i)=>i*0.1+0.08)}}
      },
    })
    assert.equal(result.qc.technical,'passed')
    assert(result.qc.bytes > 1000)
    assert.match(await readFile(result.srt,'utf8'),/00:00:15,000/)
    assert.match(await readFile(result.ass,'utf8'),/Sampai jumpa/)
  } finally {
    await rm(dir,{recursive:true,force:true})
  }
})
