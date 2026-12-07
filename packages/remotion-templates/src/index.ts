import { sceneSchema, fps, width, height, type SceneDocument } from '../../../video/scene.js'

export type RemotionTemplateId = 'StoryVertical' | 'HorrorVertical' | 'EduFactVertical' | 'AffiliateVertical'

export interface RemotionTemplateSpec {
  id: RemotionTemplateId
  label: string
  description: string
  defaultBackground: string
  defaultCamera: 'static' | 'slow_zoom'
  defaultTransition: 'none' | 'fade' | 'slide'
}

export const REMOTION_TEMPLATES: Record<RemotionTemplateId, RemotionTemplateSpec> = {
  StoryVertical: {
    id: 'StoryVertical',
    label: 'Story Vertical (9:16)',
    description: 'Template narasi cerita vertikal 1080x1920 30fps untuk YouTube Shorts, Reels, dan TikTok.',
    defaultBackground: '#0A0A0A',
    defaultCamera: 'slow_zoom',
    defaultTransition: 'fade',
  },
  HorrorVertical: {
    id: 'HorrorVertical',
    label: 'Horror / Misteri Vertical',
    description: 'Template cerita misteri kontras tinggi dengan transisi fade lambat.',
    defaultBackground: '#050505',
    defaultCamera: 'slow_zoom',
    defaultTransition: 'fade',
  },
  EduFactVertical: {
    id: 'EduFactVertical',
    label: 'Fakta & Edukasi Vertical',
    description: 'Template edukasi cepat dengan transisi slide untuk retensi tinggi.',
    defaultBackground: '#111111',
    defaultCamera: 'static',
    defaultTransition: 'slide',
  },
  AffiliateVertical: {
    id: 'AffiliateVertical',
    label: 'TikTok Affiliate Vertical',
    description: 'Template promosi produk affiliate dengan hook 3 detik dan CTA.',
    defaultBackground: '#0A0A0A',
    defaultCamera: 'slow_zoom',
    defaultTransition: 'slide',
  },
}

/**
 * Deterministic mapper from Bayu's RemotionPropsJSON into a validated SceneDocument (1080x1920, 30fps, 30-60s).
 */
export function mapToSceneDocument(input: {
  template: RemotionTemplateId
  scriptVersion: string
  voiceId: string
  watermark?: string | null
  scenes: Array<{ id: string; durationFrames: number; narration: string; background?: string }>
}): SceneDocument {
  const spec = REMOTION_TEMPLATES[input.template] ?? REMOTION_TEMPLATES.StoryVertical
  const rawTotal = input.scenes.reduce((sum, s) => sum + s.durationFrames, 0)

  // Normalize total frames into [900, 1800] (30-60 seconds at 30fps) if needed
  const scale = rawTotal < 900 ? 900 / Math.max(1, rawTotal) : rawTotal > 1800 ? 1800 / rawTotal : 1
  const normalizedScenes = input.scenes.map((scene, idx) => {
    const scaled = Math.max(30, Math.min(900, Math.round(scene.durationFrames * scale)))
    const bg = scene.background && /^#[0-9a-f]{6}$/i.test(scene.background)
      ? scene.background
      : spec.defaultBackground
    return {
      id: scene.id || `scene_${idx + 1}`,
      durationFrames: scaled,
      narration: scene.narration,
      background: bg,
      props: [],
      camera: spec.defaultCamera,
      transition: spec.defaultTransition,
    }
  })

  // Ensure exact sum stays within [900, 1800] after rounding
  const sum = normalizedScenes.reduce((acc, s) => acc + s.durationFrames, 0)
  if (sum < 900 && normalizedScenes.length > 0) {
    normalizedScenes[0].durationFrames = Math.min(900, normalizedScenes[0].durationFrames + (900 - sum))
  } else if (sum > 1800 && normalizedScenes.length > 0) {
    normalizedScenes[0].durationFrames = Math.max(30, normalizedScenes[0].durationFrames - (sum - 1800))
  }

  return sceneSchema.parse({
    schemaVersion: 1,
    scriptVersion: input.scriptVersion,
    voiceId: input.voiceId,
    watermark: input.watermark === undefined ? 'Majelis AI' : input.watermark,
    scenes: normalizedScenes,
  })
}

export { fps, width, height }
