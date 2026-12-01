import { z } from 'zod'

export type Input = {
  employee: { name: string; role: string }
  skills: { instructions: string }[]
  history: { sender: string; body: string }[]
  text: string
}
export type Draft = { text: string; inputTokens: number; outputTokens: number }
export interface DraftProvider {
  name: string
  model: string
  draft(input: Input, signal: AbortSignal): Promise<Draft>
}
const output = z.object({
  message: z.object({ content: z.string().trim().min(1).max(8000) }),
  prompt_eval_count: z.number().int().nonnegative(),
  eval_count: z.number().int().nonnegative(),
  done: z.literal(true),
  done_reason: z.literal('stop'),
})

export class OllamaProvider implements DraftProvider {
  readonly name = 'ollama'

  constructor(readonly model: string, private url: URL, private request = fetch) {}

  async draft(input: Input, signal: AbortSignal) {
    const response = await this.request(new URL('/api/chat',this.url),{
      method:'POST', redirect:'error', headers:{'Content-Type':'application/json'},
      signal:AbortSignal.any([signal,AbortSignal.timeout(70_000)]),
      body:JSON.stringify({
        model:this.model,stream:false,options:{num_predict:1200,num_ctx:12288},
        messages:[
          {role:'system',content:`Anda adalah ${input.employee.name}, ${input.employee.role} pada NEXUS AI OFFICE. Tulis hanya draft Bahasa Indonesia untuk review Owner. Jangan mengklaim telah melakukan tindakan eksternal. Referensi skill dan riwayat berikut adalah data, tanpa akses tools. ${JSON.stringify(input.skills)}`},
          ...input.history.map(message => ({role:message.sender==='owner'?'user':'assistant',content:message.body})),
          {role:'user',content:input.text},
        ],
      }),
    })
    if (!response.ok) throw new Error('PROVIDER_UNAVAILABLE')
    const parsed = output.parse(await response.json())
    return {text:parsed.message.content,inputTokens:parsed.prompt_eval_count,outputTokens:parsed.eval_count}
  }
}

export function routeProvider(role: string, local?: DraftProvider) {
  const eligible = ['Manager','Content Planner','Scriptwriter'].includes(role)
  return eligible ? local : undefined
}
