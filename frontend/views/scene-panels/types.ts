import type { PanelDerivedStatus, PanelNode, PanelPriority } from '../../types/project'

export type PanelDraft = {
  action: string
  shotTimelinePlanJson: string
  priority: PanelPriority
}

export type ScenePanelRow = {
  panel: PanelNode
  sceneName: string
  sceneOrder: number
  panelOrder: number
  status: PanelDerivedStatus
  hasClip: boolean
  clipCount: number
  hasGenerated: boolean
  searchText: string
}

export type SceneOption = {
  id: string
  label: string
  count: number
}
