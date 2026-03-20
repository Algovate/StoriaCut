import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { backendFetch, resetBackendCredentials } from '../lib/backend'
import type { TurnaroundStyleRule } from '../types/project'
import { DEFAULT_TURNAROUND_STYLE_RULES, normalizeTurnaroundStyleRules } from '../lib/turnaround-template'
import {
  getStoriaSessionStatus,
  setStoriaRuntimeBaseUrl,
  type StoriaConnectionStatus,
} from '../lib/storia-api'

export interface InferenceSettings {
  steps: number
  useUpscaler: boolean
}

export interface FastModelSettings {
  useUpscaler: boolean
}

export interface AppSettings {
  useTorchCompile: boolean
  loadOnStartup: boolean
  hasVolcApiKey: boolean
  hasYunwuApiKey: boolean
  hasMinimaxApiKey: boolean
  yunwuTaskTimeoutSeconds: number
  userPrefersApiVideoGenerations: boolean
  hasGeminiApiKey: boolean
  hasStoriaApiToken: boolean
  useLocalTextEncoder: boolean
  fastModel: FastModelSettings
  proModel: InferenceSettings
  promptCacheSize: number
  promptEnhancerEnabledT2V: boolean
  promptEnhancerEnabledI2V: boolean
  storiaBaseUrl: string
  seedLocked: boolean
  lockedSeed: number
  turnaroundStyleRules: TurnaroundStyleRule[]
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  useTorchCompile: false,
  loadOnStartup: true,
  hasVolcApiKey: false,
  hasYunwuApiKey: false,
  hasMinimaxApiKey: false,
  yunwuTaskTimeoutSeconds: 900,
  userPrefersApiVideoGenerations: false,
  hasGeminiApiKey: false,
  hasStoriaApiToken: false,
  useLocalTextEncoder: false,
  fastModel: { useUpscaler: true },
  proModel: { steps: 20, useUpscaler: true },
  promptCacheSize: 1,
  promptEnhancerEnabledT2V: false,
  promptEnhancerEnabledI2V: false,
  storiaBaseUrl: '',
  seedLocked: false,
  lockedSeed: 42,
  turnaroundStyleRules: [...DEFAULT_TURNAROUND_STYLE_RULES],
}

type BackendProcessStatus = 'alive' | 'restarting' | 'dead'

interface AppSettingsContextValue {
  settings: AppSettings
  isLoaded: boolean
  runtimePolicyLoaded: boolean
  updateSettings: (patch: Partial<AppSettings> | ((prev: AppSettings) => AppSettings)) => void
  refreshSettings: () => Promise<void>
  saveVolcApiKey: (value: string) => Promise<void>
  saveYunwuApiKey: (value: string) => Promise<void>
  saveMinimaxApiKey: (value: string) => Promise<void>
  saveGeminiApiKey: (value: string) => Promise<void>
  saveStoriaApiToken: (value: string) => Promise<void>
  forceApiGenerations: boolean
  shouldVideoGenerateWithApi: boolean
  storiaConnection: StoriaConnectionStatus
  isStoriaStatusLoading: boolean
  refreshStoriaStatus: () => Promise<StoriaConnectionStatus>
}

const AppSettingsContext = createContext<AppSettingsContextValue | null>(null)
const EMPTY_STORIA_CONNECTION_STATUS: StoriaConnectionStatus = {
  connected: false,
  baseUrl: 'http://localhost:3000',
  lastCheckedAt: 0,
}

function toBackendProcessStatus(value: unknown): BackendProcessStatus | null {
  if (!value || typeof value !== 'object') {
    return null
  }

  const record = value as { status?: unknown }
  if (record.status === 'alive' || record.status === 'restarting' || record.status === 'dead') {
    return record.status
  }
  return null
}

function normalizeAppSettings(data: Partial<AppSettings>): AppSettings {
  return {
    useTorchCompile: data.useTorchCompile ?? DEFAULT_APP_SETTINGS.useTorchCompile,
    loadOnStartup: data.loadOnStartup ?? DEFAULT_APP_SETTINGS.loadOnStartup,
    hasVolcApiKey: data.hasVolcApiKey ?? DEFAULT_APP_SETTINGS.hasVolcApiKey,
    hasYunwuApiKey: data.hasYunwuApiKey ?? DEFAULT_APP_SETTINGS.hasYunwuApiKey,
    hasMinimaxApiKey: data.hasMinimaxApiKey ?? DEFAULT_APP_SETTINGS.hasMinimaxApiKey,
    yunwuTaskTimeoutSeconds: data.yunwuTaskTimeoutSeconds ?? DEFAULT_APP_SETTINGS.yunwuTaskTimeoutSeconds,
    userPrefersApiVideoGenerations: data.userPrefersApiVideoGenerations ?? DEFAULT_APP_SETTINGS.userPrefersApiVideoGenerations,
    hasGeminiApiKey: data.hasGeminiApiKey ?? DEFAULT_APP_SETTINGS.hasGeminiApiKey,
    hasStoriaApiToken: data.hasStoriaApiToken ?? DEFAULT_APP_SETTINGS.hasStoriaApiToken,
    useLocalTextEncoder: data.useLocalTextEncoder ?? DEFAULT_APP_SETTINGS.useLocalTextEncoder,
    fastModel: data.fastModel ?? DEFAULT_APP_SETTINGS.fastModel,
    proModel: data.proModel ?? DEFAULT_APP_SETTINGS.proModel,
    promptCacheSize: data.promptCacheSize ?? DEFAULT_APP_SETTINGS.promptCacheSize,
    promptEnhancerEnabledT2V: data.promptEnhancerEnabledT2V ?? DEFAULT_APP_SETTINGS.promptEnhancerEnabledT2V,
    promptEnhancerEnabledI2V: data.promptEnhancerEnabledI2V ?? DEFAULT_APP_SETTINGS.promptEnhancerEnabledI2V,
    storiaBaseUrl: data.storiaBaseUrl ?? DEFAULT_APP_SETTINGS.storiaBaseUrl,
    seedLocked: data.seedLocked ?? DEFAULT_APP_SETTINGS.seedLocked,
    lockedSeed: data.lockedSeed ?? DEFAULT_APP_SETTINGS.lockedSeed,
    turnaroundStyleRules: normalizeTurnaroundStyleRules(data.turnaroundStyleRules),
  }
}

export function AppSettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS)
  const [isLoaded, setIsLoaded] = useState(false)
  const [runtimePolicyLoaded, setRuntimePolicyLoaded] = useState(false)
  const [forceApiGenerations, setForceApiGenerations] = useState(true)
  const [backendProcessStatus, setBackendProcessStatus] = useState<BackendProcessStatus | null>(null)
  const [storiaConnection, setStoriaConnection] = useState<StoriaConnectionStatus>(EMPTY_STORIA_CONNECTION_STATUS)
  const [isStoriaStatusLoading, setIsStoriaStatusLoading] = useState(false)

  useEffect(() => {
    if (backendProcessStatus !== 'alive') return

    let cancelled = false
    setRuntimePolicyLoaded(false)

    const fetchRuntimePolicy = async () => {
      try {
        const response = await backendFetch('/api/runtime-policy')
        if (!response.ok) {
          throw new Error(`Runtime policy fetch failed with status ${response.status}`)
        }

        const payload = (await response.json()) as { force_api_generations?: unknown }
        if (typeof payload.force_api_generations !== 'boolean') {
          throw new Error('Runtime policy response missing force_api_generations boolean')
        }

        if (!cancelled) {
          setForceApiGenerations(payload.force_api_generations)
        }
      } catch {
        if (!cancelled) {
          // Fail closed until policy can be read.
          setForceApiGenerations(true)
        }
      } finally {
        if (!cancelled) {
          setRuntimePolicyLoaded(true)
        }
      }
    }

    void fetchRuntimePolicy()

    return () => {
      cancelled = true
    }
  }, [backendProcessStatus])

  useEffect(() => {
    let cancelled = false

    const applyStatus = (value: unknown) => {
      const nextStatus = toBackendProcessStatus(value)
      if (!nextStatus || cancelled) {
        return
      }
      if (nextStatus === 'alive') {
        resetBackendCredentials()
      }
      setBackendProcessStatus(nextStatus)
    }

    const unsubscribe = window.electronAPI.onBackendHealthStatus((data) => {
      applyStatus(data)
    })

    void window.electronAPI.getBackendHealthStatus()
      .then((snapshot) => {
        applyStatus(snapshot)
      })
      .catch(() => {
        // Snapshot is optional at startup; subscription continues to listen for pushes.
      })

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  const refreshSettings = useCallback(async () => {
    const response = await backendFetch('/api/settings')
    if (!response.ok) {
      throw new Error(`Settings fetch failed with status ${response.status}`)
    }
    const data = await response.json()
    setSettings(normalizeAppSettings(data))
    setIsLoaded(true)
  }, [])

  useEffect(() => {
    if (isLoaded || backendProcessStatus !== 'alive') return

    let cancelled = false
    let retryTimer: ReturnType<typeof setTimeout> | null = null

    const fetchSettings = async () => {
      try {
        await refreshSettings()
        if (cancelled) return
      } catch {
        if (!cancelled) {
          retryTimer = setTimeout(fetchSettings, 1000)
        }
      }
    }

    fetchSettings()

    return () => {
      cancelled = true
      if (retryTimer) clearTimeout(retryTimer)
    }
  }, [backendProcessStatus, isLoaded, refreshSettings])

  useEffect(() => {
    if (!isLoaded || backendProcessStatus !== 'alive') return
    const syncTimer = setTimeout(async () => {
      try {
        const {
          hasVolcApiKey: _v,
          hasYunwuApiKey: _y,
          hasMinimaxApiKey: _m,
          yunwuTaskTimeoutSeconds: _yt,
          hasGeminiApiKey: _c,
          hasStoriaApiToken: _s,
          ...syncPayload
        } = settings
        await backendFetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(syncPayload),
        })
      } catch {
        // Best-effort settings sync.
      }
    }, 150)
    return () => clearTimeout(syncTimer)
  }, [backendProcessStatus, isLoaded, settings])

  useEffect(() => {
    setStoriaRuntimeBaseUrl(settings.storiaBaseUrl)
  }, [settings.storiaBaseUrl])

  const updateSettings = useCallback((patch: Partial<AppSettings> | ((prev: AppSettings) => AppSettings)) => {
    if (typeof patch === 'function') {
      setSettings((prev) => patch(prev))
      return
    }
    setSettings((prev) => ({ ...prev, ...patch }))
  }, [])

  const saveVolcApiKey = useCallback(async (value: string) => {
    const response = await backendFetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ volcApiKey: value }),
    })
    if (!response.ok) {
      const detail = await response.text()
      throw new Error(detail || 'Failed to save Volcano API key.')
    }
    await refreshSettings()
  }, [refreshSettings])

  const saveYunwuApiKey = useCallback(async (value: string) => {
    const response = await backendFetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ yunwuApiKey: value }),
    })
    if (!response.ok) {
      const detail = await response.text()
      throw new Error(detail || 'Failed to save Yunwu API key.')
    }
    await refreshSettings()
  }, [refreshSettings])

  const saveGeminiApiKey = useCallback(async (value: string) => {
    const response = await backendFetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ geminiApiKey: value }),
    })
    if (!response.ok) {
      const detail = await response.text()
      throw new Error(detail || 'Failed to save Gemini API key.')
    }
    await refreshSettings()
  }, [refreshSettings])

  const saveMinimaxApiKey = useCallback(async (value: string) => {
    const response = await backendFetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ minimaxApiKey: value }),
    })
    if (!response.ok) {
      const detail = await response.text()
      throw new Error(detail || 'Failed to save MiniMax API key.')
    }
    await refreshSettings()
  }, [refreshSettings])

  const saveStoriaApiToken = useCallback(async (value: string) => {
    const response = await backendFetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storiaApiToken: value }),
    })
    if (!response.ok) {
      const detail = await response.text()
      throw new Error(detail || 'Failed to save Storia API token.')
    }
    await refreshSettings()
  }, [refreshSettings])

  const shouldVideoGenerateWithApi =
    forceApiGenerations || (settings.userPrefersApiVideoGenerations && (settings.hasVolcApiKey || settings.hasYunwuApiKey))

  const refreshStoriaStatus = useCallback(async (): Promise<StoriaConnectionStatus> => {
    setIsStoriaStatusLoading(true)
    try {
      const status = await getStoriaSessionStatus()
      setStoriaConnection(status)
      return status
    } finally {
      setIsStoriaStatusLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!isLoaded) return
    void refreshStoriaStatus()
  }, [isLoaded, refreshStoriaStatus, settings.storiaBaseUrl])

  const contextValue = useMemo<AppSettingsContextValue>(
    () => ({
      settings,
      isLoaded,
      runtimePolicyLoaded,
      updateSettings,
      refreshSettings,
      saveVolcApiKey,
      saveYunwuApiKey,
      saveMinimaxApiKey,
      saveGeminiApiKey,
      saveStoriaApiToken,
      forceApiGenerations,
      shouldVideoGenerateWithApi,
      storiaConnection,
      isStoriaStatusLoading,
      refreshStoriaStatus,
    }),
    [
      forceApiGenerations,
      isLoaded,
      refreshSettings,
      runtimePolicyLoaded,
      saveGeminiApiKey,
      saveMinimaxApiKey,
      saveStoriaApiToken,
      saveVolcApiKey,
      saveYunwuApiKey,
      settings,
      shouldVideoGenerateWithApi,
      storiaConnection,
      isStoriaStatusLoading,
      refreshStoriaStatus,
      updateSettings,
    ],
  )

  return <AppSettingsContext.Provider value={contextValue}>{children}</AppSettingsContext.Provider>
}

export function useAppSettings() {
  const context = useContext(AppSettingsContext)
  if (!context) {
    throw new Error('useAppSettings must be used within AppSettingsProvider')
  }
  return context
}
