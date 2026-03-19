import { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { logger } from '../../lib/logger'

type CacheSource = 'blob' | 'stable'

type CachedFrame = {
  src: string
  source: CacheSource
  refCount: number
}

type Job = {
  priority: number
  run: () => Promise<string>
  resolve: (value: string) => void
  reject: (reason?: unknown) => void
}

const frameCache = new Map<string, CachedFrame>()
const inFlight = new Map<string, Promise<string>>()
const queue: Job[] = []
const MAX_CONCURRENT_JOBS = 3
let activeJobs = 0

const FRAME_SPACING_PX = 48
const MIN_FRAMES = 3
const MAX_FRAMES = 24
const MIN_FILMSTRIP_WIDTH = 80
const FRAME_HEIGHT = 32
const EXTRACT_TIMEOUT_MS = 1400
const CLIP_OVERSCAN_PX = 240

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n))
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeoutId = window.setTimeout(() => reject(new Error('frame extraction timeout')), timeoutMs)
    promise
      .then((value) => {
        window.clearTimeout(timeoutId)
        resolve(value)
      })
      .catch((error) => {
        window.clearTimeout(timeoutId)
        reject(error)
      })
  })
}

function dequeue() {
  while (activeJobs < MAX_CONCURRENT_JOBS && queue.length > 0) {
    const next = queue.shift()
    if (!next) break
    activeJobs += 1
    next.run()
      .then(next.resolve)
      .catch(next.reject)
      .finally(() => {
        activeJobs = Math.max(0, activeJobs - 1)
        dequeue()
      })
  }
}

function enqueue(priority: number, run: () => Promise<string>): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const job: Job = { priority, run, resolve, reject }
    let inserted = false
    for (let i = 0; i < queue.length; i += 1) {
      if (priority > queue[i].priority) {
        queue.splice(i, 0, job)
        inserted = true
        break
      }
    }
    if (!inserted) queue.push(job)
    dequeue()
  })
}

function retainCacheKey(key: string) {
  const cached = frameCache.get(key)
  if (!cached) return
  cached.refCount += 1
}

function releaseCacheKey(key: string) {
  const cached = frameCache.get(key)
  if (!cached) return
  cached.refCount = Math.max(0, cached.refCount - 1)
  if (cached.refCount > 0) return
  if (cached.source === 'blob' && cached.src.startsWith('blob:')) {
    URL.revokeObjectURL(cached.src)
  }
  frameCache.delete(key)
}

function buildFrameKey(url: string, timeSec: number, width: number, height: number) {
  return `${url}|${timeSec.toFixed(3)}|${width}x${height}`
}

async function extractFrameByCanvas(videoUrl: string, seekTime: number, width: number, height: number): Promise<string> {
  const video = document.createElement('video')
  video.crossOrigin = 'anonymous'
  video.preload = 'auto'
  video.muted = true
  video.playsInline = true
  video.src = videoUrl

  await new Promise<void>((resolve, reject) => {
    const onLoadedData = () => resolve()
    const onError = () => reject(new Error(`video load failed: ${videoUrl}`))
    video.addEventListener('loadeddata', onLoadedData, { once: true })
    video.addEventListener('error', onError, { once: true })
  })

  const safeDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : seekTime
  video.currentTime = Math.max(0, Math.min(seekTime, safeDuration))

  await new Promise<void>((resolve) => {
    const onSeeked = () => resolve()
    video.addEventListener('seeked', onSeeked, { once: true })
    window.setTimeout(resolve, 500)
  })

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas context unavailable')
  ctx.drawImage(video, 0, 0, width, height)

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (!result) {
        reject(new Error('toBlob returned null'))
        return
      }
      resolve(result)
    }, 'image/jpeg', 0.62)
  })

  video.removeAttribute('src')
  video.load()
  return URL.createObjectURL(blob)
}

async function extractFrameByElectron(videoUrl: string, seekTime: number, width: number): Promise<string> {
  if (!window.electronAPI?.extractVideoFrame) {
    throw new Error('electron extractVideoFrame unavailable')
  }
  const { url } = await window.electronAPI.extractVideoFrame(videoUrl, seekTime, width, 2)
  if (!url) throw new Error('electron extract returned empty url')
  return url
}

async function extractFramesByElectronBatch(
  videoUrl: string,
  seekTimes: number[],
  width: number,
): Promise<Map<string, string>> {
  if (!window.electronAPI?.extractVideoFramesBatch || seekTimes.length === 0) {
    return new Map()
  }
  const results = await window.electronAPI.extractVideoFramesBatch(videoUrl, seekTimes, width, 2)
  const map = new Map<string, string>()
  for (const item of results) {
    if (item?.url && !item.error) {
      map.set(item.seekTime.toFixed(3), item.url)
    }
  }
  return map
}

async function extractFrameWithFallback(videoUrl: string, seekTime: number, width: number, height: number): Promise<{ src: string; source: CacheSource }> {
  try {
    const src = await withTimeout(extractFrameByCanvas(videoUrl, seekTime, width, height), EXTRACT_TIMEOUT_MS)
    return { src, source: 'blob' }
  } catch (canvasErr) {
    logger.warn(`TimelineFilmstrip canvas extraction failed, fallback to ffmpeg: ${canvasErr}`)
    const src = await extractFrameByElectron(videoUrl, seekTime, width)
    return { src, source: 'stable' }
  }
}

async function getOrCreateFrame(
  key: string,
  videoUrl: string,
  seekTime: number,
  width: number,
  height: number,
  priority: number,
): Promise<string> {
  const cached = frameCache.get(key)
  if (cached) {
    retainCacheKey(key)
    return cached.src
  }

  const pending = inFlight.get(key)
  if (pending) {
    const src = await pending
    retainCacheKey(key)
    return src
  }

  const promise = enqueue(priority, async () => {
    const extracted = await extractFrameWithFallback(videoUrl, seekTime, width, height)
    frameCache.set(key, { ...extracted, refCount: 0 })
    return extracted.src
  })
  inFlight.set(key, promise)

  try {
    const src = await promise
    retainCacheKey(key)
    return src
  } finally {
    inFlight.delete(key)
  }
}

function computeFrameTimes(clipDuration: number, frameCount: number): number[] {
  if (frameCount <= 1) return [0]
  const safeDuration = Math.max(0.001, clipDuration)
  return Array.from({ length: frameCount }, (_, i) => (i / (frameCount - 1)) * safeDuration)
}

export function isClipInViewport(
  clipStartPx: number,
  clipEndPx: number,
  viewportLeft: number,
  viewportRight: number,
): boolean {
  return clipEndPx >= (viewportLeft - CLIP_OVERSCAN_PX) && clipStartPx <= (viewportRight + CLIP_OVERSCAN_PX)
}

type TimelineFilmstripProps = {
  clipId: string
  videoUrl: string
  clipDuration: number
  pixelWidth: number
  height?: number
  isVisible: boolean
  priority?: number
}

export function TimelineFilmstrip({
  clipId,
  videoUrl,
  clipDuration,
  pixelWidth,
  height = FRAME_HEIGHT,
  isVisible,
  priority = 0,
}: TimelineFilmstripProps) {
  const [frames, setFrames] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const ownedKeysRef = useRef<string[]>([])

  const frameCount = useMemo(() => {
    if (!isVisible || pixelWidth < MIN_FILMSTRIP_WIDTH) return 0
    return clamp(Math.ceil(pixelWidth / FRAME_SPACING_PX), MIN_FRAMES, MAX_FRAMES)
  }, [isVisible, pixelWidth])

  const frameTimes = useMemo(() => computeFrameTimes(clipDuration, frameCount), [clipDuration, frameCount])

  useEffect(() => {
    return () => {
      ownedKeysRef.current.forEach(releaseCacheKey)
      ownedKeysRef.current = []
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    const nextKeys = frameTimes.map((time) => buildFrameKey(videoUrl, time, FRAME_SPACING_PX, height))

    if (frameCount === 0) {
      setFrames([])
      const prev = ownedKeysRef.current
      ownedKeysRef.current = []
      prev.forEach(releaseCacheKey)
      return
    }

    const removed = ownedKeysRef.current.filter((k) => !nextKeys.includes(k))
    removed.forEach(releaseCacheKey)
    const ownedSet = new Set(ownedKeysRef.current.filter((k) => nextKeys.includes(k)))
    ownedKeysRef.current = nextKeys.slice()

    const load = async () => {
      setLoading(true)
      const batchTargetIndices = frameTimes
        .map((t, idx) => ({ t, idx }))
        .filter(({ idx }) => {
          const key = nextKeys[idx]
          return !ownedSet.has(key) && !frameCache.has(key)
        })
      if (batchTargetIndices.length > 1) {
        try {
          const batchMap = await extractFramesByElectronBatch(
            videoUrl,
            batchTargetIndices.map((item) => item.t),
            FRAME_SPACING_PX,
          )
          batchTargetIndices.forEach(({ t, idx }) => {
            const batchSrc = batchMap.get(t.toFixed(3))
            if (!batchSrc) return
            frameCache.set(nextKeys[idx], {
              src: batchSrc,
              source: 'stable',
              refCount: 0,
            })
          })
        } catch (error) {
          logger.warn(`TimelineFilmstrip batch extraction unavailable, falling back: ${error}`)
        }
      }

      const loaded: string[] = []
      for (let i = 0; i < frameTimes.length; i += 1) {
        if (cancelled) break
        const t = frameTimes[i]
        const key = nextKeys[i]
        try {
          const alreadyOwned = ownedSet.has(key)
          const cached = frameCache.get(key)
          const src = alreadyOwned && cached
            ? cached.src
            : await getOrCreateFrame(
              key,
              videoUrl,
              t,
              FRAME_SPACING_PX,
              height,
              priority + (frameTimes.length - i),
            )
          loaded.push(src)
          if (!cancelled) setFrames(loaded.slice())
        } catch (error) {
          logger.warn(`TimelineFilmstrip frame extraction failed (${clipId} @ ${t.toFixed(3)}s): ${error}`)
          loaded.push('')
          if (!cancelled) setFrames(loaded.slice())
        }
      }
      if (!cancelled) setLoading(false)
    }

    void load()

    return () => {
      cancelled = true
    }
  }, [clipId, frameCount, frameTimes, height, videoUrl])

  if (frameCount === 0) {
    return (
      <div className="absolute inset-0 pointer-events-none flex items-center">
        <video src={videoUrl} className="h-8 aspect-video object-cover rounded opacity-70" muted />
      </div>
    )
  }

  return (
    <div className="absolute inset-0 pointer-events-none overflow-hidden">
      {frames.length > 0 && (
        <div className="absolute inset-0 flex">
          {frames.map((src, idx) => (
            src ? (
              <img
                key={`${clipId}-${idx}`}
                src={src}
                alt=""
                className="h-full flex-1 object-cover opacity-75"
                style={{ minWidth: 0 }}
                draggable={false}
              />
            ) : (
              <div key={`${clipId}-${idx}`} className="h-full flex-1 bg-zinc-700/60" />
            )
          ))}
        </div>
      )}
      {loading && frames.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center bg-zinc-800/50">
          <Loader2 className="h-3 w-3 text-zinc-400 animate-spin" />
        </div>
      )}
      <div className="absolute inset-0 bg-gradient-to-r from-zinc-950/25 via-transparent to-zinc-950/30" />
    </div>
  )
}

