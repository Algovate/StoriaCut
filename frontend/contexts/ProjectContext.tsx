import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react'
import type { Project, Asset, AssetTake, ViewType, ProjectTab, Timeline, StoryPack, ResourceLibraryEntry, TimelineClip, PromptProfile } from '../types/project'
import { createDefaultTimeline } from '../types/project'
import { logger } from '../lib/logger'
import { createDefaultPromptProfile, normalizePromptProfile } from '../lib/prompt-profile'
import { getStoriaBaseUrl } from '../lib/storia-api'
import { normalizeCharacterMetadata } from '../lib/character-forms'
import {
  createAssetRepository,
  resolveClipAsset as resolveClipAssetFromRepository,
  type IngestAssetInput,
  type IngestPreparedAsset,
} from '../lib/asset-repository'

interface ProjectContextType {
  // Navigation
  currentView: ViewType
  setCurrentView: (view: ViewType) => void
  currentProjectId: string | null
  setCurrentProjectId: (id: string | null) => void
  currentTab: ProjectTab
  setCurrentTab: (tab: ProjectTab) => void
  
  // Projects
  projects: Project[]
  currentProject: Project | null
  createProject: (name: string) => Project
  importProject: (project: Project) => Project
  deleteProject: (id: string) => void
  renameProject: (id: string, name: string) => void
  updateStoryPack: (projectId: string, updater: (storyPack: StoryPack) => StoryPack) => void
  addStoryCharacter: (projectId: string, input: { name: string; description?: string; tags?: string[] }) => ResourceLibraryEntry
  updateStoryCharacter: (
    projectId: string,
    characterId: string,
    updates: { name?: string; description?: string; tags?: string[] },
  ) => void
  removeStoryCharacter: (projectId: string, characterId: string) => void
  updateProjectPromptProfile: (
    projectId: string,
    updater: PromptProfile | ((prev: PromptProfile) => PromptProfile),
  ) => void
  
  // Assets
  ingestAsset: (input: IngestAssetInput) => Promise<Asset | null>
  localizeAssetSource: (input: IngestAssetInput) => Promise<IngestPreparedAsset>
  appendTake: (projectId: string, assetId: string, take: AssetTake) => void
  setActiveTake: (projectId: string, assetId: string, takeIndex: number) => void
  updateAssetMeta: (projectId: string, assetId: string, updates: Partial<Asset>) => void
  resolveAsset: (projectId: string, assetId: string) => Asset | null
  resolveClipAsset: (projectId: string, clip: TimelineClip) => { asset: Asset; path: string; url: string } | null
  replaceAssets: (projectId: string, assets: Asset[]) => void
  deleteAsset: (projectId: string, assetId: string) => void
  addTakeToAsset: (projectId: string, assetId: string, take: AssetTake) => void
  deleteTakeFromAsset: (projectId: string, assetId: string, takeIndex: number) => void
  setAssetActiveTake: (projectId: string, assetId: string, takeIndex: number) => void
  toggleFavorite: (projectId: string, assetId: string) => void
  
  // Timelines
  addTimeline: (projectId: string, name?: string) => Timeline
  deleteTimeline: (projectId: string, timelineId: string) => void
  renameTimeline: (projectId: string, timelineId: string, name: string) => void
  duplicateTimeline: (projectId: string, timelineId: string) => Timeline | null
  setActiveTimeline: (projectId: string, timelineId: string) => void
  updateTimeline: (projectId: string, timelineId: string, updates: Partial<Pick<Timeline, 'tracks' | 'clips' | 'subtitles'>>) => void
  getActiveTimeline: (projectId: string) => Timeline | null
  
  // Navigation helpers
  openProject: (id: string) => void
  goHome: () => void
  openPlayground: () => void
  
  // Cross-view communication (editor → gen space)
  genSpaceIntent: GenSpaceIntent | null
  setGenSpaceIntent: (intent: GenSpaceIntent | null) => void
  pendingRetakeUpdate: PendingRetakeUpdate | null
  setPendingRetakeUpdate: (update: PendingRetakeUpdate | null) => void
  pendingEditorPanelFocus: PendingEditorPanelFocus | null
  setPendingEditorPanelFocus: (focus: PendingEditorPanelFocus | null) => void
  requestEditorPanelFocus: (panelId: string) => void
  genSpaceSelectedCharacterId: string | null
  setGenSpaceSelectedCharacterId: (characterId: string | null) => void
  genSpaceSelectedCharacterFormId: string | null
  setGenSpaceSelectedCharacterFormId: (formId: string | null) => void
  globalNotice: GlobalNotice | null
  notifyGlobal: (type: GlobalNotice['type'], text: string, timeoutMs?: number) => void
  clearGlobalNotice: () => void
}

export interface GenSpaceRetakeSource {
  videoUrl: string
  videoPath: string
  clipId?: string
  assetId?: string
  linkedClipIds?: string[]
  duration?: number
}

export interface PendingRetakeUpdate {
  assetId: string
  clipIds: string[]
  newTakeIndex: number
}

export interface PendingEditorPanelFocus {
  panelId: string
  requestId: number
}

export interface GenSpaceIntent {
  type: 'edit-image' | 'edit-video' | 'audio-to-video' | 'retake' | 'panel'
  sourceAssetId?: string
  sourceClipId?: string
  sourcePanelId?: string
  frameTime?: number
  mode?: 'image' | 'video' | 'retake' | 'panel'
  imageUrl?: string
  audioUrl?: string
  retakeSource?: GenSpaceRetakeSource
}

export interface GlobalNotice {
  id: string
  type: 'success' | 'info' | 'error'
  text: string
}

const ProjectContext = createContext<ProjectContextType | null>(null)

const STORAGE_KEY = 'ltx-projects'

// Migrate old projects that don't have timelines
function createDefaultStoryPack(): StoryPack {
  return {
    stage: 'draft',
    scenes: [],
    panels: [],
    resourceLibrary: {
      characters: [],
      locations: [],
      items: [],
    },
  }
}

function pickFirstNonEmpty(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value !== 'string') continue
    const trimmed = value.trim()
    if (trimmed) return trimmed
  }
  return undefined
}

type SemanticMigrationRule = {
  targetKey: string
  sourceKeys: string[]
}

const PANEL_SEMANTIC_MIGRATION_RULES: SemanticMigrationRule[] = [
  { targetKey: 'panelSizeText', sourceKeys: ['panelSizeText', 'cameraType'] },
  { targetKey: 'panelAngleText', sourceKeys: ['panelAngleText', 'cameraAngle'] },
  { targetKey: 'emotionText', sourceKeys: ['emotionText', 'emotion'] },
  { targetKey: 'atmosphereText', sourceKeys: ['atmosphereText'] },
]

const STORY_META_SEMANTIC_MIGRATION_RULES: SemanticMigrationRule[] = [
  { targetKey: 'panelSizeText', sourceKeys: ['panelSizeText', 'cameraType', 'panelSize', 'panel_size'] },
  { targetKey: 'panelAngleText', sourceKeys: ['panelAngleText', 'cameraAngle', 'panelAngle', 'panel_angle'] },
  { targetKey: 'emotionText', sourceKeys: ['emotionText', 'emotion'] },
  { targetKey: 'atmosphereText', sourceKeys: ['atmosphereText', 'atmosphere', 'ambience'] },
]

function applySemanticFieldMigration(
  source: Record<string, unknown>,
  rules: SemanticMigrationRule[],
): Record<string, unknown> {
  const migrated = { ...source }
  for (const rule of rules) {
    migrated[rule.targetKey] = pickFirstNonEmpty(...rule.sourceKeys.map((key) => source[key]))
  }
  return migrated
}

function migrateStoryPanelSemantics(project: Project): Project {
  const storyPack = project.storyPack || createDefaultStoryPack()
  const migratedPanels = storyPack.panels.map((panel) => {
    const migrated = applySemanticFieldMigration(panel as unknown as Record<string, unknown>, PANEL_SEMANTIC_MIGRATION_RULES)
    return migrated as unknown as typeof panel
  })

  const migratedTimelines = (project.timelines || []).map((timeline) => ({
    ...timeline,
    clips: (timeline.clips || []).map((clip) => {
      if (!clip.storyMeta) return clip
      return {
        ...clip,
        storyMeta: applySemanticFieldMigration(
          clip.storyMeta as unknown as Record<string, unknown>,
          STORY_META_SEMANTIC_MIGRATION_RULES,
        ) as typeof clip.storyMeta,
      }
    }),
  }))

  return {
    ...project,
    storyPack: {
      ...storyPack,
      panels: migratedPanels,
    },
    timelines: migratedTimelines,
  }
}

function migrateCharacterForms(project: Project): Project {
  const storyPack = project.storyPack || createDefaultStoryPack()
  let changed = false
  const migratedCharacters = storyPack.resourceLibrary.characters.map((entry) => {
    const normalized = normalizeCharacterMetadata((entry.metadata || {}) as Record<string, unknown>)
    const before = JSON.stringify(entry.metadata || {})
    const after = JSON.stringify(normalized)
    if (before !== after) {
      changed = true
      return { ...entry, metadata: normalized }
    }
    return entry
  })

  if (!changed) return project
  return {
    ...project,
    storyPack: {
      ...storyPack,
      resourceLibrary: {
        ...storyPack.resourceLibrary,
        characters: migratedCharacters,
      },
    },
  }
}

function migrateProject(project: Project): Project {
  const defaultTimeline = createDefaultTimeline('Timeline 1')
  const timelines = project.timelines || [defaultTimeline]
  const activeTimelineId = project.activeTimelineId || timelines[0]?.id
  const normalizedProject: Project = {
    ...project,
    timelines,
    activeTimelineId,
    storyPack: project.storyPack || createDefaultStoryPack(),
    promptProfile: normalizePromptProfile(project.promptProfile),
  }
  return migrateCharacterForms(migrateStoryPanelSemantics(normalizedProject))
}

function hasLegacyTurnaroundPromptProfileFields(profile: unknown): boolean {
  if (!profile || typeof profile !== 'object') return false
  const record = profile as Record<string, unknown>
  if ('turnaroundOverride' in record) return true
  const applyTo = record.applyTo
  if (!applyTo || typeof applyTo !== 'object') return false
  return 'turnaround' in (applyTo as Record<string, unknown>)
}

function projectRequiresPromptProfileRewrite(candidate: unknown): boolean {
  if (!candidate || typeof candidate !== 'object') return false
  const promptProfile = (candidate as Record<string, unknown>).promptProfile
  return hasLegacyTurnaroundPromptProfileFields(promptProfile)
}

// Rebuild a file:// URL from a filesystem path
function pathToFileUrl(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  return normalized.startsWith('/') ? `file://${normalized}` : `file:///${normalized}`
}

// Check if a path looks like a real filesystem path (not just a filename)
function isRealPath(p: string): boolean {
  if (!p) return false
  // Has directory separators or starts with a drive letter (Windows) or /
  return p.includes('/') || p.includes('\\') || /^[A-Za-z]:/.test(p)
}

// Recover broken blob URLs by rebuilding file:// URLs from stored paths
function recoverAssetUrls(project: Project): Project {
  let changed = false
  const fixedAssets = project.assets.map(asset => {
    // If the URL is a blob: URL and we have a real file path, recover it
    if (asset.url && asset.url.startsWith('blob:') && isRealPath(asset.path)) {
      changed = true
      const fixedUrl = pathToFileUrl(asset.path)
      const fixedTakes = asset.takes?.map(t => ({
        ...t,
        url: t.url.startsWith('blob:') && isRealPath(t.path) ? pathToFileUrl(t.path) : t.url
      }))
      return { ...asset, url: fixedUrl, takes: fixedTakes || asset.takes }
    }
    return asset
  })
  
  if (!changed) return project
  
  return { ...project, assets: fixedAssets }
}

function looksExternalAssetUrl(value: string): boolean {
  return /^https?:\/\//i.test(value) || value.startsWith('//')
}

function normalizeStoriaProxyAssetUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim()
  if (!trimmed) return trimmed
  if (!trimmed.includes('/api/storia/asset')) return trimmed

  const configuredBase = (getStoriaBaseUrl() || '').trim().replace(/\/+$/, '')
  if (!configuredBase) return trimmed

  try {
    const parsed = trimmed.startsWith('http://') || trimmed.startsWith('https://')
      ? new URL(trimmed)
      : new URL(trimmed, 'http://local.invalid')
    if (!parsed.pathname.endsWith('/api/storia/asset')) return trimmed

    const oldBase = (parsed.searchParams.get('base_url') || '').trim().replace(/\/+$/, '')
    if (oldBase && oldBase !== configuredBase) {
      parsed.searchParams.set('base_url', configuredBase)
    }

    const originalAssetUrl = (parsed.searchParams.get('url') || '').trim()
    if (originalAssetUrl) {
      let nextAssetUrl = originalAssetUrl
      if (oldBase && originalAssetUrl.startsWith(`${oldBase}/`)) {
        nextAssetUrl = `${configuredBase}/${originalAssetUrl.slice(oldBase.length + 1)}`
      } else {
        try {
          const originalParsed = new URL(originalAssetUrl)
          const oldHost = originalParsed.hostname.toLowerCase()
          if (oldHost === 'localhost' || oldHost === '127.0.0.1' || oldHost === '::1') {
            const configuredParsed = new URL(configuredBase)
            nextAssetUrl = `${configuredParsed.origin}${originalParsed.pathname}${originalParsed.search}${originalParsed.hash}`
          }
        } catch {
          // Keep malformed URLs as-is.
        }
      }
      parsed.searchParams.set('url', nextAssetUrl)
    }

    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return parsed.toString()
    }
    return `${parsed.pathname}${parsed.search}`
  } catch {
    return trimmed
  }
}

function migrateProjectAssetsV2(project: Project): Project {
  let changed = false
  const assetById = new Map(project.assets.map((asset) => [asset.id, asset]))
  const normalizedAssets: Asset[] = project.assets.map((asset) => {
    const next = { ...asset }
    const normalizedUrl = normalizeStoriaProxyAssetUrl(next.url || '')
    if (normalizedUrl && normalizedUrl !== next.url) {
      next.url = normalizedUrl
      changed = true
    }
    const normalizedPath = normalizeStoriaProxyAssetUrl(next.path || '')
    if (normalizedPath && normalizedPath !== next.path) {
      next.path = normalizedPath
      changed = true
    }
    if (next.takes?.length) {
      const normalizedTakes = next.takes.map((take) => {
        const takeUrl = normalizeStoriaProxyAssetUrl(take.url || '')
        const takePath = normalizeStoriaProxyAssetUrl(take.path || '')
        if (takeUrl !== take.url || takePath !== take.path) {
          changed = true
          return { ...take, url: takeUrl, path: takePath }
        }
        return take
      })
      next.takes = normalizedTakes
    }
    if (!next.origin) {
      next.origin = next.generationParams ? 'generated' : 'imported'
      changed = true
    }
    if (!next.storage && isRealPath(next.path)) {
      const normalizedPath = next.path.replace(/\\/g, '/')
      next.storage = {
        policy: 'managed',
        relativePath: normalizedPath.split('/').slice(-2).join('/'),
      }
      changed = true
    }
    if (!next.needsRelocalize && looksExternalAssetUrl(next.url || '')) {
      next.needsRelocalize = true
      changed = true
    }
    return next
  })

  const assetKeyMap = new Map<string, string>()
  normalizedAssets.forEach((asset) => {
    if (asset.path) assetKeyMap.set(`path:${asset.path}`, asset.id)
    if (asset.url) assetKeyMap.set(`url:${asset.url}`, asset.id)
    assetById.set(asset.id, asset)
  })

  const normalizedTimelines = (project.timelines || []).map((timeline) => {
    let timelineChanged = false
    const normalizedClips = (timeline.clips || []).map((clip) => {
      if (clip.assetId) return clip
      const clipAsset = (clip as unknown as { asset?: Asset | null }).asset
      if (!clipAsset) return clip
      let mappedId = (clipAsset.id && assetById.has(clipAsset.id)
        ? clipAsset.id
        : assetKeyMap.get(`path:${clipAsset.path}`) || assetKeyMap.get(`url:${clipAsset.url}`)) || null

      // Legacy clip carried an inline asset snapshot that's missing from project assets.
      // Rehydrate it as a managed project asset and backfill clip.assetId.
      if (!mappedId && clipAsset.url && clipAsset.path) {
        const recoveredAsset: Asset = {
          id: clipAsset.id && !assetById.has(clipAsset.id)
            ? clipAsset.id
            : `asset-migrated-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          createdAt: clipAsset.createdAt || Date.now(),
          type: clipAsset.type || clip.type,
          path: clipAsset.path,
          url: clipAsset.url,
          prompt: clipAsset.prompt || '',
          resolution: clipAsset.resolution || '',
          duration: clipAsset.duration,
          thumbnail: clipAsset.thumbnail,
          favorite: clipAsset.favorite,
          bin: clipAsset.bin,
          generationParams: clipAsset.generationParams,
          takes: clipAsset.takes,
          activeTakeIndex: clipAsset.activeTakeIndex,
          colorLabel: clipAsset.colorLabel,
          origin: clipAsset.origin || (clipAsset.generationParams ? 'generated' : 'localized'),
          storage: clipAsset.storage || (isRealPath(clipAsset.path)
            ? {
                policy: 'managed',
                relativePath: clipAsset.path.replace(/\\/g, '/').split('/').slice(-2).join('/'),
              }
            : undefined),
          needsRelocalize: clipAsset.needsRelocalize ?? looksExternalAssetUrl(clipAsset.url || ''),
        }
        normalizedAssets.unshift(recoveredAsset)
        assetById.set(recoveredAsset.id, recoveredAsset)
        if (recoveredAsset.path) assetKeyMap.set(`path:${recoveredAsset.path}`, recoveredAsset.id)
        if (recoveredAsset.url) assetKeyMap.set(`url:${recoveredAsset.url}`, recoveredAsset.id)
        mappedId = recoveredAsset.id
      }

      if (!mappedId) return clip
      timelineChanged = true
      changed = true
      return { ...clip, assetId: mappedId }
    })
    return timelineChanged ? { ...timeline, clips: normalizedClips } : timeline
  })

  if (!changed) return project
  return {
    ...project,
    assets: normalizedAssets,
    timelines: normalizedTimelines,
  }
}

// Load initial projects from localStorage synchronously
function loadProjectsFromStorage(): { projects: Project[]; requiresStorageRewrite: boolean } {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored) {
      const parsed = JSON.parse(stored)
      if (Array.isArray(parsed)) {
        const requiresStorageRewrite = parsed.some(projectRequiresPromptProfileRewrite)
        // Migrate any old projects, then recover broken blob URLs
        return {
          projects: parsed.map(migrateProject).map(recoverAssetUrls).map(migrateProjectAssetsV2),
          requiresStorageRewrite,
        }
      }
    }
  } catch (e) {
    logger.error(`Failed to load projects: ${e}`)
  }
  return { projects: [], requiresStorageRewrite: false }
}

export function ProjectProvider({ children }: { children: React.ReactNode }) {
  const [currentView, setCurrentView] = useState<ViewType>('home')
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(null)
  const [currentTab, setCurrentTab] = useState<ProjectTab>('gen-space')
  const [genSpaceIntent, setGenSpaceIntent] = useState<GenSpaceIntent | null>(null)
  const [pendingRetakeUpdate, setPendingRetakeUpdate] = useState<PendingRetakeUpdate | null>(null)
  const [pendingEditorPanelFocus, setPendingEditorPanelFocus] = useState<PendingEditorPanelFocus | null>(null)
  const [genSpaceSelectedCharacterId, setGenSpaceSelectedCharacterId] = useState<string | null>(null)
  const [genSpaceSelectedCharacterFormId, setGenSpaceSelectedCharacterFormId] = useState<string | null>(null)
  const [globalNotice, setGlobalNotice] = useState<GlobalNotice | null>(null)
  const globalNoticeTimerRef = useRef<number | null>(null)
  const assetRepository = useRef(createAssetRepository({
    getProjectAssetsPath: window.electronAPI?.getProjectAssetsPath
      ? () => window.electronAPI.getProjectAssetsPath()
      : undefined,
  })).current
  // Initialize with data from localStorage
  const [initialProjectsLoad] = useState(() => loadProjectsFromStorage())
  const [projects, setProjects] = useState<Project[]>(() => initialProjectsLoad.projects)
  const [requiresStorageRewrite, setRequiresStorageRewrite] = useState<boolean>(
    () => initialProjectsLoad.requiresStorageRewrite,
  )
  const isInitializedRef = useRef(false)
  
  // Mark as initialized after first render
  useEffect(() => {
    isInitializedRef.current = true
  }, [])
  
  // Save projects to localStorage when changed (but not on initial load)
  useEffect(() => {
    // Skip saving on initial render to avoid overwriting with stale data
    if (!isInitializedRef.current) return
    
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(projects))
      logger.info(`Projects saved: ${projects.length}`)
    } catch (e) {
      logger.error(`Failed to save projects: ${e}`)
    }
  }, [projects])

  // One-time rewrite for hard-removed prompt profile fields in migrated projects.
  useEffect(() => {
    if (!requiresStorageRewrite) return
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(projects))
      logger.info('Projects rewritten after prompt profile hard-removal migration.')
    } catch (e) {
      logger.error(`Failed to rewrite projects after migration: ${e}`)
    } finally {
      setRequiresStorageRewrite(false)
    }
  }, [projects, requiresStorageRewrite])
  
  const currentProject = projects.find(p => p.id === currentProjectId) || null
  
  const createProject = useCallback((name: string): Project => {
    const defaultTimeline = createDefaultTimeline('Timeline 1')
    const newProject: Project = {
      id: `project-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      name,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      assets: [],
      timelines: [defaultTimeline],
      activeTimelineId: defaultTimeline.id,
      storyPack: createDefaultStoryPack(),
      promptProfile: createDefaultPromptProfile(),
    }
    setProjects(prev => [newProject, ...prev])
    return newProject
  }, [])

  const importProject = useCallback((project: Project): Project => {
    const normalized: Project = migrateProject({
      ...project,
      updatedAt: Date.now(),
    })
    setProjects(prev => [normalized, ...prev.filter(p => p.id !== normalized.id)])
    return normalized
  }, [])
  
  const deleteProject = useCallback((id: string) => {
    setProjects(prev => prev.filter(p => p.id !== id))
    if (currentProjectId === id) {
      setCurrentProjectId(null)
      setCurrentView('home')
    }
  }, [currentProjectId])
  
  const renameProject = useCallback((id: string, name: string) => {
    setProjects(prev => prev.map(p => 
      p.id === id ? { ...p, name, updatedAt: Date.now() } : p
    ))
  }, [])

  const updateStoryPack = useCallback((projectId: string, updater: (storyPack: StoryPack) => StoryPack) => {
    setProjects(prev => prev.map(p => {
      if (p.id !== projectId) return p
      const baseStoryPack = p.storyPack || createDefaultStoryPack()
      return {
        ...p,
        storyPack: updater(baseStoryPack),
        updatedAt: Date.now(),
      }
    }))
  }, [])

  const addStoryCharacter = useCallback((
    projectId: string,
    input: { name: string; description?: string; tags?: string[] },
  ): ResourceLibraryEntry => {
    const entry: ResourceLibraryEntry = {
      id: `character-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      name: input.name.trim() || 'Unnamed character',
      description: input.description?.trim() || '',
      tags: input.tags || [],
      metadata: {},
    }
    updateStoryPack(projectId, (storyPack) => ({
      ...storyPack,
      resourceLibrary: {
        ...storyPack.resourceLibrary,
        characters: [...storyPack.resourceLibrary.characters, entry],
      },
    }))
    return entry
  }, [updateStoryPack])

  const updateStoryCharacter = useCallback((
    projectId: string,
    characterId: string,
    updates: { name?: string; description?: string; tags?: string[] },
  ) => {
    updateStoryPack(projectId, (storyPack) => ({
      ...storyPack,
      resourceLibrary: {
        ...storyPack.resourceLibrary,
        characters: storyPack.resourceLibrary.characters.map((entry) => {
          if (entry.id !== characterId) return entry
          return {
            ...entry,
            name: updates.name !== undefined ? (updates.name.trim() || entry.name) : entry.name,
            description: updates.description !== undefined ? updates.description.trim() : entry.description,
            tags: updates.tags !== undefined ? updates.tags : entry.tags,
          }
        }),
      },
    }))
  }, [updateStoryPack])

  const removeStoryCharacter = useCallback((projectId: string, characterId: string) => {
    updateStoryPack(projectId, (storyPack) => ({
      ...storyPack,
      resourceLibrary: {
        ...storyPack.resourceLibrary,
        characters: storyPack.resourceLibrary.characters.filter((entry) => entry.id !== characterId),
      },
    }))
  }, [updateStoryPack])

  const updateProjectPromptProfile = useCallback((
    projectId: string,
    updater: PromptProfile | ((prev: PromptProfile) => PromptProfile),
  ) => {
    setProjects(prev => prev.map(p => {
      if (p.id !== projectId) return p
      const base = normalizePromptProfile(p.promptProfile)
      const nextValue = typeof updater === 'function'
        ? (updater as (prev: PromptProfile) => PromptProfile)(base)
        : updater
      return {
        ...p,
        promptProfile: normalizePromptProfile(nextValue),
        updatedAt: Date.now(),
      }
    }))
  }, [])

  const resolveAsset = useCallback((projectId: string, assetId: string): Asset | null => {
    const project = projects.find((p) => p.id === projectId)
    if (!project) return null
    return project.assets.find((asset) => asset.id === assetId) || null
  }, [projects])

  const resolveClipAsset = useCallback((projectId: string, clip: TimelineClip) => {
    const project = projects.find((p) => p.id === projectId)
    if (!project) return null
    return resolveClipAssetFromRepository(clip, project.assets)
  }, [projects])

  const localizeAssetSource = useCallback(async (input: IngestAssetInput): Promise<IngestPreparedAsset> => {
    return assetRepository.prepareIngest(input)
  }, [assetRepository])

  const ingestAsset = useCallback(async (input: IngestAssetInput): Promise<Asset | null> => {
    if (!input.projectId) return null
    const prepared = await localizeAssetSource(input)

    let createdOrExisting: Asset | null = null
    setProjects((prev) => prev.map((project) => {
      if (project.id !== input.projectId) return project

      const existing = project.assets.find((asset) =>
        asset.type === prepared.type
        && ((prepared.path && asset.path === prepared.path) || (prepared.url && asset.url === prepared.url)),
      )

      if (existing) {
        const updatedExisting: Asset = {
          ...existing,
          prompt: existing.prompt || prepared.prompt,
          resolution: existing.resolution || prepared.resolution,
          duration: existing.duration ?? prepared.duration,
          origin: existing.origin || prepared.origin,
          storage: existing.storage || prepared.storage,
          needsRelocalize: existing.needsRelocalize ?? false,
        }
        createdOrExisting = updatedExisting
        return {
          ...project,
          assets: project.assets.map((asset) => asset.id === existing.id ? updatedExisting : asset),
          updatedAt: Date.now(),
        }
      }

      const newAsset: Asset = {
        id: `asset-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
        createdAt: Date.now(),
        type: prepared.type,
        path: prepared.path,
        url: prepared.url,
        prompt: prepared.prompt,
        resolution: prepared.resolution,
        duration: prepared.duration,
        thumbnail: prepared.thumbnail,
        favorite: prepared.favorite,
        bin: prepared.bin,
        generationParams: prepared.generationParams,
        takes: prepared.takes,
        activeTakeIndex: prepared.activeTakeIndex,
        colorLabel: prepared.colorLabel,
        origin: prepared.origin,
        storage: prepared.storage,
      }
      createdOrExisting = newAsset
      return {
        ...project,
        assets: [newAsset, ...project.assets],
        updatedAt: Date.now(),
        thumbnail: project.thumbnail || newAsset.thumbnail || newAsset.url,
      }
    }))
    return createdOrExisting
  }, [localizeAssetSource])

  const replaceAssets = useCallback((projectId: string, nextAssets: Asset[]) => {
    setProjects(prev => prev.map(p => {
      if (p.id !== projectId) return p
      const nextThumbnail = p.thumbnail || nextAssets[0]?.thumbnail || nextAssets[0]?.url
      return {
        ...p,
        assets: nextAssets,
        thumbnail: nextThumbnail,
        updatedAt: Date.now(),
      }
    }))
  }, [])
  
  const deleteAsset = useCallback((projectId: string, assetId: string) => {
    setProjects(prev => prev.map(p => 
      p.id === projectId 
        ? { ...p, assets: p.assets.filter(a => a.id !== assetId), updatedAt: Date.now() } 
        : p
    ))
  }, [])
  
  const updateAssetMeta = useCallback((projectId: string, assetId: string, updates: Partial<Asset>) => {
    setProjects(prev => prev.map(p =>
      p.id === projectId
        ? {
            ...p,
            assets: p.assets.map(a =>
              a.id === assetId ? { ...a, ...updates } : a
            ),
            updatedAt: Date.now(),
          }
        : p
    ))
  }, [])

  const addTakeToAsset = useCallback((projectId: string, assetId: string, take: AssetTake) => {
    setProjects(prev => prev.map(p => {
      if (p.id !== projectId) return p
      return {
        ...p,
        assets: p.assets.map(a => {
          if (a.id !== assetId) return a
          // Initialize takes array if it doesn't exist (original asset becomes take 0)
          const existingTakes: AssetTake[] = a.takes || [{
            url: a.url,
            path: a.path,
            thumbnail: a.thumbnail,
            createdAt: a.createdAt,
          }]
          const newTakes = [...existingTakes, take]
          const newIndex = newTakes.length - 1
          return {
            ...a,
            takes: newTakes,
            activeTakeIndex: newIndex,
            // Update the main url/path to the new take
            url: take.url,
            path: take.path,
            thumbnail: take.thumbnail || a.thumbnail,
          }
        }),
        updatedAt: Date.now(),
      }
    }))
  }, [])

  const deleteTakeFromAsset = useCallback((projectId: string, assetId: string, takeIndex: number) => {
    setProjects(prev => prev.map(p => {
      if (p.id !== projectId) return p
      return {
        ...p,
        assets: p.assets.map(a => {
          if (a.id !== assetId || !a.takes || a.takes.length <= 1) return a // Never delete the last take
          const newTakes = a.takes.filter((_, i) => i !== takeIndex)
          // Adjust activeTakeIndex
          let newActiveIdx = a.activeTakeIndex ?? newTakes.length - 1
          if (newActiveIdx >= newTakes.length) newActiveIdx = newTakes.length - 1
          if (newActiveIdx < 0) newActiveIdx = 0
          const activeTake = newTakes[newActiveIdx]
          return {
            ...a,
            takes: newTakes,
            activeTakeIndex: newActiveIdx,
            url: activeTake.url,
            path: activeTake.path,
            thumbnail: activeTake.thumbnail || a.thumbnail,
          }
        }),
        updatedAt: Date.now(),
      }
    }))
  }, [])

  const setAssetActiveTake = useCallback((projectId: string, assetId: string, takeIndex: number) => {
    setProjects(prev => prev.map(p => {
      if (p.id !== projectId) return p
      return {
        ...p,
        assets: p.assets.map(a => {
          if (a.id !== assetId || !a.takes) return a
          const idx = Math.max(0, Math.min(takeIndex, a.takes.length - 1))
          const take = a.takes[idx]
          return {
            ...a,
            activeTakeIndex: idx,
            url: take.url,
            path: take.path,
            thumbnail: take.thumbnail || a.thumbnail,
          }
        }),
        updatedAt: Date.now(),
      }
    }))
  }, [])

  const appendTake = useCallback((projectId: string, assetId: string, take: AssetTake) => {
    addTakeToAsset(projectId, assetId, take)
  }, [addTakeToAsset])

  const setActiveTake = useCallback((projectId: string, assetId: string, takeIndex: number) => {
    setAssetActiveTake(projectId, assetId, takeIndex)
  }, [setAssetActiveTake])

  const toggleFavorite = useCallback((projectId: string, assetId: string) => {
    setProjects(prev => prev.map(p => 
      p.id === projectId 
        ? { 
            ...p, 
            assets: p.assets.map(a => 
              a.id === assetId ? { ...a, favorite: !a.favorite } : a
            ),
            updatedAt: Date.now(),
          } 
        : p
    ))
  }, [])
  
  // --- Timeline CRUD ---
  
  const addTimeline = useCallback((projectId: string, name?: string): Timeline => {
    const project = projects.find(p => p.id === projectId)
    const count = (project?.timelines?.length || 0) + 1
    const newTimeline = createDefaultTimeline(name || `Timeline ${count}`)
    
    setProjects(prev => prev.map(p => 
      p.id === projectId 
        ? { 
            ...p, 
            timelines: [...(p.timelines || []), newTimeline],
            activeTimelineId: newTimeline.id,
            updatedAt: Date.now(),
          } 
        : p
    ))
    return newTimeline
  }, [projects])
  
  const deleteTimeline = useCallback((projectId: string, timelineId: string) => {
    setProjects(prev => prev.map(p => {
      if (p.id !== projectId) return p
      const remaining = (p.timelines || []).filter(t => t.id !== timelineId)
      // Don't allow deleting the last timeline
      if (remaining.length === 0) return p
      return {
        ...p,
        timelines: remaining,
        // If we deleted the active timeline, switch to the first remaining
        activeTimelineId: p.activeTimelineId === timelineId ? remaining[0].id : p.activeTimelineId,
        updatedAt: Date.now(),
      }
    }))
  }, [])
  
  const renameTimeline = useCallback((projectId: string, timelineId: string, name: string) => {
    setProjects(prev => prev.map(p => 
      p.id === projectId 
        ? {
            ...p,
            timelines: (p.timelines || []).map(t => 
              t.id === timelineId ? { ...t, name } : t
            ),
            updatedAt: Date.now(),
          }
        : p
    ))
  }, [])
  
  const duplicateTimeline = useCallback((projectId: string, timelineId: string): Timeline | null => {
    const project = projects.find(p => p.id === projectId)
    const source = project?.timelines?.find(t => t.id === timelineId)
    if (!source) return null
    
    const newTimeline: Timeline = {
      ...source,
      id: `timeline-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      name: `${source.name} (copy)`,
      createdAt: Date.now(),
      tracks: source.tracks.map(t => ({ ...t })),
      clips: source.clips.map(c => ({ 
        ...c, 
        id: `clip-${Date.now()}-${Math.random().toString(36).substr(2, 9)}` 
      })),
      subtitles: source.subtitles?.map(s => ({
        ...s,
        id: `sub-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
      })),
    }
    
    setProjects(prev => prev.map(p => 
      p.id === projectId 
        ? { 
            ...p, 
            timelines: [...(p.timelines || []), newTimeline],
            activeTimelineId: newTimeline.id,
            updatedAt: Date.now(),
          }
        : p
    ))
    return newTimeline
  }, [projects])
  
  const setActiveTimeline = useCallback((projectId: string, timelineId: string) => {
    setProjects(prev => prev.map(p => 
      p.id === projectId ? { ...p, activeTimelineId: timelineId } : p
    ))
  }, [])
  
  const updateTimeline = useCallback((projectId: string, timelineId: string, updates: Partial<Pick<Timeline, 'tracks' | 'clips' | 'subtitles'>>) => {
    setProjects(prev => prev.map(p => 
      p.id === projectId 
        ? {
            ...p,
            timelines: (p.timelines || []).map(t => 
              t.id === timelineId ? { ...t, ...updates } : t
            ),
            updatedAt: Date.now(),
          }
        : p
    ))
  }, [])
  
  const getActiveTimeline = useCallback((projectId: string): Timeline | null => {
    const project = projects.find(p => p.id === projectId)
    if (!project || !project.timelines || project.timelines.length === 0) return null
    
    // Find the active timeline, or fall back to the first one
    const active = project.timelines.find(t => t.id === project.activeTimelineId)
    return active || project.timelines[0]
  }, [projects])
  
  const openProject = useCallback((id: string) => {
    setCurrentProjectId(id)
    setCurrentView('project')
    setCurrentTab('gen-space')
  }, [])
  
  const goHome = useCallback(() => {
    setCurrentView('home')
    setCurrentProjectId(null)
  }, [])
  
  const openPlayground = useCallback(() => {
    setCurrentView('playground')
  }, [])

  const requestEditorPanelFocus = useCallback((panelId: string) => {
    if (!panelId) return
    setPendingEditorPanelFocus({ panelId, requestId: Date.now() })
  }, [])

  const clearGlobalNotice = useCallback(() => {
    if (globalNoticeTimerRef.current !== null) {
      window.clearTimeout(globalNoticeTimerRef.current)
      globalNoticeTimerRef.current = null
    }
    setGlobalNotice(null)
  }, [])

  const notifyGlobal = useCallback((type: GlobalNotice['type'], text: string, timeoutMs = 2500) => {
    if (globalNoticeTimerRef.current !== null) {
      window.clearTimeout(globalNoticeTimerRef.current)
    }
    setGlobalNotice({ id: `notice-${Date.now()}`, type, text })
    if (timeoutMs > 0) {
      globalNoticeTimerRef.current = window.setTimeout(() => {
        setGlobalNotice(null)
        globalNoticeTimerRef.current = null
      }, timeoutMs)
    } else {
      globalNoticeTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      if (globalNoticeTimerRef.current !== null) {
        window.clearTimeout(globalNoticeTimerRef.current)
        globalNoticeTimerRef.current = null
      }
    }
  }, [])

  return (
    <ProjectContext.Provider value={{
      currentView,
      setCurrentView,
      currentProjectId,
      setCurrentProjectId,
      currentTab,
      setCurrentTab,
      projects,
      currentProject,
      createProject,
      importProject,
      deleteProject,
      renameProject,
      updateStoryPack,
      addStoryCharacter,
      updateStoryCharacter,
      removeStoryCharacter,
      updateProjectPromptProfile,
      ingestAsset,
      localizeAssetSource,
      appendTake,
      setActiveTake,
      updateAssetMeta,
      resolveAsset,
      resolveClipAsset,
      replaceAssets,
      deleteAsset,
      addTakeToAsset,
      deleteTakeFromAsset,
      setAssetActiveTake,
      toggleFavorite,
      addTimeline,
      deleteTimeline,
      renameTimeline,
      duplicateTimeline,
      setActiveTimeline,
      updateTimeline,
      getActiveTimeline,
      openProject,
      goHome,
      openPlayground,
      genSpaceIntent,
      setGenSpaceIntent,
      pendingRetakeUpdate,
      setPendingRetakeUpdate,
      pendingEditorPanelFocus,
      setPendingEditorPanelFocus,
      requestEditorPanelFocus,
      genSpaceSelectedCharacterId,
      setGenSpaceSelectedCharacterId,
      genSpaceSelectedCharacterFormId,
      setGenSpaceSelectedCharacterFormId,
      globalNotice,
      notifyGlobal,
      clearGlobalNotice,
    }}>
      {children}
    </ProjectContext.Provider>
  )
}

export function useProjects() {
  const context = useContext(ProjectContext)
  if (!context) {
    throw new Error('useProjects must be used within a ProjectProvider')
  }
  return context
}
