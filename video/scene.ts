import { z } from 'zod'

const paint = z.string().regex(/^#[0-9a-f]{6}$/i)
const media = z.object({ assetId: z.uuid(), version: z.number().int().positive(), artifactId: z.uuid(), sha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict()
const layer = z.object({
  media, x: z.number().min(0).max(1), y: z.number().min(0).max(1),
  width: z.number().positive().max(1), animation: z.enum(['idle','talking','walking','pointing','pop']).default('idle'),
}).strict()
export const sceneSchema = z.object({
  schemaVersion: z.literal(1),
  scriptVersion: z.string().trim().min(1).max(100),
  voiceId: z.string().regex(/^[A-Za-z0-9_-]{1,80}$/),
  watermark: z.string().trim().min(1).max(40).nullable(),
  scenes: z.array(z.object({
    id: z.string().min(1).max(80), durationFrames: z.number().int().min(30).max(900),
    narration: z.string().trim().min(1).max(1500),
    background: z.union([paint, media]), character: layer.optional(), props: z.array(layer).max(8).default([]),
    camera: z.enum(['static','slow_zoom']).default('static'),
    transition: z.enum(['none','fade','slide']).default('fade'),
  }).strict()).min(1).max(24),
}).strict().superRefine((value, ctx) => {
  const frames = value.scenes.reduce((total, scene) => total + scene.durationFrames, 0)
  if (frames < 900 || frames > 1800) ctx.addIssue({ code: 'custom', path: ['scenes'], message: 'Durasi harus 30–60 detik.' })
  if (new Set(value.scenes.map(scene => scene.id)).size !== value.scenes.length) {
    ctx.addIssue({ code: 'custom', path: ['scenes'], message: 'ID scene harus unik.' })
  }
})
export type SceneDocument = z.infer<typeof sceneSchema>
export type MediaReference = z.infer<typeof media>
export const fps = 30
export const width = 1080
export const height = 1920
