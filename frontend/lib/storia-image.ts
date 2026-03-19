/**
 * Utilities for resolving Storia asset image URLs through the backend proxy
 * with an absolute URL (required in Electron where there's no HTTP server to
 * resolve relative paths like `/api/storia/asset?...`).
 */
import { useEffect, useState } from 'react'
import { backendFetch, getBackendCredentials } from './backend'
import { getStoriaBaseUrl, toAbsoluteAssetUrl } from './storia-api'

let cachedBackendUrl: string | null = null

function buildStoriaAssetProxyPath(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (trimmed.startsWith('/api/')) return trimmed
  const storiaBase = getStoriaBaseUrl()
  const params = new URLSearchParams()
  params.set('url', toAbsoluteAssetUrl(trimmed, storiaBase))
  params.set('base_url', storiaBase)
  return `/api/storia/asset?${params.toString()}`
}

/** Asynchronously resolves the absolute backend URL (cached after first call). */
export async function getAbsoluteBackendUrl(): Promise<string> {
  if (cachedBackendUrl) return cachedBackendUrl
  try {
    const { url } = await getBackendCredentials()
    cachedBackendUrl = url.replace(/\/+$/, '')
    return cachedBackendUrl
  } catch {
    return ''
  }
}

/**
 * Converts a Storia asset URL to an absolute backend proxy URL.
 * Returns an empty string while the backend URL is being resolved.
 *
 * Handles two input cases:
 *  1. A relative `/api/storia/asset?...` path already created during import → just prepend backend host
 *  2. A raw Storia asset URL (http/https or relative to Storia) → build proxy URL from scratch
 */
export async function toAbsoluteStoriaProxyUrl(rawUrl: string): Promise<string> {
  if (!rawUrl) return ''
  const trimmed = rawUrl.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:') || trimmed.startsWith('file://')) return trimmed

  const backendBase = await getAbsoluteBackendUrl()
  if (!backendBase) return trimmed // fallback: use as-is

  const proxyPath = buildStoriaAssetProxyPath(trimmed)

  // Already an absolute URL pointing to our backend — use as-is
  if (trimmed.startsWith(backendBase)) return trimmed

  return `${backendBase}${proxyPath}`
}

/**
 * React hook that resolves a Storia image URL to a blob: object URL via backendFetch.
 * This is the same pattern used by Home.tsx for episode thumbnails — the only
 * reliable way to load authenticated Storia images inside Electron.
 *
 * Returns `null` while loading, then the blob: URL (or original URL on error).
 * The blob URL is revoked when the component unmounts or the rawUrl changes.
 */
export function useStoriaImageUrl(rawUrl: string | undefined | null): string | null {
  const [resolved, setResolved] = useState<string | null>(null)

  useEffect(() => {
    setResolved(null)
    if (!rawUrl) return
    const trimmed = rawUrl.trim()
    if (!trimmed) return

    // data:/blob:/file: URLs are already renderable — use directly
    if (trimmed.startsWith('data:') || trimmed.startsWith('blob:') || trimmed.startsWith('file://')) {
      setResolved(trimmed)
      return
    }

    let cancelled = false
    let objectUrl: string | null = null

    const load = async () => {
      try {
        const proxyPath = buildStoriaAssetProxyPath(trimmed)
        const response = await backendFetch(proxyPath)
        if (!response.ok) {
          if (!cancelled) setResolved(trimmed) // fallback to original
          return
        }
        const blob = await response.blob()
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setResolved(objectUrl)
      } catch {
        if (!cancelled) setResolved(trimmed) // fallback to original
      }
    }

    load()
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [rawUrl])

  return resolved
}
