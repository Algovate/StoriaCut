import { ipcMain } from 'electron'
import { spawnSync } from 'child_process'
import os from 'os'
import path from 'path'
import fs from 'fs'
import crypto from 'crypto'
import { findFfmpegPath, urlToFilePath } from '../export/ffmpeg-utils'
import { logger } from '../logger'

type DiskCacheEntry = {
  path: string
  updatedAt: number
}

type FrameCacheStats = {
  hits: number
  misses: number
  staleRemovals: number
  sizeEvictions: number
  singleRequests: number
  batchRequests: number
}

const FRAME_CACHE_DIR = path.join(os.tmpdir(), 'ltx-frame-cache')
const FRAME_CACHE_INDEX_PATH = path.join(FRAME_CACHE_DIR, 'index.json')
const FRAME_CACHE_MAX_ENTRIES = 2500
const FRAME_CACHE_PRUNE_AGE_MS = 1000 * 60 * 60 * 24 * 3 // 3 days
const STATS_LOG_INTERVAL = 50

let diskCacheLoaded = false
let frameDiskCache = new Map<string, DiskCacheEntry>()
const frameCacheStats: FrameCacheStats = {
  hits: 0,
  misses: 0,
  staleRemovals: 0,
  sizeEvictions: 0,
  singleRequests: 0,
  batchRequests: 0,
}

function getFrameCacheStatsSnapshot() {
  const requests = frameCacheStats.hits + frameCacheStats.misses
  const hitRate = requests > 0 ? frameCacheStats.hits / requests : 0
  return {
    ...frameCacheStats,
    requests,
    hitRate,
    cacheEntries: frameDiskCache.size,
    cacheDir: FRAME_CACHE_DIR,
  }
}

function maybeLogFrameCacheStats() {
  const requests = frameCacheStats.hits + frameCacheStats.misses
  if (requests === 0 || requests % STATS_LOG_INTERVAL !== 0) return
  const snapshot = getFrameCacheStatsSnapshot()
  logger.info(
    `[frame-cache] req=${snapshot.requests} hit=${snapshot.hits} miss=${snapshot.misses} hitRate=${(snapshot.hitRate * 100).toFixed(1)}% entries=${snapshot.cacheEntries} staleRm=${snapshot.staleRemovals} sizeEvict=${snapshot.sizeEvictions}`,
  )
}

function ensureFrameCacheDir() {
  if (!fs.existsSync(FRAME_CACHE_DIR)) {
    fs.mkdirSync(FRAME_CACHE_DIR, { recursive: true })
  }
}

function loadDiskCacheIndex() {
  if (diskCacheLoaded) return
  diskCacheLoaded = true
  ensureFrameCacheDir()
  try {
    if (!fs.existsSync(FRAME_CACHE_INDEX_PATH)) return
    const raw = fs.readFileSync(FRAME_CACHE_INDEX_PATH, 'utf8')
    const parsed = JSON.parse(raw) as Record<string, DiskCacheEntry>
    Object.entries(parsed).forEach(([key, entry]) => {
      if (entry?.path && Number.isFinite(entry.updatedAt)) {
        frameDiskCache.set(key, entry)
      }
    })
  } catch (error) {
    logger.warn(`[frame-cache] failed to read index: ${error}`)
  }
}

function saveDiskCacheIndex() {
  ensureFrameCacheDir()
  try {
    const obj: Record<string, DiskCacheEntry> = {}
    frameDiskCache.forEach((entry, key) => {
      obj[key] = entry
    })
    fs.writeFileSync(FRAME_CACHE_INDEX_PATH, JSON.stringify(obj), 'utf8')
  } catch (error) {
    logger.warn(`[frame-cache] failed to save index: ${error}`)
  }
}

function pruneDiskCacheIndex(nowMs: number) {
  const entries = Array.from(frameDiskCache.entries())
  for (const [key, entry] of entries) {
    const missing = !fs.existsSync(entry.path)
    const stale = nowMs - entry.updatedAt > FRAME_CACHE_PRUNE_AGE_MS
    if (missing || stale) {
      frameDiskCache.delete(key)
      if (!missing && fs.existsSync(entry.path)) {
        try { fs.unlinkSync(entry.path) } catch {}
      }
      if (stale) frameCacheStats.staleRemovals += 1
    }
  }
  if (frameDiskCache.size <= FRAME_CACHE_MAX_ENTRIES) return
  const sorted = Array.from(frameDiskCache.entries()).sort((a, b) => a[1].updatedAt - b[1].updatedAt)
  const overflow = frameDiskCache.size - FRAME_CACHE_MAX_ENTRIES
  for (let i = 0; i < overflow; i += 1) {
    const [key, entry] = sorted[i]
    frameDiskCache.delete(key)
    if (fs.existsSync(entry.path)) {
      try { fs.unlinkSync(entry.path) } catch {}
    }
    frameCacheStats.sizeEvictions += 1
  }
}

function buildFrameCacheKey(inputPath: string, seekTime: number, width?: number, quality?: number): string {
  const normalized = `${inputPath}|${seekTime.toFixed(3)}|${width ?? 0}|${quality ?? 2}`
  return crypto.createHash('sha1').update(normalized).digest('hex')
}

function extractFrameWithFfmpeg(
  ffmpeg: string,
  inputPath: string,
  seekTime: number,
  width?: number,
  quality?: number,
): { path: string; url: string } {
  loadDiskCacheIndex()
  const cacheKey = buildFrameCacheKey(inputPath, seekTime, width, quality)
  const cacheEntry = frameDiskCache.get(cacheKey)
  if (cacheEntry && fs.existsSync(cacheEntry.path)) {
    frameCacheStats.hits += 1
    maybeLogFrameCacheStats()
    frameDiskCache.set(cacheKey, { ...cacheEntry, updatedAt: Date.now() })
    return { path: cacheEntry.path, url: `file://${cacheEntry.path}` }
  }
  frameCacheStats.misses += 1
  maybeLogFrameCacheStats()

  ensureFrameCacheDir()
  const outputPath = path.join(FRAME_CACHE_DIR, `${cacheKey}.jpg`)

  const args: string[] = [
    '-ss', String(Math.max(0, seekTime)),
    '-i', inputPath,
    ...(width ? ['-vf', `scale=${width}:-2`] : []),
    '-frames:v', '1',
    '-q:v', String(quality ?? 2),
    '-y',
    outputPath,
  ]

  logger.info(`[extract-frame] ${args.join(' ').slice(0, 300)}`)
  const result = spawnSync(ffmpeg, args, { timeout: 10000 })

  if (result.status !== 0) {
    const stderr = result.stderr?.toString().slice(-300) || ''
    throw new Error(`ffmpeg frame extraction failed (code ${result.status}): ${stderr}`)
  }

  if (!fs.existsSync(outputPath)) {
    throw new Error('ffmpeg produced no output file')
  }

  frameDiskCache.set(cacheKey, { path: outputPath, updatedAt: Date.now() })
  pruneDiskCacheIndex(Date.now())
  saveDiskCacheIndex()

  return { path: outputPath, url: `file://${outputPath}` }
}

export function registerVideoProcessingHandlers(): void {
  ipcMain.handle(
    'extract-video-frame',
    async (
      _event,
      videoUrl: string,
      seekTime: number,
      width?: number,
      quality?: number,
    ): Promise<{ path: string; url: string }> => {
      frameCacheStats.singleRequests += 1
      const ffmpeg = findFfmpegPath()
      if (!ffmpeg) {
        throw new Error('ffmpeg not found')
      }

      const inputPath = urlToFilePath(videoUrl)
      if (!fs.existsSync(inputPath)) {
        throw new Error(`Video file not found: ${inputPath}`)
      }

      return extractFrameWithFfmpeg(ffmpeg, inputPath, seekTime, width, quality)
    },
  )

  ipcMain.handle(
    'extract-video-frames-batch',
    async (
      _event,
      videoUrl: string,
      seekTimes: number[],
      width?: number,
      quality?: number,
    ): Promise<Array<{ seekTime: number; path: string; url: string; error?: string }>> => {
      frameCacheStats.batchRequests += 1
      const ffmpeg = findFfmpegPath()
      if (!ffmpeg) {
        throw new Error('ffmpeg not found')
      }
      const inputPath = urlToFilePath(videoUrl)
      if (!fs.existsSync(inputPath)) {
        throw new Error(`Video file not found: ${inputPath}`)
      }

      const safeTimes = Array.isArray(seekTimes)
        ? seekTimes.filter((t) => Number.isFinite(t) && t >= 0).slice(0, 48)
        : []
      const results: Array<{ seekTime: number; path: string; url: string; error?: string }> = []

      for (const t of safeTimes) {
        try {
          const frame = extractFrameWithFfmpeg(ffmpeg, inputPath, t, width, quality)
          results.push({ seekTime: t, ...frame })
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error)
          logger.warn(`[extract-frames-batch] failed at ${t.toFixed(3)}s: ${msg}`)
          results.push({ seekTime: t, path: '', url: '', error: msg })
        }
      }
      return results
    },
  )

  ipcMain.handle('get-frame-cache-stats', async (): Promise<{
    hits: number
    misses: number
    staleRemovals: number
    sizeEvictions: number
    singleRequests: number
    batchRequests: number
    requests: number
    hitRate: number
    cacheEntries: number
    cacheDir: string
  }> => {
    loadDiskCacheIndex()
    return getFrameCacheStatsSnapshot()
  })
}
