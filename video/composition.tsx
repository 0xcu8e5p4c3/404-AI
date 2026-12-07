import React from 'react'
import { AbsoluteFill, Audio, Composition, Img, Sequence, interpolate, registerRoot, staticFile, useCurrentFrame } from 'remotion'
import { fps, height, width, type SceneDocument } from './scene.js'

export type Cue = { start: number; end: number; text: string }
export type VideoProps = { document: SceneDocument; assets: Record<string, string>; audio: string; cues: Cue[] }

function Scene({ scene, assets }: { scene: SceneDocument['scenes'][number]; assets: VideoProps['assets'] }) {
  const frame = useCurrentFrame()
  const opacity = scene.transition === 'fade'
    ? interpolate(frame, [0, 8, scene.durationFrames - 8, scene.durationFrames], [0, 1, 1, 0], { extrapolateRight: 'clamp' }) : 1
  const slide = scene.transition === 'slide' ? Math.max(0, 10 - frame) * 12 : 0
  const zoom = scene.camera === 'slow_zoom' ? 1 + 0.08 * frame / scene.durationFrames : 1
  const background = scene.background
  return <AbsoluteFill style={{ opacity, transform: `translateX(${slide}px)`, overflow: 'hidden' }}>
    <AbsoluteFill style={{ transform: `scale(${zoom})`, background: typeof background === 'string' ? background : 'black' }}>
      {typeof background !== 'string' && <Img src={staticFile(assets[background.artifactId])} style={{ width: '100%', height: '100%', objectFit: 'cover' }}/>}
      {[...scene.props, ...(scene.character ? [scene.character] : [])].map((layer, index) => {
        const wave = Math.sin(frame / 6)
        const dx = layer.animation === 'walking' ? frame / scene.durationFrames * 90 : 0
        const dy = wave * (layer.animation === 'talking' ? 9 : 3)
        const scale = layer.animation === 'pop' ? Math.min(1, (frame + 1) / 8) : 1
        return <Img key={index} src={staticFile(assets[layer.media.artifactId])} style={{
          position: 'absolute', left: `${100 * layer.x}%`, top: `${100 * layer.y}%`, width: `${100 * layer.width}%`,
          transform: `translate(${dx}px,${dy}px) scale(${scale}) rotate(${layer.animation === 'pointing' ? wave * 2 : 0}deg)`,
        }}/>
      })}
    </AbsoluteFill>
  </AbsoluteFill>
}

function ShortVideo({ document, assets, audio, cues }: VideoProps) {
  const frame = useCurrentFrame()
  const cue = cues.find(item => item.start <= frame / fps && item.end > frame / fps)
  let start = 0
  return <AbsoluteFill style={{ background: 'black', fontFamily: 'sans-serif' }}>
    {document.scenes.map(scene => {
      const from = start
      start += scene.durationFrames
      return <Sequence key={scene.id} from={from} durationInFrames={scene.durationFrames} layout="none">
        <Scene scene={scene} assets={assets}/>
      </Sequence>
    })}
    {audio && <Audio src={staticFile(audio)}/>}
    {cue && <div style={{ position: 'absolute', left: 96, right: 96, bottom: 300, textAlign: 'center',
      fontWeight: 750, fontSize: 54, lineHeight: 1.16, color: 'white', whiteSpace: 'pre-line',
      textShadow: '0 2px 8px black, 0 2px 14px black' }}>{cue.text}</div>}
    {document.watermark && <div style={{ position: 'absolute', top: 90, right: 72, fontSize: 34,
      fontWeight: 650, color: '#ffffffb5', textShadow: '0 2px 6px black' }}>{document.watermark}</div>}
  </AbsoluteFill>
}

registerRoot(() => <Composition id="NexusShort" component={ShortVideo} fps={fps}
  width={width} height={height} durationInFrames={900}
  defaultProps={{document: {schemaVersion: 1, scriptVersion: "preview", voiceId: "preview", watermark: "Majelis AI",
    scenes: [{id: "preview", durationFrames: 900, narration: "Preview", background: "#222244", props: [], camera: "static", transition: "none"}]}, assets: {}, audio: "", cues: []}}
  calculateMetadata={({ props }) => ({ durationInFrames: props.document.scenes.reduce((sum, scene) => sum + scene.durationFrames, 0) })}/>)
