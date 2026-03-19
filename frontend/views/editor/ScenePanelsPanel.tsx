import { useMemo } from 'react'
import type { PanelNode, SceneNode } from '../../types/project'

interface ScenePanelsPanelProps {
  storyScenes: SceneNode[]
  storyPanels: PanelNode[]
  sceneFilterId: string
  panelFilterId: string
  setSceneFilterId: (sceneId: string) => void
  setPanelFilterId: (panelId: string) => void
  onToGen: (panelId: string) => void
  onJumpToPanel: (panelId: string) => void
  panelIdsWithClips: Set<string>
}

const truncate = (value: string | undefined, max = 56): string => {
  if (!value) return ''
  return value.length > max ? `${value.slice(0, max)}...` : value
}

const summarizePanelControls = (panel: PanelNode): string => {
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

export function ScenePanelsPanel({
  storyScenes,
  storyPanels,
  sceneFilterId,
  panelFilterId,
  setSceneFilterId,
  setPanelFilterId,
  onToGen,
  onJumpToPanel,
  panelIdsWithClips,
}: ScenePanelsPanelProps) {
  const orderedScenes = useMemo(
    () => [...storyScenes].sort((a, b) => a.order - b.order),
    [storyScenes],
  )

  const sceneOrderById = useMemo(
    () => new Map(orderedScenes.map((scene) => [scene.id, scene.order])),
    [orderedScenes],
  )

  const orderedPanels = useMemo(
    () => [...storyPanels].sort((a, b) => {
      const aSceneOrder = a.sceneId ? (sceneOrderById.get(a.sceneId) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER
      const bSceneOrder = b.sceneId ? (sceneOrderById.get(b.sceneId) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER
      if (aSceneOrder !== bSceneOrder) return aSceneOrder - bSceneOrder
      const aOrder = a.order > 0 ? a.order : Number.MAX_SAFE_INTEGER
      const bOrder = b.order > 0 ? b.order : Number.MAX_SAFE_INTEGER
      if (aOrder !== bOrder) return aOrder - bOrder
      return a.id.localeCompare(b.id)
    }),
    [storyPanels, sceneOrderById],
  )
  const duplicatePanelOrderSet = useMemo(() => {
    const counts = new Map<number, number>()
    for (const panel of storyPanels) {
      if (!Number.isFinite(panel.order)) continue
      counts.set(panel.order, (counts.get(panel.order) || 0) + 1)
    }
    const duplicates = new Set<number>()
    counts.forEach((count, order) => {
      if (count > 1) duplicates.add(order)
    })
    return duplicates
  }, [storyPanels])
  const getPanelNumberLabel = useMemo(() => {
    return (panel: PanelNode, fallbackIndex: number): string => {
      const panelOrder = Number.isFinite(panel.order) ? panel.order : (fallbackIndex + 1)
      if (!duplicatePanelOrderSet.has(panelOrder)) return `#${panelOrder}`
      const sceneOrder = panel.sceneId ? sceneOrderById.get(panel.sceneId) : undefined
      if (sceneOrder && sceneOrder > 0) return `S${sceneOrder}-#${panelOrder}`
      return `#${panelOrder}`
    }
  }, [duplicatePanelOrderSet, sceneOrderById])

  const visiblePanels = useMemo(
    () => orderedPanels.filter((panel) => sceneFilterId === 'all' || panel.sceneId === sceneFilterId),
    [orderedPanels, sceneFilterId],
  )

  const panelsByScene = useMemo(() => {
    const byScene = new Map<string, PanelNode[]>()
    for (const scene of orderedScenes) {
      byScene.set(scene.id, [])
    }

    for (const panel of visiblePanels) {
      if (panel.sceneId && byScene.has(panel.sceneId)) {
        byScene.get(panel.sceneId)!.push(panel)
      }
    }

    return byScene
  }, [orderedScenes, visiblePanels])

  const selectedPanel = useMemo(
    () => (panelFilterId === 'all' ? null : visiblePanels.find((panel) => panel.id === panelFilterId) || null),
    [panelFilterId, visiblePanels],
  )
  const selectedPanelIndex = useMemo(
    () => (selectedPanel ? visiblePanels.findIndex((panel) => panel.id === selectedPanel.id) : -1),
    [selectedPanel, visiblePanels],
  )
  const prevPanel = selectedPanelIndex > 0 ? visiblePanels[selectedPanelIndex - 1] : null
  const nextPanel = selectedPanelIndex >= 0 && selectedPanelIndex < visiblePanels.length - 1
    ? visiblePanels[selectedPanelIndex + 1]
    : null
  const canJumpSelectedPanel = !!selectedPanel && panelIdsWithClips.has(selectedPanel.id)

  return (
    <div className="bg-zinc-900 overflow-auto h-full">
      <div className="p-3 pb-2 border-b border-zinc-800">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Scene / Panels</h3>
          <span className="text-[10px] text-zinc-500">{storyPanels.length} panels</span>
        </div>
      </div>

      {storyPanels.length === 0 ? (
        <div className="p-4 text-xs text-zinc-500">No scene or panel data in this project.</div>
      ) : (
        <div className="p-3 space-y-3">
          <div className="space-y-2">
            <select
              value={sceneFilterId}
              onChange={(e) => {
                setSceneFilterId(e.target.value)
                setPanelFilterId('all')
              }}
              className="w-full h-8 rounded-md border border-zinc-700 bg-zinc-900 px-2 text-[11px] text-zinc-300 focus:outline-none focus:border-blue-500"
            >
              <option value="all">All scenes</option>
              {orderedScenes.map(scene => (
                <option key={scene.id} value={scene.id}>
                  {scene.name}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-2">
              <select
                value={panelFilterId}
                onChange={(e) => setPanelFilterId(e.target.value)}
                className="flex-1 h-8 rounded-md border border-zinc-700 bg-zinc-900 px-2 text-[11px] text-zinc-300 focus:outline-none focus:border-blue-500"
              >
                <option value="all">All panels</option>
                {visiblePanels.map((panel, index) => (
                  <option key={panel.id} value={panel.id}>
                    {`${getPanelNumberLabel(panel, index)} ${truncate(panel.title || panel.action || 'Untitled panel', 28)}`}
                  </option>
                ))}
              </select>
              <button
                onClick={() => selectedPanel && onToGen(selectedPanel.id)}
                disabled={!selectedPanel}
                className={`h-8 px-2 rounded-md text-[11px] font-medium transition-colors ${
                  selectedPanel
                    ? 'bg-blue-600 text-white hover:bg-blue-500'
                    : 'bg-zinc-900 text-zinc-500 cursor-not-allowed'
                }`}
                title="Open selected panel in Gen Space"
              >
                To Gen
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => prevPanel && setPanelFilterId(prevPanel.id)}
                disabled={!prevPanel}
                className={`h-7 px-2 rounded border text-[10px] transition-colors ${
                  prevPanel
                    ? 'border-zinc-700 bg-zinc-800 text-zinc-300 hover:text-white hover:border-zinc-500'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-600 cursor-not-allowed'
                }`}
                title="Select previous panel"
              >
                Prev
              </button>
              <button
                onClick={() => nextPanel && setPanelFilterId(nextPanel.id)}
                disabled={!nextPanel}
                className={`h-7 px-2 rounded border text-[10px] transition-colors ${
                  nextPanel
                    ? 'border-zinc-700 bg-zinc-800 text-zinc-300 hover:text-white hover:border-zinc-500'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-600 cursor-not-allowed'
                }`}
                title="Select next panel"
              >
                Next
              </button>
              <button
                onClick={() => selectedPanel && onJumpToPanel(selectedPanel.id)}
                disabled={!canJumpSelectedPanel}
                className={`h-7 px-2 rounded border text-[10px] transition-colors ${
                  canJumpSelectedPanel
                    ? 'border-blue-700 bg-blue-950/40 text-blue-300 hover:text-white hover:border-blue-500'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-600 cursor-not-allowed'
                }`}
                title="Jump timeline to selected panel"
              >
                Jump
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {orderedScenes
              .filter(scene => sceneFilterId === 'all' || scene.id === sceneFilterId)
              .map(scene => {
                const scenePanels = (panelsByScene.get(scene.id) || []).filter(
                  panel => panelFilterId === 'all' || panel.id === panelFilterId,
                )
                if (scenePanels.length === 0) return null

                return (
                  <div key={scene.id} className="rounded-lg border border-zinc-800 overflow-hidden">
                    <div className="px-2.5 py-1.5 bg-zinc-800/50 flex items-center justify-between">
                      <button
                        onClick={() => {
                          setSceneFilterId(scene.id)
                          setPanelFilterId('all')
                        }}
                        className="text-left text-[11px] font-medium text-zinc-200 hover:text-white transition-colors truncate"
                        title={`Filter by ${scene.name}`}
                      >
                        {scene.name}
                      </button>
                      <span className="text-[10px] text-zinc-500">{scenePanels.length}</span>
                    </div>

                    <div className="divide-y divide-zinc-800/70">
                      {scenePanels.map((panel, panelIndex) => {
                        const isSelected = panel.id === panelFilterId
                        const hasClip = panelIdsWithClips.has(panel.id)
                        const panelNumberLabel = getPanelNumberLabel(panel, panelIndex)
                        const displayTitle = panel.title || truncate(panel.action || 'Untitled panel', 36)
                        return (
                          <div key={panel.id} className={`p-2 ${isSelected ? 'bg-blue-950/25' : 'bg-zinc-900/20'}`}>
                            <button
                              onClick={() => {
                                setSceneFilterId(scene.id)
                                setPanelFilterId(panel.id)
                              }}
                              className="w-full text-left"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="text-[11px] text-zinc-200 truncate">
                                    {`${panelNumberLabel} ${displayTitle}`}
                                  </div>
                                  <div className="text-[10px] text-zinc-500 mt-0.5 leading-relaxed">
                                    {truncate(panel.action || 'No action text', 72)}
                                  </div>
                                  {summarizePanelControls(panel) && (
                                    <div
                                      className="text-[10px] text-zinc-400 mt-1 leading-relaxed truncate"
                                      title={summarizePanelControls(panel)}
                                    >
                                      {summarizePanelControls(panel)}
                                    </div>
                                  )}
                                </div>
                                <span className={`text-[9px] uppercase tracking-wider ${hasClip ? 'text-emerald-400' : 'text-zinc-600'}`}>
                                  {hasClip ? 'Linked' : 'Unlinked'}
                                </span>
                              </div>
                            </button>

                            <div className="mt-2 flex items-center justify-end gap-1.5">
                              <button
                                onClick={() => onToGen(panel.id)}
                                className="px-2 py-1 rounded border border-zinc-700 bg-zinc-800 text-[10px] text-zinc-300 hover:text-white hover:border-zinc-500 transition-colors"
                              >
                                To Gen
                              </button>
                              <button
                                onClick={() => onJumpToPanel(panel.id)}
                                disabled={!hasClip}
                                className={`px-2 py-1 rounded border text-[10px] transition-colors ${
                                  hasClip
                                    ? 'border-blue-700 bg-blue-950/40 text-blue-300 hover:text-white hover:border-blue-500'
                                    : 'border-zinc-800 bg-zinc-900 text-zinc-600 cursor-not-allowed'
                                }`}
                              >
                                Jump
                              </button>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
          </div>
        </div>
      )}
    </div>
  )
}
