import { useState } from 'react'
import { CheckCircle2, CircleDot, Sparkles, Wand2 } from 'lucide-react'
import { useProjects } from '../contexts/ProjectContext'
import { PromptProfilePanel } from '../components/PromptProfilePanel'
import { useProjectPromptProfileEditor } from '../hooks/use-project-prompt-profile-editor'
import {
  DEFAULT_TURNAROUND_PROMPT_TEMPLATE,
} from '../lib/turnaround-template'

export function ProjectSettings() {
  const { currentProjectId, currentProject, updateProjectPromptProfile } = useProjects()
  const {
    promptProfile,
    patchPromptProfile,
    patchPromptProfileBlock,
  } = useProjectPromptProfileEditor({
    currentProjectId,
    promptProfile: currentProject?.promptProfile,
    updateProjectPromptProfile,
  })
  const [open, setOpen] = useState(true)
  const [editorMode, setEditorMode] = useState<'simple' | 'advanced'>('advanced')

  const patchTurnaroundTemplate = (
    field: 'center' | 'topLeft' | 'bottomLeft' | 'right',
    value: string,
  ) => {
    patchPromptProfile({
      turnaroundTemplate: {
        ...promptProfile.turnaroundTemplate,
        [field]: value,
      },
    })
  }

  return (
    <div className="h-full overflow-y-auto bg-zinc-950 p-4 md:p-6">
      <div className="mx-auto w-full max-w-[1320px] space-y-4">
        <section className="relative overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-900/80 p-5 md:p-6">
          <div className="pointer-events-none absolute inset-0 opacity-70" style={{ background: 'radial-gradient(880px 220px at 80% -10%, rgba(37,99,235,0.28), transparent 62%)' }} />
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="text-[11px] uppercase tracking-[0.2em] text-zinc-500">Project Settings</div>
              <h1 className="mt-1 text-xl font-semibold text-zinc-100">Prompt Profile</h1>
              <p className="mt-1 text-sm text-zinc-400">
                Central rules used by Gen Space and Video Editor gap generation.
              </p>
            </div>
            <div className="rounded-2xl border border-zinc-700 bg-zinc-950/70 px-3.5 py-3 text-xs min-w-[280px]">
              <div className="flex items-center gap-2 text-zinc-200">
                <Wand2 className="h-4 w-4 text-blue-300" />
                <span className="truncate">{currentProject?.name || 'Current project'}</span>
              </div>
              <div className="mt-2 flex items-center gap-2 text-zinc-400">
                {promptProfile.enabled ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <CircleDot className="h-3.5 w-3.5 text-zinc-500" />
                )}
                <span>{promptProfile.enabled ? 'Profile enabled' : 'Profile disabled'}</span>
              </div>
            </div>
          </div>
        </section>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[280px_minmax(0,1fr)]">
          <aside className="space-y-4">
            <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
              <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Status</div>
              <div className="mt-2 text-sm text-zinc-200">
                Mode: <span className="text-zinc-100 font-medium">{promptProfile.mode}</span>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {(['image', 'video', 'turnaround'] as const).map((target) => (
                  <span
                    key={target}
                    className={`rounded-full border px-2 py-0.5 text-[11px] ${
                      promptProfile.applyTo[target]
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : 'border-zinc-700 bg-zinc-900 text-zinc-500'
                    }`}
                  >
                    {target}
                  </span>
                ))}
              </div>
            </section>

            <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.16em] text-zinc-500">
                <Sparkles className="h-3.5 w-3.5" />
                UX Notes
              </div>
              <ul className="mt-2 space-y-1.5 text-xs text-zinc-400">
                <li>Use `Simple` for base prompt tone.</li>
                <li>Use `Advanced` for target-specific overrides.</li>
                <li>Disable unused targets via `Apply to`.</li>
              </ul>
            </section>
          </aside>

          <section className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Profile Rules</div>
                <div className="mt-1 text-sm text-zinc-300">Edit reusable prompt composition rules.</div>
              </div>
            </div>
            <PromptProfilePanel
              profile={promptProfile}
              open={open}
              onOpenChange={setOpen}
              editorMode={editorMode}
              onEditorModeChange={setEditorMode}
              disableForRun={false}
              onDisableForRunChange={() => {}}
              onPatchProfile={patchPromptProfile}
              onPatchProfileBlock={patchPromptProfileBlock}
              effectivePromptPreview=""
              effectiveNegativePreview=""
              previewReason={null}
              showDisableForRunToggle={false}
              className="mt-0 border-transparent bg-transparent p-0"
            />

            <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-950/50 p-3">
              <div className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Turnaround Prompt Template</div>
              <div className="mt-1 text-xs text-zinc-400">
                Project-level layout instructions for character sheet generation.
              </div>
              <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
                <label className="text-xs text-zinc-400">
                  Center
                  <textarea
                    value={promptProfile.turnaroundTemplate.center}
                    onChange={(e) => patchTurnaroundTemplate('center', e.target.value)}
                    className="mt-1 h-20 w-full rounded border border-zinc-700 bg-zinc-950 p-2 text-zinc-200"
                  />
                </label>
                <label className="text-xs text-zinc-400">
                  Top-left
                  <textarea
                    value={promptProfile.turnaroundTemplate.topLeft}
                    onChange={(e) => patchTurnaroundTemplate('topLeft', e.target.value)}
                    className="mt-1 h-20 w-full rounded border border-zinc-700 bg-zinc-950 p-2 text-zinc-200"
                  />
                </label>
                <label className="text-xs text-zinc-400">
                  Bottom-left
                  <textarea
                    value={promptProfile.turnaroundTemplate.bottomLeft}
                    onChange={(e) => patchTurnaroundTemplate('bottomLeft', e.target.value)}
                    className="mt-1 h-20 w-full rounded border border-zinc-700 bg-zinc-950 p-2 text-zinc-200"
                  />
                </label>
                <label className="text-xs text-zinc-400">
                  Right column
                  <textarea
                    value={promptProfile.turnaroundTemplate.right}
                    onChange={(e) => patchTurnaroundTemplate('right', e.target.value)}
                    className="mt-1 h-20 w-full rounded border border-zinc-700 bg-zinc-950 p-2 text-zinc-200"
                  />
                </label>
              </div>
              <div className="mt-2 flex justify-end">
                <button
                  onClick={() => patchPromptProfile({ turnaroundTemplate: { ...DEFAULT_TURNAROUND_PROMPT_TEMPLATE } })}
                  className="rounded border border-zinc-700 px-2.5 py-1 text-xs text-zinc-300 hover:border-zinc-500 hover:text-white transition-colors"
                >
                  Reset template defaults
                </button>
              </div>
            </div>

          </section>
        </div>
      </div>
    </div>
  )
}
