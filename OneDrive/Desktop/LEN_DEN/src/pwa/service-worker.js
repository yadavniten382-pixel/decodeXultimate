const BUILD_ID = __BUILD_ID__
const CACHE_NAME = `len-den-app-shell-${BUILD_ID}`
const PRECACHE_URLS = __PRECACHE_URLS__
const PRECACHE_PATHS = new Set(PRECACHE_URLS.map((path) => new URL(path, self.location.origin).pathname))
const PRIVATE_PATHS = /^\/(?:api|auth|functions|graphql|realtime|rest|storage)(?:\/|$)/

function offlinePage() {
  return new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#F5F7FB"><title>LEN_DEN — Offline</title><body style="font:16px system-ui,sans-serif;background:#F5F7FB;color:#17243a;padding:3rem"><h1>LEN_DEN is offline</h1><p>This page is not available in the cached app shell. Reconnect and try again.</p></body></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  )
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME)
    try {
      await Promise.all(PRECACHE_URLS.map(async (url) => {
        const response = await fetch(url, { cache: 'reload' })
        if (!response.ok) throw new Error(`Could not cache app-shell asset ${url} (${response.status}).`)
        await cache.put(url, response)
      }))
    } catch (error) {
      try {
        await caches.delete(CACHE_NAME)
      } catch (cleanupError) {
        console.error('LEN_DEN could not remove an incomplete app-shell cache.', cleanupError)
      }
      throw error
    }
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const oldCaches = (await caches.keys()).filter((name) => (
        name.startsWith('len-den-app-shell-') && name !== CACHE_NAME
      ))
      const results = await Promise.allSettled(oldCaches.map((name) => caches.delete(name)))
      for (const result of results) {
        if (result.status === 'rejected') console.error('LEN_DEN could not clean up an old app-shell cache.', result.reason)
      }
    } catch (error) {
      console.error('LEN_DEN could not inspect old app-shell caches.', error)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const path = typeof event.notification.data?.url === 'string'
    && event.notification.data.url.startsWith('/')
    && !event.notification.data.url.startsWith('//')
    ? event.notification.data.url
    : '/dashboard'
  const targetUrl = new URL(path, self.location.origin)
  const target = targetUrl.origin === self.location.origin
    ? targetUrl.href
    : new URL('/dashboard', self.location.origin).href
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of windows) {
      if ('focus' in client) {
        await client.focus()
        if ('navigate' in client && client.url !== target) await client.navigate(target)
        return
      }
    }
    await self.clients.openWindow(target)
  })())
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    if (PRIVATE_PATHS.test(url.pathname)) return
    event.respondWith((async () => {
      try {
        const cache = await caches.open(CACHE_NAME)
        const shell = await cache.match('/index.html')
        if (shell) return shell
      } catch (error) {
        console.error('LEN_DEN could not read its cached app shell.', error)
      }
      try {
        return await fetch(request)
      } catch {
        return offlinePage()
      }
    })())
    return
  }

  if (!PRECACHE_PATHS.has(url.pathname)) return
  event.respondWith((async () => {
    try {
      const cache = await caches.open(CACHE_NAME)
      const cached = await cache.match(url.pathname)
      if (cached) return cached
    } catch (error) {
      console.error('LEN_DEN could not read a cached static asset.', error)
    }
    return fetch(request)
  })())
})

self.addEventListener('message', (event) => {
  const message = event.data
  const source = event.source
  if (
    typeof message !== 'object'
    || message === null
    || message.type !== 'LEN_DEN_ACTIVATE_UPDATE'
    || !source
    || typeof source.postMessage !== 'function'
  ) return

  event.waitUntil(self.skipWaiting().catch((error) => {
    console.error('LEN_DEN could not activate the waiting service worker.', error)
    source.postMessage({ type: 'LEN_DEN_UPDATE_FAILED' })
  }))
})
