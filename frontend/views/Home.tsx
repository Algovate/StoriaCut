import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Folder, MoreVertical, Trash2, Pencil, Sparkles, FileUp, CloudDownload, Loader2, ImageOff, Search, PlayCircle, ChevronLeft, ChevronRight } from 'lucide-react'
import { useProjects } from '../contexts/ProjectContext'
import { useAppSettings } from '../contexts/AppSettingsContext'
import { Button } from '../components/ui/button'
import type { Project } from '../types/project'
import { adaptEpisodeToProject } from '../lib/episode-to-project-adapter'
import { backendFetch } from '../lib/backend'
import { logger } from '../lib/logger'
import {
  getStoriaBaseUrl,
  getStoriaEpisodeById,
  hydrateStoriaEpisodeThumbnails,
  listStoriaEpisodes,
  StoriaApiError,
  type StoriaEpisodeListItem,
} from '../lib/storia-api'
import { createAssetRepository } from '../lib/asset-repository'

function formatDate(timestamp: number): string {
  const date = new Date(timestamp)
  return date.toLocaleDateString('en-US', { 
    month: 'short', 
    day: 'numeric', 
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

type ProjectAsset = Project['assets'][number]

const CONTENT_TYPE_EXTENSION: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
}

const STORIA_PAGE_SIZE = 8

function sanitizeToken(value: string, fallback: string): string {
  const safe = value.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_').slice(0, 80)
  return safe || fallback
}

function inferExtension(sourceUrl: string, contentType: string | null, assetType: ProjectAsset['type']): string {
  const normalizedContentType = contentType?.split(';')[0]?.trim().toLowerCase() || ''
  if (normalizedContentType && CONTENT_TYPE_EXTENSION[normalizedContentType]) {
    return CONTENT_TYPE_EXTENSION[normalizedContentType]
  }
  const match = sourceUrl.match(/\.([a-zA-Z0-9]{2,5})(?:$|[?#])/)
  if (match?.[1]) return match[1].toLowerCase()
  if (assetType === 'video') return 'mp4'
  if (assetType === 'audio') return 'mp3'
  return 'bin'
}

function decodeHeadText(buffer: ArrayBuffer, maxBytes = 256): string {
  try {
    const bytes = new Uint8Array(buffer.slice(0, maxBytes))
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes).trim().toLowerCase()
  } catch {
    return ''
  }
}

function joinPath(dir: string, fileName: string): string {
  const normalizedDir = dir.replace(/[\\/]+$/, '')
  const separator = window.electronAPI.platform === 'win32' ? '\\' : '/'
  return `${normalizedDir}${separator}${fileName}`
}

function toBackendAssetPath(url: string): string | null {
  const trimmed = url.trim()
  if (!trimmed || trimmed.startsWith('file://') || trimmed.startsWith('blob:') || trimmed.startsWith('data:')) return null
  if (trimmed.startsWith('/')) return trimmed
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.pathname === '/api/storia/asset') {
      return `${parsed.pathname}${parsed.search}`
    }
  } catch {
    return null
  }
  const params = new URLSearchParams()
  params.set('base_url', getStoriaBaseUrl())
  params.set('url', trimmed)
  return `/api/storia/asset?${params.toString()}`
}

async function localizeImportedMediaAssets(project: Project): Promise<Project> {
  const repository = createAssetRepository({
    getProjectAssetsPath: () => window.electronAPI.getProjectAssetsPath(),
  })
  const downloadsPath = await window.electronAPI.getDownloadsPath()
  const assets: ProjectAsset[] = [...project.assets]
  const importTimestamp = Date.now()
  const localizedBySource = new Map<string, { path: string; url: string }>()

  const localizeOne = async (
    sourceUrl: string,
    assetId: string,
    assetType: ProjectAsset['type'],
    index: number,
    suffix: string,
  ): Promise<{ path: string; url: string }> => {
    const existing = localizedBySource.get(sourceUrl)
    if (existing) return existing
    if (sourceUrl.startsWith('file://') || sourceUrl.startsWith('blob:') || sourceUrl.startsWith('data:')) {
      return { path: sourceUrl, url: sourceUrl }
    }
    const backendPath = toBackendAssetPath(sourceUrl)
    if (!backendPath) {
      throw new Error(`Unsupported media source for ${assetId}: ${sourceUrl}`)
    }
    const response = await backendFetch(backendPath)
    if (!response.ok) {
      throw new Error(`Failed to download ${assetType} asset ${assetId} (HTTP ${response.status})`)
    }
    const buffer = await response.arrayBuffer()
    if (buffer.byteLength === 0) {
      throw new Error(`Downloaded empty ${assetType} asset: ${assetId}`)
    }
    const contentType = (response.headers.get('content-type') || '').toLowerCase()
    const headText = decodeHeadText(buffer)
    const looksLikeHtmlOrErrorPayload =
      contentType.startsWith('text/html')
      || headText.startsWith('<!doctype html')
      || headText.startsWith('<html')
      || (contentType.includes('application/json') && (headText.includes('"error"') || headText.includes('"detail"')))
    if (looksLikeHtmlOrErrorPayload) {
      throw new Error(`Downloaded invalid ${assetType} payload for ${assetId} (content-type=${contentType || 'unknown'})`)
    }
    const extension = inferExtension(sourceUrl, response.headers.get('content-type'), assetType)
    const tempFileName = `storia_import_${sanitizeToken(project.id, 'project')}_${sanitizeToken(assetId, 'asset')}_${suffix}_${importTimestamp}_${index}.${extension}`
    const tempFilePath = joinPath(downloadsPath, tempFileName)
    const saved = await window.electronAPI.saveBinaryFile(tempFilePath, buffer)
    if (!saved.success || !saved.path) {
      throw new Error(saved.error || `Failed to save temp file for ${assetId}`)
    }
    const prepared = await repository.prepareIngest({
      projectId: project.id,
      type: assetType,
      path: saved.path,
      prompt: `Storia import: ${assetId}`,
      resolution: 'imported',
      origin: 'localized',
    })
    const localized = { path: prepared.path, url: prepared.url }
    localizedBySource.set(sourceUrl, localized)
    return localized
  }

  for (let index = 0; index < assets.length; index += 1) {
    const asset = assets[index]
    if (asset.type !== 'video' && asset.type !== 'audio' && asset.type !== 'image') continue
    const sourceUrl = (asset.url || asset.path || '').trim()
    if (!sourceUrl) {
      continue
    }
    const copied = await localizeOne(sourceUrl, asset.id, asset.type, index, 'asset')
    let localizedThumbnail = asset.thumbnail
    if (asset.thumbnail?.trim()) {
      const thumbSource = asset.thumbnail.trim()
      if (!thumbSource.startsWith('file://') && !thumbSource.startsWith('blob:') && !thumbSource.startsWith('data:')) {
        const thumbCopied = await localizeOne(thumbSource, `${asset.id}-thumb`, 'image', index, 'thumb')
        localizedThumbnail = thumbCopied.url
      }
    }
    assets[index] = {
      ...asset,
      path: copied.path,
      url: copied.url,
      thumbnail: localizedThumbnail,
    }
  }
  return { ...project, assets }
}

function ProjectCard({ project, onOpen, onDelete, onRename }: {
  project: Project
  onOpen: () => void
  onDelete: () => void
  onRename: () => void
}) {
  const [showMenu, setShowMenu] = useState(false)
  const [imgError, setImgError] = useState(false)
  const importedFrom = project.storyPack?.source?.metadata?.importedFrom
  const isStoriaLinked =
    importedFrom === 'storia-api'
    || (typeof project.storyPack?.source?.episodeId === 'string' && project.storyPack.source.episodeId.trim().length > 0)
  
  // Get thumbnail: use stored thumbnail, or first asset's URL as fallback
  const thumbnailUrl = project.thumbnail || (project.assets.length > 0 ? project.assets[0].url : null)
  // For videos, try to find the first image asset for a better thumbnail
  const bestThumbnail = project.assets.find(a => a.type === 'image')?.url || thumbnailUrl
  
  return (
    <div 
      className="group relative overflow-hidden rounded-2xl border border-zinc-800/80 bg-gradient-to-b from-zinc-900 to-zinc-950/90 transition-all duration-300 hover:-translate-y-0.5 hover:border-blue-500/40 hover:shadow-[0_16px_40px_-20px_rgba(59,130,246,0.6)] cursor-pointer"
      onClick={onOpen}
    >
      {/* Thumbnail */}
      <div className="relative aspect-video overflow-hidden bg-zinc-900">
        {bestThumbnail && !imgError ? (
          project.assets.find(a => a.type === 'video' && a.url === bestThumbnail) ? (
            <video 
              src={bestThumbnail} 
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" 
              muted 
              preload="metadata"
              onError={() => setImgError(true)}
            />
          ) : (
            <img 
              src={bestThumbnail} 
              alt={project.name} 
              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" 
              onError={() => setImgError(true)}
            />
          )
        ) : (
          <Folder className="h-12 w-12 text-zinc-600/90" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
        <div className="absolute left-3 top-3 rounded-full border border-white/15 bg-black/35 px-2.5 py-1 text-[11px] text-zinc-200 backdrop-blur">
          {project.assets.length} assets
        </div>
      </div>
      
      {/* Info */}
      <div className="p-4">
        <div className="mb-1 flex items-center justify-between gap-2">
          <h3 className="truncate text-sm font-semibold text-white">{project.name}</h3>
          <span
            className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
              isStoriaLinked
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : 'border-zinc-700 bg-zinc-900 text-zinc-400'
            }`}
          >
            {isStoriaLinked ? 'Storia Linked' : 'No Storia Link'}
          </span>
        </div>
        <p className="mt-1 text-xs text-zinc-400">{formatDate(project.updatedAt)}</p>
      </div>
      
      {/* Menu button */}
      <button
        onClick={(e) => {
          e.stopPropagation()
          setShowMenu(!showMenu)
        }}
        className="absolute right-3 top-3 rounded-full border border-white/15 bg-black/45 p-1.5 opacity-0 transition-opacity hover:bg-black/70 group-hover:opacity-100"
      >
        <MoreVertical className="h-4 w-4 text-white" />
      </button>
      
      {/* Dropdown menu */}
      {showMenu && (
        <div 
          className="absolute right-3 top-12 z-10 min-w-[120px] rounded-lg border border-zinc-700 bg-zinc-900 py-1 shadow-lg"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => { onRename(); setShowMenu(false) }}
            className="w-full px-3 py-2 text-left text-sm text-zinc-300 hover:bg-zinc-700 flex items-center gap-2"
          >
            <Pencil className="h-4 w-4" />
            Rename
          </button>
          <button
            onClick={() => { onDelete(); setShowMenu(false) }}
            className="w-full px-3 py-2 text-left text-sm text-red-400 hover:bg-zinc-700 flex items-center gap-2"
          >
            <Trash2 className="h-4 w-4" />
            Delete
          </button>
        </div>
      )}
    </div>
  )
}

export function Home() {
  const { projects, createProject, importProject, deleteProject, renameProject, openProject, openPlayground, notifyGlobal } = useProjects()
  const { refreshStoriaStatus, storiaConnection, isStoriaStatusLoading } = useAppSettings()
  const [isCreating, setIsCreating] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [newProjectName, setNewProjectName] = useState('')
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const episodeFileInputRef = useRef<HTMLInputElement | null>(null)
  const [showStoriaImport, setShowStoriaImport] = useState(false)
  const [storiaEpisodes, setStoriaEpisodes] = useState<StoriaEpisodeListItem[]>([])
  const [storiaSelectedEpisodeId, setStoriaSelectedEpisodeId] = useState<string>('')
  const [isStoriaLoading, setIsStoriaLoading] = useState(false)
  const [isStoriaImporting, setIsStoriaImporting] = useState(false)
  const [storiaSearchQuery, setStoriaSearchQuery] = useState('')
  const [storiaPage, setStoriaPage] = useState(1)
  const [storiaError, setStoriaError] = useState<string | null>(null)
  const [isStoriaAuthError, setIsStoriaAuthError] = useState(false)
  const [storiaBrokenThumbIds, setStoriaBrokenThumbIds] = useState<Record<string, true>>({})
  const [storiaThumbObjectUrls, setStoriaThumbObjectUrls] = useState<Record<string, string>>({})
  const storiaEpisodeLoadSeqRef = useRef(0)

  const clearStoriaThumbObjectUrls = () => {
    setStoriaThumbObjectUrls((current) => {
      Object.values(current).forEach((url) => URL.revokeObjectURL(url))
      return {}
    })
  }

  useEffect(() => {
    return () => {
      setStoriaThumbObjectUrls((current) => {
        Object.values(current).forEach((url) => URL.revokeObjectURL(url))
        return {}
      })
    }
  }, [])

  const hydrateThumbnailRenderUrls = async (episodes: StoriaEpisodeListItem[], requestSeq: number) => {
    const baseUrl = getStoriaBaseUrl()
    const entries = await Promise.all(
      episodes.map(async (episode) => {
        const thumbnail = episode.thumbnailUrl?.trim()
        if (!thumbnail) return null
        if (thumbnail.startsWith('data:') || thumbnail.startsWith('blob:')) {
          return [episode.id, thumbnail] as const
        }
        try {
          const params = new URLSearchParams()
          params.set('base_url', baseUrl)
          params.set('url', thumbnail)
          const response = await backendFetch(`/api/storia/asset?${params.toString()}`)
          // Fallback to direct URL when proxy fetch is not available for this asset.
          if (!response.ok) return [episode.id, thumbnail] as const
          const blob = await response.blob()
          return [episode.id, URL.createObjectURL(blob)] as const
        } catch {
          return [episode.id, thumbnail] as const
        }
      }),
    )

    if (storiaEpisodeLoadSeqRef.current !== requestSeq) {
      entries.forEach((entry) => {
        if (entry && entry[1].startsWith('blob:')) URL.revokeObjectURL(entry[1])
      })
      return
    }

    setStoriaThumbObjectUrls((previous) => {
      Object.values(previous).forEach((url) => {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url)
      })
      const next: Record<string, string> = {}
      entries.forEach((entry) => {
        if (entry) next[entry[0]] = entry[1]
      })
      return next
    })
  }

  const handleCreateProject = () => {
    if (newProjectName.trim()) {
      const project = createProject(newProjectName.trim())
      setNewProjectName('')
      setIsCreating(false)
      openProject(project.id)
    }
  }
  
  const handleRenameProject = (id: string, currentName: string) => {
    setRenamingId(id)
    setRenameValue(currentName)
  }
  
  const submitRename = () => {
    if (renamingId && renameValue.trim()) {
      renameProject(renamingId, renameValue.trim())
    }
    setRenamingId(null)
    setRenameValue('')
  }

  const handleImportEpisode = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    try {
      const content = await file.text()
      const parsed = JSON.parse(content)
      const adapted = adaptEpisodeToProject(parsed)
      const project: Project = adapted.storyPack?.source
        ? {
          ...adapted,
          storyPack: {
            ...adapted.storyPack,
            source: {
              ...adapted.storyPack.source,
              metadata: {
                ...(adapted.storyPack.source.metadata || {}),
                importedFrom: 'episode-json',
              },
            },
          },
        }
        : adapted
      const imported = importProject(project)
      openProject(imported.id)
    } catch (error) {
      console.error('Failed to import episode JSON:', error)
      alert('Failed to import Episode JSON. Please check file format.')
    } finally {
      e.target.value = ''
    }
  }

  const makeImportedProjectName = (episodeName: string): string => {
  const stamp = new Date().toLocaleString('sv-SE').replace(/ /g, '_').replace(/:/g, '-')
    return `${episodeName} (Imported ${stamp})`
  }

  const formatStoriaError = (error: unknown): string => {
    if (error instanceof StoriaApiError) {
      if (error.kind === 'auth') return 'Storia auth failed (401/403). Configure Storia token in Settings, then Refresh.'
      if (error.kind === 'timeout') return 'Storia request timed out. Please retry.'
      if (error.kind === 'network') return 'Cannot reach Storia API. Check Storia base URL in Settings > General > Storia Connection.'
      if (error.kind === 'invalid_response') return 'Storia response format is invalid.'
      return `Storia API request failed${error.status ? ` (${error.status})` : ''}.`
    }
    return error instanceof Error ? error.message : 'Unknown Storia import error.'
  }

  const loadStoriaEpisodes = async () => {
    const requestSeq = ++storiaEpisodeLoadSeqRef.current
    setIsStoriaLoading(true)
    setStoriaError(null)
    setIsStoriaAuthError(false)
    setStoriaBrokenThumbIds({})
    clearStoriaThumbObjectUrls()
    try {
      const status = await refreshStoriaStatus()
      if (!status.connected) {
        setStoriaEpisodes([])
        setStoriaSelectedEpisodeId('')
        setStoriaError(status.error || 'Storia token missing or invalid.')
        setIsStoriaAuthError(true)
        return
      }
      const episodes = await listStoriaEpisodes()
      setStoriaEpisodes(episodes)
      setStoriaPage(1)
      setStoriaSelectedEpisodeId((current) => {
        if (current && episodes.some((episode) => episode.id === current)) return current
        return episodes[0]?.id || ''
      })
      void hydrateThumbnailRenderUrls(episodes, requestSeq)
      void hydrateStoriaEpisodeThumbnails(episodes).then((hydrated) => {
        if (storiaEpisodeLoadSeqRef.current !== requestSeq) return
        setStoriaEpisodes((current) => {
          const resolved = new Map(hydrated.map((episode) => [episode.id, episode.thumbnailUrl]))
          return current.map((episode) => {
            const thumbnailUrl = resolved.get(episode.id)
            return thumbnailUrl && thumbnailUrl !== episode.thumbnailUrl
              ? { ...episode, thumbnailUrl }
              : episode
          })
        })
        void hydrateThumbnailRenderUrls(hydrated, requestSeq)
      })
    } catch (error) {
      const message = formatStoriaError(error)
      setStoriaError(message)
      setIsStoriaAuthError(error instanceof StoriaApiError && error.kind === 'auth')
      logger.error(`[StoriaImport] Failed to list episodes: ${message}`)
    } finally {
      setIsStoriaLoading(false)
    }
  }

  const openStoriaImportModal = async () => {
    setShowStoriaImport(true)
    setStoriaSearchQuery('')
    setStoriaPage(1)
    await loadStoriaEpisodes()
  }

  const handleImportFromStoria = async () => {
    if (!storiaSelectedEpisodeId) return
    if (!isSelectedEpisodeExisting) {
      setStoriaError('Selected episode is no longer available. Please refresh and select again.')
      setIsStoriaAuthError(false)
      return
    }
    if (!isSelectedEpisodeVisible) {
      setStoriaError('Selected episode is not on the current page. Navigate to its page and select it again.')
      setIsStoriaAuthError(false)
      return
    }
    setIsStoriaImporting(true)
    setStoriaError(null)
    setIsStoriaAuthError(false)
    try {
      const payload = await getStoriaEpisodeById(storiaSelectedEpisodeId, {
        debugDump: import.meta.env.DEV,
      })
      const importedProject = adaptEpisodeToProject(payload)
      const localizedProject = await localizeImportedMediaAssets(importedProject)
      const episodeName = typeof payload.name === 'string' && payload.name.trim()
        ? payload.name
        : localizedProject.name
      localizedProject.name = makeImportedProjectName(episodeName)
      const saved = importProject(localizedProject)
      openProject(saved.id)
      setShowStoriaImport(false)
      setStoriaEpisodes([])
      setStoriaSelectedEpisodeId('')
      notifyGlobal('success', `Imported episode from Storia successfully.`)
    } catch (error) {
      const message = formatStoriaError(error)
      setStoriaError(message)
      setIsStoriaAuthError(error instanceof StoriaApiError && error.kind === 'auth')
      logger.error(`[StoriaImport] Failed to import episode ${storiaSelectedEpisodeId}: ${message}`)
    } finally {
      setIsStoriaImporting(false)
    }
  }

  const filteredStoriaEpisodes = useMemo(() => {
    const keyword = storiaSearchQuery.trim().toLowerCase()
    if (!keyword) return storiaEpisodes
    return storiaEpisodes.filter((episode) => {
      const name = (episode.name || '').toLowerCase()
      const id = episode.id.toLowerCase()
      const series = (episode.series?.name || '').toLowerCase()
      return name.includes(keyword) || id.includes(keyword) || series.includes(keyword)
    })
  }, [storiaEpisodes, storiaSearchQuery])

  const storiaTotalPages = useMemo(
    () => Math.max(1, Math.ceil(filteredStoriaEpisodes.length / STORIA_PAGE_SIZE)),
    [filteredStoriaEpisodes.length],
  )

  useEffect(() => {
    setStoriaPage((current) => Math.min(current, storiaTotalPages))
  }, [storiaTotalPages])

  const storiaPagedEpisodes = useMemo(() => {
    const start = (storiaPage - 1) * STORIA_PAGE_SIZE
    return filteredStoriaEpisodes.slice(start, start + STORIA_PAGE_SIZE)
  }, [filteredStoriaEpisodes, storiaPage])

  const isSelectedEpisodeExisting = useMemo(
    () => Boolean(storiaSelectedEpisodeId) && storiaEpisodes.some((episode) => episode.id === storiaSelectedEpisodeId),
    [storiaEpisodes, storiaSelectedEpisodeId],
  )

  const isSelectedEpisodeVisible = useMemo(
    () => Boolean(storiaSelectedEpisodeId) && storiaPagedEpisodes.some((episode) => episode.id === storiaSelectedEpisodeId),
    [storiaPagedEpisodes, storiaSelectedEpisodeId],
  )

  const filteredProjects = useMemo(() => {
    const keyword = searchQuery.trim().toLowerCase()
    if (!keyword) return projects
    return projects.filter((project) => project.name.toLowerCase().includes(keyword))
  }, [projects, searchQuery])
  
  return (
    <div className="h-screen overflow-hidden bg-app-bg text-white">
      <div className="relative h-full overflow-auto">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[340px] bg-[radial-gradient(ellipse_at_top,rgba(37,99,235,0.38),transparent_58%),radial-gradient(circle_at_18%_24%,rgba(59,130,246,0.24),transparent_38%)]" />
        <main className="relative z-10 flex h-full w-full flex-col gap-6 px-4 pb-10 pt-5 sm:px-6 lg:px-8 2xl:px-10">
          <section className="rounded-3xl border border-blue-400/25 bg-gradient-to-br from-blue-500/20 via-zinc-900/90 to-zinc-950 p-5 shadow-[0_30px_80px_-45px_rgba(29,78,216,0.95)] sm:p-7">
            <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/25 px-3 py-1 text-xs text-zinc-200">
                  <Sparkles className="h-3.5 w-3.5" />
                  StoriaCut
                </div>
                <h1 className="mt-4 text-3xl font-semibold tracking-tight text-white sm:text-4xl">
                  Build cinematic videos faster
                </h1>
                <p className="mt-2 max-w-2xl text-sm text-zinc-200/85 sm:text-base">
                  Manage all projects in one place, jump into Playground, and import episodes from Storia with local media localization.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-3 self-start rounded-2xl border border-white/10 bg-black/25 p-3 backdrop-blur">
                <div className="rounded-xl border border-white/10 bg-black/25 px-4 py-3">
                  <div className="text-[11px] uppercase tracking-wide text-zinc-400">Projects</div>
                  <div className="mt-1 text-2xl font-semibold text-white">{projects.length}</div>
                </div>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap gap-2.5">
              <Button onClick={() => setIsCreating(true)} className="bg-blue-600 hover:bg-blue-500">
                <Plus className="mr-2 h-4 w-4" />
                New Project
              </Button>
              <Button variant="outline" onClick={openPlayground} className="border-zinc-600 bg-zinc-900/60 text-zinc-100 hover:bg-zinc-800">
                <PlayCircle className="mr-2 h-4 w-4" />
                Open Playground
              </Button>
              <Button
                variant="outline"
                onClick={openStoriaImportModal}
                disabled={!storiaConnection.connected || isStoriaStatusLoading}
                title={storiaConnection.connected ? 'Import from Storia' : 'Storia is not connected'}
                className="border-zinc-600 bg-zinc-900/60 text-zinc-100 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:border-zinc-800 disabled:text-zinc-500"
              >
                <CloudDownload className="mr-2 h-4 w-4" />
                Import from Storia
              </Button>
              <Button variant="outline" onClick={() => episodeFileInputRef.current?.click()} className="border-zinc-600 bg-zinc-900/60 text-zinc-100 hover:bg-zinc-800">
                <FileUp className="mr-2 h-4 w-4" />
                Import Episode JSON
              </Button>
              <input
                ref={episodeFileInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={handleImportEpisode}
              />
            </div>
          </section>

          <section className="rounded-2xl border border-zinc-800 bg-zinc-950/85 p-4 sm:p-5">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div>
                <h2 className="text-lg font-semibold text-white">Projects</h2>
                <p className="mt-1 text-xs text-zinc-400">
                  {filteredProjects.length} of {projects.length} visible
                </p>
              </div>
              <label className="relative w-full md:w-72">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                <input
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search projects..."
                  className="h-10 w-full rounded-xl border border-zinc-700 bg-zinc-900/85 pl-9 pr-3 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none transition-colors focus:border-blue-500/70"
                />
              </label>
            </div>

            {projects.length === 0 ? (
              <div className="py-16 text-center">
                <Folder className="mx-auto mb-4 h-14 w-14 text-zinc-700" />
                <h3 className="text-lg font-medium text-zinc-300">No projects yet</h3>
                <p className="mt-1 text-sm text-zinc-500">Create your first project to get started</p>
                <Button onClick={() => setIsCreating(true)} className="mt-5 bg-blue-600 hover:bg-blue-500">
                  <Plus className="mr-2 h-4 w-4" />
                  Create Project
                </Button>
              </div>
            ) : filteredProjects.length === 0 ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900/70 py-10 text-sm text-zinc-400">
                <Search className="h-4 w-4" />
                No project matches "{searchQuery.trim()}".
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                {filteredProjects.map((project) => (
                  <ProjectCard
                    key={project.id}
                    project={project}
                    onOpen={() => openProject(project.id)}
                    onDelete={() => {
                      if (confirm(`Delete "${project.name}"?`)) {
                        deleteProject(project.id)
                      }
                    }}
                    onRename={() => handleRenameProject(project.id, project.name)}
                  />
                ))}
              </div>
            )}
          </section>

        </main>
      </div>
      
      {/* Create Project Modal */}
      {isCreating && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50">
          <div className="bg-zinc-900 rounded-xl p-6 w-full max-w-md border border-zinc-800">
            <h2 className="text-xl font-semibold text-white mb-4">Create New Project</h2>
            <input
              type="text"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              placeholder="Project name"
              className="w-full px-4 py-3 rounded-lg bg-zinc-800 border border-zinc-700 text-white placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
              autoFocus
              onKeyDown={(e) => e.key === 'Enter' && handleCreateProject()}
            />
            <div className="flex gap-3 mt-6">
              <Button
                variant="outline"
                onClick={() => { setIsCreating(false); setNewProjectName('') }}
                className="flex-1 border-zinc-700"
              >
                Cancel
              </Button>
              <Button
                onClick={handleCreateProject}
                disabled={!newProjectName.trim()}
                className="flex-1 bg-blue-600 hover:bg-blue-500"
              >
                Create
              </Button>
            </div>
          </div>
        </div>
      )}
      
      {/* Rename Modal */}
      {renamingId && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50">
          <div className="bg-zinc-900 rounded-xl p-6 w-full max-w-md border border-zinc-800">
            <h2 className="text-xl font-semibold text-white mb-4">Rename Project</h2>
            <input
              type="text"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              placeholder="Project name"
              className="w-full px-4 py-3 rounded-lg bg-zinc-800 border border-zinc-700 text-white placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
              autoFocus
              onKeyDown={(e) => e.key === 'Enter' && submitRename()}
            />
            <div className="flex gap-3 mt-6">
              <Button
                variant="outline"
                onClick={() => { setRenamingId(null); setRenameValue('') }}
                className="flex-1 border-zinc-700"
              >
                Cancel
              </Button>
              <Button
                onClick={submitRename}
                disabled={!renameValue.trim()}
                className="flex-1 bg-blue-600 hover:bg-blue-500"
              >
                Save
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Import from Storia Modal */}
      {showStoriaImport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6">
          <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl">
            <div className="border-b border-zinc-800 px-6 py-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-semibold text-white">Import Episode from Storia</h2>
                  <p className="mt-1 text-sm text-zinc-400">
                    Select one episode and import it as a new project.
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-full border border-zinc-700 bg-zinc-800/70 px-2.5 py-1 text-zinc-300">
                      Base URL: {getStoriaBaseUrl()}
                    </span>
                    <span className={`rounded-full border px-2.5 py-1 ${
                      isStoriaStatusLoading
                        ? 'border-zinc-700 bg-zinc-800/70 text-zinc-300'
                        : storiaConnection.connected
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                          : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    }`}>
                      Connection: {isStoriaStatusLoading ? 'Checking...' : storiaConnection.connected ? 'Connected' : 'Disconnected'}
                    </span>
                    <span className="rounded-full border border-zinc-700 bg-zinc-800/70 px-2.5 py-1 text-zinc-300">
                      Episodes: {storiaEpisodes.length}
                    </span>
                  </div>
                </div>
                <Button
                  variant="outline"
                  className="border-zinc-700"
                  onClick={loadStoriaEpisodes}
                  disabled={isStoriaLoading || isStoriaImporting}
                >
                  {isStoriaLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Refresh'}
                </Button>
              </div>
            </div>

            <div className="border-b border-zinc-800 px-6 py-3">
              <label className="relative block">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                <input
                  value={storiaSearchQuery}
                  onChange={(e) => {
                    setStoriaSearchQuery(e.target.value)
                    setStoriaPage(1)
                  }}
                  placeholder="Search by episode name, id, or series..."
                  className="h-10 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-9 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-blue-500/70"
                />
              </label>
            </div>

            <div className="px-6 py-4">
              <div className="flex flex-col gap-3">
                <div className="h-[min(52vh,520px)] overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/60">
                {isStoriaLoading ? (
                  <div className="p-8 text-center text-zinc-400">
                    <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />
                    Loading episodes...
                  </div>
                ) : filteredStoriaEpisodes.length === 0 ? (
                  <div className="p-6 text-sm text-zinc-400">
                    {storiaEpisodes.length === 0 ? 'No episodes returned from Storia API.' : 'No episodes match your search.'}
                  </div>
                ) : (
                  <div className="h-full space-y-2 overflow-y-scroll p-3 [scrollbar-gutter:stable]" style={{ scrollbarWidth: 'thin' }}>
                      {storiaPagedEpisodes.map((episode) => (
                        <label
                          key={episode.id}
                          className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${
                            storiaSelectedEpisodeId === episode.id
                              ? 'border-blue-500/80 bg-blue-500/10'
                              : 'border-zinc-800 hover:bg-zinc-800/60'
                          }`}
                        >
                          <input
                            type="radio"
                            name="storiaEpisode"
                            checked={storiaSelectedEpisodeId === episode.id}
                            onChange={() => setStoriaSelectedEpisodeId(episode.id)}
                            className="mt-1 accent-blue-500"
                          />
                          <div className="aspect-video w-28 flex-shrink-0 overflow-hidden rounded-md border border-zinc-700 bg-zinc-900">
                            {storiaThumbObjectUrls[episode.id] && !storiaBrokenThumbIds[episode.id] ? (
                              <img
                                src={storiaThumbObjectUrls[episode.id]}
                                alt={episode.name || episode.id}
                                className="h-full w-full object-cover"
                                loading="lazy"
                                onError={() => {
                                  setStoriaBrokenThumbIds((prev) => ({ ...prev, [episode.id]: true }))
                                }}
                              />
                            ) : (
                              <div className="flex h-full w-full flex-col items-center justify-center text-zinc-500">
                                <ImageOff className="mb-1 h-4 w-4" />
                                <span className="text-[10px]">No preview</span>
                              </div>
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-base font-medium text-white">
                              {episode.name || episode.id}
                            </div>
                            <div className="mt-1 text-xs text-zinc-400">
                              id: {episode.id}
                              {typeof episode.episodeNumber === 'number' ? ` · EP${episode.episodeNumber}` : ''}
                              {episode.series?.name ? ` · ${episode.series.name}` : ''}
                            </div>
                          </div>
                        </label>
                      ))}
                  </div>
                )}
              </div>
                {filteredStoriaEpisodes.length > 0 && (
                  <div className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950/80 px-3 py-2 text-xs text-zinc-400">
                    <span>
                      Page {storiaPage} / {storiaTotalPages} · {filteredStoriaEpisodes.length} results
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 border-zinc-700 px-2"
                        onClick={() => setStoriaPage((p) => Math.max(1, p - 1))}
                        disabled={storiaPage <= 1}
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 border-zinc-700 px-2"
                        onClick={() => setStoriaPage((p) => Math.min(storiaTotalPages, p + 1))}
                        disabled={storiaPage >= storiaTotalPages}
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {storiaError && (
              <div className="mx-6 mb-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
                {storiaError}
                {isStoriaAuthError && (
                  <div className="mt-2">
                    <p className="text-xs text-zinc-500 mt-2">
                      Configure Storia token in Settings, then click Refresh.
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="relative z-10 flex gap-3 border-t border-zinc-800 bg-zinc-900 px-6 py-4">
              <Button
                variant="outline"
                onClick={() => {
                  if (isStoriaImporting) return
                  setShowStoriaImport(false)
                  setStoriaError(null)
                }}
                className="flex-1 border-zinc-700"
              >
                Cancel
              </Button>
              <Button
                onClick={handleImportFromStoria}
                disabled={!isSelectedEpisodeVisible || !isSelectedEpisodeExisting || isStoriaLoading || isStoriaImporting}
                className="flex-1 bg-blue-600 hover:bg-blue-500"
              >
                {isStoriaImporting ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Importing...
                  </span>
                ) : 'Import as New Project'}
              </Button>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}
