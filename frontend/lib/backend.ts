let cached: { url: string; token: string } | null = null

export async function getBackendCredentials(): Promise<{ url: string; token: string }> {
  if (cached?.url) {
    return cached
  }
  const latest = await window.electronAPI.getBackend()
  if (latest.url) {
    cached = latest
  } else {
    cached = null
  }
  return latest
}

export function resetBackendCredentials(): void {
  cached = null
}

export async function backendFetch(path: string, init?: RequestInit): Promise<Response> {
  let { url, token } = await getBackendCredentials()
  if (!url) {
    resetBackendCredentials()
    ;({ url, token } = await getBackendCredentials())
  }
  if (!url) {
    throw new Error('Backend is not ready yet. Please retry in a moment.')
  }
  const headers = new Headers(init?.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  return fetch(`${url}${path}`, { ...init, headers })
}

export async function backendWsUrl(path: string): Promise<string> {
  let { url, token } = await getBackendCredentials()
  if (!url) {
    resetBackendCredentials()
    ;({ url, token } = await getBackendCredentials())
  }
  if (!url) {
    throw new Error('Backend is not ready yet. Please retry in a moment.')
  }
  const ws = url.replace('http://', 'ws://')
  const sep = path.includes('?') ? '&' : '?'
  return `${ws}${path}${sep}token=${token}`
}
