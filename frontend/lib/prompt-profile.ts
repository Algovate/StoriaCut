import type { PromptProfile, PromptProfileBlock, PromptProfileTarget } from '../types/project'
import {
  DEFAULT_TURNAROUND_PROMPT_TEMPLATE,
} from './turnaround-template'

const POSITIVE_HARD_LIMIT = 4000
const NEGATIVE_HARD_LIMIT = 2000

export type PromptProfileBlockName = keyof Pick<
  PromptProfile,
  'base' | 'imageOverride' | 'videoOverride' | 'turnaroundOverride'
>

export type PromptProfileBlockField = keyof Pick<
  PromptProfileBlock,
  'positivePrefix' | 'positiveSuffix' | 'negativePrompt'
>

function cleanText(value: string | undefined): string {
  return (value || '').trim()
}

function dedupePositiveSegments(segments: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const segment of segments) {
    const key = segment.trim()
    if (!key || seen.has(key)) continue
    seen.add(key)
    result.push(key)
  }
  return result
}

function dedupeNegativeTokens(tokens: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const token of tokens) {
    const normalized = token.trim().toLowerCase()
    if (!normalized || seen.has(normalized)) continue
    seen.add(normalized)
    result.push(token.trim())
  }
  return result
}

function trimHard(value: string, hardLimit: number): { value: string; trimmed: boolean } {
  if (value.length <= hardLimit) return { value, trimmed: false }
  return { value: value.slice(0, hardLimit).trim(), trimmed: true }
}

function blockForTarget(profile: PromptProfile, target: PromptProfileTarget): PromptProfileBlock | undefined {
  if (target === 'image') return profile.imageOverride
  if (target === 'video') return profile.videoOverride
  return profile.turnaroundOverride
}

function mergeBlock(base: PromptProfileBlock, override?: PromptProfileBlock, mode: PromptProfile['mode'] = 'append'): PromptProfileBlock {
  if (mode === 'replace') {
    // In replace mode, target override is authoritative and may intentionally be empty.
    // Falling back to base here prevents users from clearing inherited fields.
    return {
      positivePrefix: cleanText(override?.positivePrefix),
      positiveSuffix: cleanText(override?.positiveSuffix),
      negativePrompt: cleanText(override?.negativePrompt),
    }
  }

  return {
    positivePrefix: [cleanText(base.positivePrefix), cleanText(override?.positivePrefix)].filter(Boolean).join('\n\n'),
    positiveSuffix: [cleanText(base.positiveSuffix), cleanText(override?.positiveSuffix)].filter(Boolean).join('\n\n'),
    negativePrompt: [cleanText(base.negativePrompt), cleanText(override?.negativePrompt)].filter(Boolean).join(', '),
  }
}

export function createDefaultPromptProfile(): PromptProfile {
  return {
    enabled: false,
    mode: 'append',
    applyTo: {
      image: true,
      video: true,
      turnaround: true,
    },
    base: {
      positivePrefix: '',
      positiveSuffix: '',
      negativePrompt: '',
    },
    imageOverride: {
      positivePrefix: '',
      positiveSuffix: '',
      negativePrompt: '',
    },
    videoOverride: {
      positivePrefix: '',
      positiveSuffix: '',
      negativePrompt: '',
    },
    turnaroundOverride: {
      positivePrefix: '',
      positiveSuffix: '',
      negativePrompt: '',
    },
    turnaroundTemplate: { ...DEFAULT_TURNAROUND_PROMPT_TEMPLATE },
  }
}

export function normalizePromptProfile(input?: PromptProfile | null): PromptProfile {
  const defaults = createDefaultPromptProfile()
  if (!input) return defaults
  return {
    enabled: Boolean(input.enabled),
    mode: input.mode === 'replace' ? 'replace' : 'append',
    applyTo: {
      image: input.applyTo?.image ?? defaults.applyTo.image,
      video: input.applyTo?.video ?? defaults.applyTo.video,
      turnaround: input.applyTo?.turnaround ?? defaults.applyTo.turnaround,
    },
    base: {
      positivePrefix: cleanText(input.base?.positivePrefix),
      positiveSuffix: cleanText(input.base?.positiveSuffix),
      negativePrompt: cleanText(input.base?.negativePrompt),
    },
    imageOverride: {
      positivePrefix: cleanText(input.imageOverride?.positivePrefix),
      positiveSuffix: cleanText(input.imageOverride?.positiveSuffix),
      negativePrompt: cleanText(input.imageOverride?.negativePrompt),
    },
    videoOverride: {
      positivePrefix: cleanText(input.videoOverride?.positivePrefix),
      positiveSuffix: cleanText(input.videoOverride?.positiveSuffix),
      negativePrompt: cleanText(input.videoOverride?.negativePrompt),
    },
    turnaroundOverride: {
      positivePrefix: cleanText(input.turnaroundOverride?.positivePrefix),
      positiveSuffix: cleanText(input.turnaroundOverride?.positiveSuffix),
      negativePrompt: cleanText(input.turnaroundOverride?.negativePrompt),
    },
    turnaroundTemplate: {
      center: cleanText(input.turnaroundTemplate?.center) || defaults.turnaroundTemplate.center,
      topLeft: cleanText(input.turnaroundTemplate?.topLeft) || defaults.turnaroundTemplate.topLeft,
      bottomLeft: cleanText(input.turnaroundTemplate?.bottomLeft) || defaults.turnaroundTemplate.bottomLeft,
      right: cleanText(input.turnaroundTemplate?.right) || defaults.turnaroundTemplate.right,
    },
  }
}

export interface ComposedPromptResult {
  prompt: string
  negativePrompt: string
  usedProfile: boolean
  wasTrimmed: boolean
}

export function composeWithPromptProfile(options: {
  basePrompt: string
  target: PromptProfileTarget
  profile?: PromptProfile | null
  disableProfile?: boolean
  runtimeNegativePrompt?: string
}): ComposedPromptResult {
  const userPrompt = cleanText(options.basePrompt)
  const normalized = normalizePromptProfile(options.profile)
  const profileEnabled = normalized.enabled && !options.disableProfile && normalized.applyTo[options.target]

  if (!profileEnabled) {
    const negativeOnly = dedupeNegativeTokens(
      cleanText(options.runtimeNegativePrompt).split(',').map((token) => token.trim()).filter(Boolean),
    ).join(', ')
    const promptTrimmed = trimHard(userPrompt, POSITIVE_HARD_LIMIT)
    const negativeTrimmed = trimHard(negativeOnly, NEGATIVE_HARD_LIMIT)
    return {
      prompt: promptTrimmed.value,
      negativePrompt: negativeTrimmed.value,
      usedProfile: false,
      wasTrimmed: promptTrimmed.trimmed || negativeTrimmed.trimmed,
    }
  }

  const merged = mergeBlock(normalized.base, blockForTarget(normalized, options.target), normalized.mode)
  const positiveSegments = dedupePositiveSegments([
    cleanText(merged.positivePrefix),
    userPrompt,
    cleanText(merged.positiveSuffix),
  ])
  const negativeTokens = dedupeNegativeTokens([
    ...cleanText(merged.negativePrompt).split(',').map((token) => token.trim()).filter(Boolean),
    ...cleanText(options.runtimeNegativePrompt).split(',').map((token) => token.trim()).filter(Boolean),
  ])

  const promptTrimmed = trimHard(positiveSegments.join('\n\n'), POSITIVE_HARD_LIMIT)
  const negativeTrimmed = trimHard(negativeTokens.join(', '), NEGATIVE_HARD_LIMIT)
  return {
    prompt: promptTrimmed.value,
    negativePrompt: negativeTrimmed.value,
    usedProfile: true,
    wasTrimmed: promptTrimmed.trimmed || negativeTrimmed.trimmed,
  }
}
