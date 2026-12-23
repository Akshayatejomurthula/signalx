// Production builds have a safe project default; Vercel env vars can override it.
const configuredBase = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '')
const productionBase = 'https://signalx-api-q5oi.onrender.com'
const base = (configuredBase || (import.meta.env.PROD ? productionBase : ''))
  .replace(/\/api$/i, '')

export function apiUrl(path) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  return base + normalizedPath
}

export async function apiFetch(path, options) {
  const url = apiUrl(path)
  try {
    return await fetch(url, options)
  } catch (error) {
    const target = new URL(url, window.location.origin).origin
    throw new Error(`Cannot reach the SignalX backend at ${target}. Check the API URL, backend process, and SIGNALX_CORS_ORIGINS.`)
  }
}

export function socketUrl() {
  // VITE_WS_URL remains as a compatibility alias for existing local .env files.
  const override = (import.meta.env.VITE_WS_BASE_URL || import.meta.env.VITE_WS_URL || '').trim()
  const url = new URL(override || apiUrl('/ws'), window.location.origin)
  if (window.location.protocol === 'https:') {
    url.protocol = 'wss:'
  } else if (url.protocol === 'https:') {
    url.protocol = 'wss:'
  } else if (url.protocol === 'http:') {
    url.protocol = 'ws:'
  }
  return url.href
}
