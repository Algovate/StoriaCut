import type { TurnaroundPromptTemplate, TurnaroundStyleRule } from '../types/project'

export const DEFAULT_TURNAROUND_PROMPT_TEMPLATE: TurnaroundPromptTemplate = {
  center: 'same character full-body in front view, left side profile view, and back view',
  topLeft: 'clean face close-up portrait',
  bottomLeft: 'outfit fabric and tailoring detail panel',
  right: 'props and accessory detail panel',
}

export const DEFAULT_TURNAROUND_STYLE_RULES: TurnaroundStyleRule[] = [
  { id: 'realistic', label: '写实', prompt: 'photorealistic' },
  { id: 'anime', label: '动画', prompt: 'anime' },
  { id: 'illustration', label: '插画', prompt: 'editorial illustration' },
]

function normalizeStyleRule(input: unknown): TurnaroundStyleRule | null {
  if (!input || typeof input !== 'object') return null
  const record = input as Record<string, unknown>
  const id = typeof record.id === 'string' ? record.id.trim() : ''
  if (!id) return null
  const label = typeof record.label === 'string' ? record.label.trim() : ''
  const prompt = typeof record.prompt === 'string' ? record.prompt.trim() : ''
  return {
    id,
    label: label || id,
    prompt: prompt || id,
  }
}

export function normalizeTurnaroundStyleRules(
  input: unknown,
  legacyOptions?: unknown,
): TurnaroundStyleRule[] {
  const rawRules = Array.isArray(input) ? input : []
  const seen = new Set<string>()
  const nextRules: TurnaroundStyleRule[] = []
  for (const candidate of rawRules) {
    const normalized = normalizeStyleRule(candidate)
    if (!normalized || seen.has(normalized.id)) continue
    seen.add(normalized.id)
    nextRules.push(normalized)
  }
  if (nextRules.length > 0) return nextRules

  const rawOptions = Array.isArray(legacyOptions) ? legacyOptions : []
  const nextFromLegacy: TurnaroundStyleRule[] = []
  for (const value of rawOptions) {
    if (typeof value !== 'string') continue
    const id = value.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    nextFromLegacy.push({ id, label: id, prompt: id })
  }
  if (nextFromLegacy.length > 0) return nextFromLegacy

  return DEFAULT_TURNAROUND_STYLE_RULES.map((rule) => ({ ...rule }))
}

export function getTurnaroundStyleRule(
  rules: TurnaroundStyleRule[],
  styleId: string,
): TurnaroundStyleRule | null {
  return rules.find((rule) => rule.id === styleId) || null
}

export function resolveTurnaroundStylePrompt(
  styleId: string,
  rules: TurnaroundStyleRule[],
): string {
  const matched = getTurnaroundStyleRule(rules, styleId)
  return (matched?.prompt || styleId || '').trim()
}

export function resolveTurnaroundStyleDisplay(
  styleId: string,
  rules: TurnaroundStyleRule[],
): string {
  const matched = getTurnaroundStyleRule(rules, styleId)
  return (matched?.label || styleId || '').trim()
}
