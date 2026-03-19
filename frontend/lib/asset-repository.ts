import type { Asset, AssetTake, TimelineClip } from '../types/project'
import { copyToAssetFolder } from './asset-copy'
import { fileUrlToPath } from './url-to-path'

export interface IngestAssetInput {
  projectId: string
  type: Asset['type']
  path?: string
  url?: string
  prompt: string
  resolution: string
  duration?: number
  thumbnail?: string
  favorite?: boolean
  bin?: string
  generationParams?: Asset['generationParams']
  takes?: AssetTake[]
  activeTakeIndex?: number
  colorLabel?: string
  origin?: Asset['origin']
}

export interface IngestPreparedAsset extends Omit<IngestAssetInput, 'projectId'> {
  path: string
  url: string
  storage: Asset['storage']
}

export interface AssetRepositoryDeps {
  getProjectAssetsPath?: () => Promise<string>
}

const HTTP_PREFIX = /^(https?:)?\/\//i

function isRealPath(value: string | undefined | null): value is string {
  if (!value) return false
  return value.includes('/') || value.includes('\\') || /^[A-Za-z]:/.test(value)
}

function normalizeSlashes(value: string): string {
  return value.replace(/\\/g, '/')
}

function toRelativeManagedPath(fullPath: string, projectAssetsRoot: string | null): string {
  const normalizedPath = normalizeSlashes(fullPath)
  const normalizedRoot = projectAssetsRoot ? normalizeSlashes(projectAssetsRoot).replace(/\/+$/, '') : null
  if (normalizedRoot && normalizedPath.startsWith(`${normalizedRoot}/`)) {
    return normalizedPath.slice(normalizedRoot.length + 1)
  }
  return normalizedPath.split('/').slice(-2).join('/')
}

export function resolveClipAsset(
  clip: TimelineClip,
  assets: Asset[],
): { asset: Asset; path: string; url: string } | null {
  const asset = clip.assetId ? assets.find((candidate) => candidate.id === clip.assetId) : null
  if (!asset) return null
  if (asset.takes && asset.takes.length > 0) {
    const idx = clip.takeIndex ?? asset.activeTakeIndex ?? asset.takes.length - 1
    const safeIdx = Math.max(0, Math.min(idx, asset.takes.length - 1))
    const take = asset.takes[safeIdx]
    return { asset, path: take.path || asset.path, url: take.url || asset.url }
  }
  return { asset, path: asset.path, url: asset.url }
}

export function createAssetRepository(deps: AssetRepositoryDeps = {}) {
  const prepareIngest = async (input: IngestAssetInput): Promise<IngestPreparedAsset> => {
    const initialPath = (input.path || '').trim()
    const initialUrl = (input.url || '').trim()
    const directFilePath = isRealPath(initialPath) ? initialPath : null
    const pathFromUrl = initialUrl.startsWith('file://') ? fileUrlToPath(initialUrl) : null
    const sourcePath = directFilePath || pathFromUrl

    let canonicalPath = initialPath || pathFromUrl || initialUrl
    let canonicalUrl = initialUrl
    let storage: Asset['storage'] = undefined

    if (sourcePath) {
      const copied = await copyToAssetFolder(sourcePath, input.projectId)
      if (copied?.path && copied.url) {
        canonicalPath = copied.path
        canonicalUrl = copied.url
      } else {
        canonicalPath = sourcePath
        if (!canonicalUrl) {
          const normalized = normalizeSlashes(sourcePath)
          canonicalUrl = normalized.startsWith('/') ? `file://${normalized}` : `file:///${normalized}`
        }
      }
    } else if (!canonicalUrl && isRealPath(canonicalPath)) {
      const normalized = normalizeSlashes(canonicalPath)
      canonicalUrl = normalized.startsWith('/') ? `file://${normalized}` : `file:///${normalized}`
    }

    if (!canonicalPath) canonicalPath = canonicalUrl

    if (canonicalPath && !HTTP_PREFIX.test(canonicalPath) && !canonicalPath.startsWith('blob:') && !canonicalPath.startsWith('data:')) {
      const root = deps.getProjectAssetsPath ? await deps.getProjectAssetsPath() : null
      storage = {
        policy: 'managed',
        relativePath: toRelativeManagedPath(canonicalPath, root || null),
      }
    }

    return {
      ...input,
      path: canonicalPath,
      url: canonicalUrl || canonicalPath,
      origin: input.origin || 'imported',
      storage,
    }
  }

  return {
    prepareIngest,
  }
}
