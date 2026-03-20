import type { PanelDerivedStatus, PanelNode, PanelPriority, SceneNode, ScenePanelsQueryState } from '../../types/project'
import type { PanelDraft, SceneOption, ScenePanelRow } from './types'

export const DEFAULT_QUERY: ScenePanelsQueryState = {
  sceneFilter: 'all',
  search: '',
  statusFilter: 'all',
  sort: 'scene-panel-order',
}

export const STATUS_LABELS: Record<PanelDerivedStatus, string> = {
  unlinked: 'Unlinked',
  ready: 'Ready',
  generated: 'Generated',
}

export const PRIORITY_LABELS: Record<PanelPriority, string> = {
  1: 'High',
  2: 'Normal',
  3: 'Low',
}

export const STATUS_CLASSNAMES: Record<PanelDerivedStatus, string> = {
  unlinked: 'border-amber-700/50 bg-amber-950/40 text-amber-300',
  ready: 'border-sky-700/50 bg-sky-950/40 text-sky-300',
  generated: 'border-emerald-700/50 bg-emerald-950/40 text-emerald-300',
}

export function toPriority(value: number | undefined): PanelPriority {
  if (value === 1 || value === 2 || value === 3) return value
  return 2
}

export function getPanelNumberLabel(panel: PanelNode): string {
  if (Number.isFinite(panel.order) && panel.order > 0) return `#${panel.order}`
  return '#-'
}

export function getSceneLabel(row: Pick<ScenePanelRow, 'sceneName' | 'sceneOrder'>): string {
  if (Number.isFinite(row.sceneOrder) && row.sceneOrder !== Number.MAX_SAFE_INTEGER && row.sceneOrder > 0) {
    return `S${row.sceneOrder} · ${row.sceneName}`
  }
  return `S- · ${row.sceneName}`
}

export function summarizePanelControls(panel: PanelNode): string {
  const segments: string[] = []
  const panelSize = panel.panelSizeText || panel.cameraType
  const panelAngle = panel.panelAngleText || panel.cameraAngle
  const emotion = panel.emotionText || panel.emotion
  if (panelSize) segments.push(`景别:${panelSize}`)
  if (panelAngle) segments.push(`角度:${panelAngle}`)
  if (emotion) segments.push(`情感:${emotion}`)
  if (panel.atmosphereText) segments.push(`氛围:${panel.atmosphereText}`)
  return segments.join(' · ')
}

export function getPanelDraft(panel: PanelNode): PanelDraft {
  return {
    action: panel.action || '',
    shotTimelinePlanJson: panel.shotTimelinePlanJson || '',
    priority: toPriority(panel.priority),
  }
}

export function isDraftDirty(panel: PanelNode, draft: PanelDraft): boolean {
  const current = getPanelDraft(panel)
  return (
    current.action !== draft.action
    || current.shotTimelinePlanJson !== draft.shotTimelinePlanJson
    || current.priority !== draft.priority
  )
}

export function trimText(value: string): string {
  return value.trim()
}

export function buildScenePanelRows(args: {
  storyPanels: PanelNode[]
  sceneNameById: Map<string, string>
  sceneOrderById: Map<string, number>
  panelIdsWithClips: Set<string>
  panelClipCounts: Map<string, number>
}): ScenePanelRow[] {
  const { storyPanels, sceneNameById, sceneOrderById, panelIdsWithClips, panelClipCounts } = args
  return storyPanels.map((panel) => {
    const sceneOrder = panel.sceneId ? (sceneOrderById.get(panel.sceneId) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER
    const panelOrder = Number.isFinite(panel.order) ? panel.order : Number.MAX_SAFE_INTEGER
    const hasClip = panelIdsWithClips.has(panel.id)
    const hasGenerated = !!panel.startFrameAssetId || (panel.generatedAssetIds?.length || 0) > 0
    const status: PanelDerivedStatus = hasClip ? (hasGenerated ? 'generated' : 'ready') : 'unlinked'
    const sceneName = panel.sceneId ? (sceneNameById.get(panel.sceneId) || panel.sceneId) : 'Unassigned Scene'
    const searchText = [
      panel.id,
      panel.action || '',
      sceneName,
      Number.isFinite(sceneOrder) && sceneOrder !== Number.MAX_SAFE_INTEGER ? `s${sceneOrder}` : '',
    ].join(' ').toLowerCase()
    return {
      panel,
      sceneName,
      sceneOrder,
      panelOrder,
      status,
      hasClip,
      clipCount: panelClipCounts.get(panel.id) || 0,
      hasGenerated,
      searchText,
    }
  })
}

export function getStatusCounts(rows: ScenePanelRow[]): Record<PanelDerivedStatus, number> {
  const counts: Record<PanelDerivedStatus, number> = {
    unlinked: 0,
    ready: 0,
    generated: 0,
  }
  for (const row of rows) {
    counts[row.status] += 1
  }
  return counts
}

export function buildSceneOptions(rows: ScenePanelRow[], storyScenes: SceneNode[]): SceneOption[] {
  const counts = new Map<string, number>()
  let unassignedCount = 0
  for (const row of rows) {
    const sceneId = row.panel.sceneId
    if (!sceneId) {
      unassignedCount += 1
      continue
    }
    counts.set(sceneId, (counts.get(sceneId) || 0) + 1)
  }

  const orderedSceneOptions = [...storyScenes]
    .sort((a, b) => {
      const ao = Number.isFinite(a.order) ? a.order : Number.MAX_SAFE_INTEGER
      const bo = Number.isFinite(b.order) ? b.order : Number.MAX_SAFE_INTEGER
      if (ao !== bo) return ao - bo
      return a.id.localeCompare(b.id)
    })
    .map((scene) => ({
      id: scene.id,
      label: Number.isFinite(scene.order) ? `S${scene.order} · ${scene.name || scene.id}` : (scene.name || scene.id),
      count: counts.get(scene.id) || 0,
    }))

  return [
    { id: 'all', label: 'All scenes', count: rows.length },
    ...orderedSceneOptions,
    { id: 'unassigned', label: 'Unassigned Scene', count: unassignedCount },
  ]
}

export function filterAndSortRows(rows: ScenePanelRow[], query: ScenePanelsQueryState): ScenePanelRow[] {
  const searchKeyword = query.search.trim().toLowerCase()
  const filtered = rows.filter((row) => {
    const rowSceneFilter = row.panel.sceneId || 'unassigned'
    if (query.sceneFilter !== 'all' && query.sceneFilter !== rowSceneFilter) return false
    if (query.statusFilter !== 'all' && row.status !== query.statusFilter) return false
    if (searchKeyword && !row.searchText.includes(searchKeyword)) return false
    return true
  })

  if (query.sort === 'scene-panel-order') {
    filtered.sort((a, b) => {
      if (a.sceneOrder !== b.sceneOrder) return a.sceneOrder - b.sceneOrder
      if (a.panelOrder !== b.panelOrder) return a.panelOrder - b.panelOrder
      return a.panel.id.localeCompare(b.panel.id)
    })
  }

  return filtered
}
