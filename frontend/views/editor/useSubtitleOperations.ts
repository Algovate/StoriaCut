import { useState, useRef } from 'react'
import type { SubtitleClip, Track, TimelineClip } from '../../types/project'
import { parseSrt, exportSrt } from '../../lib/srt'
import { backendFetch } from '../../lib/backend'

interface TranscriptionSegment {
  start?: number
  end?: number
  text?: string
}

export interface UseSubtitleOperationsParams {
  subtitles: SubtitleClip[]
  setSubtitles: React.Dispatch<React.SetStateAction<SubtitleClip[]>>
  tracks: Track[]
  setTracks: React.Dispatch<React.SetStateAction<Track[]>>
  setClips: React.Dispatch<React.SetStateAction<TimelineClip[]>>
  currentTime: number
  setSelectedClipIds: React.Dispatch<React.SetStateAction<Set<string>>>
  activeTimelineName: string | undefined
  notifyUser?: (type: 'success' | 'info' | 'error', text: string, timeoutMs?: number) => void
}

export function useSubtitleOperations({
  subtitles,
  setSubtitles,
  tracks,
  setTracks,
  setClips,
  currentTime,
  setSelectedClipIds,
  activeTimelineName,
  notifyUser,
}: UseSubtitleOperationsParams) {
  const [selectedSubtitleId, setSelectedSubtitleId] = useState<string | null>(null)
  const [editingSubtitleId, setEditingSubtitleId] = useState<string | null>(null)
  const [subtitleTrackStyleIdx, setSubtitleTrackStyleIdx] = useState<number | null>(null)
  const [isTranscribingSubtitles, setIsTranscribingSubtitles] = useState(false)
  const subtitleFileInputRef = useRef<HTMLInputElement>(null)

  const addSubtitleTrack = (): number => {
    const subCount = tracks.filter(t => t.type === 'subtitle').length
    const newTrack: Track = {
      id: `track-sub-${Date.now()}`,
      name: subCount > 0 ? `Subtitles ${subCount + 1}` : 'Subtitles',
      muted: false,
      locked: false,
      type: 'subtitle',
    }
    setClips(prev => prev.map(c => ({ ...c, trackIndex: c.trackIndex + 1 })))
    setSubtitles(prev => prev.map(s => ({ ...s, trackIndex: s.trackIndex + 1 })))
    setTracks([newTrack, ...tracks])
    return 0
  }

  const addSubtitleClip = (trackIndex: number) => {
    const sub: SubtitleClip = {
      id: `sub-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      text: 'New subtitle',
      startTime: currentTime,
      endTime: currentTime + 3,
      trackIndex,
    }
    setSubtitles(prev => [...prev, sub])
    setSelectedSubtitleId(sub.id)
    setEditingSubtitleId(sub.id)
    setSelectedClipIds(new Set())
  }

  const updateSubtitle = (id: string, updates: Partial<SubtitleClip>) => {
    setSubtitles(prev => prev.map(s => s.id === id ? { ...s, ...updates } : s))
  }

  const deleteSubtitle = (id: string) => {
    setSubtitles(prev => prev.filter(s => s.id !== id))
    if (selectedSubtitleId === id) setSelectedSubtitleId(null)
    if (editingSubtitleId === id) setEditingSubtitleId(null)
  }

  const handleImportSrt = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    let subtitleTrackIdx = tracks.findIndex(t => t.type === 'subtitle')
    if (subtitleTrackIdx === -1) {
      addSubtitleTrack()
      subtitleTrackIdx = 0
    }

    const reader = new FileReader()
    reader.onload = (ev) => {
      const content = ev.target?.result as string
      if (!content) return
      const cues = parseSrt(content)
      const newSubs: SubtitleClip[] = cues.map(cue => ({
        id: `sub-${Date.now()}-${Math.random().toString(36).substr(2, 9)}-${cue.index}`,
        text: cue.text,
        startTime: cue.startTime,
        endTime: cue.endTime,
        trackIndex: subtitleTrackIdx,
        ...(cue.color ? { style: { color: cue.color } } : {}),
      }))
      setSubtitles(prev => [...prev.filter(s => s.trackIndex !== subtitleTrackIdx), ...newSubs])
    }
    reader.readAsText(file)

    if (subtitleFileInputRef.current) subtitleFileInputRef.current.value = ''
  }

  const handleExportSrt = () => {
    const cues = subtitles
      .filter(s => s.text.trim())
      .sort((a, b) => a.startTime - b.startTime)

    if (cues.length === 0) {
      alert('No subtitles to export')
      return
    }

    const srtContent = exportSrt(cues)

    if (window.electronAPI?.showSaveDialog) {
      window.electronAPI.showSaveDialog({
        title: 'Export Subtitles',
        defaultPath: `subtitles_${activeTimelineName || 'timeline'}.srt`,
        filters: [{ name: 'SRT Files', extensions: ['srt'] }]
      }).then(filePath => {
        if (filePath) {
          window.electronAPI?.saveFile(filePath, srtContent)
        }
      })
    } else {
      const blob = new Blob([srtContent], { type: 'text/plain' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `subtitles_${activeTimelineName || 'timeline'}.srt`
      a.click()
      URL.revokeObjectURL(url)
    }
  }

  const ensureSubtitleTrackIndex = (): number => {
    let subtitleTrackIdx = tracks.findIndex(t => t.type === 'subtitle')
    if (subtitleTrackIdx === -1) {
      subtitleTrackIdx = addSubtitleTrack()
    }
    return subtitleTrackIdx
  }

  const sendFeedback = (type: 'success' | 'info' | 'error', text: string, timeoutMs = 2800) => {
    if (notifyUser) {
      notifyUser(type, text, timeoutMs)
      return
    }
    // Fallback for contexts without global notice support.
    alert(text)
  }

  const transcribeAudioPathToSubtitles = async (
    audioPath: string,
    options?: {
      startOffset?: number
      sourceTrimStart?: number
      sourceDuration?: number
      speed?: number
    },
  ) => {
    if (!audioPath) return
    const startOffset = options?.startOffset ?? 0
    const sourceTrimStart = options?.sourceTrimStart ?? 0
    const sourceDuration = options?.sourceDuration
    const speed = options?.speed ?? 1
    setIsTranscribingSubtitles(true)
    try {
      const response = await backendFetch('/api/subtitles/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioPath,
        }),
      })
      const data = await response.json()
      if (!response.ok) {
        const msg = (data && typeof data.error === 'string') ? data.error : `Transcription failed (${response.status})`
        throw new Error(msg)
      }

      const subtitleTrackIdx = ensureSubtitleTrackIndex()
      const incoming: TranscriptionSegment[] = Array.isArray(data?.segments) ? data.segments as TranscriptionSegment[] : []
      const newSubs: SubtitleClip[] = incoming
        .map((seg, idx: number) => {
          const srcStart = Number(seg?.start ?? 0)
          const srcEnd = Number(seg?.end ?? 0)
          if (sourceDuration !== undefined) {
            const sourceEnd = sourceTrimStart + sourceDuration * speed
            if (srcEnd <= sourceTrimStart || srcStart >= sourceEnd) return null
          }
          const mappedStart = startOffset + (srcStart - sourceTrimStart) / Math.max(0.01, speed)
          const mappedEndRaw = startOffset + (srcEnd - sourceTrimStart) / Math.max(0.01, speed)
          const start = Math.max(0, mappedStart)
          const endRaw = mappedEndRaw
          const end = Math.max(start + 0.2, endRaw)
          const text = String(seg?.text ?? '').trim()
          if (!text) return null
          return {
            id: `sub-${Date.now()}-${Math.random().toString(36).substr(2, 9)}-${idx + 1}`,
            text,
            startTime: start,
            endTime: end,
            trackIndex: subtitleTrackIdx,
          } as SubtitleClip
        })
        .filter((s: SubtitleClip | null): s is SubtitleClip => Boolean(s))

      if (newSubs.length === 0) {
        sendFeedback('info', 'Transcription finished, but no speech segments were detected.')
        return
      }

      setSubtitles(prev => [...prev.filter(s => s.trackIndex !== subtitleTrackIdx), ...newSubs])
      sendFeedback('success', `Subtitles are ready: ${newSubs.length} segments added.`, 2200)
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Unknown issue'
      sendFeedback('error', `Could not transcribe this audio. ${reason}`)
    } finally {
      setIsTranscribingSubtitles(false)
    }
  }

  const handleTranscribeAudioFromFile = async () => {
    if (!window.electronAPI?.showOpenFileDialog) {
      sendFeedback('info', 'Audio transcription is available in the desktop app.')
      return
    }
    const paths = await window.electronAPI.showOpenFileDialog({
      title: 'Select Audio File',
      filters: [{ name: 'Audio Files', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'] }],
      properties: ['openFile'],
    })
    if (!paths || paths.length === 0) return
    await transcribeAudioPathToSubtitles(paths[0])
  }

  return {
    selectedSubtitleId,
    setSelectedSubtitleId,
    editingSubtitleId,
    setEditingSubtitleId,
    subtitleTrackStyleIdx,
    setSubtitleTrackStyleIdx,
    subtitleFileInputRef,
    addSubtitleTrack,
    addSubtitleClip,
    updateSubtitle,
    deleteSubtitle,
    handleImportSrt,
    handleExportSrt,
    isTranscribingSubtitles,
    transcribeAudioPathToSubtitles,
    handleTranscribeAudioFromFile,
  }
}
