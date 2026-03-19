import { backendFetch } from './backend'

export type StoriaApiErrorKind = 'network' | 'auth' | 'timeout' | 'http' | 'invalid_response'

export class StoriaApiError extends Error {
  kind: StoriaApiErrorKind
  status?: number
  constructor(kind: StoriaApiErrorKind, message: string, status?: number) {
    super(message)
    this.name = 'StoriaApiError'
    this.kind = kind
    this.status = status
  }
}

export interface StoriaEpisodeListItem {
  id: string
  name: string
  updatedAt?: string
  episodeNumber?: number | null
  series?: { id: string; name: string } | null
  _count?: { panels?: number; characters?: number }
  thumbnailUrl?: string
  coverUrl?: string
  imageUrl?: string
  posterUrl?: string
  coverImageUrl?: string
}

export type StoriaEpisodeDetail = Record<string, unknown>
export interface StoriaConnectionStatus {
  connected: boolean
  baseUrl: string
  lastCheckedAt: number
  error?: string
}
export interface GetStoriaEpisodeByIdOptions {
  include?: string
  expand?: string
  debugDump?: boolean
}

const DEFAULT_STORIA_BASE_URL = 'http://localhost:3000'
const DEFAULT_TIMEOUT_MS = 12000
const DEFAULT_RETRY_COUNT = 1
const DEFAULT_EPISODE_RELATION_EXPAND = [
  'panels',
  'panelCharacters',
  'panelItems',
  'characters',
  'items',
  'episodeCharacters',
  'episodeItems',
  'series',
].join(',')
let runtimeStoriaBaseUrl: string | undefined

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

function getConfiguredBaseUrl(): string | undefined {
  if (typeof runtimeStoriaBaseUrl === 'string' && runtimeStoriaBaseUrl.trim()) {
    return runtimeStoriaBaseUrl
  }
  return undefined
}

function getBaseUrl(): string {
  const configured = getConfiguredBaseUrl()
  const baseUrl = typeof configured === 'string' && configured.trim()
    ? configured
    : DEFAULT_STORIA_BASE_URL
  return normalizeBaseUrl(baseUrl)
}

export function toAbsoluteAssetUrl(raw: string, baseUrl: string): string {
  const value = raw.trim()
  if (!value) return value
  if (/^https?:\/\//i.test(value) || value.startsWith('data:') || value.startsWith('blob:')) {
    return value
  }
  if (value.startsWith('//')) {
    try {
      const protocol = new URL(baseUrl).protocol || 'https:'
      return `${protocol}${value}`
    } catch {
      return `https:${value}`
    }
  }
  try {
    return new URL(value, `${baseUrl}/`).toString()
  } catch {
    return value
  }
}

function extractUrlFromUnknown(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractUrlFromUnknown(item)
      if (found) return found
    }
    return undefined
  }
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const keys = [
    'url',
    'src',
    'imageUrl',
    'thumbnailUrl',
    'coverUrl',
    'posterUrl',
    'coverImageUrl',
  ]
  for (const key of keys) {
    const found = extractUrlFromUnknown(record[key])
    if (found) return found
  }
  return undefined
}

function resolveEpisodeThumbnail(record: Record<string, unknown>, baseUrl: string): string | undefined {
  const candidates: unknown[] = [
    record.thumbnailUrl,
    record.coverUrl,
    record.imageUrl,
    record.posterUrl,
    record.coverImageUrl,
    record.series && typeof record.series === 'object' ? (record.series as Record<string, unknown>).coverUrl : undefined,
    record.series && typeof record.series === 'object' ? (record.series as Record<string, unknown>).thumbnailUrl : undefined,
  ]
  for (const candidate of candidates) {
    const found = extractUrlFromUnknown(candidate)
    if (found) return toAbsoluteAssetUrl(found, baseUrl)
  }
  return undefined
}

function getProxyQuery(): string {
  const params = new URLSearchParams()
  params.set('base_url', getBaseUrl())
  return params.toString()
}

export function setStoriaRuntimeBaseUrl(value?: string | null): void {
  if (typeof value === 'string' && value.trim()) {
    runtimeStoriaBaseUrl = normalizeBaseUrl(value)
  } else {
    runtimeStoriaBaseUrl = undefined
  }
}

export function getStoriaConfiguredBaseUrl(): string | undefined {
  const configured = getConfiguredBaseUrl()
  return configured ? normalizeBaseUrl(configured) : undefined
}

export function getStoriaBaseUrl(): string {
  return getBaseUrl()
}

/**
 * Returns a backend proxy URL for a Storia asset image URL.
 * Use this when displaying Storia images in Electron to bypass CORS/auth issues.
 * The backend will fetch the image using the established session and serve it.
 *
 * Falls back to the original URL for data: and blob: URLs.
 */
export function toStoriaProxyUrl(url: string, baseUrl?: string): string {
  const resolvedBase = baseUrl || getBaseUrl()
  const trimmed = url.trim()
  if (!trimmed) return trimmed
  // Data URIs and blob URLs can be used directly
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed
  // Make the URL absolute first
  const absoluteUrl = toAbsoluteAssetUrl(trimmed, resolvedBase)
  // Route through backend proxy
  const params = new URLSearchParams()
  params.set('url', absoluteUrl)
  params.set('base_url', resolvedBase)
  return `/api/storia/asset?${params.toString()}`
}

export async function getStoriaSessionStatus(): Promise<StoriaConnectionStatus> {
  const now = Date.now()
  const baseUrl = getBaseUrl()

  try {
    const response = await backendFetch(`/api/storia/session?${getProxyQuery()}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    })

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        return {
          connected: false,
          baseUrl,
          lastCheckedAt: now,
        }
      }
      return {
        connected: false,
        baseUrl,
        lastCheckedAt: now,
        error: `Session check failed (${response.status})`,
      }
    }

    const json = await response.json().catch(() => null) as { connected?: unknown } | null
    const connected = json?.connected === true
    return {
      connected,
      baseUrl,
      lastCheckedAt: now,
      error: undefined,
    }
  } catch {
    return {
      connected: false,
      baseUrl,
      lastCheckedAt: now,
      error: `Cannot reach Storia server at ${baseUrl}. Please check URL/network and try Refresh.`,
    }
  }
}

async function requestJson<T>(path: string, retriesLeft = DEFAULT_RETRY_COUNT): Promise<T> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS)
  let proxyPath = `/api/storia/episodes?${getProxyQuery()}`
  if (path.startsWith('/api/episodes/')) {
    const rawEpisodeSegment = path.replace('/api/episodes/', '')
    const [episodeIdPart, queryPart = ''] = rawEpisodeSegment.split('?')
    const query = new URLSearchParams(getProxyQuery())
    if (queryPart) {
      const extraQuery = new URLSearchParams(queryPart)
      extraQuery.forEach((value, key) => {
        query.append(key, value)
      })
    }
    proxyPath = `/api/storia/episodes/${encodeURIComponent(episodeIdPart)}?${query.toString()}`
  }

  try {
    const headers = new Headers({ Accept: 'application/json' })

    const response = await backendFetch(proxyPath, {
      method: 'GET',
      headers,
      signal: controller.signal,
    })

    if (!response.ok) {
      if ((response.status >= 500 || response.status === 429) && retriesLeft > 0) {
        return requestJson<T>(path, retriesLeft - 1)
      }
      const message = await response.text().catch(() => '')
      if (response.status === 401 || response.status === 403) {
        throw new StoriaApiError('auth', message || 'Storia authentication failed', response.status)
      }
      throw new StoriaApiError('http', message || `Storia request failed (${response.status})`, response.status)
    }

    const json = await response.json().catch(() => null)
    if (json === null || json === undefined) {
      throw new StoriaApiError('invalid_response', 'Storia response is empty or invalid JSON')
    }
    return json as T
  } catch (error) {
    if (error instanceof StoriaApiError) throw error
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new StoriaApiError('timeout', 'Storia request timed out')
    }
    if (retriesLeft > 0) {
      return requestJson<T>(path, retriesLeft - 1)
    }
    throw new StoriaApiError('network', error instanceof Error ? error.message : 'Storia network error')
  } finally {
    window.clearTimeout(timeout)
  }
}

export async function listStoriaEpisodes(): Promise<StoriaEpisodeListItem[]> {
  const baseUrl = getBaseUrl()
  const data = await requestJson<unknown>('/api/episodes')
  if (!Array.isArray(data)) {
    throw new StoriaApiError('invalid_response', 'Storia episode list response is not an array')
  }
  return data.flatMap((item) => {
    const record = (item && typeof item === 'object' ? item : null) as Record<string, unknown> | null
    if (!record) return []

    const id = typeof record.id === 'string' ? record.id.trim() : ''
    const nameValue = typeof record.name === 'string' ? record.name.trim() : ''
    if (!id) return []

    const normalizedThumbnail = resolveEpisodeThumbnail(record, baseUrl)

    return [{
      ...(record as Omit<StoriaEpisodeListItem, 'id' | 'name'>),
      id,
      name: nameValue || id,
      thumbnailUrl: normalizedThumbnail?.trim(),
    }]
  })
}

export async function hydrateStoriaEpisodeThumbnails(
  episodes: StoriaEpisodeListItem[],
  options?: { maxHydrateCount?: number },
): Promise<StoriaEpisodeListItem[]> {
  const baseUrl = getBaseUrl()
  const maxHydrateCount = options?.maxHydrateCount ?? 24
  const pending = episodes.filter((episode) => !episode.thumbnailUrl).slice(0, maxHydrateCount)
  if (pending.length === 0) return episodes

  const resolvedById = new Map<string, string>()
  await Promise.all(
    pending.map(async (episode) => {
      try {
        const detail = await requestJson<unknown>(`/api/episodes/${episode.id}`)
        if (!detail || typeof detail !== 'object') return
        const thumbnail = resolveEpisodeThumbnail(detail as Record<string, unknown>, baseUrl)
        if (thumbnail) resolvedById.set(episode.id, thumbnail)
      } catch {
        // Keep list responsive; missing detail thumbnail is non-fatal.
      }
    }),
  )

  if (resolvedById.size === 0) return episodes
  return episodes.map((episode) => {
    const resolved = resolvedById.get(episode.id)
    return resolved ? { ...episode, thumbnailUrl: resolved } : episode
  })
}

export async function getStoriaEpisodeById(
  id: string,
  options?: GetStoriaEpisodeByIdOptions,
): Promise<StoriaEpisodeDetail> {
  const query = new URLSearchParams()
  query.set('include', options?.include?.trim() || DEFAULT_EPISODE_RELATION_EXPAND)
  query.set('expand', options?.expand?.trim() || DEFAULT_EPISODE_RELATION_EXPAND)
  if (options?.debugDump) query.set('debug_dump', '1')
  const data = await requestJson<unknown>(`/api/episodes/${id}?${query.toString()}`)
  if (!data || typeof data !== 'object') {
    throw new StoriaApiError('invalid_response', 'Storia episode detail response is invalid')
  }
  return data as StoriaEpisodeDetail
}
