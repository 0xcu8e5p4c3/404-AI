import { z } from 'zod'
import type { Cue } from '../../video/composition.js'

const responseSchema = z.object({
  audio_base64: z.string().min(1),
  alignment: z.object({
    characters: z.array(z.string()),
    character_start_times_seconds: z.array(z.number().nonnegative()),
    character_end_times_seconds: z.array(z.number().nonnegative()),
  }),
})
type Alignment = z.infer<typeof responseSchema>['alignment']

export function subtitles(alignment: Alignment, offset: number): Cue[] {
  const { characters, character_start_times_seconds: starts, character_end_times_seconds: ends } = alignment
  if (!characters.length || starts.length !== characters.length || ends.length !== characters.length ||
      starts.some((start, i) => start > ends[i] || (i > 0 && start < starts[i - 1]))) throw new Error('INVALID_ALIGNMENT')
  const words: Cue[] = []
  let word = ''
  let start = 0
  characters.forEach((char, i) => {
    if (/^\s+$/.test(char)) return
    if (!word) start = starts[i]
    word += char
    if (i === characters.length - 1 || /^\s+$/.test(characters[i + 1]) || word.length >= 24) {
      if (ends[i] > start) words.push({ start: start + offset, end: ends[i] + offset, text: word })
      word = ''
    }
  })
  const cues: Cue[] = []
  let lines: string[] = []
  let current: Cue | undefined
  for (const item of words) {
    const last = lines.at(-1)
    const fits = !!last && last.length + 1 + item.text.length <= 24
    if (!current || (!fits && lines.length === 2) || item.end - current.start > 4 || item.start - current.end > 0.7) {
      current = { ...item }
      cues.push(current)
      lines = [item.text]
    } else {
      if (fits) lines[lines.length - 1] = last + ' ' + item.text
      else lines.push(item.text)
      current.end = item.end
      current.text = lines.join('\n')
    }
  }
  if (!cues.length) throw new Error('INVALID_ALIGNMENT')
  return cues
}

export async function synthesize(voiceId: string, text: string, key: string, model: string, signal: AbortSignal) {
  const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/with-timestamps?output_format=mp3_44100_128`, {
    method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, model_id: model, language_code: 'id' }),
  })
  if (!response.ok) throw new Error(response.status === 429 || response.status >= 500 ? 'VOICE_UNAVAILABLE' : 'VOICE_REJECTED')
  const json = responseSchema.parse(await response.json())
  return { audio: Buffer.from(json.audio_base64, 'base64'), alignment: json.alignment }
}

function timestamp(seconds: number, ass: boolean) {
  const units = ass ? 100 : 1000
  const value = Math.round(seconds * units)
  const hours = Math.floor(value / (3600 * units))
  const minutes = Math.floor(value / (60 * units)) % 60
  const sec = Math.floor(value / units) % 60
  return `${String(hours).padStart(ass ? 1 : 2, '0')}:${String(minutes).padStart(2, '0')}:${String(sec).padStart(2, '0')}${ass ? '.' : ','}${String(value % units).padStart(ass ? 2 : 3, '0')}`
}

export function subtitleFiles(cues: Cue[]) {
  const srt = cues.map((cue, i) =>
    `${i + 1}\n${timestamp(cue.start, false)} --> ${timestamp(cue.end, false)}\n${cue.text}\n`).join('\n')
  const header = '[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,54,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,3,0,2,96,96,300,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n'
  const ass = header + cues.map(cue => {
    const text = cue.text.replace(/[{}\\]/g, '').replace(/\n/g, '\\N')
    return `Dialogue: 0,${timestamp(cue.start, true)},${timestamp(cue.end, true)},Default,,0,0,0,,${text}`
  }).join('\n') + '\n'
  return { srt, ass }
}
