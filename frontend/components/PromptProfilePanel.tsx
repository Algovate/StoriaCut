import type { ReactNode } from 'react'
import type { PromptProfile } from '../types/project'
import type { PromptProfileBlockField, PromptProfileBlockName } from '../lib/prompt-profile'

export interface PromptProfilePanelProps {
  profile: PromptProfile
  open: boolean
  onOpenChange: (open: boolean) => void
  editorMode: 'simple' | 'advanced'
  onEditorModeChange: (mode: 'simple' | 'advanced') => void
  disableForRun: boolean
  onDisableForRunChange: (v: boolean) => void
  onPatchProfile: (patch: Partial<PromptProfile>) => void
  onPatchProfileBlock: (
    block: PromptProfileBlockName,
    key: PromptProfileBlockField,
    value: string,
  ) => void
  effectivePromptPreview: string
  effectiveNegativePreview?: string
  previewReason?: string | null
  disabled?: boolean
  extraToggles?: ReactNode
  className?: string
  showDisableForRunToggle?: boolean
}

export function PromptProfilePanel({
  profile,
  open,
  onOpenChange,
  editorMode,
  onEditorModeChange,
  disableForRun,
  onDisableForRunChange,
  onPatchProfile,
  onPatchProfileBlock,
  effectivePromptPreview,
  effectiveNegativePreview,
  previewReason,
  disabled = false,
  extraToggles,
  className = '',
  showDisableForRunToggle = true,
}: PromptProfilePanelProps) {
  return (
    <div className={`mt-2 rounded-xl border bg-zinc-900/60 p-2.5 text-xs ${
      disabled ? 'border-zinc-900 opacity-70' : 'border-zinc-800'
    } ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <button
          onClick={() => !disabled && onOpenChange(!open)}
          className={`transition-colors ${disabled ? 'text-zinc-600 cursor-not-allowed' : 'text-zinc-300 hover:text-white'}`}
          disabled={disabled}
        >
          Prompt Profile Settings {profile.enabled ? '(enabled)' : '(disabled)'}
        </button>
        {showDisableForRunToggle && (
          <label className="inline-flex items-center gap-1.5 text-zinc-400">
            <input
              type="checkbox"
              checked={disableForRun}
              onChange={(e) => onDisableForRunChange(e.target.checked)}
              disabled={disabled}
              className="rounded border-zinc-700 bg-zinc-950 disabled:opacity-40"
            />
            Disable for this run
          </label>
        )}
      </div>

      {!open && (
        <div className="mt-1.5 text-[11px] text-zinc-500">
          Open settings to edit project-level prompt profile.
        </div>
      )}

      {open && !disabled && (
        <div className="mt-3 rounded-lg border border-zinc-800 bg-zinc-950/50 p-3 space-y-3">
          <div className="text-[11px] text-zinc-500">
            Effective prompt preview: {effectivePromptPreview || '(empty)'}
          </div>
          {effectiveNegativePreview && (
            <div className="text-[11px] text-zinc-500">
              Effective negative: {effectiveNegativePreview}
            </div>
          )}
          {previewReason && (
            <div className="text-[11px] text-amber-400/80">
              {previewReason}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            {extraToggles}
            <label className="text-zinc-400">
              <input
                type="checkbox"
                checked={profile.enabled}
                onChange={(e) => onPatchProfile({ enabled: e.target.checked })}
                className="mr-1.5 rounded border-zinc-700 bg-zinc-950"
              />
              Enable profile
            </label>
            <div className="inline-flex rounded-md border border-zinc-700 overflow-hidden">
              <button
                onClick={() => onEditorModeChange('simple')}
                className={`px-2 py-1 ${editorMode === 'simple' ? 'bg-blue-600 text-white' : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'}`}
              >
                Simple
              </button>
              <button
                onClick={() => onEditorModeChange('advanced')}
                className={`px-2 py-1 ${editorMode === 'advanced' ? 'bg-blue-600 text-white' : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800'}`}
              >
                Advanced
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            <textarea
              value={profile.base.positivePrefix || ''}
              onChange={(e) => onPatchProfileBlock('base', 'positivePrefix', e.target.value)}
              placeholder="Base positive prefix"
              className="rounded border border-zinc-700 bg-zinc-950 p-2 text-zinc-200 h-20"
            />
            <textarea
              value={profile.base.positiveSuffix || ''}
              onChange={(e) => onPatchProfileBlock('base', 'positiveSuffix', e.target.value)}
              placeholder="Base positive suffix"
              className="rounded border border-zinc-700 bg-zinc-950 p-2 text-zinc-200 h-20"
            />
            <textarea
              value={profile.base.negativePrompt || ''}
              onChange={(e) => onPatchProfileBlock('base', 'negativePrompt', e.target.value)}
              placeholder="Base negative prompt (comma separated)"
              className="rounded border border-zinc-700 bg-zinc-950 p-2 text-zinc-200 h-20 md:col-span-2"
            />
          </div>

          {editorMode === 'advanced' && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <label className="text-zinc-400">
                  Mode
                  <select
                    value={profile.mode}
                    onChange={(e) => onPatchProfile({ mode: e.target.value === 'replace' ? 'replace' : 'append' })}
                    className="ml-2 rounded border border-zinc-700 bg-zinc-950 px-1.5 py-0.5 text-zinc-200"
                  >
                    <option value="append">append</option>
                    <option value="replace">replace</option>
                  </select>
                </label>
                <div className="flex flex-wrap gap-3 text-zinc-400">
                  <span className="text-zinc-500">Apply to</span>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={profile.applyTo.image}
                      onChange={(e) => onPatchProfile({ applyTo: { ...profile.applyTo, image: e.target.checked } })}
                      className="rounded border-zinc-700 bg-zinc-950"
                    />
                    image
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={profile.applyTo.video}
                      onChange={(e) => onPatchProfile({ applyTo: { ...profile.applyTo, video: e.target.checked } })}
                      className="rounded border-zinc-700 bg-zinc-950"
                    />
                    video
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={profile.applyTo.turnaround}
                      onChange={(e) => onPatchProfile({ applyTo: { ...profile.applyTo, turnaround: e.target.checked } })}
                      className="rounded border-zinc-700 bg-zinc-950"
                    />
                    turnaround
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <textarea
                  value={profile.imageOverride?.positiveSuffix || ''}
                  onChange={(e) => onPatchProfileBlock('imageOverride', 'positiveSuffix', e.target.value)}
                  placeholder="Image override positive suffix"
                  className="rounded border border-zinc-700 bg-zinc-950 p-2 text-zinc-200 h-20"
                />
                <textarea
                  value={profile.videoOverride?.positiveSuffix || ''}
                  onChange={(e) => onPatchProfileBlock('videoOverride', 'positiveSuffix', e.target.value)}
                  placeholder="Video override positive suffix"
                  className="rounded border border-zinc-700 bg-zinc-950 p-2 text-zinc-200 h-20"
                />
                <textarea
                  value={profile.turnaroundOverride?.positiveSuffix || ''}
                  onChange={(e) => onPatchProfileBlock('turnaroundOverride', 'positiveSuffix', e.target.value)}
                  placeholder="Turnaround override positive suffix"
                  className="rounded border border-zinc-700 bg-zinc-950 p-2 text-zinc-200 h-20"
                />
                <textarea
                  value={profile.videoOverride?.negativePrompt || ''}
                  onChange={(e) => onPatchProfileBlock('videoOverride', 'negativePrompt', e.target.value)}
                  placeholder="Video override negative prompt"
                  className="rounded border border-zinc-700 bg-zinc-950 p-2 text-zinc-200 h-20"
                />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}
