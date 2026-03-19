import { useCallback } from 'react'
import type { Asset, TimelineClip, Track, TransitionType, SubtitleClip, ClipEffect, EffectType, TextOverlayStyle } from '../../types/project'
import { DEFAULT_COLOR_CORRECTION, DEFAULT_LETTERBOX, EFFECT_DEFINITIONS, DEFAULT_TEXT_STYLE } from '../../types/project'
import type { ParsedTimeline } from '../../lib/timeline-import'
import { exportFcp7Xml } from '../../lib/timeline-import'
import { resolveOverlaps, DEFAULT_DISSOLVE_DURATION } from './video-editor-utils'
import type { IngestAssetInput } from '../../lib/asset-repository'

interface UseClipOperationsParams {
  clips: TimelineClip[]
  setClips: React.Dispatch<React.SetStateAction<TimelineClip[]>>
  tracks: Track[]
  setTracks: React.Dispatch<React.SetStateAction<Track[]>>
  subtitles: SubtitleClip[]
  setSubtitles: React.Dispatch<React.SetStateAction<SubtitleClip[]>>
  assets: Asset[]
  currentTime: number
  setCurrentTime: (time: number) => void
  currentProjectId: string | null
  selectedClipIds: Set<string>
  setSelectedClipIds: React.Dispatch<React.SetStateAction<Set<string>>>
  setSelectedSubtitleId: (id: string | null) => void
  pushUndo: (c?: any) => void
  pushTrackUndo: () => void
  ingestAsset: (input: IngestAssetInput) => Promise<Asset | null>
  addTimeline: (projectId: string, name: string) => any
  updateTimeline: (projectId: string, timelineId: string, data: any) => void
  setActiveTimeline: (projectId: string, timelineId: string) => void
  setOpenTimelineIds: React.Dispatch<React.SetStateAction<Set<string>>>
  activeTimeline: any
  fileInputRef: React.RefObject<HTMLInputElement>
  setHoveredCutPoint: (point: any) => void
}

export function useClipOperations(params: UseClipOperationsParams) {
  const {
    clips, setClips, tracks, setTracks, setSubtitles,
    assets, currentTime, setCurrentTime, currentProjectId,
    setSelectedClipIds, setSelectedSubtitleId,
    pushUndo, pushTrackUndo, ingestAsset, addTimeline, updateTimeline,
    setActiveTimeline, setOpenTimelineIds, activeTimeline,
    fileInputRef, setHoveredCutPoint,
  } = params

  const canSplitClipAtPlayhead = useCallback((clipId: string, atTime?: number): boolean => {
    const clip = clips.find(c => c.id === clipId)
    if (!clip) return false
    if (tracks[clip.trackIndex]?.locked) return false
    const effectiveTime = atTime !== undefined ? atTime : currentTime
    const splitPoint = effectiveTime - clip.startTime
    return splitPoint > 0.1 && splitPoint < clip.duration - 0.1
  }, [clips, tracks, currentTime])

  const addClipToTimeline = (asset: Asset, trackIndex: number = 0, startTime?: number) => {
    const isTrackPatched = (t: Track | undefined) => !!t && !t.locked && t.sourcePatched !== false
    const isAudioInsertTrack = (t: Track | undefined) => isTrackPatched(t) && t?.kind === 'audio'
    const isVideoInsertTrack = (t: Track | undefined) => isTrackPatched(t) && t?.kind === 'video' && t?.type !== 'subtitle'
    const track = tracks[trackIndex]
    const isAdjustment = asset.type === 'adjustment'
    const isVideoAsset = asset.type === 'video'
    const isAudioAsset = asset.type === 'audio'
    const isImageAsset = asset.type === 'image'
    let resolvedTrackIndex = trackIndex
    
    // Audio assets should always resolve to an audio track.
    if (isAudioAsset) {
      if (!isAudioInsertTrack(track)) {
        resolvedTrackIndex = tracks.findIndex(t => isAudioInsertTrack(t))
      }
      if (resolvedTrackIndex < 0) return
    } else {
      // Visual assets should only resolve to video tracks.
      if (!isVideoInsertTrack(track)) {
        resolvedTrackIndex = tracks.findIndex(t => isVideoInsertTrack(t))
      }
      if (resolvedTrackIndex < 0) return
    }
    
    let clipStartTime = startTime
    if (clipStartTime === undefined) {
      const trackClips = clips.filter(c => c.trackIndex === resolvedTrackIndex)
      clipStartTime = trackClips.reduce((max, clip) =>
        Math.max(max, clip.startTime + clip.duration), 0
      )
    }
    
    const createVideoClip = isVideoAsset || isImageAsset || isAdjustment
    const createStandaloneAudioClip = isAudioAsset
    const needsLinkedAudioClip = isVideoAsset && !isAdjustment
    const audioPatched = needsLinkedAudioClip && tracks.some(t => isAudioInsertTrack(t))
    const createLinkedAudioClip = needsLinkedAudioClip && audioPatched
    
    // If nothing would be created, bail.
    if (!createVideoClip && !createStandaloneAudioClip && !createLinkedAudioClip) return
    
    const clipDuration = asset.duration || (isAdjustment ? 10 : 5)
    const videoClipId = `clip-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
    const audioClipId = `clip-${Date.now()}-a-${Math.random().toString(36).substr(2, 9)}`
    
    let audioTrackIndex = -1
    if (createStandaloneAudioClip) {
      audioTrackIndex = resolvedTrackIndex
    } else if (createLinkedAudioClip) {
      audioTrackIndex = tracks.findIndex(t => isAudioInsertTrack(t))
      if (audioTrackIndex < 0) {
        // Defensive fallback in case patch state changes during updates.
        const audioTrackCount = tracks.filter(t => t.kind === 'audio').length
        const newAudioTrack: Track = {
          id: `track-${Date.now()}-audio`,
          name: `A${audioTrackCount + 1}`,
          muted: false,
          locked: false,
          kind: 'audio',
        }
        audioTrackIndex = tracks.length
        setTracks(prev => [...prev, newAudioTrack])
      }
    }
    
    const newClips: TimelineClip[] = []
    
    if (createVideoClip) {
      const newClip: TimelineClip = {
        id: videoClipId,
        assetId: asset.id,
        type: isAdjustment ? 'adjustment' : isVideoAsset ? 'video' : 'image',
        startTime: clipStartTime,
        duration: clipDuration,
        trimStart: 0,
        trimEnd: 0,
        speed: 1,
        reversed: false,
        muted: false,
        volume: 1,
        trackIndex: resolvedTrackIndex,
        flipH: false,
        flipV: false,
        transitionIn: { type: 'none', duration: isAdjustment ? 0 : 0.5 },
        transitionOut: { type: 'none', duration: isAdjustment ? 0 : 0.5 },
        colorCorrection: { ...DEFAULT_COLOR_CORRECTION },
        opacity: 100,
        ...(isAdjustment ? { letterbox: { ...DEFAULT_LETTERBOX } } : {}),
        ...(createLinkedAudioClip && audioTrackIndex >= 0 ? { linkedClipIds: [audioClipId] } : {}),
      }
      newClips.push(newClip)
    }
    
    if ((createStandaloneAudioClip || createLinkedAudioClip) && audioTrackIndex >= 0) {
      const audioClip: TimelineClip = {
        id: audioClipId,
        assetId: asset.id,
        type: 'audio',
        startTime: clipStartTime,
        duration: clipDuration,
        trimStart: 0,
        trimEnd: 0,
        speed: 1,
        reversed: false,
        muted: false,
        volume: 1,
        trackIndex: audioTrackIndex,
        flipH: false,
        flipV: false,
        transitionIn: { type: 'none', duration: 0.5 },
        transitionOut: { type: 'none', duration: 0.5 },
        colorCorrection: { ...DEFAULT_COLOR_CORRECTION },
        opacity: 100,
        ...(createLinkedAudioClip && createVideoClip ? { linkedClipIds: [videoClipId] } : {}),
      }
      newClips.push(audioClip)
    }
    
    if (newClips.length === 0) return
    
    const newIds = new Set(newClips.map(c => c.id))
    pushUndo()
    setClips(prev => resolveOverlaps([...prev, ...newClips], newIds))
  }
  
  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files || !currentProjectId) return
    
    for (const file of Array.from(files)) {
      const isVideo = file.type.startsWith('video/')
      const isAudio = file.type.startsWith('audio/')
      const isImage = file.type.startsWith('image/')
      
      if (!isVideo && !isAudio && !isImage) continue
      
      // In Electron, File objects have a .path property with the full filesystem path
      const electronFilePath = (file as any).path as string | undefined
      
      let persistentUrl: string
      let persistentPath: string
      
      if (electronFilePath) {
        // Reference the original file in place (no copy)
        const normalized = electronFilePath.replace(/\\/g, '/')
        persistentUrl = normalized.startsWith('/') ? `file://${normalized}` : `file:///${normalized}`
        persistentPath = electronFilePath
        if (window.electronAPI?.approvePath) {
          await window.electronAPI.approvePath(electronFilePath)
        }
      } else {
        // Non-Electron environment: use blob URL
        persistentUrl = URL.createObjectURL(file)
        persistentPath = file.name
      }
      
      let duration = 5
      if (isVideo || isAudio) {
        duration = await getMediaDuration(persistentUrl, isAudio)
      }
      
      await ingestAsset({
        projectId: currentProjectId,
        type: isVideo ? 'video' : isAudio ? 'audio' : 'image',
        path: persistentPath,
        url: persistentUrl,
        prompt: `Imported: ${file.name}`,
        resolution: 'imported',
        duration,
        origin: 'imported',
      })
    }
    
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }
  
  const getMediaDuration = (url: string, isAudio = false): Promise<number> => {
    return new Promise((resolve) => {
      const media = document.createElement(isAudio ? 'audio' : 'video')
      media.src = url
      media.onloadedmetadata = () => resolve(media.duration)
      media.onerror = () => resolve(5)
    })
  }

  const updateClip = (clipId: string, updates: Partial<TimelineClip>) => {
    pushUndo()
    setClips(clips.map(c => c.id === clipId ? { ...c, ...updates } : c))
  }

  const addEffectToClip = (clipId: string, effectType: EffectType) => {
    const def = EFFECT_DEFINITIONS[effectType]
    if (!def) return
    const newEffect: ClipEffect = {
      id: `fx-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      type: effectType,
      enabled: true,
      params: { ...def.defaultParams },
    }
    const clip = clips.find(c => c.id === clipId)
    if (!clip) return
    updateClip(clipId, { effects: [...(clip.effects || []), newEffect] })
  }

  const removeEffectFromClip = (clipId: string, effectId: string) => {
    const clip = clips.find(c => c.id === clipId)
    if (!clip?.effects) return
    updateClip(clipId, { effects: clip.effects.filter(fx => fx.id !== effectId) })
  }

  const updateEffectOnClip = (clipId: string, effectId: string, updates: Partial<ClipEffect>) => {
    const clip = clips.find(c => c.id === clipId)
    if (!clip?.effects) return
    updateClip(clipId, {
      effects: clip.effects.map(fx => fx.id === effectId ? { ...fx, ...updates } : fx),
    })
  }

  const duplicateClip = (clipId: string) => {
    const clip = clips.find(c => c.id === clipId)
    if (!clip) return
    pushUndo()
    const duplicatedId = `clip-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
    const idMap = new Map<string, string>([[clip.id, duplicatedId]])
    
    const newClip: TimelineClip = {
      ...clip,
      id: duplicatedId,
      startTime: clip.startTime + clip.duration,
      linkedClipIds: (clip.linkedClipIds || [])
        .map(id => idMap.get(id))
        .filter((id): id is string => !!id),
    }
    if (!newClip.linkedClipIds?.length) newClip.linkedClipIds = undefined
    setClips([...clips, newClip])
  }
  
  const splitClipAtPlayhead = (clipId: string, atTime?: number, batchClipIds?: string[]) => {
    // Determine which clips to split: either a single clip or a batch
    const idsToSplit = batchClipIds || [clipId]
    const effectiveTime = atTime !== undefined ? atTime : currentTime
    
    // Validate at least one clip is splittable
    const splittable = idsToSplit.filter(id => canSplitClipAtPlayhead(id, effectiveTime))
    if (splittable.length === 0) return
    
    pushUndo()
    
    // Track which IDs have already been split (to avoid splitting linked clips twice)
    const alreadySplit = new Set<string>()
    let newClips = [...clips]
    
    for (const splitId of splittable) {
      if (alreadySplit.has(splitId)) continue
      
      const clip = newClips.find(c => c.id === splitId)
      if (!clip) continue
      
      const splitPoint = effectiveTime - clip.startTime
      if (splitPoint <= 0.1 || splitPoint >= clip.duration - 0.1) continue
      
      alreadySplit.add(splitId)
      
      const firstHalfId = clip.id
      const secondHalfId = `clip-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
      
      // Collect all linked clips
      const linkedClips = (clip.linkedClipIds || [])
        .map(lid => newClips.find(c => c.id === lid))
        .filter((c): c is TimelineClip => !!c)
      
      const firstHalf: TimelineClip = {
        ...clip,
        duration: splitPoint,
        trimEnd: clip.trimEnd + (clip.duration - splitPoint) * clip.speed,
      }
      
      const secondHalf: TimelineClip = {
        ...clip,
        id: secondHalfId,
        startTime: clip.startTime + splitPoint,
        duration: clip.duration - splitPoint,
        trimStart: clip.trimStart + splitPoint * clip.speed,
      }
      
      newClips = newClips.map(c => c.id === splitId ? firstHalf : c).concat(secondHalf)
      
      // Split each linked clip in sync and rebuild links
      const firstHalfLinkedIds: string[] = []
      const secondHalfLinkedIds: string[] = []
      
      for (const linkedClip of linkedClips) {
        alreadySplit.add(linkedClip.id)
        
        const linkedSplitPoint = effectiveTime - linkedClip.startTime
        if (linkedSplitPoint <= 0.01 || linkedSplitPoint >= linkedClip.duration - 0.01) {
          firstHalfLinkedIds.push(linkedClip.id)
          continue
        }
        
        const linkedSecondId = `clip-${Date.now()}-${Math.random().toString(36).substr(2, 9)}-${linkedClip.id.slice(-4)}`
        
        firstHalfLinkedIds.push(linkedClip.id)
        secondHalfLinkedIds.push(linkedSecondId)
        
        const linkedFirstHalf: TimelineClip = {
          ...linkedClip,
          duration: linkedSplitPoint,
          trimEnd: linkedClip.trimEnd + (linkedClip.duration - linkedSplitPoint) * linkedClip.speed,
          linkedClipIds: [firstHalfId],
        }
        
        const linkedSecondHalf: TimelineClip = {
          ...linkedClip,
          id: linkedSecondId,
          startTime: linkedClip.startTime + linkedSplitPoint,
          duration: linkedClip.duration - linkedSplitPoint,
          trimStart: linkedClip.trimStart + linkedSplitPoint * linkedClip.speed,
          linkedClipIds: [secondHalfId],
        }
        
        newClips = newClips
          .map(c => c.id === linkedClip.id ? linkedFirstHalf : c)
          .concat(linkedSecondHalf)
      }
      
      // Update linked references on the primary halves
      firstHalf.linkedClipIds = firstHalfLinkedIds.length ? firstHalfLinkedIds : undefined
      secondHalf.linkedClipIds = secondHalfLinkedIds.length ? secondHalfLinkedIds : undefined
      
      // Re-apply the updated halves
      newClips = newClips.map(c => c.id === firstHalfId ? firstHalf : c.id === secondHalfId ? secondHalf : c)
    }
    
    setClips(newClips)
  }
  
  const removeClip = (clipId: string) => {
    // Prevent deleting clips on locked tracks
    const clip = clips.find(c => c.id === clipId)
    if (clip && tracks[clip.trackIndex]?.locked) return
    
    pushUndo()
    // Also remove all linked clips (audio ↔ video pairs)
    const removeIds = new Set([clipId])
    if (clip?.linkedClipIds) {
      for (const linkedId of clip.linkedClipIds) {
        removeIds.add(linkedId)
      }
    }
    setClips(clips.filter(c => !removeIds.has(c.id)))
    setSelectedClipIds(prev => {
      const next = new Set(prev)
      for (const id of removeIds) {
        next.delete(id)
      }
      return next
    })
  }

  const removeSelectedClips = (clipIds: string[]) => {
    if (clipIds.length === 0) return
    const deleteIds = new Set<string>()

    for (const id of clipIds) {
      const clip = clips.find(c => c.id === id)
      if (!clip) continue
      if (tracks[clip.trackIndex]?.locked) continue
      deleteIds.add(id)
      for (const linkedId of clip.linkedClipIds || []) {
        deleteIds.add(linkedId)
      }
    }

    if (deleteIds.size === 0) return
    pushUndo()
    setClips(prev => prev
      .filter(c => !deleteIds.has(c.id))
      .map(c => {
        if (!c.linkedClipIds) return c
        const remaining = c.linkedClipIds.filter(id => !deleteIds.has(id))
        return { ...c, linkedClipIds: remaining.length ? remaining : undefined }
      }))
    setSelectedClipIds(prev => {
      const next = new Set(prev)
      for (const id of deleteIds) next.delete(id)
      return next
    })
  }

  const toggleClipAudioLink = (clipId: string) => {
    const clip = clips.find(c => c.id === clipId)
    if (!clip) return

    if (clip.linkedClipIds?.length) {
      pushUndo()
      const allLinked = new Set(clip.linkedClipIds)
      setClips(prev => prev.map(c => {
        if (c.id === clip.id) return { ...c, linkedClipIds: undefined }
        if (allLinked.has(c.id)) {
          const remaining = (c.linkedClipIds || []).filter(id => id !== clip.id)
          return { ...c, linkedClipIds: remaining.length ? remaining : undefined }
        }
        return c
      }))
      return
    }

    if (clip.type !== 'video' && clip.type !== 'audio') return
    const oppositeType = clip.type === 'video' ? 'audio' : 'video'
    const candidates = clips.filter(c =>
      c.type === oppositeType
      && !c.linkedClipIds?.length
      && c.assetId === clip.assetId
      && Math.abs(c.startTime - clip.startTime) < 0.05)

    if (!candidates.length) return
    pushUndo()
    const candidateIds = candidates.map(c => c.id)
    setClips(prev => prev.map(c => {
      if (c.id === clip.id) return { ...c, linkedClipIds: candidateIds }
      if (candidateIds.includes(c.id)) return { ...c, linkedClipIds: [clip.id] }
      return c
    }))
  }

  // --- Cross-dissolve at cut points ---
  const addCrossDissolve = useCallback((leftClipId: string, rightClipId: string) => {
    const leftClip = clips.find(c => c.id === leftClipId)
    const rightClip = clips.find(c => c.id === rightClipId)
    if (!leftClip || !rightClip) return
    
    pushUndo()
    const dissolveDur = DEFAULT_DISSOLVE_DURATION
    
    // Set transition out on left clip and transition in on right clip
    setClips(prev => prev.map(c => {
      if (c.id === leftClipId) {
        return { ...c, transitionOut: { type: 'dissolve' as TransitionType, duration: dissolveDur } }
      }
      if (c.id === rightClipId) {
        return { ...c, transitionIn: { type: 'dissolve' as TransitionType, duration: dissolveDur } }
      }
      return c
    }))
    setHoveredCutPoint(null)
  }, [clips, pushUndo])
  
  const removeCrossDissolve = useCallback((leftClipId: string, rightClipId: string) => {
    pushUndo()
    setClips(prev => prev.map(c => {
      if (c.id === leftClipId) {
        return { ...c, transitionOut: { type: 'none' as TransitionType, duration: 0.5 } }
      }
      if (c.id === rightClipId) {
        return { ...c, transitionIn: { type: 'none' as TransitionType, duration: 0.5 } }
      }
      return c
    }))
    setHoveredCutPoint(null)
  }, [pushUndo])
  
  const addTrack = (kind: 'video' | 'audio' = 'video') => {
    pushTrackUndo()
    const prefix = kind === 'audio' ? 'A' : 'V'
    const sameKindTracks = tracks.filter(t => t.kind === kind && t.type !== 'subtitle')
    const nextTrackNumber = sameKindTracks.reduce((max, track) => {
      const match = track.name.match(new RegExp(`^${prefix}(\\d+)$`, 'i'))
      const parsed = match ? Number.parseInt(match[1], 10) : Number.NaN
      return Number.isFinite(parsed) ? Math.max(max, parsed) : max
    }, 0) + 1
    const newTrack: Track = {
      id: `track-${Date.now()}`,
      name: `${prefix}${nextTrackNumber}`,
      muted: false,
      locked: false,
      kind,
    }
    setTracks([...tracks, newTrack])
  }
  
  const deleteTrack = (idx: number) => {
    if (tracks.length <= 1) return
    pushTrackUndo()
    setClips(prev => prev
      .filter(c => c.trackIndex !== idx)
      .map(c => c.trackIndex > idx ? { ...c, trackIndex: c.trackIndex - 1 } : c)
    )
    // Also shift subtitle track indices
    setSubtitles(prev => prev
      .filter(s => s.trackIndex !== idx)
      .map(s => s.trackIndex > idx ? { ...s, trackIndex: s.trackIndex - 1 } : s)
    )
    setTracks(tracks.filter((_, i) => i !== idx))
  }
  
  // --- Adjustment layer operations ---
  // Creates an adjustment layer asset in the project asset panel.
  // The user can then drag it onto any video track like any other asset.
  const createAdjustmentLayerAsset = async () => {
    if (!currentProjectId) return
    const count = assets.filter(a => a.type === 'adjustment').length
    await ingestAsset({
      projectId: currentProjectId,
      type: 'adjustment',
      path: '',
      url: '',
      prompt: count > 0 ? `Adjustment Layer ${count + 1}` : 'Adjustment Layer',
      resolution: '',
      duration: 10,
      origin: 'imported',
    })
  }

  const addTextClip = useCallback((styleOverride?: Partial<TextOverlayStyle>, atTime?: number, trackIdx?: number) => {
    const insertTime = atTime ?? currentTime
    // Find the first video track that has room at insertTime
    const videoTrackIndices = tracks
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => t.kind === 'video' && t.type !== 'subtitle')
      .map(({ i }) => i)
    
    let targetTrack = trackIdx
    if (targetTrack === undefined) {
      // Use the highest video track (topmost layer) or the first available
      targetTrack = videoTrackIndices.length > 0 ? videoTrackIndices[videoTrackIndices.length - 1] : 0
    }
    
    const textStyle: TextOverlayStyle = { ...DEFAULT_TEXT_STYLE, ...styleOverride }
    const newClip: TimelineClip = {
      id: `text-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      assetId: null,
      type: 'text',
      startTime: insertTime,
      duration: 5, // 5 seconds default
      trimStart: 0,
      trimEnd: 0,
      speed: 1,
      reversed: false,
      muted: false,
      volume: 1,
      trackIndex: targetTrack,
      flipH: false,
      flipV: false,
      transitionIn: { type: 'none', duration: 0 },
      transitionOut: { type: 'none', duration: 0 },
      colorCorrection: { ...DEFAULT_COLOR_CORRECTION },
      opacity: 100,
      textStyle,
    }
    
    pushUndo(clips)
    setClips(prev => resolveOverlaps([...prev, newClip], new Set([newClip.id])))
    setSelectedClipIds(new Set([newClip.id]))
    // Move playhead to middle of new clip so the text is immediately visible in the monitor
    setCurrentTime(insertTime + 0.1)
    return newClip.id
  }, [currentTime, tracks, clips])

  const handleImportTimeline = useCallback(async (parsed: ParsedTimeline) => {
    if (!currentProjectId) return
    
    // Build a map from media ref id → our Asset
    const mediaToAsset = new Map<string, Asset>()
    
    for (const ref of parsed.mediaRefs) {
      const filePath = ref.relinkedPath || ref.resolvedPath
      const fileName = ref.name || filePath.split(/[/\\]/).pop() || 'Unknown'
      
      let url = ''
      let assetPath = filePath
      
      // If file is found, build a file:// URL referencing the original location (no copy)
      if (ref.found && filePath) {
        const normalized = filePath.replace(/\\/g, '/')
        url = normalized.startsWith('/') ? `file://${normalized}` : `file:///${normalized}`
        assetPath = filePath
      }
      
      // Create an asset in the project
      const resolution = (ref.width && ref.height) ? `${ref.width}x${ref.height}` : 'Unknown'
      const asset = await ingestAsset({
        projectId: currentProjectId,
        type: ref.type,
        path: assetPath,
        url,
        prompt: fileName,
        resolution,
        duration: ref.duration || undefined,
        bin: 'Imported',
        origin: 'imported',
      })
      if (!asset) continue
      
      mediaToAsset.set(ref.id, asset)
    }
    
    // Build tracks with NLE naming and kind
    const totalTracks = Math.max(parsed.videoTrackCount + parsed.audioTrackCount, 1)
    const newTracks: Track[] = []
    for (let i = 0; i < totalTracks; i++) {
      const isAudio = i >= parsed.videoTrackCount
      newTracks.push({
        id: `track-${Date.now()}-${i}`,
        name: isAudio ? `A${i - parsed.videoTrackCount + 1}` : `V${i + 1}`,
        muted: false,
        locked: false,
        kind: isAudio ? 'audio' : 'video',
      })
    }
    
    // Build clips — first pass: create all clips, second pass: establish links
    const newClips: TimelineClip[] = []
    // Map from parsed clip array index → generated clip id (for linking)
    const parsedIndexToClipId = new Map<number, string>()
    
    for (let pcIdx = 0; pcIdx < parsed.clips.length; pcIdx++) {
      const pc = parsed.clips[pcIdx]
      const asset = mediaToAsset.get(pc.mediaRefId)
      if (!asset) continue
      
      const clipId = `clip-${Date.now()}-${Math.random().toString(36).substr(2, 9)}-${pcIdx}`
      parsedIndexToClipId.set(pcIdx, clipId)
      
      const clip: TimelineClip = {
        id: clipId,
        assetId: asset.id,
        type: pc.trackType === 'audio' ? 'audio' : asset.type === 'image' ? 'image' : 'video',
        startTime: pc.startTime,
        duration: pc.duration,
        trimStart: pc.sourceIn || 0,
        trimEnd: 0,
        speed: pc.speed || 1,
        reversed: pc.reversed || false,
        muted: pc.muted || false,
        volume: pc.volume !== undefined ? Math.min(1, Math.max(0, pc.volume)) : 1,
        trackIndex: Math.min(pc.trackIndex, totalTracks - 1),
        importedName: pc.name,
        flipH: pc.flipH || false,
        flipV: pc.flipV || false,
        transitionIn: { type: 'none', duration: 0 },
        transitionOut: { type: 'none', duration: 0 },
        colorCorrection: { ...DEFAULT_COLOR_CORRECTION },
        opacity: pc.opacity !== undefined ? pc.opacity : 100,
      }
      newClips.push(clip)
    }
    
    // Second pass: establish bidirectional linkedClipIds between video ↔ audio pairs
    for (let pcIdx = 0; pcIdx < parsed.clips.length; pcIdx++) {
      const pc = parsed.clips[pcIdx]
      if (pc.linkedVideoClipIndex === undefined) continue
      const audioClipId = parsedIndexToClipId.get(pcIdx)
      const videoClipId = parsedIndexToClipId.get(pc.linkedVideoClipIndex)
      if (!audioClipId || !videoClipId) continue
      
      const audioClip = newClips.find(c => c.id === audioClipId)
      const videoClip = newClips.find(c => c.id === videoClipId)
      if (audioClip && videoClip) {
        // Audio clip links back to its video
        if (!audioClip.linkedClipIds) audioClip.linkedClipIds = []
        if (!audioClip.linkedClipIds.includes(videoClipId)) audioClip.linkedClipIds.push(videoClipId)
        // Video clip collects all its audio clips
        if (!videoClip.linkedClipIds) videoClip.linkedClipIds = []
        if (!videoClip.linkedClipIds.includes(audioClipId)) videoClip.linkedClipIds.push(audioClipId)
      }
    }
    
    // Create a new timeline with these tracks and clips
    const newTimeline = addTimeline(currentProjectId, parsed.name || 'Imported Timeline')
    
    // Update with our custom tracks and clips
    updateTimeline(currentProjectId, newTimeline.id, {
      tracks: newTracks,
      clips: newClips,
    })
    
    // Switch to the new timeline and open its tab
    setActiveTimeline(currentProjectId, newTimeline.id)
    setOpenTimelineIds(prev => { const next = new Set(prev); next.add(newTimeline.id); return next })
    
    // Load locally
    setTracks(newTracks)
    setClips(newClips)
    setSubtitles([])
    setCurrentTime(0)
    setSelectedClipIds(new Set())
    setSelectedSubtitleId(null)
    
  }, [currentProjectId, ingestAsset, addTimeline, updateTimeline, setActiveTimeline])
  
  // --- Export timeline as FCP 7 XML ---
  const handleExportTimelineXml = useCallback(async () => {
    if (!activeTimeline) return
    
    // Build clip data for export
    const exportClips = clips
      .filter(c => c.assetId && c.type !== 'adjustment')
      .map(c => {
        const asset = assets.find(a => a.id === c.assetId)
        if (!asset) return null
        // Get the active take's path
        let filePath = asset.path
        if (asset.takes && asset.takes.length > 0) {
          const idx = c.takeIndex ?? asset.activeTakeIndex ?? 0
          const take = asset.takes[Math.min(idx, asset.takes.length - 1)]
          filePath = take.path
        }
        
        // Parse resolution
        const resParts = asset.resolution?.match(/(\d+)x(\d+)/)
        const width = resParts ? parseInt(resParts[1]) : 1920
        const height = resParts ? parseInt(resParts[2]) : 1080
        
        return {
          name: c.importedName || asset.path?.split(/[/\\]/).pop() || 'clip',
          filePath,
          trackIndex: c.trackIndex,
          type: c.type as 'video' | 'image' | 'audio',
          startTime: c.startTime,
          duration: c.duration,
          trimStart: c.trimStart,
          sourceDuration: asset.duration || c.duration,
          width,
          height,
        }
      })
      .filter((c): c is NonNullable<typeof c> => !!c)
    
    const xmlContent = exportFcp7Xml({
      name: activeTimeline.name,
      fps: 24,
      width: 1920,
      height: 1080,
      clips: exportClips,
    })
    
    if (window.electronAPI?.showSaveDialog) {
      const filePath = await window.electronAPI.showSaveDialog({
        title: 'Export Timeline as FCP 7 XML',
        defaultPath: `${activeTimeline.name}.xml`,
        filters: [{ name: 'FCP 7 XML', extensions: ['xml'] }],
      })
      if (filePath) {
        await window.electronAPI.saveFile(filePath, xmlContent)
      }
    } else {
      const blob = new Blob([xmlContent], { type: 'text/xml' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${activeTimeline.name}.xml`
      a.click()
      URL.revokeObjectURL(url)
    }
  }, [activeTimeline, clips, assets])

  return {
    addClipToTimeline,
    handleImportFile,
    getMediaDuration,
    updateClip,
    addEffectToClip,
    removeEffectFromClip,
    updateEffectOnClip,
    duplicateClip,
    canSplitClipAtPlayhead,
    splitClipAtPlayhead,
    removeClip,
    removeSelectedClips,
    toggleClipAudioLink,
    addCrossDissolve,
    removeCrossDissolve,
    addTrack,
    deleteTrack,
    createAdjustmentLayerAsset,
    addTextClip,
    handleImportTimeline,
    handleExportTimelineXml,
  }
}
