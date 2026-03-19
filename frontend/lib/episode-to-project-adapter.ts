import type { Asset, CharacterMetadata, CharacterTurnaroundVersion, PanelNode, Project, ResourceLibraryEntry, SceneNode, StoryPack, TimelineClip } from '../types/project'
import { createDefaultTimeline } from '../types/project'
import { getStoriaBaseUrl, toAbsoluteAssetUrl, toStoriaProxyUrl } from './storia-api'

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : []
}

function asCollection<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[]
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>) as T[]
  }
  return []
}

function asOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

function firstNonEmptyString(...values: unknown[]): string | undefined {
  for (const value of values) {
    const normalized = asOptionalString(value)
    if (normalized) return normalized
  }
  return undefined
}

function asOptionalJsonString(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed || undefined
  }
  if (value === null || value === undefined) return undefined
  try {
    return JSON.stringify(value)
  } catch {
    return undefined
  }
}

function extractUrl(val: unknown): string {
  let url = ''
  if (typeof val === 'string') {
    url = val
  } else if (val && typeof val === 'object') {
    const anyVal = val as Record<string, unknown>
    url = asString(
      anyVal.url
      || anyVal.imageUrl
      || anyVal.thumbnailUrl
      || anyVal.coverUrl
      || anyVal.posterUrl
      || ''
    )
  }
  return url ? toAbsoluteAssetUrl(url, getStoriaBaseUrl()) : ''
}

export interface EpisodeImportPayload {
  id?: string
  name?: string
  title?: string
  scenes?: unknown[]
  story?: {
    scenes?: unknown[]
  }
  panels?: unknown[]
  characters?: unknown[]
  locations?: unknown[]
  episodeLocations?: unknown[]
  items?: unknown[]
  series?: unknown
  audioDirectorPlan?: unknown
  audioPlan?: unknown
  dubbingScript?: unknown
  voiceScript?: unknown
  status?: unknown
  representationType?: unknown
}

// Canonical Storia import contract for this adapter (camelCase only).
// We intentionally avoid snake_case and legacy aliases to keep a strict import path.
type CanonicalPanelLike = Record<string, unknown> & {
  id?: unknown
  order?: unknown
  title?: unknown
  name?: unknown
  action?: unknown
  description?: unknown
  panelSize?: unknown
  panelAngle?: unknown
  emotionText?: unknown
  atmosphereText?: unknown
  characterRefIds?: unknown
  itemRefIds?: unknown
  locationRefId?: unknown
  charactersOnScreen?: unknown
  characterConstraints?: unknown
  shotTimeline?: unknown
  shotTimelinePlanJson?: unknown
  shotTimelinePlan?: unknown
}

function mapResourceEntries(
  rawItems: unknown[],
  fallbackPrefix: string,
): { entries: ResourceLibraryEntry[]; imageAssets: Asset[] } {
  const entries: ResourceLibraryEntry[] = []
  const imageAssets: Asset[] = []
  const now = Date.now()

  rawItems.forEach((item, index) => {
    const obj = (item || {}) as Record<string, unknown>

    // Helper: get threeViewImageUrl from a form object (Storia CharacterForm nested structure)
    const getFormImage = (form: unknown): string => {
      if (!form || typeof form !== 'object') return ''
      const f = form as Record<string, unknown>
      return extractUrl(f.threeViewImageUrl)
    }

    // Build a priority-ordered list of image sources
    // Storia Character model uses: defaultForm.threeViewImageUrl OR forms[0].threeViewImageUrl
    const defaultFormImg = getFormImage(obj.defaultForm)
    const firstFormImg = Array.isArray(obj.forms) && obj.forms.length > 0 ? getFormImage(obj.forms[0]) : ''

    // Keep image candidate resolution camelCase-only.
    const urlCandidates = [
      defaultFormImg,
      firstFormImg,
      obj.referenceImageUrl,
      obj.threeViewImageUrl, // Some top-level serializations include this directly
      obj.avatarUrl,
      obj.profileUrl,
      obj.imageUrl,
      obj.thumbnailUrl,
      obj.coverUrl,
    ]
    let rawImageUrl = ''
    for (const candidate of urlCandidates) {
      // If it's already a string (pre-extracted), use directly if non-empty
      if (typeof candidate === 'string' && candidate.trim()) {
        rawImageUrl = candidate.trim()
        break
      }
      const extracted = extractUrl(candidate)
      if (extracted) {
        rawImageUrl = extracted
        break
      }
    }

    const characterId = asString(obj.id, `${fallbackPrefix}-${index + 1}`)

    // If the character has a reference image, create a project Asset + a CharacterTurnaroundVersion
    // so the image appears as the character's "Latest Character Sheet" in CharacterLibrary.
    let sheetAssetId: string | undefined
    let turnaroundMetadata: CharacterMetadata | undefined
    if (rawImageUrl) {
      const proxyUrl = toStoriaProxyUrl(rawImageUrl)
      sheetAssetId = makeId(fallbackPrefix === 'character' ? 'char-sheet' : `${fallbackPrefix}-img`)
      
      const binName = fallbackPrefix === 'character' ? 'Characters' 
        : fallbackPrefix === 'location' ? 'Locations' 
        : 'Items'

      imageAssets.push({
        id: sheetAssetId,
        type: 'image',
        path: proxyUrl,
        url: proxyUrl,
        prompt: `Imported reference image for ${asString(obj.name, fallbackPrefix)}`,
        resolution: '',
        createdAt: now,
        bin: binName,
      })

      if (fallbackPrefix === 'character') {
        const version: CharacterTurnaroundVersion = {
          id: makeId('tv'),
          sheetAssetId,
          sheetType: 'character_sheet',
          createdAt: now,
          stylePreset: 'realistic',
          backgroundPreset: 'neutral-gray',
          lockPreset: [],
          qualityStatus: 'needs_review',
          qualityNotes: ['Imported from Storia — review recommended'],
        }
        turnaroundMetadata = {
          turnaround: { versions: [version], latest: version },
        }
      }
    }

    const mergedMetadata = turnaroundMetadata
      ? {
        ...(obj as Record<string, unknown>),
        ...turnaroundMetadata,
      }
      : obj

    entries.push({
      id: characterId,
      name: asString(obj.name, `${fallbackPrefix} ${index + 1}`),
      description: asString(obj.description),
      // imageAssetId links to the Asset we created above
      imageAssetId: sheetAssetId,
      // imageUrl kept as fallback reference (used by the useStoriaImageUrl hook if asset load fails)
      imageUrl: rawImageUrl ? toStoriaProxyUrl(rawImageUrl) : undefined,
      tags: asArray<string>(obj.tags),
      metadata: mergedMetadata,
    })
  })

  return { entries, imageAssets }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return value as Record<string, unknown>
}

function looksLikeSingleRefObject(value: unknown): boolean {
  const record = asRecord(value)
  if (!record) return false
  const keys = [
    'id',
    'refId',
    'characterId',
    'itemId',
    'locationId',
    'name',
    'character',
    'item',
    'location',
  ]
  return keys.some((key) => key in record)
}

function dedupeRawResourceEntries(rawEntries: unknown[]): unknown[] {
  const dedupedById = new Map<string, unknown>()
  const fallbackNoId: unknown[] = []
  for (const raw of rawEntries) {
    const record = asRecord(raw)
    if (!record) continue
    const id = asString(record.id).trim()
    if (id) {
      if (!dedupedById.has(id)) dedupedById.set(id, raw)
      continue
    }
    fallbackNoId.push(raw)
  }
  return [...dedupedById.values(), ...fallbackNoId]
}

function collectRawCharacters(payload: EpisodeImportPayload): unknown[] {
  const root = payload as Record<string, unknown>
  const series = asRecord(root.series)
  const fromTopLevel = asCollection(root.characters)
  const fromEpisode = asCollection(root.episodeCharacters)
  const fromSeries = [
    ...asCollection(series?.characters),
    ...asCollection(series?.episodeCharacters),
  ]
  return dedupeRawResourceEntries([
    ...fromTopLevel,
    ...fromEpisode,
    ...fromSeries,
  ])
}

function collectRawItems(payload: EpisodeImportPayload): unknown[] {
  const root = payload as Record<string, unknown>
  const series = asRecord(root.series)
  const fromTopLevel = asCollection(root.items)
  const fromEpisode = asCollection(root.episodeItems)
  const fromSeries = [
    ...asCollection(series?.items),
    ...asCollection(series?.episodeItems),
  ]
  return dedupeRawResourceEntries([
    ...fromTopLevel,
    ...fromEpisode,
    ...fromSeries,
  ])
}

function collectRawLocations(payload: EpisodeImportPayload): unknown[] {
  const root = payload as Record<string, unknown>
  const series = asRecord(root.series)
  const direct = asCollection(root.locations)
  const episodeLevel = asCollection(root.episodeLocations)
  const seriesLevel = [
    ...asCollection(series?.locations),
    ...asCollection(series?.episodeLocations),
  ]
  const panelDerived: unknown[] = []
  const panels = asArray<Record<string, unknown>>(payload.panels)
  for (const panel of panels) {
    const scene = panel.scene
    if (scene && typeof scene === 'object') {
      const episodeLocation = (scene as Record<string, unknown>).episodeLocation
      if (episodeLocation && typeof episodeLocation === 'object') {
        panelDerived.push(episodeLocation)
      }
    }
  }

  return dedupeRawResourceEntries([
    ...direct,
    ...episodeLevel,
    ...seriesLevel,
    ...panelDerived,
  ])
}

function getStrictPanelSceneId(panelRaw: Record<string, unknown>): string {
  return asString(panelRaw.sceneId).trim()
}

function getStrictSceneReferenceUrl(sceneRaw: Record<string, unknown>): string {
  const referenceImage = asRecord(sceneRaw.referenceImage)
  const imageUrl = asString(referenceImage?.imageUrl).trim()
  if (referenceImage && !imageUrl) {
    throw new Error(`[StoriaImport] Scene ${asString(sceneRaw.id) || '(unknown)'} has referenceImage but missing referenceImage.imageUrl`)
  }
  return imageUrl ? extractUrl(imageUrl) : ''
}

function validateStrictSceneContract(rawScenes: Record<string, unknown>[], rawPanels: Record<string, unknown>[]): void {
  const knownSceneIds = new Set<string>()
  rawScenes.forEach((sceneRaw, sceneIndex) => {
    const sceneId = asString(sceneRaw.id).trim()
    if (!sceneId) {
      throw new Error(`[StoriaImport] Scene at index ${sceneIndex} is missing required id`)
    }
    knownSceneIds.add(sceneId)
  })
  rawPanels.forEach((panelRaw, panelIndex) => {
    const panelId = asString(panelRaw.id, `panel-${panelIndex + 1}`)
    const sceneId = getStrictPanelSceneId(panelRaw)
    if (!sceneId) {
      throw new Error(`[StoriaImport] Panel ${panelId} is missing required sceneId`)
    }
    if (!knownSceneIds.has(sceneId)) {
      throw new Error(`[StoriaImport] Panel ${panelId} references unknown sceneId ${sceneId}`)
    }
  })
}

function toPanelNode(raw: Record<string, unknown>, index: number, sceneId?: string): PanelNode {
  const panelRaw = raw as CanonicalPanelLike
  const action = asString(panelRaw.action || panelRaw.description)
  const startFrameAssetId = asString(raw.startFrameAssetId)
  const normalizeId = (val: unknown): string => {
    if (typeof val === 'string') {
      const trimmed = val.trim()
      if (!trimmed) return ''
      // Avoid treating raw JSON blobs as ids.
      if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
        return ''
      }
      return trimmed
    }
    if (typeof val === 'number' && Number.isFinite(val)) return String(val)
    return ''
  }
  const asRefList = (val: unknown): unknown[] => {
    if (val === null || val === undefined) return []
    if (typeof val === 'string') {
      const trimmed = val.trim()
      if (!trimmed) return []
      if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
        try {
          const parsed = JSON.parse(trimmed)
          return asRefList(parsed)
        } catch {
          return [trimmed]
        }
      }
      return [trimmed]
    }
    if (Array.isArray(val)) return val
    if (looksLikeSingleRefObject(val)) return [val]
    if (val && typeof val === 'object') {
      const record = val as Record<string, unknown>
      const characterForms = asRecord(record.characterForms)
      if (characterForms) return Object.keys(characterForms)
      return Object.values(record)
    }
    return [val]
  }
  const extractId = (val: unknown): string => {
    const normalizedDirect = normalizeId(val)
    if (normalizedDirect) return normalizedDirect
    if (val && typeof val === 'object') {
      const record = val as Record<string, unknown>
      const semanticIdCandidates: unknown[] = [
        record.characterId,
        record.itemId,
        record.locationId,
        record.refId,
      ]
      for (const candidate of semanticIdCandidates) {
        const normalized = normalizeId(candidate)
        if (normalized) return normalized
      }

      const nestedCandidates: unknown[] = [
        record.character,
        record.item,
        record.location,
        record.ref,
      ]
      for (const candidate of nestedCandidates) {
        if (!candidate || typeof candidate !== 'object') continue
        const nested = extractId(candidate)
        if (nested) return nested
      }

      const genericId = normalizeId(record.id)
      if (genericId) return genericId

      const nameFallbackCandidates: unknown[] = [
        record.name,
        record.characterName,
        record.itemName,
      ]
      for (const candidate of nameFallbackCandidates) {
        const normalized = normalizeId(candidate)
        if (normalized) return normalized
      }
    }
    return ''
  }
  const collectRefIds = (...sources: unknown[]): string[] => {
    const ids: string[] = []
    for (const source of sources) {
      for (const value of asRefList(source)) {
        const id = extractId(value)
        if (id) ids.push(id)
      }
    }
    return Array.from(new Set(ids))
  }
  const rawRelations = asRecord(raw.relations)
  const rawRelationships = asRecord(raw.relationships)

  const characterRefIds = collectRefIds(
    panelRaw.characterRefIds,
    raw.characters,
    panelRaw.charactersOnScreen,
    panelRaw.characterConstraints,
    rawRelations?.characters,
    rawRelations?.characterRefs,
    rawRelationships?.characters,
    rawRelationships?.characterRefs,
  )

  const itemRefIds = collectRefIds(
    panelRaw.itemRefIds,
    raw.items,
    raw.itemRefs,
    rawRelations?.items,
    rawRelations?.itemRefs,
    rawRelationships?.items,
    rawRelationships?.itemRefs,
  )

  const rawScene = raw.scene && typeof raw.scene === 'object' ? raw.scene as Record<string, unknown> : null
  const locationRefId = [
    panelRaw.locationRefId,
    raw.locationId,
    raw.location,
    rawScene?.locationRefId,
    rawScene?.locationId,
    rawScene?.location,
    rawRelations?.location,
    rawRelationships?.location,
  ]
    .map(extractId)
    .find(Boolean) || ''
  const panelSizeText = firstNonEmptyString(
    panelRaw.panelSize,
  )
  const panelAngleText = firstNonEmptyString(
    panelRaw.panelAngle,
  )
  const emotionText = firstNonEmptyString(
    panelRaw.emotionText,
    raw.emotion,
  )
  const atmosphereText = firstNonEmptyString(
    panelRaw.atmosphereText,
    raw.atmosphere,
  )

  const normalizeForCode = (value: string | undefined): string | undefined => {
    if (!value) return undefined
    const normalized = value
      .trim()
      .toLowerCase()
      .replace(/[_\s]+/g, '-')
      .replace(/[^a-z0-9-]+/g, '')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
    return normalized || undefined
  }

  const panelSizeCode = normalizeForCode(firstNonEmptyString(raw.panelSizeCode, panelSizeText))
  const panelAngleCode = normalizeForCode(firstNonEmptyString(raw.panelAngleCode, panelAngleText))
  const emotionCode = normalizeForCode(firstNonEmptyString(raw.emotionCode, emotionText))
  const atmosphereCode = normalizeForCode(firstNonEmptyString(raw.atmosphereCode, atmosphereText))
  const shotTimeline = panelRaw.shotTimeline
  const shotTimelinePlanJson = asOptionalJsonString(
    panelRaw.shotTimelinePlanJson ?? panelRaw.shotTimelinePlan,
  )

  return {
    id: asString(raw.id, `panel-${index + 1}`),
    order: asNumber(raw.order, index + 1),
    sceneId,
    title: asString(raw.title) || undefined,
    action,
    panelSizeText,
    panelSizeCode,
    panelAngleText,
    panelAngleCode,
    emotionText,
    emotionCode,
    atmosphereText,
    atmosphereCode,
    characterRefIds: characterRefIds.length > 0 ? characterRefIds : undefined,
    itemRefIds: itemRefIds.length > 0 ? itemRefIds : undefined,
    locationRefId: locationRefId || undefined,
    dialogue: asString(raw.dialogue) || undefined,
    emotion: asString(raw.emotion) || undefined,
    duration: asNumber(raw.duration, 5),
    cameraType: asString(raw.cameraType) || undefined,
    cameraAngle: asString(raw.cameraAngle) || undefined,
    cameraMotion: asString(raw.cameraMotion) || undefined,
    shotTimeline: shotTimeline ?? undefined,
    shotTimelinePlanJson,
    startFrameAssetId: startFrameAssetId || undefined,
  }
}

function makeStartFrameAssetId(sceneId: string, panelId: string, panelOrder: number): string {
  const safeScene = sceneId.replace(/[^a-zA-Z0-9_-]/g, '_')
  const safePanel = panelId.replace(/[^a-zA-Z0-9_-]/g, '_')
  return `start-frame-${safeScene}-${safePanel}-${panelOrder}`
}

function makeSceneReferenceAssetId(sceneId: string): string {
  const safeScene = sceneId.replace(/[^a-zA-Z0-9_-]/g, '_')
  return `scene-reference-${safeScene}`
}

function makePanelMediaAssetId(sceneId: string, panelId: string, panelOrder: number, kind: 'video' | 'audio'): string {
  const safeScene = sceneId.replace(/[^a-zA-Z0-9_-]/g, '_')
  const safePanel = panelId.replace(/[^a-zA-Z0-9_-]/g, '_')
  return `${kind}-${safeScene}-${safePanel}-${panelOrder}`
}

function makeAudioDirectorAssetId(trackId: string, index: number): string {
  const safeTrack = trackId.replace(/[^a-zA-Z0-9_-]/g, '_')
  return `audio-director-${safeTrack}-${index + 1}`
}

type EpisodeSpeechTrack = {
  id: string
  audioUrl: string
  status?: string
  type?: string
  text?: string
  speakerName?: string
  startPanelId?: string
  endPanelId?: string
  startPanelOrder?: number
  endPanelOrder?: number
  startTime?: number
  endTime?: number
  duration?: number
}

function extractSpeechTracks(value: unknown): EpisodeSpeechTrack[] {
  if (!value) return []
  let source: unknown = value
  if (typeof value === 'string') {
    try {
      source = JSON.parse(value)
    } catch {
      return []
    }
  }

  const asRecord = (input: unknown): Record<string, unknown> | null => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null
    return input as Record<string, unknown>
  }

  const root = asRecord(source)
  const trackCandidates = Array.isArray(source)
    ? source
    : asArray<unknown>(root?.speechTracks)

  const parsed: EpisodeSpeechTrack[] = []
  trackCandidates.forEach((track, index) => {
    const rec = asRecord(track)
    if (!rec) return
    const audioUrl = extractUrl(rec.audioUrl)
    if (!audioUrl) return
    const duration = parseNumberish(rec.duration) ?? 0
    parsed.push({
      id: asString(rec.id, `speech-track-${index + 1}`),
      audioUrl,
      status: asString(rec.status) || undefined,
      type: asString(rec.type) || undefined,
      text: asString(rec.text) || undefined,
      speakerName: asString(rec.speakerName) || undefined,
      startPanelId: asString(rec.startPanelId) || undefined,
      endPanelId: asString(rec.endPanelId) || undefined,
      startPanelOrder: parseNumberish(rec.startPanelOrder) || undefined,
      endPanelOrder: parseNumberish(rec.endPanelOrder) || undefined,
      startTime: parseNumberish(rec.startTime) || undefined,
      endTime: parseNumberish(rec.endTime) || undefined,
      duration: duration > 0 ? duration : undefined,
    })
  })
  return parsed
}

function collectEpisodeSpeechTracks(payload: EpisodeImportPayload): EpisodeSpeechTrack[] {
  const candidates: unknown[] = [
    payload.audioDirectorPlan,
    payload.audioPlan,
    payload.dubbingScript,
    payload.voiceScript,
    (payload as Record<string, unknown>).audioDirectorPlanJson,
    (payload as Record<string, unknown>).audioPlanJson,
  ]

  const tracks: EpisodeSpeechTrack[] = []
  const seen = new Set<string>()
  candidates.forEach((candidate) => {
    extractSpeechTracks(candidate).forEach((track) => {
      const key = [
        track.id,
        track.audioUrl,
        track.startPanelId || '',
        track.endPanelId || '',
        track.startPanelOrder ?? '',
        track.endPanelOrder ?? '',
        track.startTime ?? '',
        track.endTime ?? '',
      ].join('|')
      if (seen.has(key)) return
      seen.add(key)
      tracks.push(track)
    })
  })
  return tracks
}

function scoreSpeechTrack(track: EpisodeSpeechTrack): number {
  const status = (track.status || '').toLowerCase()
  const type = (track.type || '').toLowerCase()
  const ok = status === 'success' ? 100 : 0
  const narration = type === 'narration' ? 10 : 0
  return ok + narration
}

function pickPreferredSpeechTrack(tracks: EpisodeSpeechTrack[]): EpisodeSpeechTrack | null {
  if (tracks.length === 0) return null
  return [...tracks].sort((a, b) => scoreSpeechTrack(b) - scoreSpeechTrack(a))[0] || null
}

function pickUnambiguousSpeechTrack(tracks: EpisodeSpeechTrack[]): EpisodeSpeechTrack | null {
  if (tracks.length === 0) return null
  if (tracks.length === 1) return tracks[0]
  const sorted = [...tracks].sort((a, b) => scoreSpeechTrack(b) - scoreSpeechTrack(a))
  if (scoreSpeechTrack(sorted[0]) > scoreSpeechTrack(sorted[1])) return sorted[0]
  return null
}

function extractPanelImageUrl(raw: Record<string, unknown>): string {
  const selectedImage = raw.selectedImageGeneration
  const selectedImageUrl = selectedImage && typeof selectedImage === 'object'
    ? extractUrl(
      (selectedImage as Record<string, unknown>).imageUrl
    )
    : ''
  return extractUrl(
    raw.imageUrl
    || raw.startFrameUrl
    || selectedImageUrl
  )
}

function extractPanelVideoUrl(raw: Record<string, unknown>): string {
  const pickVideoField = (val: unknown): string => {
    if (!val || typeof val !== 'object') return ''
    const rec = val as Record<string, unknown>
    return extractUrl(
      rec.aiVideoUrl
      || rec.videoUrl
    )
  }

  const directVideoUrl = extractUrl(raw.aiVideoUrl || raw.videoUrl)

  return (
    directVideoUrl
    || pickVideoField(raw.selectedVideoGeneration)
  )
}

function extractPanelAudioUrl(raw: Record<string, unknown>): string {
  const pickAudioField = (val: unknown): string => {
    if (!val || typeof val !== 'object') return ''
    const rec = val as Record<string, unknown>
    return extractUrl(
      rec.audioUrl
    )
  }

  const directAudioUrl = extractUrl(raw.audioUrl)
  const specAudioUrl = pickPreferredSpeechTrack(extractSpeechTracks(raw.soundDesignSpec))?.audioUrl || ''

  return (
    directAudioUrl
    || pickAudioField(raw.selectedVideoGeneration)
    || specAudioUrl
  )
}

type PanelMediaMappings = {
  videoAssetIdByPanelId: Record<string, string>
  audioAssetIdByPanelId: Record<string, string>
}

type PanelTimelinePlacement = {
  startTime?: number
  duration?: number
}

type PanelTimelinePhase = {
  startTime?: number
  endTime?: number
  duration?: number
  label?: string
  sceneDescription?: string
  action?: string
  dialogue?: string
  description?: string
  cameraInfo?: string
}

type PanelTimelinePhaseSegment = {
  phase: PanelTimelinePhase
  startOffset: number
  duration: number
}

function makePanelMediaMappingKey(panel: Pick<PanelNode, 'id' | 'sceneId' | 'order'>): string {
  return `${panel.sceneId || 'scene-unknown'}::${panel.id}::${panel.order}`
}

function parseNumberish(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value.trim())
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function extractPanelTimelinePlacement(raw: Record<string, unknown>): PanelTimelinePlacement {
  const timelineRecord = raw.timeline && typeof raw.timeline === 'object'
    ? raw.timeline as Record<string, unknown>
    : null

  const startCandidates: unknown[] = [
    raw.startTime,
    raw.timelineStart,
    raw.offset,
    raw.position,
    raw.inPoint,
    timelineRecord?.startTime,
    timelineRecord?.offset,
    timelineRecord?.position,
    timelineRecord?.inPoint,
  ]
  const endCandidates: unknown[] = [
    raw.endTime,
    raw.timelineEnd,
    raw.outPoint,
    timelineRecord?.endTime,
    timelineRecord?.outPoint,
  ]
  const durationCandidates: unknown[] = [
    raw.duration,
    raw.clipDuration,
    raw.timelineDuration,
    timelineRecord?.duration,
    timelineRecord?.clipDuration,
  ]

  const start = startCandidates
    .map(parseNumberish)
    .find((value): value is number => value !== null && value >= 0)

  const explicitDuration = durationCandidates
    .map(parseNumberish)
    .find((value): value is number => value !== null && value > 0)

  if (explicitDuration !== undefined) {
    return {
      startTime: start,
      duration: explicitDuration,
    }
  }

  const end = endCandidates
    .map(parseNumberish)
    .find((value): value is number => value !== null && value >= 0)
  if (start !== undefined && end !== undefined && end > start) {
    return {
      startTime: start,
      duration: end - start,
    }
  }

  return {
    startTime: start,
    duration: undefined,
  }
}

function parsePanelTimelinePhases(raw: Record<string, unknown>): PanelTimelinePhase[] {
  const parsePlanObject = (value: unknown): Record<string, unknown> | null => {
    if (!value) return null
    if (typeof value === 'string') {
      try {
        const parsed = JSON.parse(value)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>
        }
      } catch {
        return null
      }
      return null
    }
    if (typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>
    }
    return null
  }

  const plan = parsePlanObject(raw.shotTimelinePlanJson || raw.shotTimelinePlan)
  if (!plan) return []
  const phases = asArray<Record<string, unknown>>(plan.phases)
  if (phases.length === 0) return []

  return phases.map((phase) => {
    const startTime = parseNumberish(phase.startTime)
    const endTime = parseNumberish(phase.endTime)
    const explicitDuration = parseNumberish(phase.duration)
    const duration = explicitDuration && explicitDuration > 0
      ? explicitDuration
      : (startTime !== null && endTime !== null && endTime > startTime ? endTime - startTime : undefined)
    return {
      startTime: startTime !== null && startTime >= 0 ? startTime : undefined,
      endTime: endTime !== null && endTime >= 0 ? endTime : undefined,
      duration: duration && duration > 0 ? duration : undefined,
      label: firstNonEmptyString(phase.label, phase.title, phase.name),
      sceneDescription: firstNonEmptyString(phase.sceneDescription),
      action: firstNonEmptyString(phase.action),
      dialogue: firstNonEmptyString(phase.dialogue),
      description: firstNonEmptyString(phase.description),
      cameraInfo: firstNonEmptyString(phase.cameraInfo),
    }
  })
}

function buildPanelTimelinePhaseSegments(
  phases: PanelTimelinePhase[],
  fallbackDuration: number,
): PanelTimelinePhaseSegment[] {
  if (phases.length < 2) return []

  const safeFallback = fallbackDuration > 0 ? fallbackDuration : phases.length
  const defaultPhaseDuration = safeFallback / phases.length

  const normalized: PanelTimelinePhaseSegment[] = []
  let cursor = 0

  phases.forEach((phase) => {
    const preferredStart = phase.startTime
    const startOffset = preferredStart !== undefined && preferredStart >= 0 ? preferredStart : cursor
    let duration = phase.duration
    if (!(duration && duration > 0) && phase.endTime !== undefined && phase.endTime > startOffset) {
      duration = phase.endTime - startOffset
    }
    if (!(duration && duration > 0)) duration = defaultPhaseDuration
    normalized.push({
      phase,
      startOffset,
      duration,
    })
    cursor = startOffset + duration
  })

  if (normalized.some((segment) => !Number.isFinite(segment.duration) || segment.duration <= 0)) {
    return []
  }
  return normalized
}

function applyPhaseTimingToPlacement(
  basePlacement: PanelTimelinePlacement,
  baseDuration: number,
  phaseSegments: PanelTimelinePhaseSegment[],
): PanelTimelinePlacement {
  if (phaseSegments.length === 0) return basePlacement
  const firstOffset = phaseSegments[0]?.startOffset ?? 0
  const maxEndOffset = Math.max(
    ...phaseSegments.map((segment) => segment.startOffset + segment.duration),
  )
  const computedDuration = maxEndOffset - firstOffset
  return {
    startTime:
      basePlacement.startTime !== undefined
        ? basePlacement.startTime + firstOffset
        : undefined,
    duration:
      computedDuration > 0
        ? computedDuration
        : basePlacement.duration || (baseDuration > 0 ? baseDuration : undefined),
  }
}

function collectPanelIds(raw: Record<string, unknown>, panel: PanelNode): string[] {
  const ids = new Set<string>()
  const candidates: unknown[] = [
    panel.id,
    raw.id,
    raw.panelId,
    raw.startPanelId,
  ]
  candidates.forEach((candidate) => {
    const value = asString(candidate).trim()
    if (value) ids.add(value)
  })
  return Array.from(ids)
}

function toCandidateSeconds(value: number | undefined): number[] {
  if (value === undefined || !Number.isFinite(value)) return []
  if (value > 1000) return [value, value / 1000]
  return [value]
}

function hasTimeMatch(track: EpisodeSpeechTrack, panelStartTime: number): boolean {
  const epsilon = 0.05
  return toCandidateSeconds(track.startTime).some((candidate) => Math.abs(candidate - panelStartTime) <= epsilon)
}

function collectScenesAndPanels(payload: EpisodeImportPayload): {
  scenes: SceneNode[]
  panels: PanelNode[]
  startFrameAssets: Asset[]
  sceneReferenceAssets: Asset[]
  panelMediaAssets: Asset[]
  panelMediaMappings: PanelMediaMappings
  panelTimelinePlacements: Record<string, PanelTimelinePlacement>
} {
  const mergeScenePanelWithTopLevel = (
    topLevelPanel: Record<string, unknown> | undefined,
    scenePanel: Record<string, unknown>,
  ): Record<string, unknown> => {
    if (!topLevelPanel) return scenePanel
    const merged: Record<string, unknown> = { ...topLevelPanel }
    Object.entries(scenePanel).forEach(([key, value]) => {
      // Scene panel is source-of-truth, but keep top-level value when scene value is nullish.
      if (value !== null && value !== undefined) merged[key] = value
    })
    return merged
  }

  const episodeSpeechTracks = collectEpisodeSpeechTracks(payload)
  const speechTracksByPanelId = new Map<string, EpisodeSpeechTrack[]>()
  const speechTracksByPanelOrder = new Map<number, EpisodeSpeechTrack[]>()
  const consumedSpeechTrackKeys = new Set<string>()
  const speechTrackKey = (track: EpisodeSpeechTrack): string =>
    [
      track.id,
      track.audioUrl,
      track.startPanelId || '',
      track.endPanelId || '',
      track.startPanelOrder ?? '',
      track.endPanelOrder ?? '',
      track.startTime ?? '',
      track.endTime ?? '',
    ].join('|')
  episodeSpeechTracks.forEach((track) => {
    if (track.startPanelId) {
      const list = speechTracksByPanelId.get(track.startPanelId) || []
      list.push(track)
      speechTracksByPanelId.set(track.startPanelId, list)
    }
    if (track.startPanelOrder !== undefined && Number.isFinite(track.startPanelOrder)) {
      const normalized = Math.round(track.startPanelOrder)
      const list = speechTracksByPanelOrder.get(normalized) || []
      list.push(track)
      speechTracksByPanelOrder.set(normalized, list)
    }
  })

  const appendUnmappedSpeechTrackAssets = (panelMediaAssetsById: Map<string, Asset>): void => {
    const existingAudioUrls = new Set(
      Array.from(panelMediaAssetsById.values())
        .filter((asset) => asset.type === 'audio' && asset.url)
        .map((asset) => asset.url),
    )
    episodeSpeechTracks.forEach((track, index) => {
      const key = speechTrackKey(track)
      if (consumedSpeechTrackKeys.has(key)) return
      const audioProxyUrl = toStoriaProxyUrl(track.audioUrl)
      if (existingAudioUrls.has(audioProxyUrl)) return
      const assetId = makeAudioDirectorAssetId(track.id, index)
      if (panelMediaAssetsById.has(assetId)) return
      panelMediaAssetsById.set(assetId, {
        id: assetId,
        type: 'audio',
        path: audioProxyUrl,
        url: audioProxyUrl,
        prompt: track.text || track.speakerName || 'Imported dubbing track',
        resolution: '',
        duration: track.duration,
        createdAt: Date.now(),
        bin: 'Panels',
      })
      existingAudioUrls.add(audioProxyUrl)
    })
  }

  const panelById = new Map<string, Record<string, unknown>>()
  const panelCandidates = [
    ...asArray<Record<string, unknown>>(payload.panels),
  ]
  for (const panel of panelCandidates) {
    const id = asString(panel.id)
    if (id) {
      panelById.set(id, panel)
    }
  }

  const rawPanels = asArray<Record<string, unknown>>(payload.panels)
  const rawScenes = asArray<Record<string, unknown>>(payload.story?.scenes)
  if (rawScenes.length === 0) {
    throw new Error('[StoriaImport] Missing required story.scenes for strict scene import')
  }
  validateStrictSceneContract(rawScenes, rawPanels)

  const scenes: SceneNode[] = []
  const panels: PanelNode[] = []
  const startFrameAssetsById = new Map<string, Asset>()
  const sceneReferenceAssetsById = new Map<string, Asset>()
  const panelMediaAssetsById = new Map<string, Asset>()
  const videoAssetIdByPanelId: Record<string, string> = {}
  const audioAssetIdByPanelId: Record<string, string> = {}
  const panelTimelinePlacements: Record<string, PanelTimelinePlacement> = {}
  rawScenes.forEach((sceneRaw, sceneIndex) => {
      const sceneId = asString(sceneRaw.id, `scene-${sceneIndex + 1}`)
      const sceneName = asString(sceneRaw.name, `Scene ${sceneIndex + 1}`)
      const sceneReferenceUrl = getStrictSceneReferenceUrl(sceneRaw)
      const nestedScenePanels = asArray<Record<string, unknown>>(sceneRaw.panels)
      const rawScenePanels = nestedScenePanels.length > 0
        ? nestedScenePanels
        : rawPanels.filter((panelRaw) => getStrictPanelSceneId(panelRaw) === sceneId)
      if (sceneReferenceUrl) {
        const sceneAssetId = makeSceneReferenceAssetId(sceneId)
        if (!sceneReferenceAssetsById.has(sceneAssetId)) {
          sceneReferenceAssetsById.set(sceneAssetId, {
            id: sceneAssetId,
            type: 'image',
            path: sceneReferenceUrl,
            url: sceneReferenceUrl,
            prompt: `Imported scene reference for ${sceneName}`,
            resolution: '',
            createdAt: Date.now(),
            bin: 'Scenes',
          })
        }
      }
      const scenePanelNodes: PanelNode[] = []
      rawScenePanels.forEach((rawPanel, panelIndex) => {
        const panelId = asString(rawPanel.id)
        const panelData = panelId ? panelById.get(panelId) : undefined
        const enrichedPanelRaw = mergeScenePanelWithTopLevel(panelData, rawPanel)

        const basePanel = toPanelNode(enrichedPanelRaw, panelIndex, sceneId)
        const basePlacement = extractPanelTimelinePlacement(enrichedPanelRaw)
        const phaseSegments = buildPanelTimelinePhaseSegments(
          parsePanelTimelinePhases(enrichedPanelRaw),
          basePlacement.duration || basePanel.duration || 5,
        )
        const panel = basePanel
        const placement = applyPhaseTimingToPlacement(
          basePlacement,
          basePanel.duration || 5,
          phaseSegments,
        )
        const panelKey = makePanelMediaMappingKey(panel)
        panelTimelinePlacements[panelKey] = placement
        const imageUrl = extractPanelImageUrl(enrichedPanelRaw)
        const videoUrl = extractPanelVideoUrl(enrichedPanelRaw)
        const unconsumedByPanelId = collectPanelIds(enrichedPanelRaw, panel)
          .flatMap((candidatePanelId) => speechTracksByPanelId.get(candidatePanelId) || [])
          .filter((track) => !consumedSpeechTrackKeys.has(speechTrackKey(track)))
        const unconsumedByPanelOrder = (speechTracksByPanelOrder.get(Math.round(panel.order)) || [])
          .filter((track) => !consumedSpeechTrackKeys.has(speechTrackKey(track)))
        const placementStartTime = placement.startTime
        const unconsumedByTimelineStart = placementStartTime !== undefined
          ? episodeSpeechTracks
            .filter((track) => !consumedSpeechTrackKeys.has(speechTrackKey(track)))
            .filter((track) => hasTimeMatch(track, placementStartTime))
          : []
        const panelSpeechTrack = pickUnambiguousSpeechTrack(unconsumedByPanelId)
          || pickUnambiguousSpeechTrack(unconsumedByPanelOrder)
          || pickUnambiguousSpeechTrack(unconsumedByTimelineStart)
        const directAudioUrl = extractPanelAudioUrl(enrichedPanelRaw)
        if (panelSpeechTrack) consumedSpeechTrackKeys.add(speechTrackKey(panelSpeechTrack))
        const selectedSpeechTrack = panelSpeechTrack
        const audioUrl = directAudioUrl || selectedSpeechTrack?.audioUrl || ''
        if (imageUrl && !panel.startFrameAssetId) {
          panel.startFrameAssetId = makeStartFrameAssetId(sceneId, panel.id, panel.order)
        }
        if (imageUrl && panel.startFrameAssetId && !startFrameAssetsById.has(panel.startFrameAssetId)) {
          startFrameAssetsById.set(panel.startFrameAssetId, {
            id: panel.startFrameAssetId,
            type: 'image',
            path: imageUrl,
            url: imageUrl,
            prompt: panel.action,
            resolution: '',
            createdAt: Date.now(),
            bin: 'Panels',
          })
        }
        if (videoUrl) {
          const videoAssetId = makePanelMediaAssetId(sceneId, panel.id, panel.order, 'video')
          videoAssetIdByPanelId[panelKey] = videoAssetId
          if (!panelMediaAssetsById.has(videoAssetId)) {
            const videoProxyUrl = toStoriaProxyUrl(videoUrl)
            const thumbnailProxyUrl = imageUrl ? toStoriaProxyUrl(imageUrl) : undefined
            panelMediaAssetsById.set(videoAssetId, {
              id: videoAssetId,
              type: 'video',
              path: videoProxyUrl,
              url: videoProxyUrl,
              prompt: panel.action,
              resolution: '',
              duration: panel.duration,
              thumbnail: thumbnailProxyUrl,
              createdAt: Date.now(),
              bin: 'Panels',
            })
          }
        }
        if (audioUrl) {
          const audioAssetId = makePanelMediaAssetId(sceneId, panel.id, panel.order, 'audio')
          audioAssetIdByPanelId[panelKey] = audioAssetId
          if (!panelMediaAssetsById.has(audioAssetId)) {
            const audioProxyUrl = toStoriaProxyUrl(audioUrl)
            panelMediaAssetsById.set(audioAssetId, {
              id: audioAssetId,
              type: 'audio',
              path: audioProxyUrl,
              url: audioProxyUrl,
              prompt: selectedSpeechTrack?.text || panel.action,
              resolution: '',
              duration: selectedSpeechTrack?.duration || panel.duration,
              createdAt: Date.now(),
              bin: 'Panels',
            })
          }
        }
        scenePanelNodes.push(panel)
      })
      if (scenePanelNodes.length === 0) {
        throw new Error(`[StoriaImport] Scene ${sceneId} has no mappable panels via scene.panels or panel.sceneId`)
      }
      scenes.push({
        id: sceneId,
        name: sceneName,
        order: asNumber(sceneRaw.order, sceneIndex + 1),
        locationRefId: asString(sceneRaw.locationRefId) || undefined,
        panelIds: scenePanelNodes.map(s => s.id),
        description: asString(sceneRaw.description) || undefined,
      })
      panels.push(...scenePanelNodes)
  })
  appendUnmappedSpeechTrackAssets(panelMediaAssetsById)
  return {
    scenes,
    panels,
    startFrameAssets: Array.from(startFrameAssetsById.values()),
    sceneReferenceAssets: Array.from(sceneReferenceAssetsById.values()),
    panelMediaAssets: Array.from(panelMediaAssetsById.values()),
    panelMediaMappings: {
      videoAssetIdByPanelId,
      audioAssetIdByPanelId,
    },
    panelTimelinePlacements,
  }
}

function createDraftVideoClipFromPanel(panel: PanelNode, startTime: number, duration: number, assetId: string | null): TimelineClip {
  return {
    id: makeId('clip'),
    assetId,
    type: 'video',
    startTime,
    duration,
    trimStart: 0,
    trimEnd: 0,
    speed: 1,
    reversed: false,
    muted: false,
    volume: 1,
    trackIndex: 0,
    importedName: panel.title || `Panel ${panel.order}`,
    flipH: false,
    flipV: false,
    transitionIn: { type: 'none', duration: 0 },
    transitionOut: { type: 'none', duration: 0 },
    colorCorrection: {
      brightness: 0,
      contrast: 0,
      saturation: 0,
      temperature: 0,
      tint: 0,
      exposure: 0,
      highlights: 0,
      shadows: 0,
    },
    opacity: 100,
    storyMeta: {
      sceneId: panel.sceneId,
      panelId: panel.id,
      panelOrder: panel.order,
      panelTitle: panel.title,
      panelAction: panel.action,
      panelSizeText: panel.panelSizeText,
      panelSizeCode: panel.panelSizeCode,
      panelAngleText: panel.panelAngleText,
      panelAngleCode: panel.panelAngleCode,
      emotionText: panel.emotionText,
      emotionCode: panel.emotionCode,
      atmosphereText: panel.atmosphereText,
      atmosphereCode: panel.atmosphereCode,
      dialogue: panel.dialogue,
      cameraType: panel.cameraType,
      cameraAngle: panel.cameraAngle,
      cameraMotion: panel.cameraMotion,
      shotTimeline: panel.shotTimeline,
      shotTimelinePlanJson: panel.shotTimelinePlanJson,
      generationStatus: assetId ? 'ready' : 'pending',
      characterRefIds: panel.characterRefIds,
      itemRefIds: panel.itemRefIds,
      locationRefId: panel.locationRefId,
    },
  }
}

function createDraftAudioClipFromPanel(panel: PanelNode, startTime: number, duration: number, assetId: string): TimelineClip {
  return {
    id: makeId('clip-audio'),
    assetId,
    type: 'audio',
    startTime,
    duration,
    trimStart: 0,
    trimEnd: 0,
    speed: 1,
    reversed: false,
    muted: false,
    volume: 1,
    trackIndex: 3,
    importedName: panel.title || `Panel ${panel.order} Audio`,
    flipH: false,
    flipV: false,
    transitionIn: { type: 'none', duration: 0 },
    transitionOut: { type: 'none', duration: 0 },
    colorCorrection: {
      brightness: 0,
      contrast: 0,
      saturation: 0,
      temperature: 0,
      tint: 0,
      exposure: 0,
      highlights: 0,
      shadows: 0,
    },
    opacity: 100,
    storyMeta: {
      sceneId: panel.sceneId,
      panelId: panel.id,
      panelOrder: panel.order,
      panelTitle: panel.title,
      panelAction: panel.action,
      panelSizeText: panel.panelSizeText,
      panelSizeCode: panel.panelSizeCode,
      panelAngleText: panel.panelAngleText,
      panelAngleCode: panel.panelAngleCode,
      emotionText: panel.emotionText,
      emotionCode: panel.emotionCode,
      atmosphereText: panel.atmosphereText,
      atmosphereCode: panel.atmosphereCode,
      dialogue: panel.dialogue,
      cameraType: panel.cameraType,
      cameraAngle: panel.cameraAngle,
      cameraMotion: panel.cameraMotion,
      shotTimeline: panel.shotTimeline,
      shotTimelinePlanJson: panel.shotTimelinePlanJson,
      generationStatus: assetId ? 'ready' : 'pending',
      characterRefIds: panel.characterRefIds,
      itemRefIds: panel.itemRefIds,
      locationRefId: panel.locationRefId,
    },
  }
}

function createAssetFromPanel(panel: PanelNode): Asset | null {
  if (!panel.startFrameAssetId) return null
  return {
    id: panel.startFrameAssetId,
    type: 'image',
    path: '',
    url: '',
    prompt: panel.action,
    resolution: '',
    createdAt: Date.now(),
    bin: 'Panels',
  }
}

export function adaptEpisodeToProject(payload: EpisodeImportPayload): Project {
  const { scenes, panels, startFrameAssets, sceneReferenceAssets, panelMediaAssets, panelMediaMappings, panelTimelinePlacements } = collectScenesAndPanels(payload)
  const now = Date.now()
  const timeline = createDefaultTimeline('Timeline 1')
  let autoCursor = 0
  const clipPlacementByPanelKey: Record<string, { startTime: number; duration: number }> = {}
  panels.forEach((panel) => {
    const defaultDuration = panel.duration && panel.duration > 0 ? panel.duration : 5
    const key = makePanelMediaMappingKey(panel)
    const importedPlacement = panelTimelinePlacements[key]
    const duration = importedPlacement?.duration && importedPlacement.duration > 0
      ? importedPlacement.duration
      : defaultDuration
    const startTime = importedPlacement?.startTime !== undefined && importedPlacement.startTime >= 0
      ? importedPlacement.startTime
      : autoCursor
    clipPlacementByPanelKey[key] = { startTime, duration }
    autoCursor = Math.max(autoCursor, startTime + duration)
  })
  const videoClips = panels.map((panel) => {
    const key = makePanelMediaMappingKey(panel)
    const placement = clipPlacementByPanelKey[key]
    const videoAssetId = panelMediaMappings.videoAssetIdByPanelId[key] || null
    return createDraftVideoClipFromPanel(panel, placement.startTime, placement.duration, videoAssetId)
  })
  const audioClips = panels
    .map((panel) => {
      const key = makePanelMediaMappingKey(panel)
      const placement = clipPlacementByPanelKey[key]
      const audioAssetId = panelMediaMappings.audioAssetIdByPanelId[key]
      if (!audioAssetId) return null
      return createDraftAudioClipFromPanel(panel, placement.startTime, placement.duration, audioAssetId)
    })
    .filter((clip): clip is TimelineClip => Boolean(clip))
  timeline.clips = [...videoClips, ...audioClips]

  const panelAssets = panels
    .map(createAssetFromPanel)
    .filter((asset): asset is Asset => Boolean(asset))
  const mergedAssets = [
    ...startFrameAssets,
    ...panelAssets.filter(asset => !startFrameAssets.some(seed => seed.id === asset.id)),
    ...sceneReferenceAssets,
    ...panelMediaAssets,
  ]

  const charResult = mapResourceEntries(collectRawCharacters(payload), 'character')
  const locationResult = mapResourceEntries(collectRawLocations(payload), 'location')
  const itemResult = mapResourceEntries(collectRawItems(payload), 'item')

  const storyPack: StoryPack = {
    stage: 'storyboard_ready',
    scenes,
    panels: panels,
    resourceLibrary: {
      characters: charResult.entries,
      locations: locationResult.entries,
      items: itemResult.entries,
    },
    source: {
      episodeId: payload.id,
      episodeName: payload.name,
      importedAt: now,
      metadata: {
        importedFrom: 'storia-api',
        status: payload.status,
        representationType: payload.representationType,
        series: payload.series,
      },
    },
  }

  const charImageAssets = [...charResult.imageAssets, ...locationResult.imageAssets, ...itemResult.imageAssets]
  const allAssets = [...mergedAssets, ...charImageAssets]

  return {
    id: makeId('project'),
    name: payload.name || 'Imported Episode',
    createdAt: now,
    updatedAt: now,
    assets: allAssets,
    timelines: [{ ...timeline, clips: timeline.clips }],
    activeTimelineId: timeline.id,
    storyPack,
  }
}
