const CACHE = 'shlvd-v7'

// Google Fonts responses are opaque (no-cors) but safe to cache — without
// them the icons render as plain words when offline
const isFont = url =>
  url.startsWith('https://fonts.googleapis.com/') || url.startsWith('https://fonts.gstatic.com/')

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  )
  self.clients.claim()
})

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return

  const url = e.request.url

  // Never cache Firebase / Google API calls
  if (
    url.includes('firestore.googleapis.com') ||
    url.includes('identitytoolkit') ||
    url.includes('googleapis.com/books') ||
    url.includes('books.google.com') ||
    // Author bios: the app keeps its own 30-day cache, so don't freeze them here
    url.includes('wikipedia.org/api/') ||
    url.includes('wikipedia.org/w/api.php') ||
    url.includes('openlibrary.org/search/') ||
    url.includes('openlibrary.org/authors/') ||
    // Apple Books search: results change, and JSONP callbacks are one-off
    url.includes('itunes.apple.com/') ||
    // Share-card covers: only fetched while making an image
    url.includes('wsrv.nl')
  ) return

  // Network-first for HTML so updates are always picked up
  if (e.request.mode === 'navigate' || url.endsWith('.html')) {
    e.respondWith(
      fetch(e.request)
        .then(res => {
          const clone = res.clone()
          caches.open(CACHE).then(c => c.put(e.request, clone))
          return res
        })
        // Offline: any page of the app (e.g. /share from the Share menu) is the app
        .catch(() => caches.match(e.request).then(hit => hit || caches.match('/')))
    )
    return
  }

  // Cache-first for versioned assets (Vite fingerprints JS/CSS filenames)
  e.respondWith(
    caches.match(e.request).then(cached => {
      if (cached) return cached
      return fetch(e.request).then(res => {
        const cacheable = res && (res.status === 200 || (res.type === 'opaque' && isFont(url)))
        if (!cacheable) return res
        const clone = res.clone()
        caches.open(CACHE).then(c => c.put(e.request, clone))
        return res
      })
    })
  )
})
