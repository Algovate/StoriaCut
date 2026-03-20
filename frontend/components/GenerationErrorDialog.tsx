import { useState } from 'react'
import { AlertCircle, ChevronDown, ChevronRight, X } from 'lucide-react'

interface GenerationErrorDialogProps {
  error: string
  onDismiss: () => void
  onCancelCurrent?: () => Promise<void> | void
}

type ErrorRule = {
  match: (raw: string, lower: string) => boolean
  message: string | ((raw: string) => string)
}

function normalizeErrorText(error: string): string {
  const trimmed = error.trim()
  if (!trimmed.startsWith('{')) return trimmed
  try {
    const parsed = JSON.parse(trimmed) as { error?: unknown }
    if (typeof parsed.error === 'string') return parsed.error
  } catch {
    // Keep original error if JSON parsing fails.
  }
  return trimmed
}

function isBusyError(raw: string): boolean {
  const lower = raw.toLowerCase()
  return lower.includes('409') || lower.includes('generation already in progress')
}

const ERROR_RULES: ErrorRule[] = [
  {
    match: (raw) => isBusyError(raw),
    message: 'Generation is already running. Wait or cancel the current job.',
  },
  {
    match: (_raw, lower) => lower.includes('yunwu_api_key_required'),
    message: 'Yunwu API key is missing. Add the key in settings and try again.',
  },
  {
    match: (raw, lower) => raw.includes('提示词敏感') || lower.includes('sensitive'),
    message: 'Prompt was rejected by provider safety checks. Rewrite the prompt and try again.',
  },
  {
    match: (_raw, lower) => lower.includes('relay.group_upstream_saturated') || lower.includes('upstream_saturated'),
    message: 'Yunwu is currently overloaded. Wait a moment and retry, or switch to Seedance-Pro.',
  },
  {
    match: (_raw, lower) => lower.includes('yunwu task failed') && (lower.includes('超时') || lower.includes('timeout')),
    message: 'Cloud generation timed out. Increase Yunwu task timeout in Settings > API Keys, then retry.',
  },
  {
    match: (_raw, lower) => lower.includes('video_multi_reference_required'),
    message: 'Multi-reference mode requires at least one reference image.',
  },
  {
    match: (_raw, lower) => lower.includes('cuda') || lower.includes('out of memory') || lower.includes('oom'),
    message: 'The GPU ran out of memory. Try a lower resolution or shorter duration.',
  },
  {
    match: (_raw, lower) => lower.includes('model') && (lower.includes('not found') || lower.includes('load')),
    message: 'The AI model failed to load. Please check your setup and try again.',
  },
  {
    match: (_raw, lower) => lower.includes('fetch') || lower.includes('network') || lower.includes('econnrefused'),
    message: 'Could not connect to the generation server. Make sure the backend is running.',
  },
  {
    match: (_raw, lower) => lower.includes('input image') || lower.includes('canvas') || lower.includes('cors'),
    message: 'Failed to prepare the input image. The file may be corrupted or inaccessible.',
  },
  {
    match: (_raw, lower) => lower.includes('could not auto-generate') || lower.includes('send to genspace'),
    message: (raw) => raw,
  },
]

function getHumanMessage(error: string): string {
  const normalized = normalizeErrorText(error)
  const lower = normalized.toLowerCase()
  for (const rule of ERROR_RULES) {
    if (!rule.match(normalized, lower)) continue
    return typeof rule.message === 'function' ? rule.message(normalized) : rule.message
  }
  return 'Something went wrong during generation. Please try again.'
}

export function GenerationErrorDialog({ error, onDismiss, onCancelCurrent }: GenerationErrorDialogProps) {
  const [detailsExpanded, setDetailsExpanded] = useState(false)
  const [isCancelling, setIsCancelling] = useState(false)
  const canCancelCurrent = isBusyError(error) && typeof onCancelCurrent === 'function'

  const handleCancelCurrent = async () => {
    if (!onCancelCurrent || isCancelling) return
    try {
      setIsCancelling(true)
      await onCancelCurrent()
      onDismiss()
    } finally {
      setIsCancelling(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
      <div className="bg-zinc-900 border border-zinc-700 rounded-xl shadow-2xl w-[480px] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800">
          <div className="flex items-center gap-3">
            <AlertCircle className="h-5 w-5 text-red-400" />
            <h2 className="text-base font-semibold text-zinc-100">Generation Failed</h2>
          </div>
          <button
            onClick={onDismiss}
            className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-500 hover:text-zinc-300 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-6 py-5">
          <p className="text-sm text-zinc-300 leading-relaxed">
            {getHumanMessage(error)}
          </p>

          {/* Expandable technical details */}
          <div className="mt-4">
            <button
              onClick={() => setDetailsExpanded(!detailsExpanded)}
              className="flex items-center gap-2 text-xs font-semibold text-zinc-400 uppercase tracking-wider hover:text-zinc-300"
            >
              {detailsExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              Technical Details
            </button>
            {detailsExpanded && (
              <pre className="mt-2 bg-zinc-800/50 rounded-lg p-3 text-[11px] text-zinc-400 whitespace-pre-wrap break-words max-h-40 overflow-auto">
                {error}
              </pre>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-zinc-800 flex justify-end gap-2">
          {canCancelCurrent && (
            <button
              onClick={() => { void handleCancelCurrent() }}
              disabled={isCancelling}
              className={`px-4 py-2 text-sm font-medium rounded-lg transition-colors ${
                isCancelling
                  ? 'bg-zinc-700 text-zinc-400 cursor-not-allowed'
                  : 'bg-zinc-700 text-zinc-100 hover:bg-zinc-600'
              }`}
            >
              {isCancelling ? 'Cancelling...' : 'Cancel Current Job'}
            </button>
          )}
          <button
            onClick={onDismiss}
            className="px-4 py-2 bg-zinc-100 text-zinc-900 text-sm font-medium rounded-lg hover:bg-white transition-colors"
          >
            Try Again
          </button>
        </div>
      </div>
    </div>
  )
}
