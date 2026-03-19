import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, AlertCircle, Settings, FileText, X, Link2, RefreshCw } from 'lucide-react'
import { backendFetch } from './lib/backend'
import { ProjectProvider, useProjects } from './contexts/ProjectContext'
import { KeyboardShortcutsProvider } from './contexts/KeyboardShortcutsContext'
import { AppSettingsProvider, useAppSettings } from './contexts/AppSettingsContext'
import { KeyboardShortcutsModal } from './components/KeyboardShortcutsModal'
import { useBackend } from './hooks/use-backend'
import { logger } from './lib/logger'
import { Home } from './views/Home'
import { Project } from './views/Project'
import { Playground } from './views/Playground'
import { LaunchGate } from './components/FirstRunSetup'
import { PythonSetup } from './components/PythonSetup'
import { SettingsModal, type SettingsTabId } from './components/SettingsModal'
import { LogViewer } from './components/LogViewer'
import { ApiGatewayModal, type ApiGatewaySection } from './components/ApiGatewayModal'
import { Button } from './components/ui/button'

type SetupState = 'loading' | { needsSetup: boolean; needsLicense: boolean }
type RequiredModelsGateState = 'checking' | 'missing' | 'ready'

function AppContent() {
  const { currentView, globalNotice, clearGlobalNotice } = useProjects()
  const { status, processStatus, isLoading: backendLoading, error: backendError } = useBackend()
  const {
    settings,
    saveVolcApiKey,
    saveYunwuApiKey,
    forceApiGenerations,
    isLoaded,
    runtimePolicyLoaded,
    storiaConnection,
    isStoriaStatusLoading,
    refreshStoriaStatus,
  } = useAppSettings()

  const [pythonReady, setPythonReady] = useState<boolean | null>(null)
  const [backendStarted, setBackendStarted] = useState(false)
  const [setupState, setSetupState] = useState<SetupState>('loading')
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTabId | undefined>(undefined)
  const [isStoriaPanelOpen, setIsStoriaPanelOpen] = useState(false)
  const [storiaActionError, setStoriaActionError] = useState<string | null>(null)
  const [isLogViewerOpen, setIsLogViewerOpen] = useState(false)
  const [isFinalizingFirstRun, setIsFinalizingFirstRun] = useState(false)
  const [firstRunFinalizeError, setFirstRunFinalizeError] = useState<string | null>(null)
  const [requiredModelsGate, setRequiredModelsGate] = useState<RequiredModelsGateState>('checking')
  const setupCompletionInFlightRef = useRef<Promise<void> | null>(null)

  type ApiGatewayRequest = {
    requiredKeys: Array<'volc' | 'yunwu'>
    title: string
    description: string
    blocking?: boolean
    includeOptionalMissing?: boolean
  }

  const [apiGatewayRequest, setApiGatewayRequest] = useState<ApiGatewayRequest | null>(null)

  const isBackendRestarting = processStatus === 'restarting'
  const isBackendDead = processStatus === 'dead'
  const waitingForRuntimePolicy = processStatus === 'alive' && !runtimePolicyLoaded

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (detail?.tab) setSettingsInitialTab(detail.tab)
      setIsSettingsOpen(true)
    }
    window.addEventListener('open-settings', handler)
    return () => window.removeEventListener('open-settings', handler)
  }, [])

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail ?? {}
      const parsedRequiredKeys =
        Array.isArray(detail.requiredKeys) && detail.requiredKeys.length > 0
          ? detail.requiredKeys.filter((value: unknown): value is 'volc' | 'yunwu' => value === 'volc' || value === 'yunwu')
          : []
      const requiredKeys: Array<'volc' | 'yunwu'> = parsedRequiredKeys.length > 0 ? parsedRequiredKeys : ['volc']
      setApiGatewayRequest({
        requiredKeys,
        title: detail.title ?? 'Connect API Keys',
        description: detail.description ?? 'Add the required API keys to continue.',
        blocking: detail.blocking ?? false,
        includeOptionalMissing: detail.includeOptionalMissing ?? false,
      })
    }
    window.addEventListener('open-api-gateway', handler)
    return () => window.removeEventListener('open-api-gateway', handler)
  }, [])

  useEffect(() => {
    const check = async () => {
      try {
        const result = await window.electronAPI.checkPythonReady()
        setPythonReady(result.ready)
      } catch (e) {
        logger.error(`Failed to check Python readiness: ${e}`)
        setPythonReady(true)
      }
    }
    void check()
  }, [])

  useEffect(() => {
    if (pythonReady !== true || backendStarted) return
    setBackendStarted(true)
    const start = async () => {
      try {
        logger.info('Starting Python backend...')
        await window.electronAPI.startPythonBackend()
        logger.info('Python backend started successfully')
      } catch (e) {
        logger.error(`Failed to start Python backend: ${e}`)
      }
    }
    void start()
  }, [pythonReady, backendStarted])

  useEffect(() => {
    const checkFirstRun = async () => {
      try {
        const next = await window.electronAPI.checkFirstRun()
        setSetupState(next)
      } catch (e) {
        logger.error(`Failed to check first run: ${e}`)
        setSetupState({ needsSetup: false, needsLicense: false })
      }
    }
    void checkFirstRun()
  }, [])

  const handleFirstRunComplete = useCallback(async () => {
    if (setupCompletionInFlightRef.current) {
      return setupCompletionInFlightRef.current
    }

    setFirstRunFinalizeError(null)
    setIsFinalizingFirstRun(true)

    const inFlightPromise = (async () => {
      const ok = await window.electronAPI.completeSetup()
      if (!ok) {
        throw new Error('Failed to complete setup.')
      }
      setSetupState({ needsSetup: false, needsLicense: false })
    })()

    setupCompletionInFlightRef.current = inFlightPromise

    try {
      await inFlightPromise
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to finalize setup.'
      setFirstRunFinalizeError(message)
      throw e
    } finally {
      setupCompletionInFlightRef.current = null
      setIsFinalizingFirstRun(false)
    }
  }, [])

  const handleAcceptLicense = useCallback(async () => {
    const ok = await window.electronAPI.acceptLicense()
    if (!ok) {
      throw new Error('Failed to save license acceptance.')
    }
    setSetupState((prev) => {
      if (prev === 'loading') return prev
      return { ...prev, needsLicense: false }
    })
  }, [])

  const saveApiKeyForFirstRun = useCallback(
    async (apiKey: string) => {
      const trimmed = apiKey.trim()
      if (!trimmed) {
        throw new Error('Please enter a valid Volcano API key.')
      }

      await saveVolcApiKey(trimmed)
      setFirstRunFinalizeError(null)
    },
    [saveVolcApiKey],
  )

  const isForcedFirstRun =
    setupState !== 'loading' && setupState.needsSetup && !setupState.needsLicense && forceApiGenerations

  const hasAnyCloudApiKey = settings.hasVolcApiKey || settings.hasYunwuApiKey
  const shouldAutoFinalizeForcedFirstRun =
    isForcedFirstRun && isLoaded && hasAnyCloudApiKey && !isFinalizingFirstRun && !firstRunFinalizeError

  const areRequiredModelsDownloaded = useCallback(async () => {
    const response = await backendFetch('/api/models/status')
    if (!response.ok) {
      throw new Error(`Model status fetch failed with status ${response.status}`)
    }
    const payload = (await response.json()) as { all_downloaded?: boolean }
    return payload.all_downloaded === true
  }, [])

  const handleMissingModelsComplete = useCallback(async () => {
    const allDownloaded = await areRequiredModelsDownloaded()
    if (!allDownloaded) {
      throw new Error('Required models are still missing. Please finish downloading before continuing.')
    }
    await handleFirstRunComplete()
    setRequiredModelsGate('ready')
  }, [areRequiredModelsDownloaded, handleFirstRunComplete])

  useEffect(() => {
    if (!shouldAutoFinalizeForcedFirstRun) return
    void handleFirstRunComplete().catch(() => {
      // Error state is handled via firstRunFinalizeError.
    })
  }, [shouldAutoFinalizeForcedFirstRun, handleFirstRunComplete])

  useEffect(() => {
    if (setupState === 'loading' || waitingForRuntimePolicy || backendLoading || !status.connected) {
      return
    }

    if (forceApiGenerations || setupState.needsLicense || setupState.needsSetup) {
      setRequiredModelsGate('ready')
      return
    }

    let cancelled = false
    setRequiredModelsGate('checking')

    const checkRequiredModels = async () => {
      try {
        const allDownloaded = await areRequiredModelsDownloaded()
        if (cancelled) return
        setRequiredModelsGate(allDownloaded ? 'ready' : 'missing')
      } catch (e) {
        logger.error(`Failed to check required model status: ${e}`)
        if (cancelled) return
        // Do not block app launch on transient status-check failures.
        setRequiredModelsGate('ready')
      }
    }

    void checkRequiredModels()

    return () => {
      cancelled = true
    }
  }, [
    areRequiredModelsDownloaded,
    backendLoading,
    forceApiGenerations,
    setupState,
    status.connected,
    waitingForRuntimePolicy,
  ])

  const restartingOverlay = isBackendRestarting ? (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm">
      <div className="rounded-lg border border-zinc-700 bg-zinc-900/95 px-6 py-4 text-center shadow-xl">
        <div className="flex items-center justify-center gap-2 text-zinc-100">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span className="font-medium">Reconnecting...</span>
        </div>
        <p className="mt-2 text-sm text-zinc-400">The backend process stopped unexpectedly. Attempting to restart...</p>
      </div>
    </div>
  ) : null

  const showGlobalControls = status.connected && setupState !== 'loading' && !setupState.needsSetup
  const shouldBlockUntilSettingsLoaded = forceApiGenerations && !isLoaded
  const shouldShowForcedFirstRunUpsell = isForcedFirstRun && isLoaded && !hasAnyCloudApiKey
  const shouldShowGlobalForcedUpsell = forceApiGenerations && setupState !== 'loading' && !setupState.needsSetup && isLoaded && !hasAnyCloudApiKey
  const shouldBlockForLtxKey = shouldShowForcedFirstRunUpsell || shouldShowGlobalForcedUpsell

  useEffect(() => {
    if (shouldBlockForLtxKey && apiGatewayRequest === null) {
      setApiGatewayRequest({
        requiredKeys: ['volc'],
        title: 'Connect API Keys',
        description: 'This app is configured for API-only generation. Add your API key to continue.',
        blocking: true,
        includeOptionalMissing: true,
      })
    }
  }, [shouldBlockForLtxKey, apiGatewayRequest])

  const shouldShowGateway = apiGatewayRequest !== null
  const normalizedStoriaError = (() => {
    const raw = storiaActionError || storiaConnection.error
    if (!raw) return null
    if (raw.includes('Failed to fetch')) {
      return 'Cannot reach Storia server. Check server URL/network, then click Refresh.'
    }
    return raw
  })()
  type StoriaPanelUiState = 'checking' | 'connected' | 'disconnected' | 'error'
  const storiaUiState: StoriaPanelUiState = isStoriaStatusLoading
    ? 'checking'
    : storiaConnection.connected
      ? 'connected'
      : normalizedStoriaError
        ? 'error'
        : 'disconnected'

  const storiaStateLabel =
    storiaUiState === 'checking'
      ? 'Checking...'
      : storiaUiState === 'connected'
        ? 'Connected'
        : storiaUiState === 'error'
          ? 'Error'
          : 'Disconnected'

  const storiaStateClass =
    storiaUiState === 'connected'
      ? 'bg-emerald-500'
      : storiaUiState === 'error'
        ? 'bg-red-500'
        : 'bg-zinc-500'

  const showRefreshAction = true
  const showConfigureTokenAction = !settings.hasStoriaApiToken

  const gatewaySections: ApiGatewaySection[] = useMemo(() => {
    if (!apiGatewayRequest) return []

    const handleSaveVolcKey = async (apiKey: string) => {
      if (isForcedFirstRun) {
        await saveApiKeyForFirstRun(apiKey)
        return
      }
      await saveVolcApiKey(apiKey)
    }
    const handleSaveYunwuKey = async (apiKey: string) => {
      await saveYunwuApiKey(apiKey)
    }

    const sections: ApiGatewaySection[] = [
      {
        keyType: 'volc',
        title: 'Volcano API',
        description: 'Image/video generation and cloud text encoding.',
        required: apiGatewayRequest.requiredKeys.includes('volc'),
        isConfigured: settings.hasVolcApiKey,
        inputLabel: 'Volcano API key',
        placeholder: 'Enter your Volcano API key...',
        onSave: handleSaveVolcKey,
        onGetKey: () => window.electronAPI.openVolcApiKeyPage(),
        getKeyLabel: 'Get Volcano API key',
      },
      {
        keyType: 'yunwu',
        title: 'Yunwu API',
        description: 'Grok video generation provider.',
        required: apiGatewayRequest.requiredKeys.includes('yunwu'),
        isConfigured: settings.hasYunwuApiKey,
        inputLabel: 'Yunwu API key',
        placeholder: 'Enter your Yunwu API key...',
        onSave: handleSaveYunwuKey,
      },
    ]

    return sections.filter((section) => {
      if (section.required) return true
      if (apiGatewayRequest.includeOptionalMissing) return true
      return false
    })
  }, [
    apiGatewayRequest,
    isForcedFirstRun,
    saveApiKeyForFirstRun,
    saveVolcApiKey,
    saveYunwuApiKey,
    settings.hasVolcApiKey,
    settings.hasYunwuApiKey,
  ])

  if (pythonReady === null) {
    return (
      <div className="h-screen bg-background flex items-center justify-center">
        <Loader2 className="h-8 w-8 text-primary animate-spin" />
      </div>
    )
  }

  if (pythonReady === false) {
    return <PythonSetup onReady={() => setPythonReady(true)} />
  }

  if (isBackendDead) {
    return (
      <div className="h-screen bg-background flex items-center justify-center p-6">
        <div className="w-full max-w-5xl rounded-xl border border-zinc-700 bg-zinc-900/80 p-6 shadow-2xl">
          <div className="text-center">
            <AlertCircle className="h-12 w-12 text-red-500 mx-auto mb-4" />
            <h2 className="text-xl font-semibold text-foreground mb-2">The backend process crashed and could not be restarted</h2>
            <p className="text-muted-foreground mb-4">Review the logs below and restart the application.</p>
          </div>
          <div className="h-[50vh]">
            <LogViewer isOpen={true} onClose={() => {}} embedded={true} />
          </div>
          <div className="mt-4 flex justify-center">
            <Button onClick={() => window.location.reload()}>Restart Application</Button>
          </div>
        </div>
      </div>
    )
  }

  const waitingForRequiredModels =
    requiredModelsGate === 'checking' &&
    status.connected &&
    setupState !== 'loading' &&
    !waitingForRuntimePolicy &&
    !forceApiGenerations

  if (backendLoading || setupState === 'loading' || waitingForRuntimePolicy || waitingForRequiredModels) {
    return (
      <div className="relative h-screen w-screen">
        <div className="h-screen bg-background flex items-center justify-center">
          <div className="text-center">
            <Loader2 className="h-12 w-12 text-primary animate-spin mx-auto mb-4" />
            <h2 className="text-xl font-semibold text-foreground mb-2">Starting Desktop App...</h2>
            <p className="text-muted-foreground">Initializing the inference engine</p>
          </div>
        </div>
        {restartingOverlay}
      </div>
    )
  }

  if (backendError && !status.connected) {
    return (
      <div className="h-screen bg-background flex items-center justify-center">
        <div className="text-center max-w-md">
          <AlertCircle className="h-12 w-12 text-red-500 mx-auto mb-4" />
          <h2 className="text-xl font-semibold text-foreground mb-2">Connection Failed</h2>
          <p className="text-muted-foreground mb-4">{backendError}</p>
          <Button onClick={() => window.location.reload()}>Retry</Button>
        </div>
      </div>
    )
  }

  if (setupState.needsLicense) {
    const licenseOnly = forceApiGenerations || !setupState.needsSetup
    return (
      <LaunchGate
        showLicenseStep
        licenseOnly={licenseOnly}
        onAcceptLicense={handleAcceptLicense}
        onComplete={
          licenseOnly
            ? async () => {
                setSetupState((prev) => {
                  if (prev === 'loading') return prev
                  return { ...prev, needsLicense: false }
                })
              }
            : handleFirstRunComplete
        }
      />
    )
  }

  if (setupState.needsSetup && !forceApiGenerations) {
    return <LaunchGate showLicenseStep={false} onComplete={handleFirstRunComplete} />
  }

  if (requiredModelsGate === 'missing') {
    return <LaunchGate showLicenseStep={false} onComplete={handleMissingModelsComplete} />
  }

  const renderView = () => {
    switch (currentView) {
      case 'home':
        return <Home />
      case 'project':
        return <Project />
      case 'playground':
        return <Playground />
      default:
        return <Home />
    }
  }

  return (
    <div className="relative h-screen w-screen">
      {renderView()}

      {showGlobalControls && (
        <div className="fixed top-[18px] right-3 z-50 flex items-center gap-1">
          <div className="relative">
            <button
              onClick={() => {
                setIsStoriaPanelOpen((prev) => !prev)
                setStoriaActionError(null)
              }}
              className="h-8 px-2 flex items-center gap-2 rounded-md text-zinc-300 hover:text-white hover:bg-zinc-800 transition-colors border border-zinc-700/80 bg-zinc-900/60"
              title="Storia Connection"
            >
              <span className={`h-2 w-2 rounded-full ${storiaStateClass}`} />
              <Link2 className="h-3.5 w-3.5" />
              <span className="text-xs">{storiaStateLabel}</span>
            </button>
            {isStoriaPanelOpen && (
              <div className="absolute right-0 mt-2 w-80 rounded-lg border border-zinc-700 bg-zinc-900/95 p-3 shadow-xl">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-medium text-zinc-100">Storia Connection</h3>
                  {showRefreshAction ? (
                    <button
                      onClick={() => void refreshStoriaStatus()}
                      className="h-7 px-2 text-xs rounded border border-zinc-700 text-zinc-300 hover:text-white hover:bg-zinc-800 inline-flex items-center gap-1"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Refresh
                    </button>
                  ) : <div />}
                </div>
                <div className="mt-2 text-xs text-zinc-400">
                  Server: <span className="text-zinc-200 break-all">{storiaConnection.baseUrl || settings.storiaBaseUrl || 'http://localhost:3000'}</span>
                </div>
                <div className="mt-1 text-xs text-zinc-400">
                  Status: <span className="text-zinc-200">{storiaStateLabel}</span>
                </div>
                <div className="mt-1 text-xs text-zinc-400">
                  Token: <span className="text-zinc-200">{settings.hasStoriaApiToken ? 'Configured' : 'Not configured'}</span>
                </div>
                {showConfigureTokenAction && (
                  <div className="mt-2">
                    <Button
                      variant="outline"
                      onClick={() => {
                        setIsSettingsOpen(true)
                        setSettingsInitialTab('general')
                      }}
                      className="w-full h-8 border-zinc-700 text-xs text-zinc-200 hover:text-white"
                    >
                      Configure Token
                    </Button>
                  </div>
                )}

                {normalizedStoriaError && (
                  <div className="mt-2 text-xs text-red-400">{normalizedStoriaError}</div>
                )}
              </div>
            )}
          </div>
          <button
            onClick={() => setIsLogViewerOpen(true)}
            className="h-8 w-8 flex items-center justify-center rounded-md text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
            title="View Backend Logs"
          >
            <FileText className="h-4 w-4" />
          </button>
          <button
            onClick={() => setIsSettingsOpen(true)}
            className="h-8 w-8 flex items-center justify-center rounded-md text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
            title="Settings"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      )}

      {globalNotice && (
        <div className="fixed right-4 top-16 z-[55] sm:right-6 sm:top-[72px]">
          <div
            className={`flex max-w-[min(480px,calc(100vw-2rem))] items-center gap-2 rounded-lg border px-3 py-2 text-xs shadow-lg ${
              globalNotice.type === 'success'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                : globalNotice.type === 'error'
                  ? 'border-red-500/40 bg-red-500/10 text-red-300'
                  : 'border-zinc-700 bg-zinc-900/90 text-zinc-300'
            }`}
          >
            <span>{globalNotice.text}</span>
            <button
              onClick={clearGlobalNotice}
              className="rounded p-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
              aria-label="Dismiss notification"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      <LogViewer isOpen={isLogViewerOpen} onClose={() => setIsLogViewerOpen(false)} />
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => {
          setIsSettingsOpen(false)
          setSettingsInitialTab(undefined)
        }}
        initialTab={settingsInitialTab}
      />
      <ApiGatewayModal
        isOpen={shouldShowGateway}
        blocking={apiGatewayRequest?.blocking}
        onClose={() => setApiGatewayRequest(null)}
        title={apiGatewayRequest?.title ?? 'Connect API Keys'}
        description={apiGatewayRequest?.description ?? 'Add the required API keys to continue.'}
        sections={gatewaySections}
      />

      {shouldBlockUntilSettingsLoaded && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 backdrop-blur-sm">
          <div className="flex items-center gap-2 text-sm text-zinc-200">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading settings...
          </div>
        </div>
      )}

      {isForcedFirstRun && isLoaded && hasAnyCloudApiKey && isFinalizingFirstRun && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-sm">
          <div className="flex items-center gap-2 text-sm text-zinc-200">
            <Loader2 className="h-4 w-4 animate-spin" />
            Finalizing setup...
          </div>
        </div>
      )}

      {isForcedFirstRun && firstRunFinalizeError && (
        <div className="fixed inset-0 z-[61] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-xl border border-zinc-700 bg-zinc-900 p-5 text-zinc-100">
            <h3 className="text-base font-semibold">Setup finalization failed</h3>
            <p className="mt-2 text-sm text-zinc-300">{firstRunFinalizeError}</p>
            <div className="mt-4 flex justify-end">
              <Button
                onClick={() => {
                  void handleFirstRunComplete().catch(() => {
                    // Error state is already captured.
                  })
                }}
              >
                Retry
              </Button>
            </div>
          </div>
        </div>
      )}

      {restartingOverlay}
    </div>
  )
}

export default function App() {
  return (
    <ProjectProvider>
      <KeyboardShortcutsProvider>
        <AppSettingsProvider>
          <AppContent />
          <KeyboardShortcutsModal />
        </AppSettingsProvider>
      </KeyboardShortcutsProvider>
    </ProjectProvider>
  )
}
