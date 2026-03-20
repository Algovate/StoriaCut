import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import {
  Trash2, Download, Image, Video, X,
  Heart, Film, Volume2, VolumeX, Sparkles,
  Clock, Monitor, ChevronUp, Scissors, Music, Upload, FolderPlus, Folder, Pencil,
  ChevronLeft, ChevronRight, Copy, Check
} from 'lucide-react'
import { useProjects } from '../contexts/ProjectContext'
import type { GenSpaceRetakeSource } from '../contexts/ProjectContext'
import { CharacterSheetImage } from '../components/ui/CharacterSheetImage'
import { useAppSettings } from '../contexts/AppSettingsContext'
import { useGeneration } from '../hooks/use-generation'
import { useRetake } from '../hooks/use-retake'
import { useTts } from '../hooks/use-tts'
import { useProjectPromptProfileEditor } from '../hooks/use-project-prompt-profile-editor'
import type {
  Asset,
  CharacterMetadata,
  CharacterForm,
  CharacterTurnaroundVersion,
  ResourceLibraryEntry,
  PanelNode,
  TimelineClip,
  TurnaroundBackgroundPreset,
  TurnaroundStylePreset,
} from '../types/project'
import { GenerationErrorDialog } from '../components/GenerationErrorDialog'
import { backendFetch } from '../lib/backend'
import { fileUrlToPath } from '../lib/url-to-path'
import { getStoriaBaseUrl } from '../lib/storia-api'
import {
  FORCED_API_VIDEO_RESOLUTIONS,
  getAllowedForcedApiDurations,
  sanitizeForcedApiVideoSettings,
} from '../lib/api-video-options'
import { logger } from '../lib/logger'
import { RetakePanel } from '../components/RetakePanel'
import { FreeApiKeyBubble } from '../components/FreeApiKeyBubble'
import { composeWithPromptProfile, normalizePromptProfile } from '../lib/prompt-profile'
import {
  DEFAULT_TURNAROUND_PROMPT_TEMPLATE,
  normalizeTurnaroundStyleRules,
  resolveTurnaroundStyleDisplay,
  resolveTurnaroundStylePrompt,
} from '../lib/turnaround-template'
import {
  createCharacterAssetNameMap,
  getActiveCharacterForm,
  normalizeCharacterMetadata,
  toStoredCharacterMetadata,
} from '../lib/character-forms'

// Asset card with hover overlays
function AssetCard({ 
  asset, 
  referenceName,
  onDelete, 
  onPlay,
  onDragStart,
  onCreateVideo,
  onRetake,
  onToggleFavorite,
  onUseAsReference,
  onUseAsStartFrame,
  onContextMenu,
}: {
  asset: Asset
  referenceName?: string
  onDelete: () => void
  onPlay: () => void
  onDragStart: (e: React.DragEvent, asset: Asset) => void
  onCreateVideo?: (asset: Asset) => void
  onRetake?: (asset: Asset) => void
  onToggleFavorite?: () => void
  onUseAsReference?: (asset: Asset) => void
  onUseAsStartFrame?: (asset: Asset) => void
  onContextMenu?: (e: React.MouseEvent, asset: Asset) => void
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [isHovered, setIsHovered] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [isMuted, setIsMuted] = useState(true)
  const isFavorite = asset.favorite || false

  useEffect(() => {
    if (asset.type === 'video' && videoRef.current) {
      if (isHovered) {
        videoRef.current.play().catch(() => {})
      } else {
        videoRef.current.pause()
        videoRef.current.currentTime = 0
        setCurrentTime(0)
      }
    }
  }, [isHovered, asset.type])

  const handleTimeUpdate = () => {
    if (videoRef.current) {
      setCurrentTime(videoRef.current.currentTime)
    }
  }

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60)
    const secs = Math.floor(seconds % 60)
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
  }

  const handleDownload = (e: React.MouseEvent) => {
    e.stopPropagation()
    const a = document.createElement('a')
    a.href = asset.url
    a.download = asset.path.split('/').pop() || `${asset.type}-${asset.id}`
    a.click()
  }

  return (
    <div
      className="relative group cursor-pointer rounded-xl overflow-hidden bg-zinc-900"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onClick={onPlay}
      onContextMenu={(e) => onContextMenu?.(e, asset)}
      draggable={asset.type === 'image'}
      onDragStart={(e) => asset.type === 'image' && onDragStart(e, asset)}
    >
      {asset.type === 'video' ? (
        <video 
          ref={videoRef}
          src={asset.url} 
          className="w-full aspect-video object-contain"
          muted={isMuted}
          loop
          onTimeUpdate={handleTimeUpdate}
        />
      ) : asset.type === 'image' ? (
        <img src={asset.url} alt="" className="w-full aspect-video object-contain" />
      ) : (
        <div className="w-full aspect-video bg-gradient-to-br from-emerald-900/40 via-zinc-900 to-zinc-950 flex items-center justify-center">
          <div className="flex items-center gap-2 text-emerald-300/90">
            <Music className="h-5 w-5" />
            <span className="text-xs font-medium">Audio</span>
          </div>
        </div>
      )}
      
      {/* Favorite heart - always visible when favorited */}
      {isFavorite && !isHovered && (
        <button
          onClick={(e) => { e.stopPropagation(); onToggleFavorite?.() }}
          className="absolute top-2 left-2 p-1.5 rounded-lg bg-black/40 backdrop-blur-md text-white transition-colors z-10"
        >
          <Heart className="h-3.5 w-3.5 fill-current" />
        </button>
      )}
      
      {/* Hover overlay */}
      <div className={`absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-black/30 transition-opacity duration-200 ${
        isHovered ? 'opacity-100' : 'opacity-0'
      }`}>
        {/* Top buttons */}
        <div className="absolute top-2 left-2 right-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <button
              onClick={(e) => { e.stopPropagation(); onToggleFavorite?.() }}
              className={`p-1.5 rounded-lg backdrop-blur-md transition-colors ${
                isFavorite ? 'bg-white/20 text-white' : 'bg-black/40 text-white hover:bg-black/60'
              }`}
            >
              <Heart className={`h-3.5 w-3.5 ${isFavorite ? 'fill-current' : ''}`} />
            </button>
            
            {asset.type === 'image' && (
              <>
                <button
                  onClick={(e) => { e.stopPropagation(); onCreateVideo?.(asset) }}
                  className="px-2.5 py-1.5 rounded-lg bg-black/40 backdrop-blur-md text-white hover:bg-black/60 transition-colors flex items-center gap-1.5 text-xs font-medium whitespace-nowrap"
                >
                  <Film className="h-3 w-3" />
                  Create video
                </button>
              </>
            )}
            {asset.type === 'video' && (
              <button
                onClick={(e) => { e.stopPropagation(); onRetake?.(asset) }}
                className="px-2.5 py-1.5 rounded-lg bg-black/40 backdrop-blur-md text-white hover:bg-black/60 transition-colors flex items-center gap-1.5 text-xs font-medium whitespace-nowrap"
              >
                <Scissors className="h-3 w-3" />
                Retake
              </button>
            )}
            {asset.type === 'image' && (
              <button
                onClick={(e) => { e.stopPropagation(); onUseAsReference?.(asset) }}
                className="px-2.5 py-1.5 rounded-lg bg-black/40 backdrop-blur-md text-white hover:bg-black/60 transition-colors flex items-center gap-1.5 text-xs font-medium whitespace-nowrap"
              >
                <Image className="h-3 w-3" />
                Use Ref
              </button>
            )}
            {asset.type === 'image' && (
              <button
                onClick={(e) => { e.stopPropagation(); onUseAsStartFrame?.(asset) }}
                className="px-2.5 py-1.5 rounded-lg bg-black/40 backdrop-blur-md text-white hover:bg-black/60 transition-colors flex items-center gap-1.5 text-xs font-medium whitespace-nowrap"
              >
                <Film className="h-3 w-3" />
                Set Start
              </button>
            )}
          </div>
          
          <div className="flex items-center gap-1.5">
            <button
              onClick={handleDownload}
              className="p-1.5 rounded-lg bg-black/40 backdrop-blur-md text-white hover:bg-black/60 transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
            </button>
            {/* Tools button hidden for now */}
          </div>
        </div>
        
        {/* Bottom controls for video */}
        {asset.type === 'video' && (
          <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <div className="px-2 py-1 rounded-lg bg-black/50 backdrop-blur-md text-white text-xs font-mono">
                {formatTime(currentTime)}
              </div>
              <button
                onClick={(e) => { e.stopPropagation(); setIsMuted(!isMuted) }}
                className="p-1.5 rounded-lg bg-black/40 backdrop-blur-md text-white hover:bg-black/60 transition-colors"
              >
                {isMuted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>
        )}

        {/* Delete button (subtle, bottom right) */}
        {(
          <button
            onClick={(e) => { e.stopPropagation(); onDelete() }}
            className="absolute bottom-2 right-2 p-1.5 rounded-lg bg-black/40 backdrop-blur-md text-white/70 hover:bg-red-500/80 hover:text-white transition-colors opacity-0 group-hover:opacity-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}

        {referenceName && (
          <div className="absolute bottom-2 left-2 max-w-[70%] rounded-lg border border-white/10 bg-black/50 px-2 py-1 text-[11px] text-zinc-100 backdrop-blur-md">
            {referenceName}
          </div>
        )}
      </div>
      
    </div>
  )
}

// Dropdown component for settings
function SettingsDropdown({ 
  trigger, 
  options, 
  value, 
  onChange,
  title 
}: { 
  trigger: React.ReactNode
  options: { value: string; label: string; disabled?: boolean; tooltip?: string; icon?: React.ReactNode }[]
  value: string
  onChange: (value: string) => void
  title: string
}) {
  const [isOpen, setIsOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)
  
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false)
      }
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [isOpen])
  
  return (
    <div ref={dropdownRef} className="relative">
      <button 
        onClick={() => setIsOpen(!isOpen)}
        className={`flex shrink-0 items-center gap-1 whitespace-nowrap px-2 py-1.5 rounded-md transition-colors ${isOpen ? 'bg-zinc-700 hover:bg-zinc-700' : 'hover:bg-zinc-800'}`}
      >
        {trigger}
      </button>
      
      {isOpen && (
        <div className="absolute bottom-full left-0 mb-2 bg-zinc-800 border border-zinc-700 rounded-md p-2 min-w-[160px] shadow-xl z-[9999]">
          <div className="text-[10px] text-zinc-500 uppercase tracking-wider mb-2">{title}</div>
          <div className="space-y-1">
            {options.map(option => (
              <div key={option.value} className="relative group/option">
                <button
                  onClick={() => { if (!option.disabled) { onChange(option.value); setIsOpen(false) } }}
                  className={`w-full flex items-center justify-between px-2 py-2 rounded-md transition-colors text-left ${
                    option.disabled
                      ? 'cursor-not-allowed'
                      : value === option.value ? 'bg-white/20 hover:bg-white/25' : 'hover:bg-zinc-700'
                  }`}
                >
                  <span className={`flex items-center gap-2.5 text-sm ${
                    option.disabled 
                      ? 'text-zinc-600' 
                      : value === option.value ? 'text-white' : 'text-zinc-400'
                  }`}>
                    {option.icon && <span className="flex-shrink-0">{option.icon}</span>}
                    {option.label}
                  </span>
                  {value === option.value && !option.disabled && (
                    <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </button>
                {option.disabled && option.tooltip && (
                  <div className="absolute left-full ml-2 top-1/2 -translate-y-1/2 px-2 py-1 bg-zinc-700 rounded text-xs text-zinc-300 whitespace-nowrap opacity-0 group-hover/option:opacity-100 pointer-events-none z-[10000] transition-opacity">
                    {option.tooltip}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// Lightricks brand icon
function LightricksIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path fillRule="evenodd" clipRule="evenodd" d="M17.0073 8.18934C16.3266 5.6556 14.9346 2.06903 12.3065 2.06903C9.27204 2.06903 6.86627 7.24621 5.45487 11.7948C4.79654 13.9203 4.35877 15.9049 4.17755 17.1736C4.10214 17.5829 4.06274 18.0044 4.06274 18.4347C4.06274 22.2903 7.22553 25.4338 11.1133 25.4338C15.5206 25.4338 23.9376 22.7073 23.9376 18.4347C23.9376 17.1179 23.1376 15.948 21.9018 14.9595L21.9039 14.9575C22.4493 13.7707 22.847 12.648 23.001 11.705C23.1934 10.5053 23.0074 9.5494 22.4429 8.88217C21.7692 8.07382 20.7107 7.85572 19.6586 7.84288C18.8826 7.84288 17.9777 7.96904 17.0073 8.18934ZM8.00176 9.17083C7.6945 9.93266 7.02317 11.7419 6.70157 12.9799C7.93005 11.9987 9.2965 11.1653 10.7091 10.4796C12.2325 9.73758 13.9171 9.06448 15.518 8.58411C15.08 6.98293 13.9585 3.62158 12.3129 3.62158C11.0298 3.62158 9.41958 5.69374 8.00176 9.17083ZM20.6201 14.083L20.6209 14.0786C21.0507 13.1163 21.3522 12.2118 21.4741 11.4547C21.5511 10.9607 21.5832 10.2872 21.2752 9.89577C20.9416 9.46599 20.1975 9.39543 19.6521 9.38901C18.9932 9.38901 18.2117 9.49943 17.3641 9.69208L17.3683 9.69702C17.586 10.7217 17.7526 11.772 17.8808 12.7968C18.8527 13.16 19.7877 13.5908 20.6201 14.083ZM15.8828 10.0897C14.6739 10.4588 13.4041 10.9464 12.209 11.4846C13.4346 11.588 14.8471 11.8527 16.2581 12.2608C16.1554 11.5367 16.0273 10.8061 15.8799 10.0948L15.8828 10.0897ZM11.1133 12.9816C8.07878 12.9816 5.60884 15.4258 5.60884 18.4347C5.60884 21.4435 8.07878 23.8878 11.1133 23.8878C13.8701 23.8878 16.3653 21.6639 16.6048 18.9158C16.7011 17.7546 16.669 15.9263 16.4637 13.9311C14.6294 13.3385 12.6763 12.9816 11.1133 12.9816ZM18.3883 22.2069C17.7984 22.4697 17.1711 22.7085 16.5284 22.9184C18.0872 21.3274 19.8832 18.8193 21.1982 16.3689L21.1997 16.3654C21.9756 17.0509 22.3915 17.7593 22.3915 18.4347C22.3915 19.6985 20.9288 21.0778 18.3883 22.2069ZM19.9493 15.4655L19.9473 15.4707C19.4291 16.4567 18.8221 17.4625 18.1833 18.4092C18.2214 17.4089 18.1892 16.0386 18.0611 14.5212C18.71 14.7948 19.3456 15.1021 19.9493 15.4655Z" fill="currentColor" />
    </svg>
  )
}

function ZitIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M19.113 12.2515H16.5605L14.008 8.63382L6.04545 19.9068H8.60348L14.0079 12.2518L16.5605 12.2515L11.156 19.9068H13.721L19.113 12.2515V15.8693L16.2716 19.9073V22.0063H2L14.008 5L19.113 12.2515Z" fill="currentColor"/>
      <path d="M26 22.0064L21.9704 22.0063V19.9151L19.113 15.8693V12.2515L26 22.0064Z" fill="currentColor"/>
    </svg>
  )
}

// Square icon for aspect ratio
function AspectIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="5" width="18" height="14" rx="2" />
    </svg>
  )
}

// Prompt bar component matching the design
// Two-row layout: prompt row on top, settings row below
function PromptBar({
  mode,
  onModeChange,
  prompt,
  onPromptChange,
  onGenerate,
  isGenerating,
  inputImage,
  onInputImageChange,
  endFrameImage,
  onEndFrameImageChange,
  settings,
  onSettingsChange,
  shouldVideoGenerateWithApi,
  forceApiGenerations,
  effectivePromptPreview,
  effectivePreviewStatusLabel,
  showEffectivePreview,
  canGenerate,
  buttonLabel,
  buttonIcon,
  hideGenerateButton,
  referenceImageUrls,
  onAddReferenceImage,
  onRemoveReferenceImage,
  ttsVoices,
  selectedTtsVoiceId,
  onSelectTtsVoiceId,
  onRefreshTtsVoices,
  ttsSettings,
  onTtsSettingsChange,
  showTtsAdvanced,
  onToggleTtsAdvanced,
}: {
  mode: GenerationMode
  onModeChange: (mode: GenerationMode) => void
  prompt: string
  onPromptChange: (prompt: string) => void
  onGenerate: () => void
  isGenerating: boolean
  canGenerate: boolean
  buttonLabel: string
  buttonIcon: React.ReactNode
  hideGenerateButton?: boolean
  inputImage: string | null
  onInputImageChange: (url: string | null) => void
  endFrameImage: string | null
  onEndFrameImageChange: (url: string | null) => void
  settings: {
    model: string
    imageModel: 'seedream-4.5' | 'seedream-5.0'
    duration: number
    videoResolution: string
    fps: number
    aspectRatio: string
    imageResolution: string
    variations: number
    audio?: boolean
  }
  onSettingsChange: (settings: any) => void
  shouldVideoGenerateWithApi: boolean
  forceApiGenerations: boolean
  effectivePromptPreview: string
  effectivePreviewStatusLabel: string
  showEffectivePreview: boolean
  referenceImageUrls: string[]
  onAddReferenceImage: (url: string) => void
  onRemoveReferenceImage: (url: string) => void
  ttsVoices: Array<{ voiceId: string; voiceName: string | null; voiceType: string }>
  selectedTtsVoiceId: string
  onSelectTtsVoiceId: (voiceId: string) => void
  onRefreshTtsVoices: () => void
  ttsSettings: TtsSettings
  onTtsSettingsChange: (next: TtsSettings) => void
  showTtsAdvanced: boolean
  onToggleTtsAdvanced: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const endInputRef = useRef<HTMLInputElement>(null)
  const [isDragOver, setIsDragOver] = useState(false)
  const [isEndDragOver, setIsEndDragOver] = useState(false)
  const [isPromptDragOver, setIsPromptDragOver] = useState(false)
  const isRetake = mode === 'retake'
  const isTurnaround = mode === 'turnaround'
  const isAudioTts = mode === 'audio-tts'
  const isAudioToVideo = mode === 'audio-to-video'
  const isVideoFrameAnchor = false
  const isVideoMultiReference = mode === 'video'
  const LOCAL_MAX_DURATION: Record<string, number> = { '540p': 20, '720p': 10, '1080p': 5 }
  const localMaxDuration = LOCAL_MAX_DURATION[settings.videoResolution] ?? 20
  const videoDurationOptions = shouldVideoGenerateWithApi
    ? [...getAllowedForcedApiDurations(settings.model, settings.videoResolution, settings.fps)]
    : [5, 6, 8, 10, 20].filter(d => d <= localMaxDuration)
  const videoResolutionOptions = shouldVideoGenerateWithApi
    ? [...FORCED_API_VIDEO_RESOLUTIONS]
    : ['540p', '720p', '1080p']

  const toFileUrl = (filePath: string): string => {
    const normalized = filePath.replace(/\\/g, '/')
    return normalized.startsWith('/') ? `file://${normalized}` : `file:///${normalized}`
  }

  const getDroppedImageUrl = (e: React.DragEvent): string | null => {
    const assetData = e.dataTransfer.getData('asset')
    if (assetData) {
      try {
        const asset = JSON.parse(assetData) as Asset
        if (asset.type === 'image' && asset.url) return asset.url
      } catch {
        // Ignore malformed drag payloads.
      }
    }

    const file = e.dataTransfer.files?.[0]
    if (!file) return null
    if (!file.type.startsWith('image/')) return null
    const filePath = (file as any).path as string | undefined
    if (filePath) return toFileUrl(filePath)
    return URL.createObjectURL(file)
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(false)
    setIsPromptDragOver(false)

    const droppedImageUrl = getDroppedImageUrl(e)
    if (!droppedImageUrl) return
    if (mode === 'image' || isVideoMultiReference) {
      onAddReferenceImage(droppedImageUrl)
    } else {
      onInputImageChange(droppedImageUrl)
    }
  }

  const handlePromptDragOver = (e: React.DragEvent) => {
    if (mode !== 'image' && !isVideoMultiReference) return
    const types = Array.from(e.dataTransfer.types || [])
    const hasImagePayload = types.includes('asset') || types.includes('Files')
    if (!hasImagePayload) return
    e.preventDefault()
    setIsPromptDragOver(true)
  }

  const handlePromptDragLeave = () => {
    setIsPromptDragOver(false)
  }

  const handleEndDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsEndDragOver(false)

    const assetData = e.dataTransfer.getData('asset')
    if (assetData) {
      const asset = JSON.parse(assetData) as Asset
      if (asset.type === 'image') {
        onEndFrameImageChange(asset.url)
      }
    }
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file && file.type.startsWith('image/')) {
      // In Electron, File objects have a .path property with the full filesystem path
      const filePath = (file as any).path as string | undefined
      if (filePath) {
        onInputImageChange(toFileUrl(filePath))
      } else {
        const url = URL.createObjectURL(file)
        onInputImageChange(url)
      }
    }
  }

  const handleEndFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file && file.type.startsWith('image/')) {
      const filePath = (file as any).path as string | undefined
      if (filePath) {
        onEndFrameImageChange(toFileUrl(filePath))
      } else {
        const url = URL.createObjectURL(file)
        onEndFrameImageChange(url)
      }
    }
  }
  
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && !isGenerating && canGenerate) {
      e.preventDefault()
      onGenerate()
    }
  }

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-2xl overflow-visible">
      {/* Top row: Image ref | Prompt | Generate */}
      <div className="flex items-start">
        {/* Input image drop zone — video mode only (I2V) */}
        {isVideoFrameAnchor && !isRetake && !isTurnaround && (
          <div
            className={`relative w-10 h-10 mx-2 mt-2 rounded-lg border-2 border-dashed transition-colors flex items-center justify-center flex-shrink-0 cursor-pointer ${
              isDragOver ? 'border-blue-500 bg-blue-500/10' : 'border-zinc-700 hover:border-zinc-500'
            }`}
            onDragOver={(e) => { e.preventDefault(); setIsDragOver(true) }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={handleDrop}
            onClick={() => inputRef.current?.click()}
          >
            {inputImage ? (
              <>
                <img src={inputImage} alt="" className="w-full h-full object-cover rounded-md" />
                <button
                  onClick={(e) => { e.stopPropagation(); onInputImageChange(null) }}
                  className="absolute -top-1 -right-1 p-0.5 rounded-full bg-zinc-800 text-zinc-400 hover:text-white z-10"
                >
                  <X className="h-3 w-3" />
                </button>
              </>
            ) : (
              <Image className="h-4 w-4 text-zinc-500" />
            )}
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              onChange={handleFileSelect}
              className="hidden"
            />
          </div>
        )}

        {/* End-frame image drop zone — only in video mode */}
        {isVideoFrameAnchor && !isRetake && !isTurnaround && (
          <div
            className={`relative w-10 h-10 mt-2 ml-1 rounded-lg border-2 border-dashed transition-colors flex items-center justify-center flex-shrink-0 ${
              !inputImage
                ? 'border-zinc-800 text-zinc-700 cursor-not-allowed opacity-50'
                : isEndDragOver
                  ? 'border-purple-500 bg-purple-500/10 cursor-pointer'
                  : endFrameImage
                    ? 'border-purple-600 cursor-pointer'
                    : 'border-zinc-700 hover:border-zinc-500 cursor-pointer'
            }`}
            onDragOver={(e) => {
              if (!inputImage) return
              e.preventDefault()
              setIsEndDragOver(true)
            }}
            onDragLeave={() => setIsEndDragOver(false)}
            onDrop={handleEndDrop}
            onClick={() => {
              if (!inputImage) return
              endInputRef.current?.click()
            }}
            title={inputImage ? 'Attach end frame (requires start frame)' : 'Attach a start frame first'}
          >
            {endFrameImage ? (
              <>
                <img src={endFrameImage} alt="" className="w-full h-full object-cover rounded-md" />
                <button
                  onClick={(e) => { e.stopPropagation(); onEndFrameImageChange(null) }}
                  className="absolute -top-1 -right-1 p-0.5 rounded-full bg-zinc-800 text-zinc-400 hover:text-white z-10"
                >
                  <X className="h-3 w-3" />
                </button>
                <span className="absolute bottom-0 right-0 text-[8px] px-1 rounded-tl bg-purple-600 text-white font-semibold">
                  END
                </span>
              </>
            ) : (
              <div className="relative">
                <Image className="h-4 w-4 text-zinc-500" />
                <span className="absolute -right-2.5 -bottom-1 text-[8px] text-zinc-400">E</span>
              </div>
            )}
            <input
              ref={endInputRef}
              type="file"
              accept="image/*"
              onChange={handleEndFileSelect}
              className="hidden"
            />
          </div>
        )}

        {/* Prompt input - fills remaining width */}
        <div
          className={`flex-1 min-w-0 py-1 rounded-xl transition-colors ${
            isPromptDragOver ? 'bg-blue-500/10 ring-1 ring-blue-500/50' : ''
          }`}
          onDragOver={handlePromptDragOver}
          onDragLeave={handlePromptDragLeave}
          onDrop={handleDrop}
        >
          <textarea
            value={prompt}
            onChange={(e) => onPromptChange(e.target.value)}
            onKeyDown={handleKeyDown}
            onDragOver={handlePromptDragOver}
            onDragLeave={handlePromptDragLeave}
            onDrop={handleDrop}
            placeholder={mode === 'retake'
              ? "Describe what should happen in the selected section..."
              : mode === 'turnaround'
                ? 'Character turnaround base spec (editable)...'
                : mode === 'audio-tts'
                  ? 'Input text for speech synthesis...'
                  : mode === 'audio-to-video'
                    ? 'Audio-to-Video is coming soon...'
              : mode === 'image'
                ? "A close-up of a woman talking on the phone..."
                : "The woman sips from a cup of coffee..."
            }
            className="w-full bg-transparent text-white text-sm placeholder:text-zinc-500 focus:outline-none px-2 py-2 resize-none overflow-y-auto h-[176px] leading-5"
          />
        </div>

      </div>

      {/* Reference image strip – image mode only */}
      {(mode === 'image' || isVideoMultiReference) && referenceImageUrls.length > 0 && (
        <div className="px-2 pb-2">
          <div className="flex items-center gap-2 overflow-x-auto scrollbar-thin scrollbar-thumb-zinc-700 scrollbar-track-transparent">
            {referenceImageUrls.map((url) => (
              <div
                key={url}
                className="relative w-14 h-14 rounded-lg overflow-hidden border border-zinc-700 flex-shrink-0 bg-zinc-900/60"
              >
                <img src={url} alt="" className="w-full h-full object-cover" />
                <button
                  onClick={(e) => { e.stopPropagation(); onRemoveReferenceImage(url) }}
                  className="absolute -top-1 -right-1 p-0.5 rounded-full bg-black/70 text-zinc-300 hover:text-white hover:bg-black"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {showEffectivePreview && (
        <div className="px-2 pb-2">
          <div className="flex items-center justify-between text-[10px] text-zinc-500">
            <span>Effective prompt preview</span>
            <span>{effectivePreviewStatusLabel}</span>
          </div>
          <div className="mt-1 max-h-24 overflow-y-auto rounded-md border border-zinc-800 bg-zinc-950/70 px-2 py-1.5 text-xs leading-relaxed text-zinc-300 whitespace-pre-wrap break-words">
            {effectivePromptPreview || '(empty)'}
          </div>
        </div>
      )}
      
      {/* Bottom row: Mode selector + Settings */}
      <div className="flex items-center gap-0.5 px-1.5 py-1.5 border-t border-zinc-800/60 text-xs text-zinc-400">
        {/* Mode dropdown */}
        <SettingsDropdown
          title="MODE"
          value={mode}
          onChange={(v) => onModeChange(v as GenerationMode)}
          options={[
            { value: 'image', label: 'Generate Images', icon: <Image className="h-4 w-4" /> },
            { value: 'video', label: 'Generate Videos', icon: <Video className="h-4 w-4" /> },
            { value: 'audio-tts', label: 'Generate Audio (TTS)', icon: <Music className="h-4 w-4" /> },
            { value: 'audio-to-video', label: 'Audio to Video', icon: <Film className="h-4 w-4" /> },
            { value: 'turnaround', label: 'Character Turnaround', icon: <Image className="h-4 w-4" /> },
            {
              value: 'retake',
              label: 'Retake',
              icon: <Scissors className="h-4 w-4" />,
              disabled: forceApiGenerations,
              tooltip: forceApiGenerations ? 'Retake is not available in current cloud mode.' : undefined,
            },
          ]}
          trigger={
            <>
              {mode === 'image'
                ? <Image className="h-3.5 w-3.5" />
                : mode === 'retake'
                  ? <Scissors className="h-3.5 w-3.5" />
                  : mode === 'audio-tts'
                    ? <Music className="h-3.5 w-3.5" />
                    : mode === 'audio-to-video'
                      ? <Film className="h-3.5 w-3.5" />
                  : mode === 'turnaround'
                    ? <Image className="h-3.5 w-3.5" />
                    : <Video className="h-3.5 w-3.5" />}
              <span className="text-zinc-300 font-medium">
                {mode === 'image'
                  ? 'Image'
                  : mode === 'retake'
                    ? 'Retake'
                    : mode === 'audio-tts'
                      ? 'Audio TTS'
                      : mode === 'audio-to-video'
                        ? 'A2V'
                        : mode === 'turnaround'
                          ? 'Turnaround'
                          : 'Video'}
              </span>
              <ChevronUp className="h-3 w-3 text-zinc-500" />
            </>
          }
        />

        {isAudioToVideo ? (
          <div className="text-[10px] text-zinc-500 pr-2">Audio-to-Video is coming soon.</div>
        ) : isAudioTts ? (
          <>
            <div className="flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-800/50">
              <Music className="h-3.5 w-3.5" />
              <select
                value={selectedTtsVoiceId}
                onChange={(e) => onSelectTtsVoiceId(e.target.value)}
                className="bg-transparent text-zinc-300 text-xs focus:outline-none"
              >
                <option value="">Select voice</option>
                {ttsVoices.map((voice) => (
                  <option key={voice.voiceId} value={voice.voiceId}>
                    {voice.voiceName || voice.voiceId}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={onRefreshTtsVoices}
              className="px-2 py-1 rounded-md text-[11px] border border-zinc-700 hover:border-zinc-500 text-zinc-300"
            >
              Refresh Voices
            </button>
            <button
              type="button"
              onClick={onToggleTtsAdvanced}
              className="px-2 py-1 rounded-md text-[11px] border border-zinc-700 hover:border-zinc-500 text-zinc-300"
            >
              {showTtsAdvanced ? 'Hide Advanced' : 'Advanced'}
            </button>
            {showTtsAdvanced && (
              <>
                <SettingsDropdown
                  title="MODEL"
                  value={ttsSettings.model}
                  onChange={(v) => onTtsSettingsChange({ ...ttsSettings, model: v })}
                  options={[
                    { value: 'speech-2.8-hd', label: 'speech-2.8-hd' },
                    { value: 'speech-2.8-turbo', label: 'speech-2.8-turbo' },
                    { value: 'speech-2.6-hd', label: 'speech-2.6-hd' },
                  ]}
                  trigger={
                    <>
                      <span>{ttsSettings.model}</span>
                    </>
                  }
                />
                <div className="flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-800/50 text-zinc-300 text-[11px]">
                  speed
                  <input
                    type="number"
                    step="0.1"
                    min="0.5"
                    max="2"
                    value={ttsSettings.speed}
                    onChange={(e) => onTtsSettingsChange({ ...ttsSettings, speed: Number(e.target.value) || 1 })}
                    className="w-14 bg-zinc-900 border border-zinc-700 rounded px-1 py-0.5"
                  />
                </div>
                <div className="flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-800/50 text-zinc-300 text-[11px]">
                  vol
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="10"
                    value={ttsSettings.vol}
                    onChange={(e) => onTtsSettingsChange({ ...ttsSettings, vol: Number(e.target.value) || 10 })}
                    className="w-14 bg-zinc-900 border border-zinc-700 rounded px-1 py-0.5"
                  />
                </div>
                <div className="flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-800/50 text-zinc-300 text-[11px]">
                  pitch
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="0"
                    value={ttsSettings.pitch}
                    onChange={(e) => onTtsSettingsChange({ ...ttsSettings, pitch: Number(e.target.value) || 0 })}
                    className="w-14 bg-zinc-900 border border-zinc-700 rounded px-1 py-0.5 opacity-60"
                    disabled
                    title="MiniMax async API currently does not accept pitch parameter"
                  />
                </div>
                <div className="px-2 text-[10px] text-zinc-500">
                  Pitch is disabled in MiniMax async mode (provider rejects non-zero pitch).
                </div>
              </>
            )}
          </>
        ) : isRetake ? (
          <div className="text-[10px] text-zinc-500 pr-2">Trim in the panel above, then retake</div>
        ) : isTurnaround ? (
          <>
            {forceApiGenerations ? (
              <SettingsDropdown
                title="IMAGE MODEL"
                value={settings.imageModel}
                onChange={(v) => onSettingsChange({ ...settings, imageModel: v })}
                options={[
                  { value: 'seedream-4.5', label: 'Seedream-4.5 (volcengine)', icon: <ZitIcon className="h-3.5 w-3.5" /> },
                  { value: 'seedream-5.0', label: 'Seedream-5.0 (volcengine)', icon: <ZitIcon className="h-3.5 w-3.5" /> },
                ]}
                trigger={
                  <>
                    <ZitIcon className="h-3.5 w-3.5" />
                    <span className="text-zinc-300 font-medium">
                      {settings.imageModel === 'seedream-5.0' ? 'Seedream-5.0 (volcengine)' : 'Seedream-4.5 (volcengine)'}
                    </span>
                  </>
                }
              />
            ) : (
              <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-zinc-800/50">
                <ZitIcon className="h-3.5 w-3.5" />
                <span className="text-zinc-300 font-medium">Z-Image Turbo</span>
              </div>
            )}

            <SettingsDropdown
              title="IMAGE RESOLUTION"
              value={settings.imageResolution}
              onChange={(v) => onSettingsChange({ ...settings, imageResolution: v })}
              options={[
                { value: '1080p', label: '1080p' },
                { value: '1440p', label: '1440p' },
                { value: '2048p', label: '2048p' },
              ]}
              trigger={
                <>
                  <Monitor className="h-3.5 w-3.5" />
                  <span>{settings.imageResolution.replace('p', '')}</span>
                </>
              }
            />

            <SettingsDropdown
              title="RATIO"
              value={settings.aspectRatio}
              onChange={(v) => onSettingsChange({ ...settings, aspectRatio: v })}
              options={[
                { value: '16:9', label: '16:9' },
                { value: '1:1', label: '1:1' },
                { value: '9:16', label: '9:16' },
              ]}
              trigger={
                <>
                  <AspectIcon className="h-3.5 w-3.5" />
                  <span>{settings.aspectRatio}</span>
                </>
              }
            />
          </>
        ) : mode === 'image' ? (
          <>
            {forceApiGenerations ? (
              <SettingsDropdown
                title="IMAGE MODEL"
                value={settings.imageModel}
                onChange={(v) => onSettingsChange({ ...settings, imageModel: v })}
                options={[
                  { value: 'seedream-4.5', label: 'Seedream-4.5 (volcengine)', icon: <ZitIcon className="h-3.5 w-3.5" /> },
                  { value: 'seedream-5.0', label: 'Seedream-5.0 (volcengine)', icon: <ZitIcon className="h-3.5 w-3.5" /> },
                ]}
                trigger={
                  <>
                    <ZitIcon className="h-3.5 w-3.5" />
                    <span className="text-zinc-300 font-medium">
                      {settings.imageModel === 'seedream-5.0' ? 'Seedream-5.0 (volcengine)' : 'Seedream-4.5 (volcengine)'}
                    </span>
                  </>
                }
              />
            ) : (
              <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-zinc-800/50">
                <ZitIcon className="h-3.5 w-3.5" />
                <span className="text-zinc-300 font-medium">Z-Image Turbo</span>
              </div>
            )}
            
            {/* Resolution dropdown */}
            <SettingsDropdown
              title="IMAGE RESOLUTION"
              value={settings.imageResolution}
              onChange={(v) => onSettingsChange({ ...settings, imageResolution: v })}
              options={[
                { value: '1080p', label: '1080p' },
                { value: '1440p', label: '1440p' },
                { value: '2048p', label: '2048p' },
              ]}
              trigger={
                <>
                  <Monitor className="h-3.5 w-3.5" />
                  <span>{settings.imageResolution.replace('p', '')}</span>
                </>
              }
            />
            
            {/* Aspect ratio dropdown */}
            <SettingsDropdown
              title="RATIO"
              value={settings.aspectRatio}
              onChange={(v) => onSettingsChange({ ...settings, aspectRatio: v })}
              options={[
                { value: '16:9', label: '16:9' },
                { value: '1:1', label: '1:1' },
                { value: '9:16', label: '9:16' },
              ]}
              trigger={
                <>
                  <AspectIcon className="h-3.5 w-3.5" />
                  <span>{settings.aspectRatio}</span>
                </>
              }
            />
            
          </>
        ) : (
          <>
            <SettingsDropdown
              title="MODEL"
              value={settings.model}
              onChange={(v) => onSettingsChange({ ...settings, model: v })}
              options={
                shouldVideoGenerateWithApi
                  ? [
                      { value: 'pro', label: 'Seedance-1.5-Pro (volcengine)' },
                      { value: 'grok', label: 'Grok Video 3 (yunwu)' },
                    ]
                  : [
                      { value: 'fast', label: 'Local Fast' },
                    ]
              }
              trigger={
                <>
                  <LightricksIcon className="h-3.5 w-3.5" />
                  <span className="text-zinc-300 font-medium">
                    {shouldVideoGenerateWithApi
                      ? settings.model === 'grok'
                        ? 'Grok Video 3 (yunwu)'
                        : 'Seedance-1.5-Pro (volcengine)'
                      : 'Local Fast'}
                  </span>
                </>
              }
            />

            {/* Duration dropdown */}
            <SettingsDropdown
              title="DURATION"
              value={String(settings.duration)}
              onChange={(v) => onSettingsChange({ ...settings, duration: parseFloat(v) })}
              options={videoDurationOptions.map((value) => ({ value: String(value), label: `${value} Sec` }))}
              trigger={
                <>
                  <Clock className="h-3.5 w-3.5" />
                  <span>{settings.duration}s</span>
                </>
              }
            />
            
            {/* Resolution dropdown */}
            <SettingsDropdown
              title="RESOLUTION"
              value={settings.videoResolution}
              onChange={(v) => {
                const maxDur = LOCAL_MAX_DURATION[v] ?? 20
                const clampedDuration = settings.duration > maxDur ? maxDur : settings.duration
                onSettingsChange({ ...settings, videoResolution: v, duration: clampedDuration })
              }}
              options={videoResolutionOptions.map((value) => ({ value, label: value }))}
              trigger={
                <>
                  <Monitor className="h-3.5 w-3.5" />
                  <span>{settings.videoResolution.replace('p', '')}</span>
                </>
              }
            />

            {/* Aspect Ratio dropdown */}
            <SettingsDropdown
              title="ASPECT RATIO"
              value={settings.aspectRatio}
              onChange={(v) => onSettingsChange({ ...settings, aspectRatio: v })}
              options={[
                { value: '16:9', label: '16:9' },
                { value: '9:16', label: '9:16' },
              ]}
              trigger={
                <>
                  <AspectIcon className="h-3.5 w-3.5" />
                  <span>{settings.aspectRatio}</span>
                </>
              }
            />
          </>
        )}
        
        {!hideGenerateButton && (
          <button
            onClick={onGenerate}
            disabled={isGenerating || !canGenerate}
            className={`flex items-center gap-1.5 ml-2 px-3 py-1.5 rounded-md text-xs font-medium transition-all flex-shrink-0 ${
              isGenerating || !canGenerate
                ? 'bg-zinc-700 text-zinc-500 cursor-not-allowed'
                : 'bg-white text-black hover:bg-zinc-200'
            }`}
          >
            <span className={isGenerating ? 'animate-pulse' : ''}>{buttonIcon}</span>
            {buttonLabel}
          </button>
        )}
      </div>
    </div>
  )
}

// Gallery size icon components
function GridSmallIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <rect x="2" y="2" width="4" height="4" rx="0.5" />
      <rect x="8" y="2" width="4" height="4" rx="0.5" />
      <rect x="14" y="2" width="4" height="4" rx="0.5" />
      <rect x="20" y="2" width="2" height="4" rx="0.5" />
      <rect x="2" y="8" width="4" height="4" rx="0.5" />
      <rect x="8" y="8" width="4" height="4" rx="0.5" />
      <rect x="14" y="8" width="4" height="4" rx="0.5" />
      <rect x="20" y="8" width="2" height="4" rx="0.5" />
      <rect x="2" y="14" width="4" height="4" rx="0.5" />
      <rect x="8" y="14" width="4" height="4" rx="0.5" />
      <rect x="14" y="14" width="4" height="4" rx="0.5" />
      <rect x="20" y="14" width="2" height="4" rx="0.5" />
    </svg>
  )
}

function GridMediumIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <rect x="2" y="2" width="6" height="6" rx="1" />
      <rect x="10" y="2" width="6" height="6" rx="1" />
      <rect x="18" y="2" width="4" height="6" rx="1" />
      <rect x="2" y="10" width="6" height="6" rx="1" />
      <rect x="10" y="10" width="6" height="6" rx="1" />
      <rect x="18" y="10" width="4" height="6" rx="1" />
      <rect x="2" y="18" width="6" height="4" rx="1" />
      <rect x="10" y="18" width="6" height="4" rx="1" />
      <rect x="18" y="18" width="4" height="4" rx="1" />
    </svg>
  )
}

function GridLargeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <rect x="2" y="2" width="9" height="9" rx="1.5" />
      <rect x="13" y="2" width="9" height="9" rx="1.5" />
      <rect x="2" y="13" width="9" height="9" rx="1.5" />
      <rect x="13" y="13" width="9" height="9" rx="1.5" />
    </svg>
  )
}

type GallerySize = 'small' | 'medium' | 'large'
type AssetFilter = 'all' | 'image' | 'video' | 'audio' | 'panel-linked'

const gallerySizeClasses: Record<GallerySize, string> = {
  small: 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7',
  medium: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5',
  large: 'grid-cols-1 sm:grid-cols-1 md:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3',
}

type GenSpaceSettings = {
  model: 'fast' | 'pro' | 'grok'
  imageModel: 'seedream-4.5' | 'seedream-5.0'
  duration: number
  videoResolution: string
  fps: number
  aspectRatio: string
  imageResolution: string
  variations: number
  audio: boolean
}

type GenerationIntent = 'panel' | 'free'
type GenerationMode = 'image' | 'video' | 'audio-tts' | 'audio-to-video' | 'retake' | 'turnaround'
type PanelBindingStats = { total: number; placeholders: number; bound: number; duration: number }
type PanelPromptSource = 'action' | 'shotTimelineAuto'
type PanelPromptMergePolicy = 'source_only' | 'non_overwrite' | 'force'

function defaultMergePolicyForSource(source: PanelPromptSource): PanelPromptMergePolicy {
  return source === 'action' ? 'force' : 'source_only'
}

type PanelGenerationFormState = {
  panelId: string | null
  prompt: string
  inputImage: string | null
  endFrameImage: string | null
  settings: GenSpaceSettings
}

type FreeGenerationFormState = {
  prompt: string
  inputImage: string | null
  endFrameImage: string | null
  settings: GenSpaceSettings
  referenceImageUrls: string[]
}

type GenerationSubmissionContext = {
  intent: GenerationIntent
  panelId: string | null
  cameraMotion: string
}

const DEFAULT_VIDEO_SETTINGS: GenSpaceSettings = {
  model: 'pro',
  imageModel: 'seedream-4.5',
  duration: 5,
  videoResolution: '540p',
  fps: 24,
  aspectRatio: '16:9',
  imageResolution: '1080p',
  variations: 1,
  audio: true,
}

type TtsSettings = {
  model: string
  speed: number
  vol: number
  pitch: number
}

const DEFAULT_TTS_SETTINGS: TtsSettings = {
  model: 'speech-2.8-hd',
  speed: 1,
  vol: 10,
  pitch: 0,
}

const SOFT_PANEL_SURFACE_CLASS = 'rounded-xl border border-zinc-800/70 bg-zinc-900/75'
const MAIN_PANEL_CLASS_PANEL = 'order-1 xl:order-2 space-y-2 w-full h-full'
const MAIN_PANEL_CLASS_DEFAULT = 'order-1 xl:order-2 space-y-2 w-full mx-auto max-w-[1100px]'
const DOCK_TWO_COLUMN_GRID_CLASS = 'gap-x-2 gap-y-1.5 grid-cols-1 xl:items-stretch xl:grid-cols-[minmax(400px,1fr)_minmax(680px,1.08fr)]'

const TURNAROUND_MODULES = ['front_side_back', 'face_closeup', 'outfit_detail', 'props_detail'] as const
const TURNAROUND_LOCK_OPTIONS = ['hair', 'outfit', 'palette', 'body', 'age'] as const
type TurnaroundLockOption = (typeof TURNAROUND_LOCK_OPTIONS)[number]
const TURNAROUND_LOCK_PRESET: TurnaroundLockOption[] = ['hair', 'outfit', 'palette', 'body']

interface TurnaroundDraftAsset {
  asset: Asset
  prompt: string
}

interface TurnaroundQualityReport {
  passed: boolean
  notes: string[]
}

const TURNAROUND_BACKGROUND_LABEL: Record<TurnaroundBackgroundPreset, string> = {
  'neutral-gray': 'neutral gray seamless studio background',
  'solid-white': 'solid white background',
  'studio-gradient': 'clean studio gradient background',
}

const TURNAROUND_DIMENSION_BY_RESOLUTION: Record<string, number> = {
  '1080p': 1080,
  '1440p': 1440,
  '2048p': 2048,
}

const TURNAROUND_RATIO_VALUE: Record<string, number> = {
  '1:1': 1,
  '3:4': 3 / 4,
  '4:3': 4 / 3,
  '9:16': 9 / 16,
  '16:9': 16 / 9,
  '21:9': 21 / 9,
}

function getTurnaroundDimensions(resolution: string, aspectRatio: string): { width: number; height: number } {
  const shortSide = TURNAROUND_DIMENSION_BY_RESOLUTION[resolution] || 1080
  const ratio = TURNAROUND_RATIO_VALUE[aspectRatio] || 1
  if (ratio >= 1) {
    return { width: Math.round(shortSide * ratio), height: shortSide }
  }
  return { width: shortSide, height: Math.round(shortSide / ratio) }
}

function buildDefaultTurnaroundBasePrompt(
  character: ResourceLibraryEntry | null,
  form: CharacterForm | null,
): string {
  if (!character) return ''
  const tags = (form?.tags?.length ? form.tags : character.tags)?.length
    ? `Tags: ${(form?.tags?.length ? form.tags : character.tags)?.join(', ')}.`
    : ''
  const desc = form?.description?.trim() || character.description?.trim() || `${character.name} character sheet.`
  return `${character.name}. ${desc} ${tags}`.trim()
}

function buildTurnaroundPrompt(params: {
  basePrompt: string
  style: TurnaroundStylePreset
  styleRules: Array<{ id: string; label: string; prompt: string }>
  background: TurnaroundBackgroundPreset
  locks: TurnaroundLockOption[]
  template: {
    center: string
    topLeft: string
    bottomLeft: string
    right: string
  }
  referenceHint?: string
}): string {
  const lockSentence = params.locks.length > 0
    ? `Lock these traits consistently across the board: ${params.locks.join(', ')}.`
    : 'Keep all key visual traits consistent across the board.'
  const referenceSentence = params.referenceHint ? `Reference anchor: ${params.referenceHint}.` : ''
  return [
    params.basePrompt.trim(),
    `Style: ${resolveTurnaroundStylePrompt(params.style, params.styleRules)}.`,
    `Background: ${TURNAROUND_BACKGROUND_LABEL[params.background]}.`,
    'Single character design sheet layout.',
    `Center: ${(params.template.center || DEFAULT_TURNAROUND_PROMPT_TEMPLATE.center).trim()}.`,
    `Top-left: ${(params.template.topLeft || DEFAULT_TURNAROUND_PROMPT_TEMPLATE.topLeft).trim()}.`,
    `Bottom-left: ${(params.template.bottomLeft || DEFAULT_TURNAROUND_PROMPT_TEMPLATE.bottomLeft).trim()}.`,
    `Right column: ${(params.template.right || DEFAULT_TURNAROUND_PROMPT_TEMPLATE.right).trim()}.`,
    lockSentence,
    'One character only. No multi-character scene. No story background. No collage of different people.',
    'No text labels, no watermark, no logos.',
    referenceSentence,
  ]
    .filter(Boolean)
    .join(' ')
}

function runTurnaroundQualityCheck(
  draft: TurnaroundDraftAsset | null,
  expectedLocks: TurnaroundLockOption[],
): TurnaroundQualityReport {
  if (!draft) {
    return { passed: false, notes: ['Missing character sheet image.'] }
  }
  const notes: string[] = []
  const promptLower = draft.prompt.toLowerCase()
  const requiredKeywords = ['front view', 'side profile', 'back view', 'face close-up', 'outfit', 'props']
  for (const keyword of requiredKeywords) {
    if (!promptLower.includes(keyword)) {
      notes.push(`Sheet prompt missing keyword: ${keyword}.`)
    }
  }
  for (const lock of expectedLocks) {
    if (!promptLower.includes(lock)) {
      notes.push(`Sheet prompt missing lock token: ${lock}.`)
    }
  }
  return { passed: notes.length === 0, notes }
}

type PanelSemanticControls = {
  panelSizeText?: string
  panelSizeCode?: string
  panelAngleText?: string
  panelAngleCode?: string
  emotionText?: string
  emotionCode?: string
  atmosphereText?: string
  atmosphereCode?: string
  dialogue?: string
  cameraType?: string
  cameraAngle?: string
  cameraMotion?: string
}

type StoryMetaLoose = (TimelineClip['storyMeta'] & Record<string, unknown>) | undefined

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

function controlsFromPanel(panel: PanelNode | null): PanelSemanticControls {
  if (!panel) return {}
  return {
    panelSizeText: nonEmptyString(panel.panelSizeText),
    panelSizeCode: nonEmptyString(panel.panelSizeCode),
    panelAngleText: nonEmptyString(panel.panelAngleText),
    panelAngleCode: nonEmptyString(panel.panelAngleCode),
    emotionText: nonEmptyString(panel.emotionText),
    emotionCode: nonEmptyString(panel.emotionCode),
    atmosphereText: nonEmptyString(panel.atmosphereText),
    atmosphereCode: nonEmptyString(panel.atmosphereCode),
    dialogue: nonEmptyString(panel.dialogue),
    cameraType: nonEmptyString(panel.cameraType),
    cameraAngle: nonEmptyString(panel.cameraAngle),
    cameraMotion: nonEmptyString(panel.cameraMotion),
  }
}

function mergePanelControls(...sources: PanelSemanticControls[]): PanelSemanticControls {
  const merged: PanelSemanticControls = {}
  for (const source of sources) {
    if (!source) continue
    merged.panelSizeText = merged.panelSizeText || source.panelSizeText
    merged.panelSizeCode = merged.panelSizeCode || source.panelSizeCode
    merged.panelAngleText = merged.panelAngleText || source.panelAngleText
    merged.panelAngleCode = merged.panelAngleCode || source.panelAngleCode
    merged.emotionText = merged.emotionText || source.emotionText
    merged.emotionCode = merged.emotionCode || source.emotionCode
    merged.atmosphereText = merged.atmosphereText || source.atmosphereText
    merged.atmosphereCode = merged.atmosphereCode || source.atmosphereCode
    merged.dialogue = merged.dialogue || source.dialogue
    merged.cameraType = merged.cameraType || source.cameraType
    merged.cameraAngle = merged.cameraAngle || source.cameraAngle
    merged.cameraMotion = merged.cameraMotion || source.cameraMotion
  }
  return merged
}

function getStoryMetaValue(meta: StoryMetaLoose, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = nonEmptyString(meta?.[key])
    if (value) return value
  }
  return undefined
}

function controlsFromPanelStoryMeta(storyMeta: TimelineClip['storyMeta']): PanelSemanticControls {
  const meta = storyMeta as StoryMetaLoose
  return {
    panelSizeText: getStoryMetaValue(meta, 'panelSizeText'),
    panelSizeCode: getStoryMetaValue(meta, 'panelSizeCode'),
    panelAngleText: getStoryMetaValue(meta, 'panelAngleText'),
    panelAngleCode: getStoryMetaValue(meta, 'panelAngleCode'),
    emotionText: getStoryMetaValue(meta, 'emotionText'),
    emotionCode: getStoryMetaValue(meta, 'emotionCode'),
    atmosphereText: getStoryMetaValue(meta, 'atmosphereText'),
    atmosphereCode: getStoryMetaValue(meta, 'atmosphereCode'),
    dialogue: getStoryMetaValue(meta, 'dialogue'),
    cameraType: getStoryMetaValue(meta, 'cameraType'),
    cameraAngle: getStoryMetaValue(meta, 'cameraAngle'),
    cameraMotion: getStoryMetaValue(meta, 'cameraMotion'),
  }
}

function displayControl(text?: string, code?: string): string | undefined {
  return nonEmptyString(text) || nonEmptyString(code)
}

type ControlSegment = {
  key: string
  label: string
  value: string
  text: string
}

function buildControlSegments(controls: PanelSemanticControls): ControlSegment[] {
  const segments: ControlSegment[] = []
  const panelSize = displayControl(controls.panelSizeText, controls.panelSizeCode)
  const panelAngle = displayControl(controls.panelAngleText, controls.panelAngleCode)
  const emotion = displayControl(controls.emotionText, controls.emotionCode)
  const atmosphere = displayControl(controls.atmosphereText, controls.atmosphereCode)
  if (panelSize) segments.push({ key: 'panelSize', label: 'Panel size', value: panelSize, text: `Panel size: ${panelSize}` })
  if (panelAngle) segments.push({ key: 'panelAngle', label: 'Panel angle', value: panelAngle, text: `Panel angle: ${panelAngle}` })
  if (emotion) segments.push({ key: 'emotion', label: 'Emotion', value: emotion, text: `Emotion: ${emotion}` })
  if (atmosphere) segments.push({ key: 'atmosphere', label: 'Atmosphere', value: atmosphere, text: `Atmosphere: ${atmosphere}` })
  if (controls.cameraType) segments.push({ key: 'cameraType', label: 'Camera type', value: controls.cameraType, text: `Camera type: ${controls.cameraType}` })
  if (controls.cameraAngle) segments.push({ key: 'cameraAngle', label: 'Camera angle', value: controls.cameraAngle, text: `Camera angle: ${controls.cameraAngle}` })
  if (controls.cameraMotion) segments.push({ key: 'cameraMotion', label: 'Camera motion', value: controls.cameraMotion, text: `Camera motion: ${controls.cameraMotion}` })
  if (controls.dialogue) segments.push({ key: 'dialogue', label: 'Dialogue cue', value: controls.dialogue, text: `Dialogue cue: ${controls.dialogue}` })
  return segments
}

function mergeControlsWithSourcePrompt(
  sourcePrompt: string,
  controls: PanelSemanticControls,
  policy: PanelPromptMergePolicy,
): { prompt: string; applied: ControlSegment[]; skipped: ControlSegment[] } {
  const trimmedPrompt = sourcePrompt.trim()
  const allSegments = buildControlSegments(controls)
  if (allSegments.length === 0 || policy === 'source_only') {
    return { prompt: trimmedPrompt, applied: [], skipped: allSegments }
  }

  if (policy === 'force') {
    return {
      prompt: [trimmedPrompt, `Panel controls: ${allSegments.map((segment) => segment.text).join('; ')}`].filter(Boolean).join('\n\n'),
      applied: allSegments,
      skipped: [],
    }
  }

  const sourceLower = trimmedPrompt.toLowerCase()
  const applied: ControlSegment[] = []
  const skipped: ControlSegment[] = []
  allSegments.forEach((segment) => {
    const valueLower = segment.value.trim().toLowerCase()
    if (valueLower && sourceLower.includes(valueLower)) {
      skipped.push(segment)
      return
    }
    applied.push(segment)
  })

  if (applied.length === 0) {
    return { prompt: trimmedPrompt, applied: [], skipped }
  }
  return {
    prompt: [trimmedPrompt, `Panel controls: ${applied.map((segment) => segment.text).join('; ')}`].filter(Boolean).join('\n\n'),
    applied,
    skipped,
  }
}

function asCompactJson(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed || undefined
  }
  try {
    return JSON.stringify(value)
  } catch {
    return undefined
  }
}

function readShotTimelineFromPlanJson(planJson?: string): string | undefined {
  const raw = nonEmptyString(planJson)
  if (!raw) return undefined
  const toFiniteNumber = (value: unknown): number | null => {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string') {
      const parsed = Number.parseFloat(value.trim())
      if (Number.isFinite(parsed)) return parsed
    }
    return null
  }
  const fmtSeconds = (value: number): string => value.toFixed(1).replace(/\.0$/, '')
  const formatPhaseTime = (phaseRecord: Record<string, unknown>): string | null => {
    const start = toFiniteNumber(phaseRecord.startTime ?? phaseRecord.start_time)
    const end = toFiniteNumber(phaseRecord.endTime ?? phaseRecord.end_time)
    const duration = toFiniteNumber(phaseRecord.duration)
    if (start !== null && end !== null && end > start) {
      return `${fmtSeconds(start)}-${fmtSeconds(end)}s`
    }
    if (start !== null && duration !== null && duration > 0) {
      return `${fmtSeconds(start)}-${fmtSeconds(start + duration)}s`
    }
    if (start !== null) {
      return `${fmtSeconds(start)}s`
    }
    if (duration !== null && duration > 0) {
      return `dur ${fmtSeconds(duration)}s`
    }
    return null
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const phases = Array.isArray(parsed?.phases) ? parsed.phases : []
    if (phases.length === 0) return raw
    const phaseLines = phases
      .map((phase, index) => {
        if (!phase || typeof phase !== 'object') return ''
        const phaseRecord = phase as Record<string, unknown>
        const label = nonEmptyString(phaseRecord.label) || `Phase ${index + 1}`
        const mainText = nonEmptyString(phaseRecord.action)
          || nonEmptyString(phaseRecord.description)
          || nonEmptyString(phaseRecord.sceneDescription)
          || nonEmptyString(phaseRecord.scene_description)
          || ''
        const dialogue = nonEmptyString(phaseRecord.dialogue)
        const cameraInfo = nonEmptyString(phaseRecord.cameraInfo) || nonEmptyString(phaseRecord.camera_info)
        const extras: string[] = []
        if (dialogue) extras.push(`dialogue: ${dialogue}`)
        if (cameraInfo) extras.push(`camera: ${cameraInfo}`)
        const phaseTime = formatPhaseTime(phaseRecord)
        const extraText = extras.length > 0 ? ` (${extras.join(' | ')})` : ''
        const timePrefix = phaseTime ? `[${phaseTime}] ` : ''
        return `${timePrefix}${label}: ${mainText || 'No phase detail'}${extraText}`
      })
      .filter(Boolean)
    return phaseLines.length > 0 ? phaseLines.join('\n') : raw
  } catch {
    return raw
  }
}

function readShotTimelineFromRaw(shotTimeline: unknown): string | undefined {
  if (typeof shotTimeline === 'string') {
    const trimmed = shotTimeline.trim()
    if (!trimmed) return undefined
    return trimmed
  }
  return asCompactJson(shotTimeline)
}

function buildPanelPromptBySource(
  panel: PanelNode | null,
  source: PanelPromptSource,
): { prompt: string; usedSource: 'action' | 'shotTimelinePlanJson' | 'shotTimeline'; fellBackToAction: boolean } {
  if (!panel) return { prompt: '', usedSource: 'action', fellBackToAction: false }
  const actionPrompt = nonEmptyString(panel.action) || ''
  if (source === 'action') {
    return { prompt: actionPrompt, usedSource: 'action', fellBackToAction: false }
  }

  const fromPlan = readShotTimelineFromPlanJson(panel.shotTimelinePlanJson)
  if (fromPlan) {
    return { prompt: fromPlan, usedSource: 'shotTimelinePlanJson', fellBackToAction: false }
  }
  const fromRaw = readShotTimelineFromRaw(panel.shotTimeline)
  if (fromRaw) {
    return { prompt: fromRaw, usedSource: 'shotTimeline', fellBackToAction: false }
  }
  return { prompt: actionPrompt, usedSource: 'action', fellBackToAction: true }
}

function buildEffectivePanelPrompt(
  panel: PanelNode | null,
  source: PanelPromptSource,
  mergePolicy: PanelPromptMergePolicy,
  controls: PanelSemanticControls,
  options?: { allowFallbackActionDefault?: boolean },
): {
  sourcePrompt: string
  finalPrompt: string
  sourceUsed: 'action' | 'shotTimelinePlanJson' | 'shotTimeline'
  fellBackToAction: boolean
  controlsApplied: ControlSegment[]
  controlsSkipped: ControlSegment[]
} {
  const sourceResult = buildPanelPromptBySource(panel, source)
  const shouldApplyActionDefault = source === 'shotTimelineAuto'
    && sourceResult.fellBackToAction
    && !!options?.allowFallbackActionDefault
  const effectiveMergePolicy = shouldApplyActionDefault
    ? defaultMergePolicyForSource('action')
    : mergePolicy
  const merged = mergeControlsWithSourcePrompt(sourceResult.prompt, controls, effectiveMergePolicy)
  return {
    sourcePrompt: sourceResult.prompt,
    finalPrompt: merged.prompt,
    sourceUsed: sourceResult.usedSource,
    fellBackToAction: sourceResult.fellBackToAction,
    controlsApplied: merged.applied,
    controlsSkipped: merged.skipped,
  }
}

type EffectivePromptPreviewResult = {
  prompt: string
  statusLabel: string
}

function computeEffectivePromptPreview(params: {
  mode: GenerationMode
  prompt: string
  selectedCharacter: ResourceLibraryEntry | null
  selectedForm: CharacterForm | null
  turnaroundStyleRules: Array<{ id: string; label: string; prompt: string }>
  turnaroundTemplate: {
    center: string
    topLeft: string
    bottomLeft: string
    right: string
  }
  turnaroundStyle: TurnaroundStylePreset
  turnaroundBackground: TurnaroundBackgroundPreset
  turnaroundLocks: TurnaroundLockOption[]
  effectiveGenerationIntent: GenerationIntent
  selectedPanel: PanelNode | null
  panelPromptSource: PanelPromptSource
  selectedPanelControls: PanelSemanticControls
  lastAppliedPanelPrompt: string | null
  profile: ReturnType<typeof normalizePromptProfile>
  useProjectProfile: boolean
}): EffectivePromptPreviewResult {
  const {
    mode,
    prompt,
    selectedCharacter,
    selectedForm,
    turnaroundStyleRules,
    turnaroundTemplate,
    turnaroundStyle,
    turnaroundBackground,
    turnaroundLocks,
    effectiveGenerationIntent,
    selectedPanel,
    panelPromptSource,
    selectedPanelControls,
    lastAppliedPanelPrompt,
    profile,
    useProjectProfile,
  } = params

  if (mode === 'turnaround') {
    const basePrompt = prompt.trim() || buildDefaultTurnaroundBasePrompt(selectedCharacter, selectedForm)
    const finalPrompt = basePrompt
      ? buildTurnaroundPrompt({
        basePrompt,
        style: turnaroundStyle,
        styleRules: turnaroundStyleRules,
        background: turnaroundBackground,
        locks: turnaroundLocks,
        template: turnaroundTemplate,
        referenceHint: (selectedForm?.imageUrl || selectedCharacter?.imageUrl) && selectedCharacter
          ? `Use ${selectedCharacter.name} reference image`
          : undefined,
      })
      : ''
    return {
      prompt: finalPrompt,
      statusLabel: 'Profile n/a in turnaround',
    }
  }

  if (mode === 'retake') {
    return {
      prompt: prompt.trim(),
      statusLabel: 'Profile n/a in retake',
    }
  }

  if (mode === 'audio-tts' || mode === 'audio-to-video') {
    return {
      prompt: prompt.trim(),
      statusLabel: 'Profile n/a in audio',
    }
  }

  if (effectiveGenerationIntent === 'panel') {
    const panelPromptSelection = selectedPanel
      ? buildEffectivePanelPrompt(
        selectedPanel,
        panelPromptSource,
        defaultMergePolicyForSource(panelPromptSource),
        selectedPanelControls,
        { allowFallbackActionDefault: true },
      )
      : null
    const currentPrompt = prompt.trim()
    const rebuiltPanelPrompt = panelPromptSelection?.finalPrompt?.trim() || ''
    const promptWasManuallyEdited = currentPrompt !== (lastAppliedPanelPrompt || '')
    const panelBasePrompt = (!promptWasManuallyEdited && rebuiltPanelPrompt)
      ? rebuiltPanelPrompt
      : currentPrompt
    const composed = composeWithPromptProfile({
      basePrompt: panelBasePrompt,
      target: 'video',
      profile,
      disableProfile: !useProjectProfile,
    })
    return {
      prompt: composed.prompt,
      statusLabel: useProjectProfile ? 'Profile on' : 'Profile off',
    }
  }

  const composed = composeWithPromptProfile({
    basePrompt: prompt.trim(),
    target: mode === 'image' ? 'image' : 'video',
    profile,
    disableProfile: !useProjectProfile,
  })
  return {
    prompt: composed.prompt,
    statusLabel: useProjectProfile ? 'Profile on' : 'Profile off',
  }
}

function GenerationHeader({
  generationIntent,
  hasStoryPanels,
  showPanelModeToggle = true,
  onSetIntent,
  useProjectProfile,
  onUseProjectProfileChange,
  showEffectivePreview,
  onToggleEffectivePreview,
}: {
  generationIntent: GenerationIntent
  hasStoryPanels: boolean
  showPanelModeToggle?: boolean
  onSetIntent: (intent: GenerationIntent) => void
  useProjectProfile: boolean
  onUseProjectProfileChange: (v: boolean) => void
  showEffectivePreview: boolean
  onToggleEffectivePreview: () => void
}) {
  return (
    <div className={`${SOFT_PANEL_SURFACE_CLASS} px-2.5 py-2`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {showPanelModeToggle ? (
          <label
            className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs transition-colors ${
              hasStoryPanels
                ? 'border-zinc-700 bg-zinc-900 text-zinc-200'
                : 'border-zinc-800 bg-zinc-900/50 text-zinc-500 cursor-not-allowed'
            }`}
            title={!hasStoryPanels ? 'No panels available in this project.' : 'Panel mode on: panel-bound generation; off: free generation'}
          >
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-blue-500"
              checked={generationIntent === 'panel'}
              disabled={!hasStoryPanels}
              onChange={(e) => onSetIntent(e.target.checked ? 'panel' : 'free')}
            />
            <span className="text-zinc-300">Panel Mode</span>
          </label>
        ) : (
          <div />
        )}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleEffectivePreview}
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:text-white hover:border-zinc-700 transition-colors text-xs"
          >
            {showEffectivePreview ? 'Hide preview' : 'Preview'}
          </button>
          <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-zinc-800 bg-zinc-900/60 text-zinc-300 text-xs">
            <input
              type="checkbox"
              checked={useProjectProfile}
              onChange={(e) => onUseProjectProfileChange(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-950 accent-blue-500"
            />
            Use profile
          </label>
        </div>
      </div>
    </div>
  )
}

function PanelStudioPanel({
  selectedPanel,
  selectedPanelBindingStats,
  selectedPanelId,
  onSelectPanelId,
  storyPanels,
  sceneNameById,
  onUseAction,
  promptSource,
  onPromptSourceChange,
  selectedPanelControls,
  referencedCharacters,
  referencedItems,
  referencedLocation,
}: {
  selectedPanel: PanelNode | null
  selectedPanelBindingStats: PanelBindingStats
  selectedPanelId: string | null
  onSelectPanelId: (panelId: string | null) => void
  storyPanels: PanelNode[]
  sceneNameById: Map<string, string>
  onUseAction: (panel: PanelNode | null) => void
  promptSource: PanelPromptSource
  onPromptSourceChange: (source: PanelPromptSource) => void
  selectedPanelControls: PanelSemanticControls
  referencedCharacters: ResourceLibraryEntry[]
  referencedItems: ResourceLibraryEntry[]
  referencedLocation: ResourceLibraryEntry | null
}) {
  const mergePolicy = defaultMergePolicyForSource(promptSource)
  const [previewExpanded, setPreviewExpanded] = useState(false)
  const [previewCopied, setPreviewCopied] = useState(false)
  const effectivePromptPreview = useMemo(
    () => buildEffectivePanelPrompt(
      selectedPanel,
      promptSource,
      mergePolicy,
      selectedPanelControls,
      { allowFallbackActionDefault: true },
    ),
    [selectedPanel, promptSource, mergePolicy, selectedPanelControls],
  )
  const handleCopyPreviewPrompt = useCallback(async () => {
    const text = effectivePromptPreview.finalPrompt?.trim()
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setPreviewCopied(true)
      window.setTimeout(() => setPreviewCopied(false), 1200)
    } catch {
      // ignore clipboard failures in restricted contexts
    }
  }, [effectivePromptPreview.finalPrompt])
  return (
    <section className="order-2 xl:order-1 space-y-2 h-full">
      <div className={`${SOFT_PANEL_SURFACE_CLASS} p-2.5 flex flex-col gap-2 max-h-[38vh] overflow-y-auto xl:max-h-none xl:h-full`}>
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] uppercase tracking-wide text-zinc-500">Panel</div>
            <div className="text-xs text-zinc-300">Shot prompt builder</div>
          </div>
          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
              <input
                type="checkbox"
                checked={promptSource === 'shotTimelineAuto'}
                onChange={(e) => onPromptSourceChange(e.target.checked ? 'shotTimelineAuto' : 'action')}
                className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 text-blue-500 focus:ring-blue-500"
              />
              Timeline
            </label>
            <div className="text-[11px] text-zinc-400">
              {selectedPanel
                ? `${selectedPanelBindingStats.bound}/${selectedPanelBindingStats.total} bound`
                : 'No panel'}
            </div>
          </div>
        </div>
        <div className="rounded-lg border border-zinc-800 bg-zinc-950/30 p-2.5 space-y-2">
          <div className="text-[11px] text-zinc-500">Panel</div>
          <div className="grid grid-cols-1 xl:grid-cols-[minmax(320px,1fr)_auto] gap-2">
            <select
              value={selectedPanelId || ''}
              onChange={(e) => {
                const nextId = e.target.value || null
                onSelectPanelId(nextId)
              }}
              className="flex-1 min-w-0 bg-zinc-800 text-zinc-200 text-xs rounded-md px-2 py-1.5 border border-zinc-700 focus:outline-none focus:border-blue-500"
            >
              <option value="">Choose panel</option>
              {storyPanels.map((panel) => (
                <option key={panel.id} value={panel.id}>
                  {`${panel.sceneId ? `${sceneNameById.get(panel.sceneId) || 'Scene'} · ` : ''}#${panel.order} · ${(panel.title || panel.action || 'Untitled panel').slice(0, 56)}`}
                </option>
              ))}
            </select>
            <button
              onClick={() => onUseAction(selectedPanel)}
              disabled={!selectedPanel}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                selectedPanel ? 'bg-blue-600 text-white hover:bg-blue-500' : 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
              }`}
            >
              Use
            </button>
          </div>
        </div>

        {selectedPanel ? (
          <div className="grid grid-cols-1 2xl:grid-cols-2 gap-2 xl:flex-1 xl:min-h-0">
            <div className="rounded-lg border border-zinc-800 bg-zinc-950/50 p-2.5 space-y-2 h-full">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] text-zinc-500">Preview</div>
                <div className="flex items-center gap-2 text-[10px] text-zinc-500">
                  <span>From: {effectivePromptPreview.sourceUsed}</span>
                  <button
                    type="button"
                    onClick={() => setPreviewExpanded((v) => !v)}
                    className="text-zinc-400 hover:text-zinc-200 underline underline-offset-2"
                  >
                    {previewExpanded ? 'Less' : 'More'}
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyPreviewPrompt}
                    className="inline-flex items-center gap-1 rounded border border-zinc-700 px-1 py-0.5 text-zinc-300 hover:text-white hover:border-zinc-500"
                    title="Copy preview prompt"
                  >
                    {previewCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {previewCopied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
              <div className={`text-xs text-zinc-300 leading-relaxed whitespace-pre-wrap break-words overflow-y-auto pr-1 ${
                previewExpanded ? 'max-h-[42vh]' : 'max-h-24'
              }`}>
                {effectivePromptPreview.finalPrompt || 'No prompt from source'}
              </div>
              <div className="text-[10px] text-zinc-500">
                Applied: {effectivePromptPreview.controlsApplied.length}
                {effectivePromptPreview.controlsSkipped.length > 0 ? ` · Skipped: ${effectivePromptPreview.controlsSkipped.length}` : ''}
                {effectivePromptPreview.fellBackToAction ? ' · Fallback: action' : ''}
              </div>
              {selectedPanel.dialogue && (
                <div className="text-[11px] text-zinc-400 border-t border-zinc-800 pt-2">
                  Dialog: {selectedPanel.dialogue}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-zinc-800 bg-zinc-950/50 p-2.5 space-y-2 h-full">
              <div className="text-[11px] text-zinc-500">Controls</div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-zinc-300">
                <div className="truncate"><span className="text-zinc-500">景别:</span> {displayControl(selectedPanelControls.panelSizeText, selectedPanelControls.panelSizeCode) || '未提供'}</div>
                <div className="truncate"><span className="text-zinc-500">角度:</span> {displayControl(selectedPanelControls.panelAngleText, selectedPanelControls.panelAngleCode) || '未提供'}</div>
                <div className="truncate"><span className="text-zinc-500">情感:</span> {displayControl(selectedPanelControls.emotionText, selectedPanelControls.emotionCode) || '未提供'}</div>
                <div className="truncate"><span className="text-zinc-500">氛围:</span> {displayControl(selectedPanelControls.atmosphereText, selectedPanelControls.atmosphereCode) || '未提供'}</div>
              </div>
              {(referencedCharacters.length > 0 || referencedItems.length > 0 || referencedLocation) && (
                <div className="pt-1 border-t border-zinc-800 flex flex-wrap gap-1.5 text-[11px]">
                  {referencedCharacters.map((c) => <span key={c.id} className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700">{c.name}</span>)}
                  {referencedItems.map((i) => <span key={i.id} className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700">{i.name}</span>)}
                  {referencedLocation && <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700">{referencedLocation.name}</span>}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-zinc-800 bg-zinc-950/20 p-3 text-xs text-zinc-500">
            Choose a panel, then click <span className="text-zinc-300">Use</span>.
          </div>
        )}
      </div>
    </section>
  )
}

function GenerationDockMainPanel({
  sectionClassName,
  mode,
  generationIntent,
  hasStoryPanels,
  onSetIntent,
  useProjectProfile,
  onUseProjectProfileChange,
  showEffectivePreview,
  onToggleEffectivePreview,
  promptBarProps,
}: {
  sectionClassName: string
  mode: GenerationMode
  generationIntent: GenerationIntent
  hasStoryPanels: boolean
  onSetIntent: (intent: GenerationIntent) => void
  useProjectProfile: boolean
  onUseProjectProfileChange: (v: boolean) => void
  showEffectivePreview: boolean
  onToggleEffectivePreview: () => void
  promptBarProps: React.ComponentProps<typeof PromptBar>
}) {
  const showHeader = true
  const showPanelModeToggle = mode === 'video'
  return (
    <div className={`${sectionClassName} h-full flex flex-col`}>
      <section className="flex-1 min-h-0">
        {showHeader && (
          <GenerationHeader
            generationIntent={generationIntent}
            hasStoryPanels={hasStoryPanels}
            showPanelModeToggle={showPanelModeToggle}
            onSetIntent={onSetIntent}
            useProjectProfile={useProjectProfile}
            onUseProjectProfileChange={onUseProjectProfileChange}
            showEffectivePreview={showEffectivePreview}
            onToggleEffectivePreview={onToggleEffectivePreview}
          />
        )}

        <PromptBar {...promptBarProps} />
      </section>
    </div>
  )
}

function BottomDockLayout({
  isPanelTwoColumnLayout,
  panelStudioPanel,
  mainPanel,
  freeApiKeyBubbleProps,
}: {
  isPanelTwoColumnLayout: boolean
  panelStudioPanel: React.ReactNode | null
  mainPanel: React.ReactNode
  freeApiKeyBubbleProps: React.ComponentProps<typeof FreeApiKeyBubble>
}) {
  return (
    <div className={isPanelTwoColumnLayout ? 'mx-auto w-full max-w-[1560px]' : 'mx-auto w-full max-w-[1600px]'}>
      <FreeApiKeyBubble {...freeApiKeyBubbleProps} />
      <div className={`mt-2 grid gap-2 ${
        isPanelTwoColumnLayout
          ? DOCK_TWO_COLUMN_GRID_CLASS
          : 'grid-cols-1'
      }`}>
        {panelStudioPanel}
        {mainPanel}
      </div>
    </div>
  )
}

export function GenSpace() {
  const {
    currentProject,
    currentProjectId,
    ingestAsset,
    localizeAssetSource,
    addTakeToAsset,
    updateTimeline,
    getActiveTimeline,
    deleteAsset,
    toggleFavorite,
    updateStoryPack,
    updateProjectPromptProfile,
    updateAssetMeta,
    genSpaceIntent,
    setGenSpaceIntent,
    setPendingRetakeUpdate,
    genSpaceSelectedCharacterId,
    genSpaceSelectedCharacterFormId,
    setGenSpaceSelectedCharacterId,
    setGenSpaceSelectedCharacterFormId,
    notifyGlobal,
  } = useProjects()
  const { shouldVideoGenerateWithApi, forceApiGenerations, settings: appSettings } = useAppSettings()
  const [mode, setMode] = useState<GenerationMode>('video')
  const [generationIntent, setGenerationIntent] = useState<GenerationIntent>('free')
  const [panelForm, setPanelForm] = useState<PanelGenerationFormState>(() => ({
    panelId: null,
    prompt: '',
    inputImage: null,
    endFrameImage: null,
    settings: { ...DEFAULT_VIDEO_SETTINGS },
  }))
  const [panelPromptSource, setPanelPromptSource] = useState<PanelPromptSource>('shotTimelineAuto')
  const [freeForm, setFreeForm] = useState<FreeGenerationFormState>(() => ({
    prompt: '',
    inputImage: null,
    endFrameImage: null,
    settings: { ...DEFAULT_VIDEO_SETTINGS },
    referenceImageUrls: [],
  }))
  const [localError, setLocalError] = useState<string | null>(null)
  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null)
  const [copiedPrompt, setCopiedPrompt] = useState(false)
  const [showFavorites, setShowFavorites] = useState(false)
  const [assetFilter, setAssetFilter] = useState<AssetFilter>('all')
  const [selectedBin, setSelectedBin] = useState<string | null>(null)
  const [createdBins, setCreatedBins] = useState<string[]>([])
  const [selectedCharacterId, setSelectedCharacterId] = useState<string | null>(null)
  const [selectedFormId, setSelectedFormId] = useState<string | null>(null)
  const [showTurnaroundHistory, setShowTurnaroundHistory] = useState(false)
  const [showTurnaroundSheetFullscreen, setShowTurnaroundSheetFullscreen] = useState(false)
  const [useProjectProfile, setUseProjectProfile] = useState(true)
  const [showEffectivePreview, setShowEffectivePreview] = useState(false)
  const [turnaroundStyle, setTurnaroundStyle] = useState<TurnaroundStylePreset>('realistic')
  const [turnaroundBackground, setTurnaroundBackground] = useState<TurnaroundBackgroundPreset>('neutral-gray')
  const turnaroundLocks = TURNAROUND_LOCK_PRESET
  const [turnaroundSheetDraft, setTurnaroundSheetDraft] = useState<TurnaroundDraftAsset | null>(null)
  const [turnaroundGenerating, setTurnaroundGenerating] = useState(false)
  const [turnaroundQuality, setTurnaroundQuality] = useState<TurnaroundQualityReport | null>(null)
  const [gallerySize, setGallerySize] = useState<GallerySize>('medium')
  const [showSizeMenu, setShowSizeMenu] = useState(false)
  const sizeMenuRef = useRef<HTMLDivElement>(null)
  const [binContextMenu, setBinContextMenu] = useState<{ bin: string; x: number; y: number } | null>(null)
  const binContextMenuRef = useRef<HTMLDivElement>(null)
  const [assetBinMenu, setAssetBinMenu] = useState<{ assetId: string; x: number; y: number } | null>(null)
  const assetBinMenuRef = useRef<HTMLDivElement>(null)
  const promptPanelRef = useRef<HTMLDivElement>(null)
  const [contentBottomInset, setContentBottomInset] = useState(140)
  const persistedVideoKeyRef = useRef<string | null>(null)
  const persistedImageKeySetRef = useRef<Set<string>>(new Set())
  const generationPanelRef = useRef<string | null>(null)
  const generationIntentRef = useRef<GenerationIntent>('free')
  const generationSubmissionRef = useRef<GenerationSubmissionContext>({
    intent: 'free',
    panelId: null,
    cameraMotion: '',
  })
  const generationPromptMetaRef = useRef<{
    effectivePrompt: string
    effectiveNegativePrompt: string
    wasTrimmed: boolean
    usedProfile: boolean
    profileDisabledForRun: boolean
    promptProfileSnapshot: ReturnType<typeof normalizePromptProfile>
  }>({
    effectivePrompt: '',
    effectiveNegativePrompt: '',
    wasTrimmed: false,
    usedProfile: false,
    profileDisabledForRun: false,
    promptProfileSnapshot: normalizePromptProfile(undefined),
  })
  const retakeSubmissionRef = useRef<{
    prompt: string
    input: {
      videoPath: string | null
      startTime: number
      duration: number
      videoDuration: number
    }
  } | null>(null)
  const lastAppliedPanelPromptRef = useRef<string | null>(null)
  const selectedPanelId = panelForm.panelId
  const {
    promptProfile: projectPromptProfile,
  } = useProjectPromptProfileEditor({
    currentProjectId,
    promptProfile: currentProject?.promptProfile,
    updateProjectPromptProfile,
  })
  const turnaroundStyleRules = useMemo(() => {
    const rules = normalizeTurnaroundStyleRules(appSettings.turnaroundStyleRules)
    if (turnaroundStyle && !rules.some((rule) => rule.id === turnaroundStyle)) {
      return [{ id: turnaroundStyle, label: turnaroundStyle, prompt: turnaroundStyle }, ...rules]
    }
    return rules
  }, [appSettings.turnaroundStyleRules, turnaroundStyle])
  const composePromptForRun = useCallback((
    basePrompt: string,
    target: 'image' | 'video' | 'turnaround',
  ) => {
    const composed = composeWithPromptProfile({
      basePrompt,
      target,
      profile: projectPromptProfile,
      disableProfile: !useProjectProfile,
    })
    generationPromptMetaRef.current = {
      effectivePrompt: composed.prompt,
      effectiveNegativePrompt: composed.negativePrompt,
      usedProfile: composed.usedProfile,
      wasTrimmed: composed.wasTrimmed,
      profileDisabledForRun: !useProjectProfile,
      promptProfileSnapshot: projectPromptProfile,
    }
    return composed
  }, [projectPromptProfile, useProjectProfile])
  const effectiveGenerationIntent: GenerationIntent = (
    mode === 'image' || mode === 'turnaround' || mode === 'retake' || mode === 'audio-tts' || mode === 'audio-to-video'
  ) ? 'free' : generationIntent
  const prompt = effectiveGenerationIntent === 'panel' ? panelForm.prompt : freeForm.prompt
  const inputImage = effectiveGenerationIntent === 'panel' ? panelForm.inputImage : freeForm.inputImage
  const endFrameImage = effectiveGenerationIntent === 'panel' ? panelForm.endFrameImage : freeForm.endFrameImage
  const settings = effectiveGenerationIntent === 'panel' ? panelForm.settings : freeForm.settings
  const referenceImageUrls = freeForm.referenceImageUrls || []
  const setSelectedPanelId = useCallback((panelId: string | null) => {
    setPanelForm((prev) => ({ ...prev, panelId }))
  }, [])
  const setPrompt = useCallback((nextPrompt: string) => {
    if (effectiveGenerationIntent === 'panel') {
      setPanelForm((prev) => ({ ...prev, prompt: nextPrompt }))
      return
    }
    setFreeForm((prev) => ({ ...prev, prompt: nextPrompt }))
  }, [effectiveGenerationIntent])
  const setInputImage = useCallback((nextInputImage: string | null) => {
    if (effectiveGenerationIntent === 'panel') {
      setPanelForm((prev) => ({ ...prev, inputImage: nextInputImage }))
      return
    }
    setFreeForm((prev) => ({ ...prev, inputImage: nextInputImage }))
  }, [effectiveGenerationIntent])
  const setEndFrameImage = useCallback((nextEndFrameImage: string | null) => {
    if (effectiveGenerationIntent === 'panel') {
      setPanelForm((prev) => ({ ...prev, endFrameImage: nextEndFrameImage }))
      return
    }
    setFreeForm((prev) => ({ ...prev, endFrameImage: nextEndFrameImage }))
  }, [effectiveGenerationIntent])
  const setSettings = useCallback((next: React.SetStateAction<GenSpaceSettings>) => {
    if (effectiveGenerationIntent === 'panel') {
      setPanelForm((prev) => ({
        ...prev,
        settings: typeof next === 'function' ? (next as (value: GenSpaceSettings) => GenSpaceSettings)(prev.settings) : next,
      }))
      return
    }
    setFreeForm((prev) => ({
      ...prev,
      settings: typeof next === 'function' ? (next as (value: GenSpaceSettings) => GenSpaceSettings)(prev.settings) : next,
    }))
  }, [effectiveGenerationIntent])
  const normalizeReferenceUrl = useCallback((rawUrl: string): string => {
    const trimmed = rawUrl.trim()
    if (!trimmed) return ''
    const proxyMarker = '/api/storia/asset'
    if (!trimmed.includes(proxyMarker)) return trimmed

    const configuredBase = (getStoriaBaseUrl() || '').trim().replace(/\/+$/, '')
    if (!configuredBase) return trimmed

    try {
      const parsed = trimmed.startsWith('http://') || trimmed.startsWith('https://')
        ? new URL(trimmed)
        : new URL(trimmed, 'http://local.invalid')
      if (!parsed.pathname.endsWith('/api/storia/asset')) return trimmed

      const oldBase = (parsed.searchParams.get('base_url') || '').trim().replace(/\/+$/, '')
      if (oldBase && oldBase !== configuredBase) {
        parsed.searchParams.set('base_url', configuredBase)
      }

      const originalAssetUrl = (parsed.searchParams.get('url') || '').trim()
      if (originalAssetUrl) {
        let nextAssetUrl = originalAssetUrl
        if (oldBase && originalAssetUrl.startsWith(`${oldBase}/`)) {
          nextAssetUrl = `${configuredBase}/${originalAssetUrl.slice(oldBase.length + 1)}`
        } else {
          try {
            const originalParsed = new URL(originalAssetUrl)
            const oldHost = originalParsed.hostname.toLowerCase()
            if (oldHost === 'localhost' || oldHost === '127.0.0.1' || oldHost === '::1') {
              const configuredParsed = new URL(configuredBase)
              nextAssetUrl = `${configuredParsed.origin}${originalParsed.pathname}${originalParsed.search}${originalParsed.hash}`
            }
          } catch {
            // ignore malformed original asset URLs and keep as-is
          }
        }
        parsed.searchParams.set('url', nextAssetUrl)
      }

      if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
        return parsed.toString()
      }
      return `${parsed.pathname}${parsed.search}`
    } catch {
      return trimmed
    }
  }, [])
  const addReferenceImage = useCallback((url: string) => {
    if (!url) return
    setFreeForm((prev) => {
      const current = prev.referenceImageUrls || []
      const normalized = normalizeReferenceUrl(url)
      if (!normalized) return prev
      if (current.includes(normalized)) return prev
      const next = [...current, normalized]
      const MAX_REFS = 4
      return { ...prev, referenceImageUrls: next.slice(-MAX_REFS) }
    })
  }, [normalizeReferenceUrl, setFreeForm])
  const removeReferenceImage = useCallback((url: string) => {
    setFreeForm((prev) => ({
      ...prev,
      referenceImageUrls: (prev.referenceImageUrls || []).filter((u) => u !== url),
    }))
  }, [setFreeForm])
  const applyForcedVideoSettings = useCallback(
    (next: GenSpaceSettings) => {
      if (!shouldVideoGenerateWithApi || mode !== 'video') return next
      return sanitizeForcedApiVideoSettings(next, { hasAudio: false })
    },
    [mode, shouldVideoGenerateWithApi],
  )
  
  const {
    generate,
    generateImage,
    isGenerating,
    progress,
    statusMessage,
    videoUrl,
    videoPath,
    imageUrls,
    imagePaths,
    error,
    cancel,
    reset,
  } = useGeneration()

  const {
    submitRetake,
    resetRetake,
    isRetaking,
    retakeStatus,
    retakeError,
    retakeResult,
  } = useRetake()
  const {
    listVoices,
    synthesize,
    resetTts,
    isTtsGenerating,
    ttsStatus,
    ttsError,
    ttsVoices,
    ttsResult,
  } = useTts()
  const [selectedTtsVoiceId, setSelectedTtsVoiceId] = useState('')
  const [ttsSettings, setTtsSettings] = useState<TtsSettings>({ ...DEFAULT_TTS_SETTINGS })
  const [showTtsAdvanced, setShowTtsAdvanced] = useState(false)

  const [retakeInput, setRetakeInput] = useState({
    videoUrl: null as string | null,
    videoPath: null as string | null,
    startTime: 0,
    duration: 0,
    videoDuration: 0,
    ready: false,
  })
  const [retakePanelKey, setRetakePanelKey] = useState(0)
  const [retakeInitial, setRetakeInitial] = useState<{
    videoUrl: string | null
    videoPath: string | null
    duration?: number
  }>({ videoUrl: null, videoPath: null, duration: undefined })
  const [activeRetakeSource, setActiveRetakeSource] = useState<GenSpaceRetakeSource | null>(null)
  const storyScenes = currentProject?.storyPack?.scenes || []
  const sceneNameById = useMemo(
    () => new Map(storyScenes.map(scene => [scene.id, scene.name])),
    [storyScenes],
  )
  const storyPanels = currentProject?.storyPack?.panels || []
  const hasStoryPanels = storyPanels.length > 0
  const generationIntentInitializedRef = useRef(false)
  useEffect(() => {
    if (!generationIntentInitializedRef.current) {
      setGenerationIntent(hasStoryPanels ? 'panel' : 'free')
      generationIntentInitializedRef.current = true
      return
    }
    if (!hasStoryPanels && generationIntent === 'panel') {
      setGenerationIntent('free')
    }
  }, [generationIntent, hasStoryPanels])
  const characterEntries = currentProject?.storyPack?.resourceLibrary?.characters || []
  const itemEntries = currentProject?.storyPack?.resourceLibrary?.items || []
  const locationEntries = currentProject?.storyPack?.resourceLibrary?.locations || []
  
  const assetById = useMemo(
    () => new Map((currentProject?.assets || []).map((asset) => [asset.id, asset])),
    [currentProject?.assets],
  )
  const selectedPanelCandidates = useMemo(() => {
    if (!selectedPanelId) return [] as PanelNode[]
    return storyPanels.filter((panel) => panel.id === selectedPanelId)
  }, [selectedPanelId, storyPanels])
  const selectedPanel = selectedPanelCandidates[0] || null
  const selectedPanelLinkedClips = useMemo(() => {
    if (!currentProjectId || !selectedPanelId) return [] as TimelineClip[]
    const activeTimeline = getActiveTimeline(currentProjectId)
    if (!activeTimeline) return [] as TimelineClip[]
    return activeTimeline.clips
      .filter((clip) => (clip.storyMeta?.panelId) === selectedPanelId)
      .sort((a, b) => a.startTime - b.startTime)
  }, [currentProjectId, selectedPanelId, getActiveTimeline])
  const selectedPanelControls = useMemo(() => {
    const fromPanel = mergePanelControls(...selectedPanelCandidates.map((panel) => controlsFromPanel(panel)))
    const fromClip = mergePanelControls(...selectedPanelLinkedClips.map((clip) => controlsFromPanelStoryMeta(clip.storyMeta)))
    return mergePanelControls(fromClip, fromPanel)
  }, [selectedPanelCandidates, selectedPanelLinkedClips])
  const selectedPanelBindingStats = useMemo<PanelBindingStats>(() => {
    if (!selectedPanelId) {
      return { total: 0, placeholders: 0, bound: 0, duration: 0 }
    }
    const total = selectedPanelLinkedClips.length
    const placeholders = selectedPanelLinkedClips.filter((clip) => clip.assetId === null).length
    const bound = total - placeholders
    const duration = selectedPanelLinkedClips.reduce((sum, clip) => sum + (clip.duration || 0), 0)
    return { total, placeholders, bound, duration }
  }, [selectedPanelId, selectedPanelLinkedClips])

  const collectEntryAliases = useCallback((entry: ResourceLibraryEntry): Set<string> => {
    const aliases = new Set<string>()
    const metadata = (entry.metadata && typeof entry.metadata === 'object')
      ? entry.metadata as Record<string, unknown>
      : null
    const candidates: unknown[] = [
      entry.id,
      entry.name,
      metadata?.id,
      metadata?.name,
      metadata?.characterId,
      metadata?.character_id,
      metadata?.seriesCharacterId,
      metadata?.series_character_id,
      metadata?.episodeCharacterId,
      metadata?.episode_character_id,
      metadata?.itemId,
      metadata?.item_id,
      metadata?.seriesItemId,
      metadata?.series_item_id,
      metadata?.locationId,
      metadata?.location_id,
      metadata?.episodeLocationId,
      metadata?.episode_location_id,
    ]
    candidates.forEach((candidate) => {
      if (typeof candidate === 'string') {
        const normalized = candidate.trim()
        if (normalized) aliases.add(normalized)
        return
      }
      if (typeof candidate === 'number' && Number.isFinite(candidate)) {
        aliases.add(String(candidate))
      }
    })
    return aliases
  }, [])
  const normalizeRefId = useCallback((value: unknown): string => {
    if (typeof value === 'string') return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
    return ''
  }, [])

  const referencedCharacters = selectedPanel?.characterRefIds
    ? characterEntries.filter((entry) => {
      const aliases = collectEntryAliases(entry)
      return selectedPanel.characterRefIds?.some((refId) => {
        const normalizedRefId = normalizeRefId(refId)
        return normalizedRefId ? aliases.has(normalizedRefId) : false
      })
    })
    : []
  const referencedItems = selectedPanel?.itemRefIds
    ? itemEntries.filter((entry) => {
      const aliases = collectEntryAliases(entry)
      return selectedPanel.itemRefIds?.some((refId) => {
        const normalizedRefId = normalizeRefId(refId)
        return normalizedRefId ? aliases.has(normalizedRefId) : false
      })
    })
    : []
  const referencedLocation = selectedPanel?.locationRefId
    ? locationEntries.find((entry) => collectEntryAliases(entry).has(normalizeRefId(selectedPanel.locationRefId)))
    : null
  const selectedCharacter = selectedCharacterId
    ? characterEntries.find((entry) => entry.id === selectedCharacterId) || null
    : null
  const selectedCharacterMetadata = normalizeCharacterMetadata((selectedCharacter?.metadata || {}) as CharacterMetadata)
  const selectedCharacterForms = selectedCharacterMetadata.forms || []
  const selectedForm = getActiveCharacterForm(selectedCharacter, selectedFormId)
  const latestTurnaround = selectedForm?.turnaround?.latest
  const turnaroundVersions = selectedForm?.turnaround?.versions || []
  const latestTurnaroundAssetId = latestTurnaround?.sheetAssetId
    || latestTurnaround?.frontAssetId
    || latestTurnaround?.sideAssetId
    || latestTurnaround?.backAssetId
  const latestTurnaroundAsset = latestTurnaroundAssetId ? assetById.get(latestTurnaroundAssetId) || null : null
  const patchSelectedCharacterMetadata = useCallback((
    updater: (metadata: CharacterMetadata) => CharacterMetadata,
  ) => {
    if (!currentProjectId || !selectedCharacter) return
    updateStoryPack(currentProjectId, (storyPack) => ({
      ...storyPack,
      resourceLibrary: {
        ...storyPack.resourceLibrary,
        characters: storyPack.resourceLibrary.characters.map((entry) => {
          if (entry.id !== selectedCharacter.id) return entry
          const metadata = normalizeCharacterMetadata((entry.metadata || {}) as CharacterMetadata)
          const nextMetadata = updater(metadata)
          if (nextMetadata === metadata) return entry
          return {
            ...entry,
            metadata: toStoredCharacterMetadata(nextMetadata),
          }
        }),
      },
    }))
  }, [currentProjectId, selectedCharacter, updateStoryPack])
  const setTurnaroundBasePrompt = useCallback((character: ResourceLibraryEntry | null, form: CharacterForm | null) => {
    setPrompt(buildDefaultTurnaroundBasePrompt(character, form))
  }, [])

  const bindGeneratedAssetToPanelPlaceholderClip = useCallback((
    panelId: string,
    createdAsset: Asset,
  ): 'placed_placeholder' | 'placed_existing' | 'not_found' | 'no_timeline' => {
    if (!currentProjectId) return 'no_timeline'
    const activeTimeline = getActiveTimeline(currentProjectId)
    if (!activeTimeline) return 'no_timeline'

    const sortedPanelClips = activeTimeline.clips
      .filter((clip) => (clip.storyMeta?.panelId) === panelId)
      .sort((a, b) => a.startTime - b.startTime)

    const targetClip = sortedPanelClips.find((clip) => clip.assetId === null) || null
    if (!targetClip) return 'not_found'

    const nextClips: TimelineClip[] = activeTimeline.clips.map((clip) => {
      if (clip.id !== targetClip.id) return clip
      return {
        ...clip,
        assetId: createdAsset.id,
        type: createdAsset.type === 'video' ? 'video' : clip.type,
        importedName: clip.importedName || createdAsset.prompt || `Panel ${clip.storyMeta?.panelOrder || ''}`.trim(),
        storyMeta: clip.storyMeta
          ? { ...clip.storyMeta, generationStatus: 'ready' as const }
          : clip.storyMeta,
      }
    })

    updateTimeline(currentProjectId, activeTimeline.id, { clips: nextClips })
    return 'placed_placeholder'
  }, [currentProjectId, getActiveTimeline, updateTimeline])
  
  // Handle incoming frame from the Video Editor for editing
  useEffect(() => {
    generationIntentRef.current = generationIntent
    if (generationIntent === 'free') {
      generationPanelRef.current = null
    }
  }, [generationIntent])

  useEffect(() => {
    if (!inputImage && endFrameImage) {
      setEndFrameImage(null)
    }
  }, [endFrameImage, inputImage])

  const applyPanelSource = useCallback((panelId: string) => {
    if (!panelId) return
    const panel = storyPanels.find((entry) => entry.id === panelId)
    if (!panel) return
    setGenerationIntent('panel')
    setSelectedPanelId(panel.id)
    const effective = buildEffectivePanelPrompt(
      panel,
      panelPromptSource,
      defaultMergePolicyForSource(panelPromptSource),
      controlsFromPanel(panel),
      { allowFallbackActionDefault: true },
    )
    setPrompt(effective.finalPrompt)
    lastAppliedPanelPromptRef.current = effective.finalPrompt.trim() || null
    lastAppliedPanelPromptRef.current = effective.finalPrompt.trim() || null
    setMode('video')
    if (panel.startFrameAssetId) {
      const startFrameAsset = currentProject?.assets.find((a) => a.id === panel.startFrameAssetId)
      if (startFrameAsset?.url) setInputImage(startFrameAsset.url)
    }
  }, [
    currentProject?.assets,
    panelPromptSource,
    storyPanels,
    setInputImage,
    setPrompt,
  ])

  const applyRetakeSource = useCallback((source: GenSpaceRetakeSource) => {
    setMode('retake')
    setPrompt('')
    setActiveRetakeSource(source)
    setRetakeInitial({
      videoUrl: source.videoUrl,
      videoPath: source.videoPath,
      duration: source.duration,
    })
    setRetakePanelKey((prev) => prev + 1)
  }, [setActiveRetakeSource, setMode, setPrompt, setRetakeInitial, setRetakePanelKey])

  useEffect(() => {
    if (!genSpaceIntent) return
    if (genSpaceIntent.type === 'edit-image' || genSpaceIntent.type === 'edit-video') {
      if (genSpaceIntent.imageUrl) {
        setGenerationIntent('free')
        setMode(genSpaceIntent.type === 'edit-image' ? 'image' : 'video')
        setInputImage(genSpaceIntent.imageUrl)
        setEndFrameImage(null)
        setPrompt('')
      }
      setGenSpaceIntent(null)
      return
    }
    if (genSpaceIntent.type === 'audio-to-video') {
      setMode('audio-to-video')
      notifyGlobal('info', 'Audio-to-Video mode is coming soon.')
      setGenSpaceIntent(null)
      return
    }
    if (genSpaceIntent.type === 'panel' && (genSpaceIntent.sourcePanelId)) {
      applyPanelSource(genSpaceIntent.sourcePanelId || '')
      setGenSpaceIntent(null)
      return
    }
    if (genSpaceIntent.type === 'retake' && genSpaceIntent.retakeSource) {
      applyRetakeSource(genSpaceIntent.retakeSource)
      setGenSpaceIntent(null)
    }
  }, [applyRetakeSource, applyPanelSource, genSpaceIntent, notifyGlobal, setEndFrameImage, setGenSpaceIntent, setInputImage, setPrompt])

  useEffect(() => {
    if (!genSpaceSelectedCharacterId) return
    const target = characterEntries.find((entry) => entry.id === genSpaceSelectedCharacterId) || null
    if (!target) {
      notifyGlobal('error', 'Selected character no longer exists.')
      setGenSpaceSelectedCharacterId(null)
      setGenSpaceSelectedCharacterFormId(null)
      return
    }
    const targetMetadata = normalizeCharacterMetadata((target.metadata || {}) as CharacterMetadata)
    const incomingFormId = genSpaceSelectedCharacterFormId
    const resolvedFormId = incomingFormId && (targetMetadata.forms || []).some((form) => form.id === incomingFormId)
      ? incomingFormId
      : (targetMetadata.activeFormId || targetMetadata.forms?.[0]?.id || null)
    setMode('turnaround')
    setSelectedCharacterId(target.id)
    setSelectedFormId(resolvedFormId)
    setGenSpaceSelectedCharacterId(null)
    setGenSpaceSelectedCharacterFormId(null)
  }, [
    characterEntries,
    genSpaceSelectedCharacterId,
    genSpaceSelectedCharacterFormId,
    notifyGlobal,
    setGenSpaceSelectedCharacterFormId,
    setGenSpaceSelectedCharacterId,
  ])

  useEffect(() => {
    if (!shouldVideoGenerateWithApi || mode !== 'video') return
    setSettings((prev) => applyForcedVideoSettings({ ...prev, model: 'pro' }))
  }, [applyForcedVideoSettings, mode, shouldVideoGenerateWithApi])

  useEffect(() => {
    if (retakeError) {
      setLocalError(retakeError)
    }
  }, [retakeError])

  useEffect(() => {
    if (ttsError) {
      setLocalError(ttsError)
    }
  }, [ttsError])

  useEffect(() => {
    if (mode !== 'audio-tts') return
    void listVoices().catch((error) => {
      const message = error instanceof Error ? error.message : 'Failed to fetch voices'
      setLocalError(message)
    })
  }, [listVoices, mode])

  useEffect(() => {
    if (!ttsVoices.length) return
    if (!selectedTtsVoiceId) {
      setSelectedTtsVoiceId(ttsVoices[0].voiceId)
      return
    }
    const exists = ttsVoices.some((voice) => voice.voiceId === selectedTtsVoiceId)
    if (!exists) {
      setSelectedTtsVoiceId(ttsVoices[0].voiceId)
    }
  }, [selectedTtsVoiceId, ttsVoices])

  // GenSpace asset browser: show full project assets (including imported media).
  const assets = (currentProject?.assets || []).filter((asset) => Boolean(asset.url || asset.path))
  const bins = useMemo(() => {
    const set = new Set<string>()
    for (const asset of assets) {
      if (asset.bin?.trim()) set.add(asset.bin.trim())
    }
    for (const name of createdBins) {
      if (name.trim()) set.add(name.trim())
    }
    return [...set].sort((a, b) => a.localeCompare(b))
  }, [assets, createdBins])
  const binAssetCount = useMemo(() => {
    const counts = new Map<string, number>()
    for (const asset of assets) {
      const bin = asset.bin?.trim()
      if (!bin) continue
      counts.set(bin, (counts.get(bin) || 0) + 1)
    }
    return counts
  }, [assets])
  const referenceAssetNameById = useMemo(() => {
    const map = new Map<string, string>()
    const library = currentProject?.storyPack?.resourceLibrary
    const scenes = currentProject?.storyPack?.scenes || []
    const toSceneReferenceAssetId = (sceneId: string) => `scene-reference-${sceneId.replace(/[^a-zA-Z0-9_-]/g, '_')}`
    if (!library) return map
    const characterAssetNames = createCharacterAssetNameMap(library.characters || [])
    characterAssetNames.forEach((name, assetId) => map.set(assetId, name))
    const attachEntries = (entries: ResourceLibraryEntry[]) => {
      entries.forEach((entry) => {
        if (!entry.imageAssetId) return
        const name = (entry.name || '').trim()
        if (!name) return
        map.set(entry.imageAssetId, name)
      })
    }
    attachEntries(library.items || [])
    attachEntries(library.locations || [])
    scenes.forEach((scene) => {
      const sceneName = (scene.name || '').trim()
      const sceneId = (scene.id || '').trim()
      if (!sceneName || !sceneId) return
      map.set(toSceneReferenceAssetId(sceneId), sceneName)
    })
    return map
  }, [currentProject?.storyPack?.resourceLibrary, currentProject?.storyPack?.scenes])
  const [lastPrompt, setLastPrompt] = useState('')
  
  // When video generation completes, add to project assets
  useEffect(() => {
    if (!videoUrl || !videoPath || !currentProjectId || isGenerating) return

    const generationKey = `${videoUrl}|${videoPath}`
    if (persistedVideoKeyRef.current === generationKey) return
    persistedVideoKeyRef.current = generationKey

    const genMode = inputImage ? 'image-to-video' : 'text-to-video'
    const savedVideoSettings = applyForcedVideoSettings(settings)
    const promptMeta = generationPromptMetaRef.current

    ;(async () => {
      try {
        const createdAsset = await ingestAsset({
          projectId: currentProjectId,
          type: 'video',
          path: videoPath,
          url: videoUrl,
          prompt: lastPrompt,
          resolution: savedVideoSettings.videoResolution,
          duration: savedVideoSettings.duration,
          origin: 'generated',
          generationParams: {
            mode: genMode as 'text-to-video' | 'image-to-video',
            prompt: lastPrompt,
            negativePrompt: promptMeta.effectiveNegativePrompt || undefined,
            effectivePrompt: promptMeta.effectivePrompt || lastPrompt,
            effectiveNegativePrompt: promptMeta.effectiveNegativePrompt || undefined,
            source: 'genspace',
            promptProfileSnapshot: promptMeta.promptProfileSnapshot,
            model: savedVideoSettings.model,
            duration: savedVideoSettings.duration,
            resolution: savedVideoSettings.videoResolution,
            fps: savedVideoSettings.fps,
            audio: savedVideoSettings.audio || false,
            cameraMotion: generationSubmissionRef.current.intent === 'panel'
              ? generationSubmissionRef.current.cameraMotion
              : '',
            imageAspectRatio: savedVideoSettings.aspectRatio,
            imageSteps: 4,
            inputImageUrl: inputImage || undefined,
          },
        })
        if (!createdAsset) return
        const submission = generationSubmissionRef.current
        const panelId = submission.panelId
        if (submission.intent === 'panel' && panelId) {
          const bindResult = bindGeneratedAssetToPanelPlaceholderClip(panelId, createdAsset)
          if (bindResult === 'placed_placeholder') {
            notifyGlobal('success', 'Auto placed to timeline placeholder.')
          } else if (bindResult === 'placed_existing') {
            notifyGlobal('success', 'Auto updated existing panel clip on timeline.')
          } else if (bindResult === 'not_found') {
            notifyGlobal('info', 'No timeline placeholder found for this panel.')
          }
          updateStoryPack(currentProjectId, (storyPack) => ({
            ...storyPack,
            stage: 'asset_ready',
            panels: storyPack.panels.map((panel) => {
              if (panel.id !== panelId) return panel
              const generatedAssetIds = panel.generatedAssetIds || []
              if (generatedAssetIds.includes(createdAsset.id)) return panel
              return { ...panel, generatedAssetIds: [...generatedAssetIds, createdAsset.id] }
            }),
          }))
        }
        reset()
      } catch (err) {
        persistedVideoKeyRef.current = null
        logger.error(`Failed to persist generated video asset: ${err}`)
      }
    })()
  }, [videoUrl, videoPath, currentProjectId, isGenerating, applyForcedVideoSettings, settings, inputImage, lastPrompt, ingestAsset, reset, updateStoryPack, bindGeneratedAssetToPanelPlaceholderClip, notifyGlobal, selectedPanelControls.cameraMotion])

  // When retake completes, add as take or new asset
  useEffect(() => {
    if (!retakeResult || !currentProjectId || isRetaking) return
    const submission = retakeSubmissionRef.current
    if (!submission) return
    retakeSubmissionRef.current = null

    ;(async () => {
      const usedPrompt = submission.prompt
      const usedInput = submission.input

      if (activeRetakeSource?.assetId) {
        const sourceAsset = currentProject?.assets?.find(a => a.id === activeRetakeSource.assetId)
        if (sourceAsset) {
          const takeAsset = await localizeAssetSource({
            projectId: currentProjectId,
            type: 'video',
            path: retakeResult.videoPath,
            url: retakeResult.videoUrl,
            prompt: usedPrompt,
            resolution: sourceAsset.resolution || '',
            duration: usedInput.duration,
            origin: 'retake',
          })
          if (!takeAsset) return
          const newTakeIndex = sourceAsset.takes ? sourceAsset.takes.length : 1
          addTakeToAsset(currentProjectId, sourceAsset.id, {
            url: takeAsset.url,
            path: takeAsset.path,
            createdAt: Date.now(),
          })
          if (activeRetakeSource.linkedClipIds?.length) {
            setPendingRetakeUpdate({
              assetId: sourceAsset.id,
              clipIds: activeRetakeSource.linkedClipIds,
              newTakeIndex,
            })
          }
        }
      } else {
        await ingestAsset({
          projectId: currentProjectId,
          type: 'video',
          path: retakeResult.videoPath,
          url: retakeResult.videoUrl,
          prompt: usedPrompt,
          resolution: '',
          duration: usedInput.duration,
          origin: 'retake',
          generationParams: {
            mode: 'retake',
            prompt: usedPrompt,
            model: 'pro',
            duration: usedInput.duration,
            resolution: '',
            fps: 24,
            audio: true,
            cameraMotion: 'none',
            retakeVideoPath: retakeResult.videoPath,
            retakeStartTime: usedInput.startTime,
            retakeDuration: usedInput.duration,
            retakeMode: 'replace_audio_and_video',
          },
        })
        setMode('video')
      }

      setActiveRetakeSource(null)
      resetRetake()
    })()
  }, [retakeResult, isRetaking, currentProjectId, currentProject?.assets, activeRetakeSource, ingestAsset, localizeAssetSource, addTakeToAsset, setPendingRetakeUpdate, resetRetake])

  useEffect(() => {
    if (!ttsResult || !currentProjectId) return

    ;(async () => {
      const created = await ingestAsset({
        projectId: currentProjectId,
        type: 'audio',
        path: ttsResult.audioPath,
        url: ttsResult.audioUrl,
        prompt: prompt.trim(),
        resolution: 'audio',
        origin: 'generated',
        generationParams: {
          mode: 'text-to-audio',
          prompt: prompt.trim(),
          model: ttsSettings.model,
          duration: 0,
          resolution: 'audio',
          fps: 0,
          audio: true,
          cameraMotion: 'none',
          source: 'genspace',
        },
      })
      if (created) {
        notifyGlobal('success', 'Audio generated and added to assets.')
      }
      resetTts()
    })()
  }, [currentProjectId, ingestAsset, notifyGlobal, prompt, resetTts, ttsResult, ttsSettings.model])
  
  // When image generation/editing completes, add all images to project assets
  useEffect(() => {
    if (imageUrls.length > 0 && currentProjectId && !isGenerating) {
      const genMode = 'text-to-image'
      ;(async () => {
        for (let i = 0; i < imageUrls.length; i++) {
          const imageUrl = imageUrls[i]
          const imgPath = imagePaths[i] || null
          const imagePersistKey = `${imageUrl}|${imgPath || ''}`
          if (persistedImageKeySetRef.current.has(imagePersistKey)) continue
          const exists = assets.some(a => a.url === imageUrl)
          if (!exists) {
            persistedImageKeySetRef.current.add(imagePersistKey)
            const createdAsset = await ingestAsset({
              projectId: currentProjectId,
              type: 'image',
              path: imgPath ?? undefined,
              url: imageUrl,
              prompt: lastPrompt,
              resolution: settings.imageResolution,
              origin: 'generated',
              generationParams: {
                mode: genMode,
                prompt: lastPrompt,
                negativePrompt: generationPromptMetaRef.current.effectiveNegativePrompt || undefined,
                effectivePrompt: generationPromptMetaRef.current.effectivePrompt || lastPrompt,
                effectiveNegativePrompt: generationPromptMetaRef.current.effectiveNegativePrompt || undefined,
                source: 'genspace',
                promptProfileSnapshot: generationPromptMetaRef.current.promptProfileSnapshot,
                model: settings.imageModel,
                duration: 5,
                resolution: settings.imageResolution,
                fps: 24,
                audio: false,
            cameraMotion: generationSubmissionRef.current.intent === 'panel'
              ? generationSubmissionRef.current.cameraMotion
              : '',
                imageAspectRatio: settings.aspectRatio,
                imageSteps: 4,
              },
            })
            if (!createdAsset) {
              persistedImageKeySetRef.current.delete(imagePersistKey)
              continue
            }
            const submission = generationSubmissionRef.current
            const panelId = submission.panelId
            if (submission.intent === 'panel' && panelId) {
              updateStoryPack(currentProjectId, (storyPack) => ({
                ...storyPack,
                stage: 'asset_ready',
                panels: storyPack.panels.map((panel) => {
                  if (panel.id !== panelId) return panel
                  const generatedAssetIds = panel.generatedAssetIds || []
                  const nextGenerated = generatedAssetIds.includes(createdAsset.id)
                    ? generatedAssetIds
                    : [...generatedAssetIds, createdAsset.id]
                  return {
                    ...panel,
                    startFrameAssetId: panel.startFrameAssetId || createdAsset.id,
                    generatedAssetIds: nextGenerated,
                  }
                }),
              }))
            }
          }
        }
      })()
    }
  }, [imageUrls, imagePaths, currentProjectId, isGenerating, assets, ingestAsset, lastPrompt, settings.imageResolution, settings.imageModel, settings.aspectRatio, updateStoryPack, selectedPanelControls.cameraMotion])
  
  const handleGenerate = async () => {
    if (mode === 'audio-to-video') {
      notifyGlobal('info', 'Audio-to-Video is coming soon.')
      return
    }

    if (mode === 'audio-tts') {
      if (!prompt.trim()) return
      if (!selectedTtsVoiceId) {
        notifyGlobal('error', 'Please select a voice first.')
        return
      }
      const selectedVoiceExists = ttsVoices.some((voice) => voice.voiceId === selectedTtsVoiceId)
      if (!selectedVoiceExists) {
        setLocalError('Selected voice is not available. Please refresh voice list and select again.')
        notifyGlobal('error', 'Selected voice is not available. Refresh voices and retry.')
        return
      }
      await synthesize({
        text: prompt.trim(),
        voiceId: selectedTtsVoiceId,
        model: ttsSettings.model,
        speed: ttsSettings.speed,
        vol: ttsSettings.vol,
        pitch: ttsSettings.pitch,
      }).catch((error) => {
        const message = error instanceof Error ? error.message : 'Failed to synthesize audio'
        setLocalError(message)
      })
      return
    }

    if (mode === 'turnaround') {
      generationPanelRef.current = null
      generationIntentRef.current = 'free'
      generationSubmissionRef.current = { intent: 'free', panelId: null, cameraMotion: '' }
      await handleGenerateTurnaroundAll()
      return
    }

    if (mode === 'retake') {
      generationPanelRef.current = null
      generationIntentRef.current = 'free'
      generationSubmissionRef.current = { intent: 'free', panelId: null, cameraMotion: '' }
      if (!retakeInput.videoPath || retakeInput.duration < 2) return
      retakeSubmissionRef.current = {
        prompt,
        input: {
          videoPath: retakeInput.videoPath,
          startTime: retakeInput.startTime,
          duration: retakeInput.duration,
          videoDuration: retakeInput.videoDuration,
        },
      }
      await submitRetake({
        videoPath: retakeInput.videoPath,
        startTime: retakeInput.startTime,
        duration: retakeInput.duration,
        prompt,
        mode: 'replace_audio_and_video',
      })
      return
    }

    if (!prompt.trim()) return

    const normalizedReferenceImagePaths = referenceImageUrls
      .map((url) => fileUrlToPath(url) || url)
      .filter((value, index, arr) => value && arr.indexOf(value) === index)
      .slice(0, 4)
    const effectiveVideoReferenceMode: 'multi_reference' | 'none' = normalizedReferenceImagePaths.length > 0
      ? 'multi_reference'
      : 'none'

    const runGeneration = (effectivePrompt: string, effectiveCameraMotion: string, effectiveNegativePrompt: string) => {
      if (mode === 'image') {
        generateImage(
          effectivePrompt,
          {
            model: 'fast',
            imageModel: settings.imageModel,
            duration: 5,
            videoResolution: settings.videoResolution,
            fps: 24,
            audio: false,
            cameraMotion: effectiveCameraMotion,
            imageResolution: settings.imageResolution,
            imageAspectRatio: settings.aspectRatio,
            imageSteps: 4,
            variations: settings.variations,
          },
          effectiveNegativePrompt,
          normalizedReferenceImagePaths,
        )
        return
      }

      // Generate video (t2v if no image/audio, i2v if image, a2v if audio)
      const videoSettings = applyForcedVideoSettings(settings)

      generate(
        effectivePrompt,
        null,
        {
          model: videoSettings.model,
          imageModel: settings.imageModel,
          duration: videoSettings.duration,
          videoResolution: videoSettings.videoResolution,
          fps: videoSettings.fps,
          audio: videoSettings.audio || false,
          cameraMotion: effectiveCameraMotion,
          aspectRatio: videoSettings.aspectRatio,
          imageResolution: videoSettings.imageResolution,
          imageAspectRatio: videoSettings.aspectRatio,
          imageSteps: 4,
        },
        null,
        undefined,
        effectiveNegativePrompt,
        effectiveVideoReferenceMode,
        effectiveVideoReferenceMode === 'multi_reference' ? normalizedReferenceImagePaths : [],
      )
    }

    if (effectiveGenerationIntent === 'panel') {
      if (!selectedPanelId) {
      notifyGlobal('error', 'Panel Generate requires selecting a panel first.')
        return
      }
      // Rebuild from latest panel controls at submission time
      // so control changes after "Apply to prompt" are not stale.
      const panelPromptSelection = selectedPanel
        ? buildEffectivePanelPrompt(
          selectedPanel,
          panelPromptSource,
          defaultMergePolicyForSource(panelPromptSource),
          selectedPanelControls,
          { allowFallbackActionDefault: true },
        )
        : null
      const currentPrompt = prompt.trim()
      const rebuiltPanelPrompt = panelPromptSelection?.finalPrompt?.trim() || ''
      const promptWasManuallyEdited = currentPrompt !== (lastAppliedPanelPromptRef.current || '')
      const panelBasePrompt = (!promptWasManuallyEdited && rebuiltPanelPrompt)
        ? rebuiltPanelPrompt
        : currentPrompt
      const composed = composePromptForRun(panelBasePrompt, 'video')
      const effectivePrompt = composed.prompt
      const effectiveNegativePrompt = composed.negativePrompt
      const effectiveCameraMotion = selectedPanelControls.cameraMotion || ''
      setLastPrompt(effectivePrompt)
      generationPanelRef.current = selectedPanelId
      generationIntentRef.current = 'panel'
      generationSubmissionRef.current = { intent: 'panel', panelId: selectedPanelId, cameraMotion: effectiveCameraMotion }
      if (currentProjectId) {
        const activeTimeline = getActiveTimeline(currentProjectId)
        if (activeTimeline) {
          const nextClips = activeTimeline.clips.map((clip) => {
            if ((clip.storyMeta?.panelId) !== selectedPanelId) return clip
            return {
              ...clip,
              storyMeta: clip.storyMeta
                ? { ...clip.storyMeta, generationStatus: 'generating' as const }
                : clip.storyMeta,
            }
          })
          updateTimeline(currentProjectId, activeTimeline.id, { clips: nextClips })
        }
      }
      runGeneration(effectivePrompt, effectiveCameraMotion, effectiveNegativePrompt)
      return
    }

    // Free generation: never bind back to panel placeholders.
    const composed = composePromptForRun(prompt.trim(), mode === 'image' ? 'image' : 'video')
    const effectivePrompt = composed.prompt
    const effectiveNegativePrompt = composed.negativePrompt
    setLastPrompt(effectivePrompt)
    generationPanelRef.current = null
    generationIntentRef.current = 'free'
    generationSubmissionRef.current = { intent: 'free', panelId: null, cameraMotion: '' }
    runGeneration(effectivePrompt, '', effectiveNegativePrompt)
  }
  
  const handleDelete = (assetId: string) => {
    if (currentProjectId) {
      deleteAsset(currentProjectId, assetId)
    }
  }
  
  const handleDragStart = (e: React.DragEvent, asset: Asset) => {
    e.dataTransfer.setData('asset', JSON.stringify(asset))
    e.dataTransfer.setData('assetId', asset.id)
    e.dataTransfer.effectAllowed = 'copy'
  }
  
  const handleCreateVideo = (imageAsset: Asset) => {
    setMode('video')
    addReferenceImage(imageAsset.url)
    setPrompt(`${imageAsset.prompt || 'The scene comes to life...'}`)
  }

  const handleRetake = (videoAsset: Asset) => {
    setMode('retake')
    setPrompt('')
    setActiveRetakeSource(null)
    setRetakeInitial({
      videoUrl: videoAsset.url,
      videoPath: videoAsset.path,
      duration: videoAsset.duration,
    })
    setRetakePanelKey((prev) => prev + 1)
  }

  const handleUseAssetAsReference = useCallback((asset: Asset) => {
    if (asset.type !== 'image') return
    if (mode === 'image' || mode === 'video') {
      addReferenceImage(asset.url)
      return
    }
    setMode('video')
    addReferenceImage(asset.url)
  }, [addReferenceImage, mode])

  const handleUseAssetAsStartFrame = useCallback((asset: Asset) => {
    if (asset.type !== 'image') return
    setMode('video')
    addReferenceImage(asset.url)
    notifyGlobal('success', 'Added to video multi references.')
  }, [addReferenceImage, notifyGlobal])

  const applyAssetBin = useCallback((assetId: string, nextBin: string | null) => {
    if (!currentProjectId) return false
    const value = nextBin?.trim() || undefined
    updateAssetMeta(currentProjectId, assetId, { bin: value })
    setSelectedAsset((prev) => prev && prev.id === assetId ? { ...prev, bin: value } : prev)
    return true
  }, [currentProjectId, updateAssetMeta])

  const handleCreateBin = useCallback(() => {
    const raw = window.prompt('New bin name:')
    const next = raw?.trim()
    if (!next) return
    if (bins.includes(next)) {
      notifyGlobal('info', `Bin "${next}" already exists.`)
      setSelectedBin(next)
      return
    }
    setCreatedBins((prev) => [...prev, next])
    setSelectedBin(next)
    notifyGlobal('success', `Created bin "${next}".`)
  }, [bins, notifyGlobal])

  const handleRenameBin = useCallback((oldName: string) => {
    const raw = window.prompt('Rename bin:', oldName)
    const next = raw?.trim()
    if (!next || next === oldName) return
    if (bins.includes(next)) {
      notifyGlobal('error', `Bin "${next}" already exists.`)
      return
    }
    if (currentProjectId) {
      for (const asset of assets.filter((a) => (a.bin || '').trim() === oldName)) {
        updateAssetMeta(currentProjectId, asset.id, { bin: next })
      }
    }
    setCreatedBins((prev) => prev.map((name) => name === oldName ? next : name))
    if (selectedBin === oldName) setSelectedBin(next)
    notifyGlobal('success', `Renamed bin to "${next}".`)
  }, [assets, bins, currentProjectId, notifyGlobal, selectedBin, updateAssetMeta])

  const handleDeleteBin = useCallback((name: string) => {
    if (currentProjectId) {
      for (const asset of assets.filter((a) => (a.bin || '').trim() === name)) {
        updateAssetMeta(currentProjectId, asset.id, { bin: undefined })
      }
    }
    setCreatedBins((prev) => prev.filter((binName) => binName !== name))
    if (selectedBin === name) setSelectedBin(null)
    notifyGlobal('success', `Deleted bin "${name}".`)
  }, [assets, currentProjectId, notifyGlobal, selectedBin, updateAssetMeta])

  const handleImportMedia = useCallback(async () => {
    if (!currentProjectId) {
      notifyGlobal('error', 'No active project for import.')
      return
    }

    const filePaths = await window.electronAPI.showOpenFileDialog({
      title: 'Import Media',
      filters: [
        { name: 'Media', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'mp4', 'mov', 'm4v', 'avi', 'mkv', 'webm', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg'] },
        { name: 'All Files', extensions: ['*'] },
      ],
      properties: ['openFile', 'multiSelections'],
    })
    if (!filePaths || filePaths.length === 0) return

    const toFileUrl = (filePath: string): string => {
      const normalized = filePath.replace(/\\/g, '/')
      return normalized.startsWith('/') ? `file://${normalized}` : `file:///${normalized}`
    }
    const inferType = (filePath: string): Asset['type'] | null => {
      const ext = (filePath.split('.').pop() || '').toLowerCase()
      if (['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'].includes(ext)) return 'image'
      if (['mp4', 'mov', 'm4v', 'avi', 'mkv', 'webm'].includes(ext)) return 'video'
      if (['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg'].includes(ext)) return 'audio'
      return null
    }
    const getMediaDuration = (url: string, isAudio: boolean): Promise<number> => new Promise((resolve) => {
      const el = document.createElement(isAudio ? 'audio' : 'video')
      el.src = url
      el.onloadedmetadata = () => resolve(Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 5)
      el.onerror = () => resolve(5)
    })

    let importedCount = 0
    let skippedCount = 0
    for (const filePath of filePaths) {
      const assetType = inferType(filePath)
      if (!assetType) {
        skippedCount += 1
        continue
      }
      try {
        if (window.electronAPI?.approvePath) {
          await window.electronAPI.approvePath(filePath)
        }
        const url = toFileUrl(filePath)
        const duration = assetType === 'image' ? 5 : await getMediaDuration(url, assetType === 'audio')
        const name = filePath.split(/[\\/]/).pop() || 'media'
        const createdAsset = await ingestAsset({
          projectId: currentProjectId,
          type: assetType,
          path: filePath,
          url,
          prompt: `Imported: ${name}`,
          resolution: 'imported',
          duration,
          origin: 'imported',
        })
        if (createdAsset) importedCount += 1
        else skippedCount += 1
      } catch (err) {
        skippedCount += 1
        logger.warn(`Failed to import media file: ${filePath} (${err instanceof Error ? err.message : String(err)})`)
      }
    }

    if (importedCount > 0) {
      notifyGlobal('success', `Imported ${importedCount} media file${importedCount === 1 ? '' : 's'}.`)
    }
    if (skippedCount > 0) {
      notifyGlobal('info', `Skipped ${skippedCount} file${skippedCount === 1 ? '' : 's'} (unsupported or failed).`)
    }
  }, [currentProjectId, ingestAsset, notifyGlobal])

  const applyPanelToPrompt = useCallback((panel: PanelNode | null) => {
    if (!panel) return
    setSelectedPanelId(panel.id)
    const promptSelection = buildEffectivePanelPrompt(
      panel,
      panelPromptSource,
      defaultMergePolicyForSource(panelPromptSource),
      selectedPanelControls,
      { allowFallbackActionDefault: true },
    )
    setPrompt(promptSelection.finalPrompt)
    lastAppliedPanelPromptRef.current = promptSelection.finalPrompt.trim() || null
    if (panelPromptSource === 'shotTimelineAuto' && promptSelection.fellBackToAction) {
      notifyGlobal('info', 'ShotTimeline is empty for this panel. Fell back to action prompt.')
    }
    setMode('video')
    if (panel.startFrameAssetId) {
      const startFrameAsset = currentProject?.assets.find((a) => a.id === panel.startFrameAssetId)
      if (startFrameAsset?.url) {
        setInputImage(startFrameAsset.url)
      }
    }
  }, [
    currentProject?.assets,
    notifyGlobal,
    panelPromptSource,
    selectedPanelControls,
  ])

  useEffect(() => {
    if (mode !== 'turnaround') return
    if (!selectedCharacter) {
      setPrompt('')
      return
    }
    setTurnaroundBasePrompt(selectedCharacter, selectedForm)
  }, [mode, selectedCharacter, selectedForm, setTurnaroundBasePrompt])

  useEffect(() => {
    if (selectedCharacterId) return
    if (characterEntries.length === 0) return
    setSelectedCharacterId(characterEntries[0].id)
  }, [characterEntries, selectedCharacterId])

  useEffect(() => {
    if (!selectedCharacterForms.length) {
      setSelectedFormId(null)
      return
    }
    if (!selectedFormId || !selectedCharacterForms.some((form) => form.id === selectedFormId)) {
      setSelectedFormId(selectedCharacterForms[0].id)
    }
  }, [selectedCharacterForms, selectedFormId])

  useEffect(() => {
    if (!currentProjectId || !selectedCharacter || !selectedFormId) return
    if (selectedCharacterMetadata.activeFormId === selectedFormId) return
    patchSelectedCharacterMetadata((metadata) => {
      if (metadata.activeFormId === selectedFormId) return metadata
      return {
        ...metadata,
        activeFormId: selectedFormId,
      }
    })
  }, [currentProjectId, selectedCharacter, selectedCharacterMetadata.activeFormId, selectedFormId, patchSelectedCharacterMetadata])

  const generateTurnaroundSheet = useCallback(async () => {
    if (!currentProjectId || !selectedCharacter) return null
    const basePrompt = prompt.trim() || buildDefaultTurnaroundBasePrompt(selectedCharacter, selectedForm)
    if (!basePrompt) {
      setLocalError('Please provide a character spec before generating the sheet.')
      return null
    }

    const sheetPrompt = buildTurnaroundPrompt({
      basePrompt,
      style: turnaroundStyle,
      styleRules: turnaroundStyleRules,
      background: turnaroundBackground,
      locks: turnaroundLocks,
      template: projectPromptProfile.turnaroundTemplate,
      referenceHint: (selectedForm?.imageUrl || selectedCharacter.imageUrl) ? `Use ${selectedCharacter.name} reference image` : undefined,
    })

    setTurnaroundGenerating(true)
    setLocalError(null)
    try {
      const dims = getTurnaroundDimensions(settings.imageResolution, settings.aspectRatio)
      const response = await backendFetch('/api/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: sheetPrompt,
          width: dims.width,
          height: dims.height,
          numSteps: settings.imageModel === 'seedream-5.0' ? 6 : 4,
          numImages: 1,
          imageModel: settings.imageModel,
        }),
      })

      if (!response.ok) {
        const text = await response.text()
        throw new Error(text || 'Failed to generate character sheet.')
      }

      const result = await response.json()
      const generatedPath = Array.isArray(result.image_paths) ? result.image_paths[0] : result.image_path
      if (!generatedPath) {
        throw new Error('No output image path returned for character sheet.')
      }

      const normalized = generatedPath.replace(/\\/g, '/')
      const fileUrl = normalized.startsWith('/') ? `file://${normalized}` : `file:///${normalized}`
      const createdAsset = await ingestAsset({
        projectId: currentProjectId,
        type: 'image',
        path: generatedPath,
        url: fileUrl,
        prompt: sheetPrompt,
        resolution: settings.imageResolution,
        bin: 'Characters',
        origin: 'generated',
        generationParams: {
          mode: 'text-to-image',
          prompt: sheetPrompt,
          model: settings.imageModel,
          duration: 5,
          resolution: settings.imageResolution,
          fps: 24,
          audio: false,
          cameraMotion: 'none',
          imageAspectRatio: settings.aspectRatio,
          imageSteps: settings.imageModel === 'seedream-5.0' ? 6 : 4,
        },
      })
      if (!createdAsset) return null

      const draft = { asset: createdAsset, prompt: sheetPrompt }
      setTurnaroundSheetDraft(draft)
      return draft
    } catch (err) {
      logger.error(`Character sheet generation failed: ${err}`)
      setLocalError(err instanceof Error ? err.message : 'Failed to generate character sheet.')
      return null
    } finally {
      setTurnaroundGenerating(false)
    }
  }, [
    currentProjectId,
    ingestAsset,
    prompt,
    selectedCharacter,
    selectedForm,
    settings.aspectRatio,
    settings.imageModel,
    settings.imageResolution,
    turnaroundBackground,
    turnaroundLocks,
    turnaroundStyleRules,
    turnaroundStyle,
    projectPromptProfile.turnaroundTemplate,
  ])

  const persistTurnaroundVersion = useCallback((
    draft: TurnaroundDraftAsset,
    qualityInput?: TurnaroundQualityReport,
  ) => {
    if (!currentProjectId || !selectedCharacter || !selectedForm) return null
    const quality = qualityInput || runTurnaroundQualityCheck(draft, turnaroundLocks)
    const version: CharacterTurnaroundVersion = {
      id: `turnaround-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      sheetAssetId: draft.asset.id,
      sheetType: 'character_sheet',
      modules: [...TURNAROUND_MODULES],
      createdAt: Date.now(),
      stylePreset: turnaroundStyle,
      backgroundPreset: turnaroundBackground,
      lockPreset: [...turnaroundLocks],
      qualityStatus: quality.passed ? 'passed' : 'needs_review',
      qualityNotes: quality.notes,
    }

    patchSelectedCharacterMetadata((metadata) => {
      const nextForms = (metadata.forms || []).map((form) => {
        if (form.id !== selectedForm.id) return form
        const existingVersions = form.turnaround?.versions || []
        const existingLinked = form.linkedAssetIds || []
        const nextLinked = Array.from(new Set([
          ...existingLinked,
          ...(version.sheetAssetId ? [version.sheetAssetId] : []),
        ]))
        return {
          ...form,
          linkedAssetIds: nextLinked,
          turnaround: {
            latest: version,
            versions: [version, ...existingVersions].slice(0, 20),
          },
        }
      })
      return {
        ...metadata,
        forms: nextForms,
        activeFormId: selectedForm.id,
      }
    })
    if (draft.asset?.id) {
      updateAssetMeta(currentProjectId, draft.asset.id, { bin: 'Characters' })
    }

    setTurnaroundQuality(quality)
    notifyGlobal('success', 'Character sheet generated and saved to library.')
    return quality
  }, [
    currentProjectId,
    notifyGlobal,
    selectedCharacter,
    turnaroundBackground,
    selectedForm,
    turnaroundLocks,
    turnaroundStyle,
    updateAssetMeta,
    patchSelectedCharacterMetadata,
  ])

  const handleGenerateTurnaroundAll = useCallback(async () => {
    if (!selectedCharacter) {
      setLocalError('Select a character before generating the sheet.')
      return
    }
    const generated = await generateTurnaroundSheet()
    if (!generated) {
      setTurnaroundQuality({ passed: false, notes: ['Sheet generation failed.'] })
      return
    }
    const quality = runTurnaroundQualityCheck(generated, turnaroundLocks)
    const persisted = persistTurnaroundVersion(generated, quality)
    if (!persisted) {
      setTurnaroundQuality(quality)
      setLocalError('Character sheet generated, but failed to save to character library.')
    }
  }, [generateTurnaroundSheet, persistTurnaroundVersion, selectedCharacter, turnaroundLocks])

  const handleLoadTurnaroundVersion = useCallback((version: CharacterTurnaroundVersion) => {
    if (!selectedForm) return
    const resolvedSheetId = version.sheetAssetId || version.frontAssetId || version.sideAssetId || version.backAssetId
    if (!resolvedSheetId) {
      setLocalError('No sheet asset found in this version.')
      return
    }
    const sheetAsset = assetById.get(resolvedSheetId)
    if (!sheetAsset) {
      setLocalError('Some assets in this version are missing.')
      return
    }

    setTurnaroundStyle(version.stylePreset)
    setTurnaroundBackground(version.backgroundPreset)
    setTurnaroundSheetDraft({ asset: sheetAsset, prompt: sheetAsset.prompt || '' })
    setTurnaroundQuality({
      passed: version.qualityStatus === 'passed',
      notes: version.qualityNotes || [],
    })
  }, [assetById, selectedForm])

  const handleDeleteTurnaroundVersion = useCallback((versionId: string) => {
    if (!currentProjectId || !selectedCharacter || !selectedForm) return
    const confirmed = window.confirm('Delete this turnaround version?')
    if (!confirmed) return

    patchSelectedCharacterMetadata((metadata) => {
      const nextForms = (metadata.forms || []).map((form) => {
        if (form.id !== selectedForm.id) return form
        const versions = form.turnaround?.versions || []
        const removed = versions.find((version) => version.id === versionId)
        const nextVersions = versions.filter((version) => version.id !== versionId)
        const linked = new Set(form.linkedAssetIds || [])
        if (removed?.sheetAssetId && !nextVersions.some((version) => version.sheetAssetId === removed.sheetAssetId)) {
          linked.delete(removed.sheetAssetId)
        }
        return {
          ...form,
          linkedAssetIds: [...linked],
          turnaround: nextVersions.length > 0
            ? {
              latest: nextVersions[0],
              versions: nextVersions,
            }
            : undefined,
        }
      })
      return {
        ...metadata,
        forms: nextForms,
        activeFormId: selectedForm.id,
      }
    })
    notifyGlobal('success', 'Version deleted')
  }, [currentProjectId, notifyGlobal, selectedCharacter, selectedForm, patchSelectedCharacterMetadata])

  useEffect(() => {
    if (!turnaroundSheetDraft) return
    setTurnaroundQuality(runTurnaroundQualityCheck(turnaroundSheetDraft, turnaroundLocks))
  }, [turnaroundSheetDraft, turnaroundLocks])

  const isRetakeMode = mode === 'retake'
  const isAudioTtsMode = mode === 'audio-tts'
  const isAudioToVideoMode = mode === 'audio-to-video'
  const hasPrompt = !!prompt.trim()
  const requiresPanelSelection = effectiveGenerationIntent === 'panel'
  const hasPanelSelection = !requiresPanelSelection || !!selectedPanelId
  const canSubmit = isRetakeMode
    ? retakeInput.ready && !!retakeInput.videoPath && !isRetaking
    : isAudioTtsMode
      ? hasPrompt && !!selectedTtsVoiceId && !isTtsGenerating
      : isAudioToVideoMode
        ? false
    : mode === 'turnaround'
      ? !turnaroundGenerating && !!selectedCharacter && !!(prompt.trim() || selectedCharacter?.description)
      : hasPrompt && hasPanelSelection
  const promptGenerating = isRetakeMode
    ? isRetaking
    : isAudioTtsMode
      ? isTtsGenerating
      : mode === 'turnaround'
        ? turnaroundGenerating
        : isGenerating
  const promptButtonLabel = isRetakeMode
    ? 'Retake'
    : isAudioTtsMode
      ? 'Generate Audio'
      : mode === 'turnaround'
        ? 'Generate Sheet'
        : 'Generate'
  const promptButtonIcon = isRetakeMode
    ? <Scissors className="h-3.5 w-3.5" />
    : isAudioTtsMode
      ? <Music className={`h-3.5 w-3.5 ${promptGenerating ? 'animate-pulse' : ''}`} />
    : <Sparkles className={`h-3.5 w-3.5 ${promptGenerating ? 'animate-pulse' : ''}`} />
  const previewComputed = useMemo(() => computeEffectivePromptPreview({
    mode,
    prompt,
    selectedCharacter,
    selectedForm,
    turnaroundStyleRules,
    turnaroundTemplate: projectPromptProfile.turnaroundTemplate,
    turnaroundStyle,
    turnaroundBackground,
    turnaroundLocks,
    effectiveGenerationIntent,
    selectedPanel,
    panelPromptSource,
    selectedPanelControls,
    lastAppliedPanelPrompt: lastAppliedPanelPromptRef.current,
    profile: projectPromptProfile,
    useProjectProfile,
  }), [
    mode,
    prompt,
    selectedCharacter,
    selectedForm,
    turnaroundStyleRules,
    projectPromptProfile.turnaroundTemplate,
    turnaroundStyle,
    turnaroundBackground,
    turnaroundLocks,
    effectiveGenerationIntent,
    selectedPanel,
    panelPromptSource,
    selectedPanelControls,
    projectPromptProfile,
    useProjectProfile,
  ])
  const turnaroundSheetUrl = (turnaroundSheetDraft?.asset || latestTurnaroundAsset)?.url || null
  const turnaroundGenerateDisabledReason = !selectedCharacter
    ? 'Please create or select a character first.'
    : turnaroundGenerating
      ? 'Generation is in progress.'
      : ''
  const isPanelTwoColumnLayout = mode === 'video' && effectiveGenerationIntent === 'panel'
  const promptBarProps = useMemo<React.ComponentProps<typeof PromptBar>>(() => ({
    mode,
    onModeChange: setMode,
    prompt,
    onPromptChange: setPrompt,
    onGenerate: handleGenerate,
    isGenerating: promptGenerating,
    canGenerate: canSubmit,
    buttonLabel: promptButtonLabel,
    buttonIcon: promptButtonIcon,
    inputImage,
    onInputImageChange: setInputImage,
    endFrameImage,
    onEndFrameImageChange: setEndFrameImage,
    settings,
    onSettingsChange: (nextSettings) => setSettings(applyForcedVideoSettings(nextSettings)),
    shouldVideoGenerateWithApi,
    forceApiGenerations,
    effectivePromptPreview: previewComputed.prompt,
    effectivePreviewStatusLabel: previewComputed.statusLabel,
    showEffectivePreview,
    hideGenerateButton: mode === 'turnaround',
    referenceImageUrls,
    onAddReferenceImage: addReferenceImage,
    onRemoveReferenceImage: removeReferenceImage,
    ttsVoices,
    selectedTtsVoiceId,
    onSelectTtsVoiceId: setSelectedTtsVoiceId,
    onRefreshTtsVoices: () => {
      void listVoices().catch((error) => {
        const message = error instanceof Error ? error.message : 'Failed to fetch voices'
        setLocalError(message)
      })
    },
    ttsSettings,
    onTtsSettingsChange: setTtsSettings,
    showTtsAdvanced,
    onToggleTtsAdvanced: () => setShowTtsAdvanced((v) => !v),
  }), [
    mode,
    setMode,
    prompt,
    setPrompt,
    handleGenerate,
    promptGenerating,
    canSubmit,
    promptButtonLabel,
    promptButtonIcon,
    inputImage,
    setInputImage,
    endFrameImage,
    setEndFrameImage,
    settings,
    setSettings,
    applyForcedVideoSettings,
    shouldVideoGenerateWithApi,
    forceApiGenerations,
    previewComputed.prompt,
    previewComputed.statusLabel,
    showEffectivePreview,
    referenceImageUrls,
    addReferenceImage,
    removeReferenceImage,
    ttsVoices,
    selectedTtsVoiceId,
    listVoices,
    ttsSettings,
    showTtsAdvanced,
  ])
  const freeApiKeyBubbleProps = useMemo<React.ComponentProps<typeof FreeApiKeyBubble>>(() => ({
    forceApiGenerations,
    hasVolcApiKey: appSettings.hasVolcApiKey,
    isGenerating,
  }), [forceApiGenerations, appSettings.hasVolcApiKey, isGenerating])
  const mainPanelSectionClassName = isPanelTwoColumnLayout
    ? MAIN_PANEL_CLASS_PANEL
    : MAIN_PANEL_CLASS_DEFAULT
  const panelStudioPanelNode = useMemo(() => (
    <PanelStudioPanel
      selectedPanel={selectedPanel}
      selectedPanelBindingStats={selectedPanelBindingStats}
      selectedPanelId={selectedPanelId}
      onSelectPanelId={setSelectedPanelId}
      storyPanels={storyPanels}
      sceneNameById={sceneNameById}
      onUseAction={applyPanelToPrompt}
      promptSource={panelPromptSource}
      onPromptSourceChange={setPanelPromptSource}
      selectedPanelControls={selectedPanelControls}
      referencedCharacters={referencedCharacters}
      referencedItems={referencedItems}
      referencedLocation={referencedLocation ?? null}
    />
  ), [
    selectedPanel,
    selectedPanelBindingStats,
    selectedPanelId,
    setSelectedPanelId,
    storyPanels,
    sceneNameById,
    applyPanelToPrompt,
    panelPromptSource,
    setPanelPromptSource,
    selectedPanelControls,
    referencedCharacters,
    referencedItems,
    referencedLocation,
  ])
  const mainPanelNode = useMemo(() => (
    <GenerationDockMainPanel
      sectionClassName={mainPanelSectionClassName}
      mode={mode}
      generationIntent={generationIntent}
      hasStoryPanels={hasStoryPanels}
      onSetIntent={setGenerationIntent}
      useProjectProfile={useProjectProfile}
      onUseProjectProfileChange={setUseProjectProfile}
      showEffectivePreview={showEffectivePreview}
      onToggleEffectivePreview={() => setShowEffectivePreview((v) => !v)}
      promptBarProps={promptBarProps}
    />
  ), [
    mainPanelSectionClassName,
    mode,
    generationIntent,
    hasStoryPanels,
    setGenerationIntent,
    useProjectProfile,
    setUseProjectProfile,
    showEffectivePreview,
    setShowEffectivePreview,
    promptBarProps,
  ])
  
  // Close size menu on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (sizeMenuRef.current && !sizeMenuRef.current.contains(e.target as Node)) {
        setShowSizeMenu(false)
      }
      if (binContextMenuRef.current && !binContextMenuRef.current.contains(e.target as Node)) {
        setBinContextMenu(null)
      }
      if (assetBinMenuRef.current && !assetBinMenuRef.current.contains(e.target as Node)) {
        setAssetBinMenu(null)
      }
    }
    if (showSizeMenu || binContextMenu || assetBinMenu) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [showSizeMenu, binContextMenu, assetBinMenu])

  useEffect(() => {
    const panel = promptPanelRef.current
    if (!panel) return
    const updateInset = () => {
      const rect = panel.getBoundingClientRect()
      setContentBottomInset(Math.max(88, Math.ceil(rect.height) + 18))
    }
    updateInset()
    const observer = new ResizeObserver(() => updateInset())
    observer.observe(panel)
    window.addEventListener('resize', updateInset)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', updateInset)
    }
  }, [])

  const panelLinkedAssetIds = useMemo(() => {
    if (!selectedPanel) return new Set<string>()
    const ids = new Set<string>()
    if (selectedPanel.startFrameAssetId) ids.add(selectedPanel.startFrameAssetId)
    for (const id of selectedPanel.generatedAssetIds || []) ids.add(id)
    return ids
  }, [selectedPanel])

  const filteredAssets = useMemo(() => assets.filter((asset) => {
    if (showFavorites && !asset.favorite) return false
    if (selectedBin !== null && (asset.bin || '').trim() !== selectedBin) return false
    if (assetFilter === 'all') return true
    if (assetFilter === 'panel-linked') return panelLinkedAssetIds.has(asset.id)
    return asset.type === assetFilter
  }), [assets, showFavorites, selectedBin, assetFilter, panelLinkedAssetIds])
  const favoriteCount = useMemo(
    () => assets.filter((a) => a.favorite).length,
    [assets],
  )

  useEffect(() => {
    if (!selectedPanelId) return
    const exists = storyPanels.some((panel) => panel.id === selectedPanelId)
    if (!exists) {
      setSelectedPanelId(null)
    }
  }, [selectedPanelId, storyPanels])

  useEffect(() => {
    if (selectedBin !== null && !bins.includes(selectedBin)) {
      setSelectedBin(null)
    }
  }, [bins, selectedBin])

  // Navigation for the asset preview modal
  const selectedIndex = selectedAsset ? filteredAssets.findIndex(a => a.id === selectedAsset.id) : -1
  const canGoPrev = selectedIndex > 0
  const canGoNext = selectedIndex >= 0 && selectedIndex < filteredAssets.length - 1

  const goToPrev = useCallback(() => {
    if (canGoPrev) setSelectedAsset(filteredAssets[selectedIndex - 1])
  }, [canGoPrev, filteredAssets, selectedIndex])

  const goToNext = useCallback(() => {
    if (canGoNext) setSelectedAsset(filteredAssets[selectedIndex + 1])
  }, [canGoNext, filteredAssets, selectedIndex])

  // Keyboard navigation for the preview modal
  useEffect(() => {
    if (!selectedAsset) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); goToPrev() }
      else if (e.key === 'ArrowRight') { e.preventDefault(); goToNext() }
      else if (e.key === 'Escape') setSelectedAsset(null)
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [selectedAsset, goToPrev, goToNext])

  return (
    <div className="h-full relative bg-zinc-950">

      {/* Empty state */}
      {mode !== 'retake' && mode !== 'turnaround' && assets.length === 0 && !isGenerating && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
          <div className="w-24 h-24 rounded-2xl border-2 border-dashed border-zinc-700 flex items-center justify-center mb-4">
            <Sparkles className="h-10 w-10 text-zinc-600" />
          </div>
          <h3 className="text-xl font-semibold text-white mb-2">Start Creating</h3>
          <p className="text-zinc-500 max-w-md">
            Use the prompt bar below to generate images and videos.
            Drag assets into the input box to use them as references.
          </p>
        </div>
      )}

      {/* No favorites empty state */}
      {mode !== 'retake' && mode !== 'turnaround' && showFavorites && filteredAssets.length === 0 && assets.length > 0 && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
          <Heart className="h-12 w-12 text-zinc-700 mb-4" />
          <h3 className="text-lg font-semibold text-white mb-2">No favorites yet</h3>
          <p className="text-zinc-500 text-sm">
            Click the heart icon on any asset to add it to your favorites.
          </p>
        </div>
      )}

      {/* Assets area — full width, no background, above the prompt bar */}
      {mode !== 'retake' && mode !== 'turnaround' && (assets.length > 0 || isGenerating) && (
        <div
          className="absolute inset-x-0 top-0 flex flex-col px-4 pt-4"
          style={{ bottom: `${contentBottomInset}px` }}
        >
          {/* Top bar */}
          <div className="flex items-center justify-between pb-2 gap-2">
            <div className="flex-1 min-w-0 overflow-x-auto">
              <div className="flex items-center gap-1.5 w-max">
                {([
                  { id: 'all', label: 'All' },
                  { id: 'image', label: 'Image' },
                  { id: 'video', label: 'Video' },
                  { id: 'audio', label: 'Audio' },
                  { id: 'panel-linked', label: 'Panel' },
                ] as Array<{ id: AssetFilter; label: string }>).map((option) => (
                  <button
                    key={option.id}
                    onClick={() => setAssetFilter(option.id)}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                      assetFilter === option.id
                        ? 'border-blue-500/60 bg-blue-500/15 text-blue-300'
                        : 'border-zinc-700 text-zinc-400 hover:text-white hover:border-zinc-500'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
                <div className="mx-1 h-5 w-px bg-zinc-800" />
                <button
                  onClick={() => setSelectedBin(null)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                    selectedBin === null
                      ? 'border-blue-500/60 bg-blue-500/15 text-blue-300'
                      : 'border-zinc-700 text-zinc-400 hover:text-white hover:border-zinc-500'
                  }`}
                >
                  All bins
                </button>
                {bins.map((bin) => (
                  <button
                    key={bin}
                    onClick={() => setSelectedBin(bin)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      setBinContextMenu({ bin, x: e.clientX, y: e.clientY })
                    }}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap flex items-center gap-1 ${
                      selectedBin === bin
                        ? 'border-blue-500/60 bg-blue-500/15 text-blue-300'
                        : 'border-zinc-700 text-zinc-400 hover:text-white hover:border-zinc-500'
                    }`}
                  >
                    <Folder className="h-3 w-3" />
                    <span>{bin}</span>
                    <span className="text-[10px] text-zinc-500">{binAssetCount.get(bin) || 0}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
            <button
              onClick={handleCreateBin}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium text-zinc-300 border border-zinc-700 hover:text-white hover:border-zinc-500 hover:bg-zinc-800 transition-colors"
            >
              <FolderPlus className="h-4 w-4" />
              Create Bin
            </button>
            <button
              onClick={() => { void handleImportMedia() }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium text-zinc-300 border border-zinc-700 hover:text-white hover:border-zinc-500 hover:bg-zinc-800 transition-colors"
            >
              <Upload className="h-4 w-4" />
              Import Media
            </button>
            <button
              onClick={() => setShowFavorites(!showFavorites)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                showFavorites
                  ? 'bg-red-500/20 text-red-400 border border-red-500/30'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
              }`}
            >
              <Heart className={`h-4 w-4 ${showFavorites ? 'fill-current' : ''}`} />
              Favorites
              {favoriteCount > 0 && (
                <span className={`text-xs px-1.5 py-0.5 rounded-full ${
                  showFavorites ? 'bg-red-500/30 text-red-300' : 'bg-zinc-800 text-zinc-500'
                }`}>
                  {favoriteCount}
                </span>
              )}
            </button>

            <div ref={sizeMenuRef} className="relative">
              <button
                onClick={() => setShowSizeMenu(!showSizeMenu)}
                className={`p-2 rounded-md transition-colors ${
                  showSizeMenu ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
                }`}
              >
                {gallerySize === 'small' ? <GridSmallIcon className="h-4 w-4" /> :
                 gallerySize === 'medium' ? <GridMediumIcon className="h-4 w-4" /> :
                 <GridLargeIcon className="h-4 w-4" />}
              </button>

              {showSizeMenu && (
                <div className="absolute top-full mt-2 right-0 bg-zinc-800 border border-zinc-700 rounded-md p-2 min-w-[160px] shadow-xl z-50">
                  {([
                    { value: 'small' as GallerySize, label: 'Small', icon: GridSmallIcon },
                    { value: 'medium' as GallerySize, label: 'Medium', icon: GridMediumIcon },
                    { value: 'large' as GallerySize, label: 'Large', icon: GridLargeIcon },
                  ]).map(option => (
                    <button
                      key={option.value}
                      onClick={() => { setGallerySize(option.value); setShowSizeMenu(false) }}
                      className={`w-full flex items-center justify-between px-2 py-2.5 rounded-md transition-colors text-left ${gallerySize === option.value ? 'bg-white/20 hover:bg-white/25' : 'hover:bg-zinc-700'}`}
                    >
                      <div className="flex items-center gap-3">
                        <option.icon className={`h-4 w-4 ${gallerySize === option.value ? 'text-white' : 'text-zinc-500'}`} />
                        <span className={`text-sm ${gallerySize === option.value ? 'text-white font-medium' : 'text-zinc-400'}`}>
                          {option.label}
                        </span>
                      </div>
                      {gallerySize === option.value && (
                        <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
            </div>
          </div>

          {/* Assets grid — fills remaining space, scrollable */}
          <div className="overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable] flex-1">
            <div className={`grid ${gallerySizeClasses[gallerySize]} gap-4`}>
              {(isGenerating || isTtsGenerating) && (
                <div className="relative rounded-xl overflow-hidden bg-zinc-800 aspect-video">
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <div className="relative w-16 h-16 mb-3">
                      <div className="absolute inset-0 rounded-full border-2 border-violet-500/30" />
                      <div className="absolute inset-0 rounded-full border-2 border-violet-500 border-t-transparent animate-spin" />
                      <div className="absolute inset-2 rounded-full bg-zinc-800 flex items-center justify-center">
                        <Sparkles className="h-6 w-6 text-violet-400" />
                      </div>
                    </div>
                    <p className="text-sm text-zinc-400">{(isTtsGenerating ? ttsStatus : statusMessage) || 'Generating...'}</p>
                    {progress > 0 && (
                      <div className="w-32 h-1 bg-zinc-800 rounded-full mt-2 overflow-hidden">
                        <div className="h-full bg-violet-500 transition-all" style={{ width: `${progress}%` }} />
                      </div>
                    )}
                  </div>
                </div>
              )}
              {filteredAssets.map(asset => (
                <AssetCard
                  key={asset.id}
                  asset={asset}
                  referenceName={referenceAssetNameById.get(asset.id)}
                  onDelete={() => handleDelete(asset.id)}
                  onPlay={() => setSelectedAsset(asset)}
                  onDragStart={handleDragStart}
                  onCreateVideo={handleCreateVideo}
                  onRetake={handleRetake}
                  onToggleFavorite={() => currentProjectId && toggleFavorite(currentProjectId, asset.id)}
                  onUseAsReference={handleUseAssetAsReference}
                  onUseAsStartFrame={handleUseAssetAsStartFrame}
                  onContextMenu={(e, targetAsset) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setAssetBinMenu({ assetId: targetAsset.id, x: e.clientX, y: e.clientY })
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {mode === 'retake' && (
        <div
          className="absolute inset-x-0 top-0 px-4 pt-4 pb-4 flex flex-col overflow-hidden"
          style={{ bottom: `${contentBottomInset}px` }}
        >
          <RetakePanel
            initialVideoUrl={retakeInitial.videoUrl}
            initialVideoPath={retakeInitial.videoPath}
            initialDuration={retakeInitial.duration}
            resetKey={retakePanelKey}
            fillHeight
            isProcessing={isRetaking}
            processingStatus={retakeStatus}
            onChange={(data) => setRetakeInput(data)}
          />
        </div>
      )}

      {mode === 'audio-to-video' && (
        <div
          className="absolute inset-x-0 top-0 px-4 pt-4 pb-4 flex flex-col overflow-hidden"
          style={{ bottom: `${contentBottomInset}px` }}
        >
          <div className="mx-auto w-full max-w-[1200px] h-full rounded-xl border border-zinc-800 bg-zinc-900/60 p-6 flex items-center justify-center">
            <div className="text-center space-y-3">
              <Film className="h-8 w-8 text-zinc-500 mx-auto" />
              <div className="text-sm text-zinc-300 font-medium">Audio-to-Video Coming Soon</div>
              <div className="text-xs text-zinc-500 max-w-md">
                This mode is reserved for audio-driven video generation and is intentionally separated from TTS.
              </div>
            </div>
          </div>
        </div>
      )}

      {mode === 'turnaround' && (
        <div
          className="absolute inset-x-0 top-0 px-4 pt-4 pb-4 overflow-hidden"
          style={{ bottom: `${contentBottomInset}px` }}
        >
          <div className="mx-auto max-w-[1420px] h-full flex flex-col gap-2">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-2.5 shrink-0">
              <div className="flex items-center justify-between gap-3">
                <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Turnaround Builder</div>
                <div className="text-[11px] text-zinc-500">
                  {selectedCharacter ? `${turnaroundVersions.length} versions` : 'No character selected'}
                </div>
              </div>

              <div className="mt-2 flex items-center gap-2 overflow-x-auto pb-1 whitespace-nowrap">
                <select
                  value={selectedCharacterId || ''}
                  onChange={(e) => {
                    setSelectedCharacterId(e.target.value || null)
                    setTurnaroundSheetDraft(null)
                    setTurnaroundQuality(null)
                  }}
                  className="min-w-[260px] flex-1 bg-zinc-800 text-zinc-200 text-sm rounded-md px-2 py-2 border border-zinc-700 focus:outline-none focus:border-blue-500"
                >
                  <option value="">Select character</option>
                  {characterEntries.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.name}</option>
                  ))}
                </select>
                <select
                  value={selectedFormId || ''}
                  onChange={(e) => setSelectedFormId(e.target.value || null)}
                  className="shrink-0 min-w-[150px] bg-zinc-800 text-zinc-200 text-sm rounded-md px-2 py-2 border border-zinc-700 focus:outline-none focus:border-blue-500"
                  aria-label="Turnaround form"
                  disabled={!selectedCharacter}
                >
                  <option value="" disabled>
                    Select form
                  </option>
                  {(selectedCharacterForms || []).map((form) => (
                    <option key={form.id} value={form.id}>
                      {form.name}
                    </option>
                  ))}
                </select>
                <select
                  value={turnaroundStyle}
                  onChange={(e) => setTurnaroundStyle(e.target.value as TurnaroundStylePreset)}
                  className="shrink-0 min-w-[120px] bg-zinc-800 text-zinc-200 text-sm rounded-md px-2 py-2 border border-zinc-700 focus:outline-none focus:border-blue-500"
                  aria-label="Turnaround style"
                >
                  {turnaroundStyleRules.map((styleRule) => (
                    <option key={styleRule.id} value={styleRule.id}>
                      {resolveTurnaroundStyleDisplay(styleRule.id, turnaroundStyleRules)}
                    </option>
                  ))}
                </select>
                <select
                  value={turnaroundBackground}
                  onChange={(e) => setTurnaroundBackground(e.target.value as TurnaroundBackgroundPreset)}
                  className="shrink-0 min-w-[120px] bg-zinc-800 text-zinc-200 text-sm rounded-md px-2 py-2 border border-zinc-700 focus:outline-none focus:border-blue-500"
                  aria-label="Turnaround background"
                >
                  <option value="neutral-gray">中性灰</option>
                  <option value="solid-white">纯白</option>
                  <option value="studio-gradient">影棚渐变</option>
                </select>
                <select
                  value={settings.imageResolution}
                  onChange={(e) => setSettings((prev) => ({ ...prev, imageResolution: e.target.value }))}
                  className="shrink-0 min-w-[108px] bg-zinc-800 text-zinc-200 text-sm rounded-md px-2 py-2 border border-zinc-700 focus:outline-none focus:border-blue-500"
                  aria-label="Turnaround resolution"
                >
                  <option value="1080p">1080p</option>
                  <option value="1440p">1440p</option>
                  <option value="2048p">2048p</option>
                </select>
                <select
                  value={settings.aspectRatio}
                  onChange={(e) => setSettings((prev) => ({ ...prev, aspectRatio: e.target.value }))}
                  className="shrink-0 min-w-[92px] bg-zinc-800 text-zinc-200 text-sm rounded-md px-2 py-2 border border-zinc-700 focus:outline-none focus:border-blue-500"
                  aria-label="Turnaround aspect ratio"
                >
                  <option value="3:4">3:4</option>
                  <option value="1:1">1:1</option>
                  <option value="4:3">4:3</option>
                  <option value="16:9">16:9</option>
                  <option value="9:16">9:16</option>
                  <option value="21:9">21:9</option>
                </select>
                <button
                  onClick={handleGenerateTurnaroundAll}
                  disabled={!selectedCharacter || turnaroundGenerating}
                  title={turnaroundGenerateDisabledReason || undefined}
                  className={`shrink-0 px-3 py-2 rounded-md text-xs font-medium transition-colors ${
                    selectedCharacter && !turnaroundGenerating
                      ? 'bg-blue-600 text-white hover:bg-blue-500'
                      : 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
                  }`}
                >
                  {turnaroundGenerating ? 'Generating...' : '生成设定板'}
                </button>
                {turnaroundQuality && (
                  <div className={`shrink-0 px-2 py-1 rounded text-[11px] border ${
                    turnaroundQuality.passed
                      ? 'border-emerald-700 bg-emerald-900/20 text-emerald-300'
                      : 'border-yellow-700 bg-yellow-900/20 text-yellow-200'
                  }`}>
                    {turnaroundQuality.passed ? 'Quality passed' : 'Needs review'}
                  </div>
                )}
                {characterEntries.length === 0 && (
                  <div className="shrink-0 px-2 py-1 rounded text-[11px] border border-amber-700/60 bg-amber-900/20 text-amber-300/90">
                    No characters yet. Create one in Character Library.
                  </div>
                )}
              </div>
            </div>

            <div className="grid flex-1 min-h-0 gap-2 xl:grid-cols-[minmax(0,1fr)_320px]">
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-2 flex flex-col min-h-0">
                <div className="text-sm font-medium text-zinc-200 uppercase mb-1.5">Character Sheet</div>
                <div className="rounded-lg bg-zinc-950 border border-zinc-800 overflow-hidden flex items-center justify-center flex-1 min-h-0">
                  {turnaroundSheetUrl ? (
                    <CharacterSheetImage
                      url={turnaroundSheetUrl}
                      name={selectedCharacter?.name
                        ? `${selectedCharacter.name}${selectedForm ? ` · ${selectedForm.name}` : ''}`
                        : 'Character'}
                      onClick={() => setShowTurnaroundSheetFullscreen(true)}
                      fitContainer
                      className="h-full cursor-zoom-in"
                    />
                  ) : (
                    <div className="text-center px-4">
                      <div className="text-xs text-zinc-500 mb-2">No character sheet yet</div>
                      <button
                        onClick={() => { void handleGenerateTurnaroundAll() }}
                        disabled={!selectedCharacter || turnaroundGenerating}
                        title={turnaroundGenerateDisabledReason || undefined}
                        className={`px-3 py-1.5 rounded text-xs border transition-colors ${
                          selectedCharacter && !turnaroundGenerating
                            ? 'border-zinc-600 text-zinc-300 hover:text-white hover:border-zinc-400'
                            : 'border-zinc-800 text-zinc-600 cursor-not-allowed'
                        }`}
                      >
                        Generate now
                      </button>
                    </div>
                  )}
                </div>
                <div className="mt-1 text-[10px] text-zinc-500">
                  {latestTurnaroundAsset ? 'Saved latest' : turnaroundSheetDraft ? 'Generated' : 'Not generated'}
                  {turnaroundSheetUrl ? ' · Click image to fullscreen' : ''}
                </div>
              </div>

              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-2 flex flex-col min-h-0">
                <button
                  onClick={() => setShowTurnaroundHistory((prev) => !prev)}
                  className="w-full flex items-center justify-between text-xs text-zinc-300 hover:text-white transition-colors"
                >
                  <span>Version history ({turnaroundVersions.length})</span>
                  <ChevronUp className={`h-3 w-3 transition-transform ${showTurnaroundHistory ? '' : 'rotate-180'}`} />
                </button>
                {showTurnaroundHistory && turnaroundVersions.length > 0 && (
                  <div className="space-y-1 pt-1.5 overflow-y-auto pr-0.5 min-h-0">
                    {turnaroundVersions.map((version) => (
                      <div key={version.id} className="rounded border border-zinc-800 bg-zinc-950/60 px-2 py-1.5">
                        <div className="text-zinc-200 text-xs truncate">
                          {new Date(version.createdAt).toLocaleString()}
                        </div>
                        <div className="text-[10px] text-zinc-500 mt-0.5">
                          {version.stylePreset} · {version.backgroundPreset} · {version.qualityStatus}
                        </div>
                        <div className="mt-1.5 flex gap-1">
                          <button
                            onClick={() => handleLoadTurnaroundVersion(version)}
                            className="px-2 py-0.5 rounded border border-zinc-700 text-[10px] text-zinc-300 hover:text-white hover:border-zinc-500 transition-colors"
                          >
                            Load
                          </button>
                          <button
                            onClick={() => handleDeleteTurnaroundVersion(version.id)}
                            className="px-2 py-0.5 rounded border border-zinc-700 text-[10px] text-zinc-300 hover:text-red-300 hover:border-red-500/60 transition-colors"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                {showTurnaroundHistory && turnaroundVersions.length === 0 && (
                  <div className="mt-2 text-xs text-zinc-500">No versions yet.</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {mode === 'turnaround' && showTurnaroundSheetFullscreen && turnaroundSheetUrl && (
        <div 
          className="fixed inset-0 z-[100] bg-black/95 flex items-center justify-center p-4 md:p-8 backdrop-blur-sm cursor-zoom-out"
          onClick={() => setShowTurnaroundSheetFullscreen(false)}
        >
          <div
            className="relative w-full h-full max-w-[95vw] max-h-[95vh] rounded-xl border border-zinc-700 bg-zinc-950 overflow-hidden flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setShowTurnaroundSheetFullscreen(false)}
              className="absolute top-3 right-3 z-10 p-1.5 rounded-md bg-black/60 text-zinc-200 hover:text-white hover:bg-black/80 transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
            <CharacterSheetImage
              url={turnaroundSheetUrl}
              name={selectedCharacter?.name
                ? `${selectedCharacter.name}${selectedForm ? ` · ${selectedForm.name}` : ''}`
                : 'Character'}
              fitContainer
              className="w-full h-full"
            />
          </div>
        </div>
      )}

      {/* Bottom dock — responsive, width-aware two-column shell */}
      <div ref={promptPanelRef} className="absolute inset-x-0 bottom-3 px-4">
        <BottomDockLayout
          isPanelTwoColumnLayout={isPanelTwoColumnLayout}
          freeApiKeyBubbleProps={freeApiKeyBubbleProps}
          panelStudioPanel={isPanelTwoColumnLayout ? panelStudioPanelNode : null}
          mainPanel={mainPanelNode}
        />
      </div>
      
      {/* Asset preview modal */}
      {selectedAsset && (
        <div 
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center"
          onClick={() => setSelectedAsset(null)}
        >
          {/* Previous button */}
          <button
            onClick={(e) => { e.stopPropagation(); goToPrev() }}
            disabled={!canGoPrev}
            className={`absolute left-4 top-1/2 -translate-y-1/2 z-10 p-3 rounded-full backdrop-blur-md transition-all ${
              canGoPrev
                ? 'bg-white/10 text-white hover:bg-white/20 cursor-pointer'
                : 'bg-white/5 text-zinc-600 cursor-default'
            }`}
          >
            <ChevronLeft className="h-6 w-6" />
          </button>

          {/* Next button */}
          <button
            onClick={(e) => { e.stopPropagation(); goToNext() }}
            disabled={!canGoNext}
            className={`absolute right-4 top-1/2 -translate-y-1/2 z-10 p-3 rounded-full backdrop-blur-md transition-all ${
              canGoNext
                ? 'bg-white/10 text-white hover:bg-white/20 cursor-pointer'
                : 'bg-white/5 text-zinc-600 cursor-default'
            }`}
          >
            <ChevronRight className="h-6 w-6" />
          </button>

          {/* Content area */}
          <div className="relative max-w-5xl w-full max-h-full px-20 py-8" onClick={e => e.stopPropagation()}>
            {/* Top bar: counter + close */}
            <div className="flex items-center justify-between mb-4">
              <span className="text-sm text-zinc-500 font-medium">
                {selectedIndex + 1} / {filteredAssets.length}
              </span>
              <button
                onClick={() => setSelectedAsset(null)}
                className="p-2 rounded-md text-zinc-400 hover:text-white transition-colors"
              >
                <X className="h-6 w-6" />
              </button>
            </div>

            {selectedAsset.type === 'video' ? (
              <video
                key={selectedAsset.id}
                src={selectedAsset.url}
                controls
                autoPlay
                className="w-full rounded-xl object-contain max-h-[75vh]"
              />
            ) : selectedAsset.type === 'audio' ? (
              <div className="mx-auto flex w-full max-w-3xl flex-col items-center rounded-xl border border-zinc-800 bg-zinc-900/70 px-6 py-8">
                <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-sm text-emerald-300">
                  <Music className="h-4 w-4" />
                  Audio Preview
                </div>
                <audio
                  key={selectedAsset.id}
                  src={selectedAsset.url}
                  controls
                  autoPlay
                  className="w-full"
                />
              </div>
            ) : (
              <img
                key={selectedAsset.id}
                src={selectedAsset.url}
                alt=""
                className="w-full rounded-xl object-contain max-h-[75vh]"
              />
            )}
            <div className="mt-4 text-center">
              <div className="inline-flex items-start gap-2 max-w-full">
                <p className="text-zinc-300">{selectedAsset.prompt}</p>
                {selectedAsset.prompt && (
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(selectedAsset.prompt)
                      setCopiedPrompt(true)
                      setTimeout(() => setCopiedPrompt(false), 2000)
                    }}
                    className="shrink-0 p-1 rounded hover:bg-zinc-700 text-zinc-400 hover:text-zinc-200 transition-colors"
                    title="Copy prompt"
                  >
                    {copiedPrompt ? <Check className="w-4 h-4 text-green-400" /> : <Copy className="w-4 h-4" />}
                  </button>
                )}
              </div>
              <p className="text-zinc-500 text-sm mt-1">
                {selectedAsset.resolution || (selectedAsset.type === 'audio' ? 'Audio' : 'Image')} • {selectedAsset.duration ? `${selectedAsset.duration}s` : selectedAsset.type === 'audio' ? 'Audio' : 'Image'}
              </p>
              <div className="mt-3 inline-flex items-center gap-2">
                <span className="text-xs text-zinc-500">Bin</span>
                <select
                  value={selectedAsset.bin || ''}
                  onChange={(e) => {
                    const value = e.target.value.trim()
                    const ok = applyAssetBin(selectedAsset.id, value || null)
                    if (!ok) {
                      notifyGlobal('error', 'Failed to update bin: no active project.')
                      return
                    }
                    if (value) setCreatedBins((prev) => prev.includes(value) ? prev : [...prev, value])
                    notifyGlobal('success', value ? `Moved to bin "${value}".` : 'Removed from bin.')
                  }}
                  className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-200 outline-none focus:border-blue-500"
                >
                  <option value="">No bin</option>
                  {bins.map((bin) => (
                    <option key={bin} value={bin}>{bin}</option>
                  ))}
                </select>
                <button
                  onClick={() => {
                    const raw = window.prompt('New bin name:')
                    const next = raw?.trim()
                    if (!next) return
                    const ok = applyAssetBin(selectedAsset.id, next)
                    if (!ok) {
                      notifyGlobal('error', 'Failed to update bin: no active project.')
                      return
                    }
                    setCreatedBins((prev) => prev.includes(next) ? prev : [...prev, next])
                    notifyGlobal('success', `Moved to bin "${next}".`)
                  }}
                  className="rounded-md border border-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:text-white hover:border-zinc-500"
                >
                  New bin
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {binContextMenu && (
        <div
          ref={binContextMenuRef}
          className="fixed bg-zinc-800 border border-zinc-700 rounded-xl shadow-2xl py-1.5 z-[60] min-w-[160px] text-xs"
          style={{ left: binContextMenu.x, top: binContextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => {
              handleRenameBin(binContextMenu.bin)
              setBinContextMenu(null)
            }}
            className="w-full text-left px-3 py-1.5 text-zinc-300 hover:bg-zinc-700 flex items-center gap-3"
          >
            <Pencil className="h-3.5 w-3.5 text-zinc-500" />
            <span>Rename Bin</span>
          </button>
          <button
            onClick={() => {
              handleDeleteBin(binContextMenu.bin)
              setBinContextMenu(null)
            }}
            className="w-full text-left px-3 py-1.5 text-red-400 hover:bg-zinc-700 flex items-center gap-3"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Delete Bin</span>
          </button>
        </div>
      )}

      {assetBinMenu && (() => {
        const menuAsset = assets.find((a) => a.id === assetBinMenu.assetId)
        if (!menuAsset) return null
        return (
          <div
            ref={assetBinMenuRef}
            className="fixed bg-zinc-800 border border-zinc-700 rounded-xl shadow-2xl py-1.5 z-[60] min-w-[210px] text-xs"
            style={{ left: assetBinMenu.x, top: assetBinMenu.y }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-3 py-1 text-[10px] uppercase tracking-wide text-zinc-500">Move to bin</div>
            {bins.map((bin) => (
              <button
                key={bin}
                onClick={() => {
                  const ok = applyAssetBin(menuAsset.id, bin)
                  if (!ok) notifyGlobal('error', 'Failed to update bin: no active project.')
                  else notifyGlobal('success', `Moved to bin "${bin}".`)
                  setAssetBinMenu(null)
                }}
                className={`w-full text-left px-3 py-1.5 hover:bg-zinc-700 flex items-center justify-between ${
                  (menuAsset.bin || '').trim() === bin ? 'text-blue-300' : 'text-zinc-300'
                }`}
              >
                <span>{bin}</span>
                {(menuAsset.bin || '').trim() === bin && <Check className="h-3.5 w-3.5" />}
              </button>
            ))}
            <button
              onClick={() => {
                const raw = window.prompt('New bin name:')
                const next = raw?.trim()
                if (!next) return
                const ok = applyAssetBin(menuAsset.id, next)
                if (!ok) {
                  notifyGlobal('error', 'Failed to update bin: no active project.')
                  return
                }
                setCreatedBins((prev) => prev.includes(next) ? prev : [...prev, next])
                notifyGlobal('success', `Moved to bin "${next}".`)
                setAssetBinMenu(null)
              }}
              className="w-full text-left px-3 py-1.5 text-zinc-300 hover:bg-zinc-700 border-t border-zinc-700 mt-1"
            >
              New bin...
            </button>
            <button
              onClick={() => {
                const ok = applyAssetBin(menuAsset.id, null)
                if (!ok) notifyGlobal('error', 'Failed to update bin: no active project.')
                else notifyGlobal('success', 'Removed from bin.')
                setAssetBinMenu(null)
              }}
              className="w-full text-left px-3 py-1.5 text-zinc-300 hover:bg-zinc-700"
            >
              Remove from bin
            </button>
          </div>
        )
      })()}

      {(error || localError) && (
        <GenerationErrorDialog
          error={(error || localError)!}
          onCancelCurrent={error ? cancel : undefined}
          onDismiss={() => { if (error) reset(); if (localError) { setLocalError(null); resetRetake() } }}
        />
      )}
    </div>
  )
}
