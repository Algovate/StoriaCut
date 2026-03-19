import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, Search, Trash2, ExternalLink, Sparkles, Expand, History, UserRound } from 'lucide-react'

import { CharacterSheetImage } from '../components/ui/CharacterSheetImage'
import type { CharacterTurnaroundVersion, ResourceLibraryEntry } from '../types/project'
import { useProjects } from '../contexts/ProjectContext'
import { Button } from '../components/ui/button'
import { useStoriaImageUrl } from '../lib/storia-image'
import {
  createCharacterForm,
  getActiveCharacterForm,
  getCharacterForms,
  readCharacterMetadata,
  toStoredCharacterMetadata,
} from '../lib/character-forms'

function getTurnaroundVersions(entry: ResourceLibraryEntry, formId?: string | null): CharacterTurnaroundVersion[] {
  const form = getActiveCharacterForm(entry, formId)
  return form?.turnaround?.versions || []
}

function formatDate(ts?: number): string {
  if (!ts) return '--'
  return new Date(ts).toLocaleString()
}

/** Renders a character's image via the backend proxy URL (absolute), with text initial fallback. */
function CharacterAvatar({ entry, className = '' }: { entry: ResourceLibraryEntry; className?: string }) {
  const src = useStoriaImageUrl(entry.imageUrl)
  if (src) {
    return <img src={src} alt={entry.name} className={`h-full w-full object-cover ${className}`} />
  }
  return <>{entry.name.slice(0, 1).toUpperCase()}</>
}



export function CharacterLibrary() {
  const {
    currentProject,
    currentProjectId,
    setCurrentTab,
    setGenSpaceSelectedCharacterId,
    setGenSpaceSelectedCharacterFormId,
    updateStoryPack,
    addStoryCharacter,
    updateStoryCharacter,
    removeStoryCharacter,
    notifyGlobal,
  } = useProjects()
  const [query, setQuery] = useState('')
  const [selectedCharacterId, setSelectedCharacterId] = useState<string | null>(null)
  const [selectedFormId, setSelectedFormId] = useState<string | null>(null)
  const [editingName, setEditingName] = useState('')
  const [editingDescription, setEditingDescription] = useState('')
  const [creatingName, setCreatingName] = useState('')
  const [creatingDescription, setCreatingDescription] = useState('')
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)

  const characters = currentProject?.storyPack?.resourceLibrary?.characters || []
  const assets = currentProject?.assets || []

  const filteredCharacters = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return characters
    return characters.filter((entry) => {
      const name = entry.name.toLowerCase()
      const description = (entry.description || '').toLowerCase()
      const tags = (entry.tags || []).join(' ').toLowerCase()
      return name.includes(q) || description.includes(q) || tags.includes(q)
    })
  }, [characters, query])

  useEffect(() => {
    if (!filteredCharacters.length) {
      setSelectedCharacterId(null)
      return
    }
    if (!selectedCharacterId || !filteredCharacters.some((entry) => entry.id === selectedCharacterId)) {
      setSelectedCharacterId(filteredCharacters[0].id)
    }
  }, [filteredCharacters, selectedCharacterId])

  const selectedCharacter = useMemo(
    () => filteredCharacters.find((entry) => entry.id === selectedCharacterId) || null,
    [filteredCharacters, selectedCharacterId],
  )

  const selectedCharacterForms = useMemo(
    () => getCharacterForms(selectedCharacter),
    [selectedCharacter],
  )

  const selectedForm = useMemo(
    () => getActiveCharacterForm(selectedCharacter, selectedFormId),
    [selectedCharacter, selectedFormId],
  )

  const patchCharacterMetadata = useCallback((
    characterId: string,
    updater: (metadata: ReturnType<typeof readCharacterMetadata>) => ReturnType<typeof readCharacterMetadata>,
  ) => {
    if (!currentProjectId) return
    updateStoryPack(currentProjectId, (storyPack) => ({
      ...storyPack,
      resourceLibrary: {
        ...storyPack.resourceLibrary,
        characters: storyPack.resourceLibrary.characters.map((entry) => {
          if (entry.id !== characterId) return entry
          const metadata = readCharacterMetadata(entry)
          const nextMetadata = updater(metadata)
          if (nextMetadata === metadata) return entry
          return {
            ...entry,
            metadata: toStoredCharacterMetadata(nextMetadata),
          }
        }),
      },
    }))
  }, [currentProjectId, updateStoryPack])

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
    const metadata = readCharacterMetadata(selectedCharacter)
    if (metadata.activeFormId === selectedFormId) return
    patchCharacterMetadata(selectedCharacter.id, (nextMetadata) => {
      if (nextMetadata.activeFormId === selectedFormId) return nextMetadata
      return {
        ...nextMetadata,
        activeFormId: selectedFormId,
      }
    })
  }, [currentProjectId, selectedCharacter, selectedFormId, patchCharacterMetadata])

  const versions = useMemo(() => {
    if (!selectedCharacter) return []
    return getTurnaroundVersions(selectedCharacter, selectedFormId).slice().sort((a, b) => b.createdAt - a.createdAt)
  }, [selectedCharacter, selectedFormId])

  const latestVersion = versions[0]
  const latestSheet = latestVersion?.sheetAssetId ? assets.find((asset) => asset.id === latestVersion.sheetAssetId) : undefined
  const totalCharacters = characters.length
  const totalVersions = versions.length

  useEffect(() => {
    if (!selectedCharacter) {
      setEditingName('')
      setEditingDescription('')
      return
    }
    setEditingName(selectedCharacter.name)
    setEditingDescription(selectedCharacter.description || '')
  }, [selectedCharacter])

  const openInTurnaround = (characterId: string, formId?: string | null) => {
    setGenSpaceSelectedCharacterId(characterId)
    setGenSpaceSelectedCharacterFormId(formId || null)
    setCurrentTab('gen-space')
    notifyGlobal('info', 'Switched to Turnaround with selected character')
  }

  const handleCreateCharacter = () => {
    if (!currentProjectId) return
    const name = creatingName.trim()
    if (!name) {
      notifyGlobal('error', 'Character name is required')
      return
    }
    const created = addStoryCharacter(currentProjectId, {
      name,
      description: creatingDescription.trim(),
    })
    setCreatingName('')
    setCreatingDescription('')
    setSelectedCharacterId(created.id)
    notifyGlobal('success', `Character "${created.name}" created`)
  }

  const handleSaveCharacter = () => {
    if (!currentProjectId || !selectedCharacter) return
    const name = editingName.trim()
    if (!name) {
      notifyGlobal('error', 'Character name is required')
      return
    }
    updateStoryCharacter(currentProjectId, selectedCharacter.id, {
      name,
      description: editingDescription.trim(),
    })
    notifyGlobal('success', 'Character profile updated')
  }

  const handleDeleteCharacter = () => {
    if (!currentProjectId || !selectedCharacter) return
    const confirmed = window.confirm(`Delete character "${selectedCharacter.name}"? This cannot be undone.`)
    if (!confirmed) return
    removeStoryCharacter(currentProjectId, selectedCharacter.id)
    notifyGlobal('success', 'Character deleted')
  }

  const handleDeleteVersion = (characterId: string, versionId: string) => {
    if (!currentProjectId || !selectedFormId) return
    const confirmed = window.confirm('Delete this turnaround version?')
    if (!confirmed) return

    patchCharacterMetadata(characterId, (metadata) => {
      const forms = (metadata.forms || []).map((form) => {
        if (form.id !== selectedFormId) return form
        const formVersions = form.turnaround?.versions || []
        const removed = formVersions.find((version) => version.id === versionId)
        const nextVersions = formVersions.filter((version) => version.id !== versionId)
        const nextLatest = nextVersions[0]
        const linked = new Set(form.linkedAssetIds || [])
        if (removed?.sheetAssetId && !nextVersions.some((version) => version.sheetAssetId === removed.sheetAssetId)) {
          linked.delete(removed.sheetAssetId)
        }
        return {
          ...form,
          linkedAssetIds: [...linked],
          turnaround: nextVersions.length > 0
            ? {
              latest: nextLatest,
              versions: nextVersions,
            }
            : undefined,
        }
      })
      return { ...metadata, forms }
    })
    notifyGlobal('success', 'Version deleted')
  }

  const handleCreateForm = () => {
    if (!currentProjectId || !selectedCharacter) return
    const raw = window.prompt('New form name', 'New Form')
    const name = (raw || '').trim()
    if (!name) return

    patchCharacterMetadata(selectedCharacter.id, (metadata) => {
      const exists = (metadata.forms || []).some((form) => form.name.toLowerCase() === name.toLowerCase())
      if (exists) return metadata
      const nextForm = createCharacterForm(name)
      return {
        ...metadata,
        forms: [...(metadata.forms || []), nextForm],
        activeFormId: nextForm.id,
      }
    })
    notifyGlobal('success', `Form "${name}" created`)
  }

  const handleRenameForm = () => {
    if (!currentProjectId || !selectedCharacter || !selectedForm) return
    const raw = window.prompt('Rename form', selectedForm.name)
    const name = (raw || '').trim()
    if (!name || name === selectedForm.name) return

    patchCharacterMetadata(selectedCharacter.id, (metadata) => {
      const exists = (metadata.forms || []).some((form) => form.id !== selectedForm.id && form.name.toLowerCase() === name.toLowerCase())
      if (exists) return metadata
      return {
        ...metadata,
        forms: (metadata.forms || []).map((form) => form.id === selectedForm.id ? { ...form, name } : form),
        activeFormId: selectedForm.id,
      }
    })
    notifyGlobal('success', 'Form renamed')
  }

  const handleDeleteForm = () => {
    if (!currentProjectId || !selectedCharacter || !selectedForm) return
    const forms = selectedCharacterForms
    if (forms.length <= 1) {
      notifyGlobal('error', 'At least one form is required.')
      return
    }
    const confirmed = window.confirm(`Delete form "${selectedForm.name}"?`)
    if (!confirmed) return

    patchCharacterMetadata(selectedCharacter.id, (metadata) => {
      const nextForms = (metadata.forms || []).filter((form) => form.id !== selectedForm.id)
      return {
        ...metadata,
        forms: nextForms,
        activeFormId: nextForms[0]?.id,
      }
    })
    notifyGlobal('success', 'Form deleted')
  }

  if (!currentProject) {
    return (
      <div className="h-full bg-zinc-950 flex items-center justify-center">
        <p className="text-sm text-zinc-400">Project not found</p>
      </div>
    )
  }

  return (
    <div className="h-full text-zinc-100 overflow-hidden bg-[radial-gradient(circle_at_20%_0%,rgba(59,130,246,0.18),transparent_32%),radial-gradient(circle_at_80%_20%,rgba(168,85,247,0.14),transparent_35%),#09090b]">
      <div className="h-full grid grid-cols-1 xl:grid-cols-[340px_minmax(0,1fr)]">
        <aside className="border-b xl:border-b-0 xl:border-r border-zinc-800/80 p-4 flex flex-col gap-4 overflow-hidden bg-zinc-950/65 backdrop-blur-sm">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 px-4 py-3 relative overflow-hidden">
            <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-blue-400/60 to-transparent" />
            <p className="text-[11px] uppercase tracking-[0.15em] text-zinc-500">Character Library</p>
            <div className="mt-2 flex items-end justify-between">
              <p className="text-xl font-semibold text-zinc-100">{totalCharacters}</p>
              <p className="text-xs text-zinc-400">characters in project</p>
            </div>
          </div>

          <div className="relative">
            <Search className="h-4 w-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search characters"
              className="w-full bg-zinc-900/80 border border-zinc-700/80 rounded-xl pl-9 pr-3 py-2.5 text-sm text-zinc-100 outline-none focus:border-zinc-500"
            />
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-3 space-y-2.5">
            <p className="text-xs uppercase tracking-[0.12em] text-zinc-400">Create Character</p>
            <input
              value={creatingName}
              onChange={(event) => setCreatingName(event.target.value)}
              placeholder="Name"
              className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-zinc-100 outline-none focus:border-zinc-500"
            />
            <textarea
              value={creatingDescription}
              onChange={(event) => setCreatingDescription(event.target.value)}
              placeholder="Description"
              rows={3}
              className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-zinc-100 outline-none focus:border-zinc-500 resize-none"
            />
            <Button size="sm" className="w-full gap-2" onClick={handleCreateCharacter}>
              <Plus className="h-4 w-4" />
              Create
            </Button>
          </div>

          <div className="flex-1 min-h-0 overflow-auto space-y-2 pr-1">
            {filteredCharacters.map((entry) => {
              const isSelected = entry.id === selectedCharacterId
              const entryVersions = getCharacterForms(entry)
                .reduce((sum, form) => sum + (form.turnaround?.versions?.length || 0), 0)
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setSelectedCharacterId(entry.id)}
                  className={`w-full text-left rounded-xl border px-3 py-3 transition-all duration-200 ${
                    isSelected
                      ? 'border-blue-500/70 bg-zinc-800 shadow-[0_0_0_1px_rgba(59,130,246,0.28)]'
                      : 'border-zinc-800 bg-zinc-900/40 hover:border-zinc-700 hover:bg-zinc-900 hover:-translate-y-0.5'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <div className="mt-0.5 h-7 w-7 rounded-full border border-zinc-700 bg-zinc-900 flex items-center justify-center text-[11px] font-semibold text-zinc-300 overflow-hidden flex-shrink-0">
                      <CharacterAvatar entry={entry} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-medium truncate">{entry.name}</p>
                        <span className="text-[10px] rounded-full border border-zinc-700 px-1.5 py-0.5 text-zinc-400">
                          {entryVersions}v
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 mt-1 line-clamp-2">{entry.description || 'No description yet'}</p>
                    </div>
                  </div>
                </button>
              )
            })}
            {!filteredCharacters.length ? (
              <div className="rounded-xl border border-dashed border-zinc-700 px-3 py-8 text-center text-xs text-zinc-500">
                No character matches this search.
              </div>
            ) : null}
          </div>
        </aside>

        <section className="p-4 md:p-6 overflow-auto">
          {!selectedCharacter ? (
            <div className="h-full rounded-3xl border border-dashed border-zinc-700 bg-zinc-900/30 flex flex-col items-center justify-center text-zinc-400 text-sm gap-3">
              <UserRound className="h-7 w-7 text-zinc-500" />
              <p>Create or select a character to view details.</p>
            </div>
          ) : (
            <div className="space-y-5 animate-in fade-in duration-300">
              <div className="rounded-3xl border border-zinc-800 bg-zinc-900/60 p-4 md:p-5 shadow-[0_10px_30px_rgba(0,0,0,0.35)] relative overflow-hidden">
                <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-violet-400/50 to-transparent" />
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div>
                    <p className="text-[11px] uppercase tracking-[0.14em] text-zinc-500">Character Profile</p>
                    <h2 className="text-xl font-semibold mt-1">{selectedCharacter.name}</h2>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Button size="sm" variant="outline" className="gap-2" onClick={() => openInTurnaround(selectedCharacter.id, selectedForm?.id)}>
                      <ExternalLink className="h-4 w-4" />
                      Open in Turnaround
                    </Button>
                    <Button size="sm" className="gap-2" onClick={() => openInTurnaround(selectedCharacter.id, selectedForm?.id)}>
                      <Sparkles className="h-4 w-4" />
                      Create New Sheet
                    </Button>
                    <Button size="sm" variant="destructive" className="gap-2" onClick={handleDeleteCharacter}>
                      <Trash2 className="h-4 w-4" />
                      Delete
                    </Button>
                  </div>
                </div>

                <div className="flex items-center gap-2 mb-4">
                  <span className="text-[11px] rounded-full bg-zinc-800 border border-zinc-700 px-2 py-1 text-zinc-300">
                    {totalVersions} versions
                  </span>
                  <span className="text-[11px] text-zinc-500">Last update: {formatDate(latestVersion?.createdAt)}</span>
                </div>
                <div className="mb-4 rounded-xl border border-zinc-800 bg-zinc-950/40 p-3">
                  <div className="text-[11px] uppercase tracking-[0.1em] text-zinc-500 mb-2">Form</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={selectedForm?.id || ''}
                      onChange={(event) => setSelectedFormId(event.target.value || null)}
                      className="min-w-[240px] bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-zinc-100 outline-none focus:border-zinc-500"
                    >
                      {selectedCharacterForms.map((form) => (
                        <option key={form.id} value={form.id}>{form.name}</option>
                      ))}
                    </select>
                    <Button size="sm" variant="outline" onClick={handleCreateForm}>New Form</Button>
                    <Button size="sm" variant="outline" onClick={handleRenameForm} disabled={!selectedForm}>Rename</Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleDeleteForm}
                      disabled={!selectedForm || selectedCharacterForms.length <= 1}
                      className="border-zinc-700 text-zinc-300 hover:text-red-300 hover:border-red-500/60"
                    >
                      Delete
                    </Button>
                  </div>
                  <p className="text-xs text-zinc-500 mt-2">
                    Current form: {selectedForm?.name || '--'}
                  </p>
                </div>
                {!!selectedCharacter.tags?.length && (
                  <div className="flex flex-wrap gap-2 mb-4">
                    {selectedCharacter.tags.map((tag) => (
                      <span
                        key={tag}
                        className="text-[11px] rounded-full border border-blue-900/70 bg-blue-950/40 text-blue-200 px-2 py-1"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                )}

                <div className="grid gap-3 max-w-3xl mb-5">
                  <label className="text-[11px] uppercase tracking-[0.1em] text-zinc-500">Name</label>
                  <input
                    value={editingName}
                    onChange={(event) => setEditingName(event.target.value)}
                    placeholder="Character name"
                    className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-zinc-100 outline-none focus:border-zinc-500"
                  />
                  <label className="text-[11px] uppercase tracking-[0.1em] text-zinc-500">Description</label>
                  <textarea
                    value={editingDescription}
                    onChange={(event) => setEditingDescription(event.target.value)}
                    rows={4}
                    placeholder="Character description"
                    className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-3 py-2 text-sm text-zinc-100 outline-none focus:border-zinc-500 resize-y"
                  />
                  <div className="flex items-center gap-2">
                    <Button size="sm" onClick={handleSaveCharacter}>Save Profile</Button>
                    <span className="text-xs text-zinc-500">Saved into project story pack character library</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 2xl:grid-cols-[minmax(0,1fr)_360px] gap-5">
                  <div className="rounded-3xl border border-zinc-800 bg-zinc-900/60 p-4 shadow-[0_8px_24px_rgba(0,0,0,0.28)]">
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-sm font-semibold text-zinc-200">Latest Character Sheet</h3>
                      {latestSheet?.url ? (
                        <Button size="sm" variant="outline" className="gap-2" onClick={() => setPreviewUrl(latestSheet.url)}>
                          <Expand className="h-4 w-4" />
                          Fullscreen
                        </Button>
                      ) : null}
                    </div>
                    {latestSheet?.url ? (
                      <CharacterSheetImage
                        url={latestSheet.url}
                        name={`${selectedCharacter.name} · ${selectedForm?.name || 'Form'}`}
                        onClick={() => setPreviewUrl(latestSheet.url)}
                      />
                    ) : (
                      <div className="rounded-2xl border border-dashed border-zinc-700 px-4 py-10 text-center bg-zinc-950/35">
                        <p className="text-sm text-zinc-400 mb-3">No turnaround sheet yet.</p>
                        <Button size="sm" onClick={() => openInTurnaround(selectedCharacter.id, selectedForm?.id)}>Create in Turnaround</Button>
                      </div>
                    )}
                  </div>

                  <div className="rounded-3xl border border-zinc-800 bg-zinc-900/60 p-4 shadow-[0_8px_24px_rgba(0,0,0,0.28)]">
                    <div className="flex items-center gap-2 mb-3">
                      <History className="h-4 w-4 text-zinc-400" />
                      <h3 className="text-sm font-semibold text-zinc-200">Version History</h3>
                    </div>
                    <div className="space-y-2 max-h-[60vh] overflow-auto pr-1">
                      {versions.map((version) => (
                        <div key={version.id} className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 transition-all duration-200 hover:border-zinc-600">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs text-zinc-300">{formatDate(version.createdAt)}</p>
                            <span
                              className={`text-[10px] rounded-full border px-1.5 py-0.5 ${
                                version.qualityStatus === 'passed'
                                  ? 'border-emerald-700/60 text-emerald-300 bg-emerald-900/20'
                                  : 'border-amber-700/60 text-amber-300 bg-amber-900/20'
                              }`}
                            >
                              {version.qualityStatus}
                            </span>
                          </div>
                          <p className="text-xs text-zinc-500 mt-1">{version.stylePreset} / {version.backgroundPreset}</p>
                          <Button
                            size="sm"
                            variant="outline"
                            className="mt-2"
                            onClick={() => openInTurnaround(selectedCharacter.id, selectedForm?.id)}
                          >
                            Load in Turnaround
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="mt-2 ml-2 border-zinc-700 text-zinc-300 hover:text-red-300 hover:border-red-500/60"
                            onClick={() => handleDeleteVersion(selectedCharacter.id, version.id)}
                          >
                            Delete
                          </Button>
                        </div>
                      ))}
                      {!versions.length ? (
                        <div className="rounded-xl border border-dashed border-zinc-700 px-3 py-8 text-center text-xs text-zinc-500 bg-zinc-950/35">
                          No version history yet.
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>


      {previewUrl ? (
        <div className="fixed inset-0 z-50 bg-black/90 p-6 flex items-center justify-center backdrop-blur-sm" onClick={() => setPreviewUrl(null)}>
          <img src={previewUrl} alt="Character sheet fullscreen" className="max-w-[96vw] max-h-[92vh] object-contain rounded-lg" />
        </div>
      ) : null}
    </div>
  )
}
