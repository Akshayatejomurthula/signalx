// An empty base uses the deployment origin and its /api and /ws routes.
const base = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '')

export function apiUrl(path) {
  return base + path
}

export function socketUrl() {
  const override = (import.meta.env.VITE_WS_URL || '').trim()
  if (override) return override
  const url = new URL(apiUrl('/ws'), window.location.origin)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.href
}
