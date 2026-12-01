import { execFile } from 'node:child_process'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { bundle } from '@remotion/bundler'
import { makeCancelSignal, renderMedia, selectComposition } from '@remotion/renderer'
import type { Cue, VideoProps } from '../../video/composition.js'
import { fps, height, width, type SceneDocument } from '../../video/scene.js'
import { subtitleFiles, subtitles, synthesize } from './voice.js'

const command = promisify(execFile)
async function probe(path: string, signal: AbortSignal) {
  const { stdout } = await command('ffprobe', ['-v','error','-show_format','-show_streams','-of','json',path], { signal })
  return JSON.parse(stdout) as {
    format: { duration: string }
    streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number; avg_frame_rate?: string; duration?: string }>
  }
}

export async function renderClip(props: VideoProps, root: string, signal: AbortSignal, notify: (progress: number) => void) {
  const path = join(root, 'final.mp4')
  const serveUrl = await bundle({
    entryPoint: resolve('video/composition.tsx'), publicDir: join(root, 'public'),
    webpackOverride: config => ({
      ...config, resolve: { ...config.resolve, extensionAlias: { '.js': ['.js', '.ts', '.tsx'] } },
    }),
  })
  const options = { serveUrl, inputProps: props, browserExecutable: process.env.CHROMIUM_PATH ?? null,
    chromiumOptions: { disableWebSecurity: false } }
  const cancel = makeCancelSignal()
  signal.addEventListener('abort', cancel.cancel, { once: true })
  try {
    signal.throwIfAborted()
    const composition = await selectComposition({ ...options, id: 'NexusShort' })
    signal.throwIfAborted()
    await renderMedia({
      ...options, composition, codec: 'h264', audioCodec: 'aac', outputLocation: path,
      concurrency: 2, cancelSignal: cancel.cancelSignal, onProgress: ({progress}) => notify(35 + progress * 48),
    })
  } finally {
    signal.removeEventListener('abort', cancel.cancel)
    const { rm } = await import('node:fs/promises')
    await rm(serveUrl, { recursive: true, force: true })
  }
  return path
}

export async function checkVideo(path: string, duration: number, cues: Cue[], signal: AbortSignal) {
  const result = await probe(path, signal)
  const video = result.streams.find(stream => stream.codec_type === 'video')
  const audio = result.streams.find(stream => stream.codec_type === 'audio')
  if (!video || video.width !== width || video.height !== height || video.avg_frame_rate !== '30/1' ||
      video.codec_name !== 'h264' || audio?.codec_name !== 'aac' ||
      !Number.isFinite(Number(audio.duration)) || Math.abs(Number(audio.duration) - duration) > 0.2 ||
      !Number.isFinite(Number(result.format.duration)) || Math.abs(Number(result.format.duration) - duration) > 0.15 ||
      !cues.length || cues.some((cue, index) => cue.end > duration || cue.start < 0 || cue.start >= cue.end ||
        cue.text.split('\n').length > 2 || (index > 0 && cue.start < cues[index - 1].end - 0.001))) throw new Error('QC_FAILED')
  await command('ffmpeg', ['-v','error','-xerror','-i',path,'-f','null','-'], { signal })
  return { width, height, fps, duration, bytes: (await stat(path)).size, subtitleCues: cues.length, technical: 'passed', creative: 'pending' }
}

export async function produce(options: {
  document: SceneDocument; root: string; assets: Record<string,string>; elevenKey: string; model: string
  signal: AbortSignal; notify: (progress: number) => void; authorize: (scene: SceneDocument['scenes'][number]) => Promise<void>; voice?: typeof synthesize
}) {
  const { document, root, assets, elevenKey, model, signal, notify } = options
  const publicDir = join(root, 'public')
  await mkdir(publicDir, { recursive: true })
  const cues: Cue[] = []
  const audioSegments: string[] = []
  let duration = 0
  for (const [index, scene] of document.scenes.entries()) {
    signal.throwIfAborted()
    await options.authorize(scene)
    const voice = await (options.voice ?? synthesize)(document.voiceId, scene.narration, elevenKey, model, signal)
    const sceneDuration = scene.durationFrames / fps
    const source = join(root, `voice-${index}.mp3`)
    const normalized = join(root, `voice-${index}.wav`)
    await writeFile(source, voice.audio)
    const audioInfo = await probe(source, signal)
    const seconds = Number(audioInfo.format.duration)
    const sceneCues = subtitles(voice.alignment, duration)
    if (!Number.isFinite(seconds) || seconds > sceneDuration + 0.02 || sceneCues.at(-1)!.end > duration + sceneDuration) {
      throw new Error('NARRATION_TOO_LONG')
    }
    await command('ffmpeg', ['-v','error','-i',source,'-af','apad','-t',String(sceneDuration),'-ar','48000','-ac','1',normalized], { signal })
    audioSegments.push(normalized)
    cues.push(...sceneCues)
    duration += sceneDuration
    notify(10 + 24 * (index + 1) / document.scenes.length)
  }
  const list = join(root, 'audio.txt')
  await writeFile(list, audioSegments.map(path => `file '${path.replace(/'/g, "'\\''")}'`).join('\n'))
  const audio = 'voice.wav'
  await command('ffmpeg', ['-v','error','-f','concat','-safe','0','-i',list,'-c','copy',join(publicDir,audio)], { signal })
  const files = subtitleFiles(cues)
  const srt = join(root, 'subtitle.srt')
  const ass = join(root, 'subtitle.ass')
  await Promise.all([writeFile(srt, files.srt), writeFile(ass, files.ass)])
  const video = await renderClip({ document, assets, cues, audio }, root, signal, notify)
  const qc = await checkVideo(video, duration, cues, signal)
  return { video, audio: join(publicDir,audio), srt, ass, qc }
}
