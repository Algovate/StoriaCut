import type { CharacterForm, CharacterMetadata, ResourceLibraryEntry } from '../types/project'

export const DEFAULT_CHARACTER_FORM_ID = 'base'
export const DEFAULT_CHARACTER_FORM_NAME = 'Base'

function cleanText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

function normalizeForm(input: unknown, index: number): CharacterForm | null {
  if (!input || typeof input !== 'object') return null
  const record = input as Record<string, unknown>
  const id = cleanText(record.id) || `form-${index + 1}`
  const name = cleanText(record.name) || `Form ${index + 1}`
  const tags = Array.isArray(record.tags)
    ? record.tags.map((value) => cleanText(value)).filter((value): value is string => !!value)
    : undefined
  const linkedAssetIds = Array.isArray(record.linkedAssetIds)
    ? record.linkedAssetIds.map((value) => cleanText(value)).filter((value): value is string => !!value)
    : undefined
  const form: CharacterForm = {
    id,
    name,
    description: cleanText(record.description),
    tags,
    imageAssetId: cleanText(record.imageAssetId),
    imageUrl: cleanText(record.imageUrl),
    turnaround: record.turnaround as CharacterForm['turnaround'],
    linkedAssetIds,
  }
  return form
}

export function createCharacterForm(name?: string): CharacterForm {
  const normalizedName = cleanText(name) || 'New Form'
  return {
    id: `form-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: normalizedName,
    description: '',
    tags: [],
    linkedAssetIds: [],
  }
}

export function normalizeCharacterMetadata(input: CharacterMetadata | null | undefined): CharacterMetadata {
  const source = (input || {}) as CharacterMetadata
  const normalizedForms: CharacterForm[] = []
  const seenFormIds = new Set<string>()
  const rawForms = Array.isArray(source.forms) ? source.forms : []

  rawForms.forEach((candidate, index) => {
    const normalized = normalizeForm(candidate, index)
    if (!normalized || seenFormIds.has(normalized.id)) return
    seenFormIds.add(normalized.id)
    normalizedForms.push(normalized)
  })

  if (normalizedForms.length === 0) {
    normalizedForms.push({
      id: DEFAULT_CHARACTER_FORM_ID,
      name: DEFAULT_CHARACTER_FORM_NAME,
      description: '',
      tags: [],
      linkedAssetIds: Array.isArray(source.linkedAssetIds) ? source.linkedAssetIds : [],
      turnaround: source.turnaround,
    })
  }

  const requestedActiveFormId = cleanText(source.activeFormId)
  const activeFormId = normalizedForms.some((form) => form.id === requestedActiveFormId)
    ? requestedActiveFormId
    : normalizedForms[0].id

  return {
    ...source,
    forms: normalizedForms,
    activeFormId,
    turnaround: undefined,
    linkedAssetIds: undefined,
  }
}

export function readCharacterMetadata(entry: ResourceLibraryEntry | null | undefined): CharacterMetadata {
  if (!entry?.metadata || typeof entry.metadata !== 'object') return normalizeCharacterMetadata({})
  return normalizeCharacterMetadata(entry.metadata as CharacterMetadata)
}

export function getCharacterForms(entry: ResourceLibraryEntry | null | undefined): CharacterForm[] {
  return readCharacterMetadata(entry).forms || []
}

export function getActiveCharacterForm(
  entry: ResourceLibraryEntry | null | undefined,
  preferredFormId?: string | null,
): CharacterForm | null {
  const metadata = readCharacterMetadata(entry)
  const forms = metadata.forms || []
  if (!forms.length) return null
  const preferred = cleanText(preferredFormId)
  if (preferred) {
    const matched = forms.find((form) => form.id === preferred)
    if (matched) return matched
  }
  const active = forms.find((form) => form.id === metadata.activeFormId)
  return active || forms[0] || null
}

export function toStoredCharacterMetadata(metadata: CharacterMetadata): CharacterMetadata {
  return {
    ...metadata,
    turnaround: undefined,
    linkedAssetIds: undefined,
  }
}

export function createCharacterAssetNameMap(entries: ResourceLibraryEntry[]): Map<string, string> {
  const map = new Map<string, string>()
  const put = (assetId: string | undefined, name: string) => {
    if (!assetId) return
    const id = assetId.trim()
    if (!id || map.has(id)) return
    map.set(id, name)
  }

  for (const entry of entries) {
    const characterName = (entry.name || '').trim()
    if (!characterName) continue
    put(entry.imageAssetId, characterName)

    const metadata = readCharacterMetadata(entry)
    for (const form of metadata.forms || []) {
      const formName = (form.name || '').trim()
      const displayName = formName ? `${characterName} · ${formName}` : characterName
      put(form.imageAssetId, displayName)
      for (const linkedId of form.linkedAssetIds || []) {
        put(linkedId, displayName)
      }
      for (const version of form.turnaround?.versions || []) {
        put(version.sheetAssetId, displayName)
      }
    }
  }

  return map
}
