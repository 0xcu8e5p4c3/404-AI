import assert from 'node:assert/strict'
import test from 'node:test'
import { runTrackAPipeline } from '../packages/agents/src/track-a-pipeline.js'
import { mapToSceneDocument } from '../packages/remotion-templates/src/index.js'
import { AgentEnvelopeSchema } from '../packages/schemas/src/index.js'
import type { DraftProvider, Input } from '../workers/ai-worker/provider.js'

test('Majelis AI Phase 3: mapToSceneDocument enforces 1080x1920, 30fps, 30-60s duration', () => {
  const doc = mapToSceneDocument({
    template: 'StoryVertical',
    scriptVersion: 'v1',
    voiceId: 'voice_01',
    scenes: [
      { id: 'hook', durationFrames: 150, narration: 'Tahukah kamu misteri laut dalam?' },
      { id: 'body', durationFrames: 300, narration: 'Di kedalaman 10.000 meter terdapat fakta unik.' },
    ],
  })
  const totalFrames = doc.scenes.reduce((sum, s) => sum + s.durationFrames, 0)
  assert.ok(totalFrames >= 900 && totalFrames <= 1800)
  assert.equal(doc.watermark, 'Majelis AI')
})

test('Majelis AI Phase 3: runTrackAPipeline produces 5 distinct videos from 1 topic with validated contracts', async () => {
  const seenHistories: number[] = []
  let videoCounter = 0

  const mockProvider: DraftProvider = {
    name: 'gemini',
    model: 'gemini-2.5-flash',
    async draft(input: Input) {
      seenHistories.push(input.history.length)
      const slug = input.employee.slug

      if (slug === 'arya') {
        return {
          text: JSON.stringify({
            track: 'A',
            video_count: 5,
            stages: [{ step: 1, agent: 'danu', deliverable: 'MarketResearch', definition_of_done: 'OK' }],
            priority: 'high',
          }),
          inputTokens: 50,
          outputTokens: 40,
        }
      }
      if (slug === 'danu') {
        return {
          text: JSON.stringify({
            track: 'A',
            keywords: ['laut dalam', 'fakta unik', 'palung mariana'],
            trends: ['short science facts'],
            products: [],
            summary: 'Topik sains laut dalam memiliki retensi tinggi di Shorts & Reels.',
          }),
          inputTokens: 50,
          outputTokens: 40,
        }
      }
      if (slug === 'rangga') {
        return {
          text: JSON.stringify({
            stories: [1, 2, 3, 4, 5].map(idx => ({
              index: idx,
              title: `Misteri Laut Dalam #${idx}`,
              duration_seconds: 40,
              hook: `Fakta mengejutkan #${idx} tentang laut dalam!`,
              narration: `Narasi lengkap cerita unik ke-${idx} berdurasi 40 detik.`,
              cta: 'Ikuti untuk fakta berikutnya.',
            })),
          }),
          inputTokens: 100,
          outputTokens: 150,
        }
      }
      if (slug === 'nara') {
        videoCounter++
        return {
          text: JSON.stringify({
            visual_style: 'Dark Monochrome Animation',
            aspect_ratio: '9:16',
            scenes: [
              {
                scene_id: `v${videoCounter}_s1`,
                duration_seconds: 15,
                camera: 'slow_zoom',
                lighting: 'dramatic',
                image_prompt: `Deep ocean creature #${videoCounter}`,
                subtitle_text: `Fakta #${videoCounter}`,
              },
              {
                scene_id: `v${videoCounter}_s2`,
                duration_seconds: 25,
                camera: 'static',
                lighting: 'rim_light',
                image_prompt: `Abyssal trench #${videoCounter}`,
                subtitle_text: `Penjelasan #${videoCounter}`,
              },
            ],
            thumbnail_prompt: `Thumbnail laut dalam #${videoCounter}`,
          }),
          inputTokens: 60,
          outputTokens: 90,
        }
      }
      if (slug === 'bayu') {
        return {
          text: JSON.stringify({
            template: 'StoryVertical',
            width: 1080,
            height: 1920,
            fps: 30,
            watermark: 'Majelis AI',
            scenes: [
              { id: 's1', durationFrames: 450, narration: 'Pembuka cerita.', background: '#0A0A0A' },
              { id: 's2', durationFrames: 600, narration: 'Isi dan penutup.', background: '#111111' },
            ],
          }),
          inputTokens: 50,
          outputTokens: 80,
        }
      }
      if (slug === 'gading') {
        return {
          text: JSON.stringify({
            title: `Misteri Laut Dalam #${videoCounter}`,
            description: 'Fakta sains vertikal 9:16.',
            caption: 'Fakta laut dalam yang jarang diketahui!',
            hashtags: ['#shorts', '#faktaunik', '#majelisai'],
            platforms: ['youtube_shorts', 'facebook_reels', 'instagram_reels'],
          }),
          inputTokens: 40,
          outputTokens: 60,
        }
      }
      if (slug === 'darma') {
        return {
          text: JSON.stringify({
            decision: 'LULUS',
            checks: {
              script_match: true,
              audio_quality: true,
              subtitle_sync: true,
              visual_quality: true,
              duration_valid: true,
              metadata_valid: true,
              claims_compliant: true,
            },
            reasons: ['Semua aspek teknis dan naskah memenuhi standar Track A.'],
            evidence: ['1080x1920 30fps terverifikasi, durasi 35 detik.'],
          }),
          inputTokens: 40,
          outputTokens: 60,
        }
      }
      throw new Error(`Unexpected agent: ${slug}`)
    },
  }

  const result = await runTrackAPipeline({
    jobId: 'job_track_a_001',
    topic: 'Misteri Laut Dalam',
    videoCount: 5,
    template: 'StoryVertical',
    targetDate: '2026-12-07',
    providers: { default: mockProvider },
    signal: AbortSignal.timeout(10_000),
  })

  assert.equal(result.track, 'A')
  assert.equal(result.video_count, 5)
  assert.equal(result.videos.length, 5)

  // Every LLM call must have empty history (Context Isolation)
  assert.ok(seenHistories.every(len => len === 0))

  // Verify each of the 5 videos has unique title, folder, validated 1080x1920 SceneDocument, QC LULUS, and Drive path
  const titles = new Set(result.videos.map(v => v.title))
  assert.equal(titles.size, 5)

  for (let i = 0; i < 5; i++) {
    const v = result.videos[i]
    assert.equal(v.folderName, `Video_0${i + 1}`)
    assert.equal(v.render.width, 1080)
    assert.equal(v.render.height, 1920)
    assert.equal(v.render.fps, 30)
    assert.equal(v.qc.decision, 'LULUS')
    assert.equal(v.delivery?.driveFolder, `Majelis AI/Track A - AI Animation/2026/12-07/Video_0${i + 1}`)
    assert.equal(v.delivery?.verified, true)
  }

  // Every contract in the pipeline must pass AgentEnvelopeSchema
  for (const contract of result.contracts) {
    assert.doesNotThrow(() => AgentEnvelopeSchema.parse(contract))
  }
})
