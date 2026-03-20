import { useCallback, useEffect, useMemo, useState } from 'react'
import { useProjects } from '../contexts/ProjectContext'
import type { ScenePanelsQueryState, TimelineClip } from '../types/project'
import { ScenePanelDetailPane, ScenePanelsListPane } from './scene-panels/components'
import type { PanelDraft } from './scene-panels/types'
import {
  buildScenePanelRows,
  buildSceneOptions,
  DEFAULT_QUERY,
  filterAndSortRows,
  getPanelDraft,
  getStatusCounts,
  isDraftDirty,
  trimText,
} from './scene-panels/utils'

export function ScenePanels() {
  const {
    currentProject,
    currentProjectId,
    updateStoryPack,
    setCurrentTab,
    setGenSpaceIntent,
    requestEditorPanelFocus,
    notifyGlobal,
  } = useProjects()
  const [query, setQuery] = useState<ScenePanelsQueryState>(DEFAULT_QUERY)
  const [selectedPanelId, setSelectedPanelId] = useState<string | null>(null)
  const [draftByPanelId, setDraftByPanelId] = useState<Record<string, PanelDraft>>({})
  const [savingPanelId, setSavingPanelId] = useState<string | null>(null)
  const [shotTimelineJsonError, setShotTimelineJsonError] = useState<string | null>(null)

  const storyScenes = currentProject?.storyPack?.scenes || []
  const storyPanels = currentProject?.storyPack?.panels || []
  const allTimelineClips = useMemo<TimelineClip[]>(
    () => (currentProject?.timelines || []).flatMap((timeline) => timeline.clips || []),
    [currentProject?.timelines],
  )

  const panelIdsWithClips = useMemo(() => {
    const ids = new Set<string>()
    for (const clip of allTimelineClips) {
      const panelId = clip.storyMeta?.panelId
      if (panelId) ids.add(panelId)
    }
    return ids
  }, [allTimelineClips])

  const panelClipCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const clip of allTimelineClips) {
      const panelId = clip.storyMeta?.panelId
      if (!panelId) continue
      counts.set(panelId, (counts.get(panelId) || 0) + 1)
    }
    return counts
  }, [allTimelineClips])

  const sceneNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const scene of storyScenes) {
      map.set(scene.id, scene.name || scene.id)
    }
    return map
  }, [storyScenes])

  const sceneOrderById = useMemo(() => {
    const map = new Map<string, number>()
    for (const scene of storyScenes) {
      map.set(scene.id, Number.isFinite(scene.order) ? scene.order : Number.MAX_SAFE_INTEGER)
    }
    return map
  }, [storyScenes])

  const allRows = useMemo(
    () => buildScenePanelRows({
      storyPanels,
      sceneNameById,
      sceneOrderById,
      panelIdsWithClips,
      panelClipCounts,
    }),
    [panelClipCounts, panelIdsWithClips, sceneNameById, sceneOrderById, storyPanels],
  )

  const statusCounts = useMemo(() => getStatusCounts(allRows), [allRows])
  const sceneOptions = useMemo(() => buildSceneOptions(allRows, storyScenes), [allRows, storyScenes])
  const filteredRows = useMemo(() => filterAndSortRows(allRows, query), [allRows, query])

  useEffect(() => {
    if (!filteredRows.length) {
      setSelectedPanelId(null)
      return
    }
    const hasSelection = !!selectedPanelId && filteredRows.some((row) => row.panel.id === selectedPanelId)
    if (!hasSelection) {
      setSelectedPanelId(filteredRows[0].panel.id)
    }
  }, [filteredRows, selectedPanelId])

  const selectedRow = useMemo(
    () => (selectedPanelId ? filteredRows.find((row) => row.panel.id === selectedPanelId) || null : null),
    [filteredRows, selectedPanelId],
  )
  const selectedPanel = selectedRow?.panel || null
  const selectedDraft = selectedPanel
    ? (draftByPanelId[selectedPanel.id] || getPanelDraft(selectedPanel))
    : null
  const selectedDirty = selectedPanel && selectedDraft ? isDraftDirty(selectedPanel, selectedDraft) : false

  const updateSelectedDraft = useCallback((updater: (draft: PanelDraft) => PanelDraft) => {
    if (!selectedPanel) return
    setDraftByPanelId((prev) => {
      const current = prev[selectedPanel.id] || getPanelDraft(selectedPanel)
      return {
        ...prev,
        [selectedPanel.id]: updater(current),
      }
    })
  }, [selectedPanel])

  useEffect(() => {
    setShotTimelineJsonError(null)
  }, [selectedPanelId])

  const handleToGen = useCallback((panelId: string) => {
    if (!panelId) return
    setGenSpaceIntent({
      type: 'panel',
      sourcePanelId: panelId,
      mode: 'video',
    })
    setCurrentTab('gen-space')
  }, [setCurrentTab, setGenSpaceIntent])

  const handleJumpToPanel = useCallback((panelId: string) => {
    if (!panelId) return
    requestEditorPanelFocus(panelId)
    setCurrentTab('video-editor')
  }, [requestEditorPanelFocus, setCurrentTab])

  const handleSaveSelected = useCallback(() => {
    if (!selectedPanel || !selectedDraft || !selectedDirty) return
    if (!currentProjectId) {
      notifyGlobal('error', 'No active project.')
      return
    }

    const shotTimelineJson = selectedDraft.shotTimelinePlanJson
    if (shotTimelineJson.trim().length > 0) {
      try {
        JSON.parse(shotTimelineJson)
        setShotTimelineJsonError(null)
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Invalid JSON format.'
        const message = `Shot timeline JSON is invalid: ${detail}`
        setShotTimelineJsonError(message)
        notifyGlobal('error', 'Shot timeline JSON is invalid.')
        return
      }
    } else {
      setShotTimelineJsonError(null)
    }

    setSavingPanelId(selectedPanel.id)
    try {
      updateStoryPack(currentProjectId, (storyPack) => ({
        ...storyPack,
        panels: storyPack.panels.map((panel) => {
          if (panel.id !== selectedPanel.id) return panel
          return {
            ...panel,
            action: trimText(selectedDraft.action),
            shotTimelinePlanJson: shotTimelineJson.trim().length > 0 ? shotTimelineJson : undefined,
            priority: selectedDraft.priority,
          }
        }),
      }))
      setDraftByPanelId((prev) => {
        const next = { ...prev }
        delete next[selectedPanel.id]
        return next
      })
      notifyGlobal('success', 'Panel updated.')
    } catch (error) {
      notifyGlobal('error', 'Failed to save panel fields.')
      console.error(error)
    } finally {
      setSavingPanelId(null)
    }
  }, [currentProjectId, notifyGlobal, selectedDirty, selectedDraft, selectedPanel, updateStoryPack])

  const handleResetSelectedDraft = useCallback(() => {
    if (!selectedPanel) return
    setDraftByPanelId((prev) => {
      const next = { ...prev }
      delete next[selectedPanel.id]
      return next
    })
    setShotTimelineJsonError(null)
  }, [selectedPanel])

  return (
    <div className="h-full bg-zinc-950 p-3">
      <div className="h-full rounded-lg border border-zinc-800 bg-zinc-900 overflow-hidden md:grid md:grid-cols-[minmax(280px,34%)_1fr]">
        <ScenePanelsListPane
          storyPanelsCount={storyPanels.length}
          query={query}
          setQuery={setQuery}
          sceneOptions={sceneOptions}
          statusCounts={statusCounts}
          rows={filteredRows}
          selectedPanelId={selectedPanelId}
          setSelectedPanelId={setSelectedPanelId}
        />
        <ScenePanelDetailPane
          selectedPanel={selectedPanel}
          selectedRow={selectedRow}
          selectedDraft={selectedDraft}
          selectedDirty={selectedDirty}
          savingPanelId={savingPanelId}
          shotTimelineJsonError={shotTimelineJsonError}
          onToGen={handleToGen}
          onJumpToPanel={handleJumpToPanel}
          onUpdateDraft={updateSelectedDraft}
          onClearShotTimelineJsonError={() => setShotTimelineJsonError(null)}
          onResetDraft={handleResetSelectedDraft}
          onSaveDraft={handleSaveSelected}
        />
      </div>
    </div>
  )
}
