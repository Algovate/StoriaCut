import { useCallback, useState } from 'react'
import { backendFetch } from '../lib/backend'

export interface TtsVoiceItem {
  voiceId: string
  voiceType: 'system' | 'voice_cloning' | 'voice_generation'
  voiceName: string | null
  description: string[]
  createdTime: string | null
}

export interface SynthesizeTtsParams {
  text: string
  voiceId: string
  model: string
  speed: number
  vol: number
  pitch: number
}

export interface SynthesizeTtsResult {
  audioPath: string
  audioUrl: string
  taskId: string
  fileId: string | null
}

interface UseTtsState {
  isGenerating: boolean
  status: string
  error: string | null
  voices: TtsVoiceItem[]
  result: SynthesizeTtsResult | null
}

export function useTts() {
  const [state, setState] = useState<UseTtsState>({
    isGenerating: false,
    status: '',
    error: null,
    voices: [],
    result: null,
  })

  const formatHttpError = useCallback((action: string, status: number, url: string, payload: unknown): string => {
    const detail =
      payload && typeof payload === 'object' && 'error' in payload && payload.error
        ? `: ${String(payload.error)}`
        : ''
    return `Failed to ${action} (${status}) from ${url}${detail}`
  }, [])

  const toAudioFileUrl = useCallback((audioPath: string): string => {
    const normalized = audioPath.replace(/\\/g, '/')
    return normalized.startsWith('/') ? `file://${normalized}` : `file:///${normalized}`
  }, [])

  const listVoices = useCallback(
    async (voiceType: 'system' | 'voice_cloning' | 'voice_generation' | 'all' = 'all') => {
      try {
        const response = await backendFetch('/api/tts/voices', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ voiceType }),
        })
        const payload = await response.json()
        if (!response.ok) {
          throw new Error(formatHttpError('fetch voices', response.status, response.url, payload))
        }
        setState((prev) => ({
          ...prev,
          error: null,
          voices: Array.isArray(payload?.voices) ? payload.voices : [],
        }))
        return Array.isArray(payload?.voices) ? payload.voices : []
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to fetch voices'
        setState((prev) => ({ ...prev, error: message }))
        throw new Error(message)
      }
    },
    [formatHttpError],
  )

  const synthesize = useCallback(async (params: SynthesizeTtsParams) => {
    setState((prev) => ({
      ...prev,
      isGenerating: true,
      status: 'Generating audio...',
      error: null,
      result: null,
    }))

    try {
      const response = await backendFetch('/api/tts/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: params.text,
          voiceId: params.voiceId,
          model: params.model,
          speed: params.speed,
          vol: params.vol,
          pitch: params.pitch,
        }),
      })
      const payload = await response.json()
      if (!response.ok) {
        throw new Error(formatHttpError('synthesize', response.status, response.url, payload))
      }
      const audioPath = String(payload?.audioPath || '')
      if (!audioPath) {
        throw new Error('TTS response missing audioPath')
      }
      const audioUrl = toAudioFileUrl(audioPath)
      const result: SynthesizeTtsResult = {
        audioPath,
        audioUrl,
        taskId: String(payload?.taskId || ''),
        fileId: payload?.fileId ? String(payload.fileId) : null,
      }
      setState((prev) => ({
        ...prev,
        isGenerating: false,
        status: 'Audio generated',
        error: null,
        result,
      }))
      return result
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to synthesize'
      setState((prev) => ({
        ...prev,
        isGenerating: false,
        status: '',
        error: message,
        result: null,
      }))
      throw new Error(message)
    }
  }, [formatHttpError, toAudioFileUrl])

  const clearTtsError = useCallback(() => {
    setState((prev) => ({ ...prev, error: null }))
  }, [])

  const resetTts = useCallback(() => {
    setState((prev) => ({
      ...prev,
      isGenerating: false,
      status: '',
      error: null,
      result: null,
    }))
  }, [])

  return {
    listVoices,
    synthesize,
    clearTtsError,
    resetTts,
    isTtsGenerating: state.isGenerating,
    ttsStatus: state.status,
    ttsError: state.error,
    ttsVoices: state.voices,
    ttsResult: state.result,
  }
}
