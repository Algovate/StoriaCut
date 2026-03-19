import { useCallback, useMemo } from 'react'
import type { PromptProfile } from '../types/project'
import {
  normalizePromptProfile,
  type PromptProfileBlockName,
  type PromptProfileBlockField,
} from '../lib/prompt-profile'

type PromptProfileUpdater = PromptProfile | ((prev: PromptProfile) => PromptProfile)

interface UseProjectPromptProfileEditorParams {
  currentProjectId: string | null
  promptProfile?: PromptProfile | null
  updateProjectPromptProfile: (projectId: string, updater: PromptProfileUpdater) => void
}

export function useProjectPromptProfileEditor({
  currentProjectId,
  promptProfile,
  updateProjectPromptProfile,
}: UseProjectPromptProfileEditorParams) {
  const normalizedPromptProfile = useMemo(
    () => normalizePromptProfile(promptProfile),
    [promptProfile],
  )

  const patchPromptProfile = useCallback((patch: Partial<PromptProfile>) => {
    if (!currentProjectId) return
    updateProjectPromptProfile(currentProjectId, (prev) => ({
      ...prev,
      ...patch,
    }))
  }, [currentProjectId, updateProjectPromptProfile])

  const patchPromptProfileBlock = useCallback((
    block: PromptProfileBlockName,
    key: PromptProfileBlockField,
    value: string,
  ) => {
    if (!currentProjectId) return
    updateProjectPromptProfile(currentProjectId, (prev) => ({
      ...prev,
      [block]: {
        ...(prev[block] || {}),
        [key]: value,
      },
    }))
  }, [currentProjectId, updateProjectPromptProfile])

  return {
    promptProfile: normalizedPromptProfile,
    patchPromptProfile,
    patchPromptProfileBlock,
  }
}
