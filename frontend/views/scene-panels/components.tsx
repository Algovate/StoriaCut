import type { Dispatch, SetStateAction } from 'react'
import type { PanelDerivedStatus, PanelNode, PanelPriority, ScenePanelsQueryState } from '../../types/project'
import type { PanelDraft, ScenePanelRow } from './types'
import { getPanelNumberLabel, getSceneLabel, PRIORITY_LABELS, STATUS_CLASSNAMES, STATUS_LABELS, summarizePanelControls, toPriority } from './utils'

type ScenePanelsListPaneProps = {
  storyPanelsCount: number
  query: ScenePanelsQueryState
  setQuery: Dispatch<SetStateAction<ScenePanelsQueryState>>
  sceneOptions: Array<{ id: string; label: string; count: number }>
  statusCounts: Record<PanelDerivedStatus, number>
  rows: ScenePanelRow[]
  selectedPanelId: string | null
  setSelectedPanelId: (panelId: string) => void
}

export function ScenePanelsListPane({
  storyPanelsCount,
  query,
  setQuery,
  sceneOptions,
  statusCounts,
  rows,
  selectedPanelId,
  setSelectedPanelId,
}: ScenePanelsListPaneProps) {
  return (
    <section className="border-b border-zinc-800 md:border-b-0 md:border-r md:border-zinc-800 min-h-0 flex flex-col">
      <div className="p-3 border-b border-zinc-800">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-white">Scene Panels</h2>
          <span className="text-[11px] text-zinc-500">{storyPanelsCount} total</span>
        </div>
        <div className="mt-2">
          <select
            value={query.sceneFilter}
            onChange={(event) => setQuery((prev) => ({ ...prev, sceneFilter: event.target.value }))}
            className="h-8 w-full rounded-md border border-zinc-700 bg-zinc-950 px-2 text-[11px] text-zinc-200 focus:outline-none focus:border-blue-500"
          >
            {sceneOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label} ({option.count})
              </option>
            ))}
          </select>
        </div>
        <div className="mt-2">
          <input
            value={query.search}
            onChange={(event) => setQuery((prev) => ({ ...prev, search: event.target.value }))}
            placeholder="Search by action, scene or panel id"
            className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
          />
        </div>
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          <button
            onClick={() => setQuery((prev) => ({ ...prev, statusFilter: 'all' }))}
            className={`h-7 rounded border text-[11px] transition-colors ${
              query.statusFilter === 'all'
                ? 'border-zinc-500 bg-zinc-700 text-white'
                : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:text-white'
            }`}
          >
            All
          </button>
          {(Object.keys(STATUS_LABELS) as PanelDerivedStatus[]).map((status) => (
            <button
              key={status}
              onClick={() => setQuery((prev) => ({ ...prev, statusFilter: status }))}
              className={`h-7 rounded border text-[11px] transition-colors ${
                query.statusFilter === status
                  ? 'border-zinc-500 bg-zinc-700 text-white'
                  : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:text-white'
              }`}
            >
              {STATUS_LABELS[status]} ({statusCounts[status]})
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 overflow-auto">
        {!rows.length ? (
          <div className="p-4 text-xs text-zinc-500">
            No panels found with current filters.
          </div>
        ) : (
          <ul className="divide-y divide-zinc-800">
            {rows.map((row) => {
              const isSelected = selectedPanelId === row.panel.id
              const displayAction = row.panel.action || 'Untitled panel'
              const priority = toPriority(row.panel.priority)
              const panelNumberLabel = getPanelNumberLabel(row.panel)
              return (
                <li key={row.panel.id}>
                  <button
                    onClick={() => setSelectedPanelId(row.panel.id)}
                    className={`w-full text-left px-3 py-2.5 transition-colors ${isSelected ? 'bg-blue-950/30' : 'hover:bg-zinc-800/40'}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[12px] text-zinc-100 truncate">{panelNumberLabel} {displayAction}</div>
                        <div className="mt-1 flex items-center gap-1.5 min-w-0">
                          <span className="inline-flex items-center rounded border border-violet-700/50 bg-violet-950/40 px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-violet-300">
                            {getSceneLabel(row)}
                          </span>
                          <span className="text-[10px] text-zinc-500 truncate">{row.panel.id}</span>
                        </div>
                      </div>
                      <span className={`rounded border px-1.5 py-0.5 text-[9px] uppercase tracking-wide ${STATUS_CLASSNAMES[row.status]}`}>
                        {STATUS_LABELS[row.status]}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center gap-2 text-[10px] text-zinc-400">
                      <span>Priority: {PRIORITY_LABELS[priority]}</span>
                      <span>Clips: {row.clipCount}</span>
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </section>
  )
}

type ScenePanelDetailPaneProps = {
  selectedPanel: PanelNode | null
  selectedRow: ScenePanelRow | null
  selectedDraft: PanelDraft | null
  selectedDirty: boolean
  savingPanelId: string | null
  shotTimelineJsonError: string | null
  onToGen: (panelId: string) => void
  onJumpToPanel: (panelId: string) => void
  onUpdateDraft: (updater: (draft: PanelDraft) => PanelDraft) => void
  onClearShotTimelineJsonError: () => void
  onResetDraft: () => void
  onSaveDraft: () => void
}

export function ScenePanelDetailPane({
  selectedPanel,
  selectedRow,
  selectedDraft,
  selectedDirty,
  savingPanelId,
  shotTimelineJsonError,
  onToGen,
  onJumpToPanel,
  onUpdateDraft,
  onClearShotTimelineJsonError,
  onResetDraft,
  onSaveDraft,
}: ScenePanelDetailPaneProps) {
  return (
    <section className="min-h-0 overflow-auto">
      {!selectedPanel || !selectedRow || !selectedDraft ? (
        <div className="h-full flex items-center justify-center text-sm text-zinc-500">
          Select a panel to inspect and edit.
        </div>
      ) : (
        <div className="p-4 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-white">{selectedPanel.action || 'Untitled panel'}</h3>
              <div className="text-xs text-zinc-500 mt-1 flex items-center gap-2 flex-wrap">
                <span className="inline-flex items-center rounded border border-violet-700/50 bg-violet-950/40 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-violet-300">
                  {getSceneLabel(selectedRow)}
                </span>
                <span>Panel {getPanelNumberLabel(selectedPanel)}</span>
                <span>{selectedPanel.id}</span>
              </div>
            </div>
            <span className={`rounded border px-2 py-1 text-[11px] uppercase tracking-wide ${STATUS_CLASSNAMES[selectedRow.status]}`}>
              {STATUS_LABELS[selectedRow.status]}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => onToGen(selectedPanel.id)}
              className="h-8 px-3 rounded-md bg-blue-600 text-xs font-medium text-white hover:bg-blue-500 transition-colors"
            >
              Send to Gen
            </button>
            <button
              onClick={() => onJumpToPanel(selectedPanel.id)}
              className="h-8 px-3 rounded-md border border-zinc-600 bg-zinc-800 text-xs font-medium text-zinc-200 hover:text-white hover:border-zinc-500 transition-colors"
            >
              Jump to Panel
            </button>
            {!selectedRow.hasClip && (
              <span className="text-[11px] text-zinc-500">
                No linked clip yet. Jump will open editor and show notice.
              </span>
            )}
          </div>

          <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3 space-y-3">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Action</label>
              <textarea
                value={selectedDraft.action}
                onChange={(event) => onUpdateDraft((prev) => ({ ...prev, action: event.target.value }))}
                rows={4}
                placeholder="Panel action"
                className="w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500 resize-y"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Shot Timeline (JSON)</label>
              <textarea
                value={selectedDraft.shotTimelinePlanJson}
                onChange={(event) => {
                  onUpdateDraft((prev) => ({ ...prev, shotTimelinePlanJson: event.target.value }))
                  if (shotTimelineJsonError) onClearShotTimelineJsonError()
                }}
                rows={8}
                placeholder='{"shots":[{"start":0,"end":2,"camera":"close-up"}]}'
                className={`w-full rounded-md border bg-zinc-950 px-3 py-2 text-xs font-mono text-zinc-200 placeholder:text-zinc-500 focus:outline-none resize-y ${
                  shotTimelineJsonError ? 'border-red-600 focus:border-red-500' : 'border-zinc-700 focus:border-blue-500'
                }`}
              />
              {shotTimelineJsonError && (
                <div className="mt-1 text-[11px] text-red-400">{shotTimelineJsonError}</div>
              )}
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Priority</label>
              <select
                value={selectedDraft.priority}
                onChange={(event) => {
                  const next = Number(event.target.value) as PanelPriority
                  onUpdateDraft((prev) => ({ ...prev, priority: toPriority(next) }))
                }}
                className="h-9 w-full rounded-md border border-zinc-700 bg-zinc-950 px-3 text-sm text-zinc-200 focus:outline-none focus:border-blue-500"
              >
                <option value={1}>High</option>
                <option value={2}>Normal</option>
                <option value={3}>Low</option>
              </select>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                onClick={onResetDraft}
                disabled={!selectedDirty || savingPanelId === selectedPanel.id}
                className={`h-8 px-3 rounded-md border text-xs font-medium transition-colors ${
                  selectedDirty && savingPanelId !== selectedPanel.id
                    ? 'border-zinc-600 bg-zinc-800 text-zinc-200 hover:text-white hover:border-zinc-500'
                    : 'border-zinc-800 bg-zinc-900 text-zinc-600 cursor-not-allowed'
                }`}
              >
                Reset
              </button>
              <button
                onClick={onSaveDraft}
                disabled={!selectedDirty || savingPanelId === selectedPanel.id}
                className={`h-8 px-3 rounded-md text-xs font-medium transition-colors ${
                  selectedDirty && savingPanelId !== selectedPanel.id
                    ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                    : 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
                }`}
              >
                {savingPanelId === selectedPanel.id ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-zinc-900/40 p-3">
            <div className="text-[11px] text-zinc-400">Metadata</div>
            <div className="mt-2 text-xs text-zinc-300 leading-relaxed">
              {summarizePanelControls(selectedPanel) || 'No camera metadata.'}
            </div>
            <div className="mt-2 text-[11px] text-zinc-500">
              Linked clips: {selectedRow.clipCount} · Generated assets: {(selectedPanel.generatedAssetIds?.length || 0)}
              {selectedRow.hasGenerated && selectedPanel.startFrameAssetId ? ` · Start frame: ${selectedPanel.startFrameAssetId}` : ''}
              {' · '}
              Plan JSON: {selectedPanel.shotTimelinePlanJson?.trim() ? 'set' : 'empty'}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
